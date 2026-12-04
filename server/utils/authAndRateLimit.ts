import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';

const GOOGLE_CERTS_URL =
  'https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com';

let cachedProjectId: string | null = null;
function getFirebaseProjectId(): string {
  if (cachedProjectId) return cachedProjectId;
  try {
    const configPath = path.resolve(process.cwd(), 'firebase-applet-config.json');
    const parsed = JSON.parse(fs.readFileSync(configPath, 'utf8'));
    if (typeof parsed?.projectId === 'string' && parsed.projectId.trim()) {
      const id = parsed.projectId.trim();
      cachedProjectId = id;
      return id;
    }
  } catch {
    // Fallback to env var
  }
  const fallbackId = (process.env.FIREBASE_PROJECT_ID || '').trim();
  cachedProjectId = fallbackId;
  return fallbackId;
}

let cachedCerts: Record<string, string> = {};
let certsExpiresAt = 0;

async function fetchFirebasePublicCerts(): Promise<Record<string, string>> {
  if (Date.now() < certsExpiresAt && Object.keys(cachedCerts).length > 0) {
    return cachedCerts;
  }
  const res = await fetch(GOOGLE_CERTS_URL, {
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch Firebase auth certificates (HTTP ${res.status})`);
  }
  const maxAgeMatch = (res.headers.get('cache-control') || '').match(/max-age=(\d+)/i);
  const maxAgeSec = maxAgeMatch ? Math.max(60, Number(maxAgeMatch[1])) : 3600;
  cachedCerts = (await res.json()) as Record<string, string>;
  certsExpiresAt = Date.now() + maxAgeSec * 1000;
  return cachedCerts;
}

function base64UrlDecode(input: string): Buffer {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return Buffer.from(padded + '='.repeat(padLen), 'base64');
}

export interface VerifiedFirebaseUser {
  uid: string;
  email?: string;
}

/**
 * Cryptographically verifies a Firebase Auth ID token (RS256) against Google's
 * rotating public x509 certificates without requiring Admin SDK IAM privileges.
 */
export async function verifyFirebaseIdToken(token: string): Promise<VerifiedFirebaseUser | null> {
  const projectId = getFirebaseProjectId();
  if (!projectId) return null;

  const parts = token.split('.');
  if (parts.length !== 3) return null;

  const [headerB64, payloadB64, signatureB64] = parts;
  let header: { alg?: string; kid?: string };
  let payload: {
    iss?: string;
    aud?: string;
    sub?: string;
    exp?: number;
    iat?: number;
    auth_time?: number;
    email?: string;
    email_verified?: boolean;
  };
  try {
    header = JSON.parse(base64UrlDecode(headerB64).toString('utf8'));
    payload = JSON.parse(base64UrlDecode(payloadB64).toString('utf8'));
  } catch {
    return null;
  }

  if (header.alg !== 'RS256' || !header.kid) return null;

  const nowSec = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowSec) return null;
  if (typeof payload.iat !== 'number' || payload.iat > nowSec + 300) return null;
  if (typeof payload.auth_time === 'number' && payload.auth_time > nowSec + 300) return null;
  if (payload.aud !== projectId) return null;
  if (payload.iss !== `https://securetoken.google.com/${projectId}`) return null;
  if (typeof payload.sub !== 'string' || !payload.sub.trim()) return null;
  if (payload.email_verified !== true) return null;

  const certs = await fetchFirebasePublicCerts();
  const certPem = certs[header.kid];
  if (!certPem) return null;

  const verifier = crypto.createVerify('RSA-SHA256');
  verifier.update(`${headerB64}.${payloadB64}`);
  verifier.end();

  const signature = base64UrlDecode(signatureB64);
  if (!verifier.verify(certPem, signature)) return null;

  return {
    uid: payload.sub,
    email: typeof payload.email === 'string' ? payload.email : undefined,
  };
}

export function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  return match ? match[1].trim() : null;
}

export async function resolveOptionalAuthUser(req: Request): Promise<VerifiedFirebaseUser | null> {
  const token = extractBearerToken(req);
  if (!token) return null;
  try {
    return await verifyFirebaseIdToken(token);
  } catch {
    return null;
  }
}

/**
 * Express middleware requiring a valid signed-in Firebase user token.
 */
export async function requireAuthenticatedUser(
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> {
  const user = await resolveOptionalAuthUser(req);
  if (!user) {
    res.status(401).json({
      error: 'Authentication required. Please sign in with Google to use this action.',
    });
    return;
  }
  (req as Request & { authUser?: VerifiedFirebaseUser }).authUser = user;
  next();
}

interface RateBucket {
  timestamps: number[];
}

/**
 * Extracts the best non-spoofable client identifier for rate limiting.
 * Prefers an already-verified Firebase UID when available, otherwise falls back
 * to the rightmost proxy-appended x-forwarded-for hop (cannot be forged by the client
 * behind a trusted reverse proxy like Cloud Run) or the raw socket remoteAddress.
 */
function resolveRateLimitKey(req: Request, bucketName: string): string {
  const authUid = (req as Request & { authUser?: VerifiedFirebaseUser }).authUser?.uid;
  if (authUid) {
    return `${bucketName}:uid:${authUid}`;
  }

  const forwarded = req.headers['x-forwarded-for'];
  let proxyClientIp = '';
  if (typeof forwarded === 'string' && forwarded.trim()) {
    const hops = forwarded
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (hops.length > 0) {
      proxyClientIp = hops[hops.length - 1];
    }
  } else if (Array.isArray(forwarded) && forwarded.length > 0) {
    const lastHeader = forwarded[forwarded.length - 1];
    const hops = String(lastHeader)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (hops.length > 0) {
      proxyClientIp = hops[hops.length - 1];
    }
  }

  const socketIp = req.socket?.remoteAddress || 'unknown';
  const clientIp = proxyClientIp ? `${socketIp}|${proxyClientIp}` : socketIp;
  return `${bucketName}:ip:${clientIp}`;
}

/**
 * Lightweight in-memory sliding-window rate limiter keyed by verified UID or client IP + route bucket.
 */
export function createRateLimiter(options: {
  name: string;
  maxRequests: number;
  windowMs: number;
}) {
  const buckets = new Map<string, RateBucket>();

  return (req: Request, res: Response, next: NextFunction): void => {
    const key = resolveRateLimitKey(req, options.name);
    const now = Date.now();
    const cutoff = now - options.windowMs;

    const existing = buckets.get(key);
    const active = existing ? existing.timestamps.filter((t) => t > cutoff) : [];

    if (active.length >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((active[0] + options.windowMs - now) / 1000));
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({
        error: `Too many requests. Please wait ${retryAfterSec}s before trying again.`,
      });
      return;
    }

    active.push(now);
    buckets.set(key, { timestamps: active });

    // Prevent unbounded growth on long-running processes
    if (buckets.size > 1000) {
      for (const [k, b] of buckets.entries()) {
        if (b.timestamps.every((t) => t <= cutoff)) {
          buckets.delete(k);
        }
      }
    }

    next();
  };
}
