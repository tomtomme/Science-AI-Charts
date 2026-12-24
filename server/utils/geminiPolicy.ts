import { GoogleGenAI } from '@google/genai';

/**
 * PERMANENT GEMINI API POLICY FOR SCIENCE-AI-CHARTS
 * =================================================
 *
 * 1. NEVER enable Google Search Grounding (`tools: [{ googleSearch: {} }]`).
 *    The application owner does NOT have a paid Google Search Grounding
 *    subscription and will NOT purchase one. Calling `googleSearch` only
 *    triggers HTTP 429 / 403 quota failures and stalls server endpoints.
 *
 * 2. All live external data (official pricing pages, RSS/Atom feeds, Hacker News,
 *    Reddit, GitHub PRs, OpenRouter catalog, benchmark leaderboards) MUST be
 *    fetched directly via server-side HTTP requests and passed as plain text
 *    context to free-tier Gemini models when LLM extraction/synthesis is needed.
 *
 * 3. Preferred free-tier Gemini model order (no paid grounding tools):
 *    - Primary fast JSON/text extraction: `gemini-helium`
 *    - Secondary fallback:                `gemini-4-hydrogen`
 *    - Tertiary fast-lite fallbacks:      `gemini-3.5-flash-lite`, `gemini-3.1-flash-lite`
 */

export const GOOGLE_SEARCH_GROUNDING_ENABLED = false as const;

export const FREE_TIER_GEMINI_MODELS = [
  'gemini-helium',
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
] as const;

export type FreeTierGeminiModel = (typeof FREE_TIER_GEMINI_MODELS)[number];

/**
 * Returns the configured Gemini API key or throws a descriptive error.
 */
export function getGeminiApiKey(): string {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return key;
}

/**
 * Returns a configured GoogleGenAI client or null when GEMINI_API_KEY is not configured.
 */
export function getOptionalGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

const modelCooldownUntilMs = new Map<string, number>();

export function isGeminiRateLimitError(err: unknown): boolean {
  const status = (err as { status?: number; code?: number })?.status ?? (err as { code?: number })?.code;
  if (status === 429) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\b429\b|rate\s*limit|resource_exhausted|quota/i.test(msg);
}

export function isGeminiModelCoolingDown(modelName: string): boolean {
  const until = modelCooldownUntilMs.get(modelName);
  if (!until) return false;
  if (Date.now() >= until) {
    modelCooldownUntilMs.delete(modelName);
    return false;
  }
  return true;
}

export function markGeminiModelRateLimited(modelName: string, err?: unknown): void {
  const msg = err instanceof Error ? err.message : String(err || '');
  // Daily quota exhaustion ("per day" or multi-hour retry) gets a 15-minute cooldown;
  // transient per-minute rate limits get a 60-second cooldown.
  const isDaily = /per\s+day|retry\s+in\s+\d+h/i.test(msg);
  const ttlMs = isDaily ? 15 * 60 * 1000 : 60 * 1000;
  modelCooldownUntilMs.set(modelName, Date.now() + ttlMs);
}

/**
 * Extracts and parses a JSON object from raw LLM text (with or without markdown fences).
 * Returns null if no valid JSON object can be extracted.
 */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const direct = JSON.parse(candidate);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fall through to brace slicing
  }
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Validates that a candidate URL uses http(s) and contains no whitespace or angle-bracket injection.
 */
export function sanitizeHttpUrl(raw: unknown, fallbackUrl = ''): string {
  const s = String(raw || '').trim();
  if (/^https?:\/\/[^\s<>"]+$/i.test(s)) {
    return s;
  }
  return fallbackUrl;
}
