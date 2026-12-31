import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomic } from './atomicFileWrite.ts';

export interface DiskCacheEntry<T> {
  fetchedAt: number;
  value: T;
}

export interface DiskMapCache<T> {
  ensureLoaded: () => Promise<void>;
  get: (key: string) => T | undefined;
  set: (key: string, value: T, fetchedAt?: number) => void;
}

/**
 * Lightweight, atomic, debounced JSON cache backed by `os.tmpdir()`.
 * Must be registered in `ACTIVE_SERVER_CACHE_FILES` in `cacheMaintenance.ts`.
 */
export function createDiskMapCache<T>(options: {
  filename: string;
  ttlMs: number;
  maxEntries?: number;
  debounceMs?: number;
}): DiskMapCache<T> {
  const { filename, ttlMs, maxEntries = 2000, debounceMs = 1200 } = options;
  const filePath = path.join(os.tmpdir(), filename);
  const store = new Map<string, DiskCacheEntry<T>>();
  let loaded = false;
  let loadPromise: Promise<void> | null = null;
  let flushTimer: ReturnType<typeof setTimeout> | null = null;

  const prune = (now: number) => {
    for (const [k, entry] of store.entries()) {
      if (!entry || typeof entry.fetchedAt !== 'number' || now - entry.fetchedAt >= ttlMs) {
        store.delete(k);
      }
    }
    if (store.size > maxEntries) {
      const sorted = Array.from(store.entries()).sort((a, b) => a[1].fetchedAt - b[1].fetchedAt);
      const excess = store.size - maxEntries;
      for (let i = 0; i < excess; i++) {
        store.delete(sorted[i][0]);
      }
    }
  };

  const scheduleFlush = () => {
    if (flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      prune(Date.now());
      const payload: Record<string, DiskCacheEntry<T>> = {};
      for (const [k, v] of store.entries()) {
        payload[k] = v;
      }
      writeFileAtomic(filePath, JSON.stringify(payload)).catch(() => {
        // Non-fatal tmpdir write failure
      });
    }, debounceMs);
    flushTimer.unref();
  };

  const ensureLoaded = async (): Promise<void> => {
    if (loaded) return;
    if (loadPromise) return loadPromise;
    loadPromise = (async () => {
      try {
        const raw = await fs.readFile(filePath, 'utf8');
        if (raw.trim()) {
          const parsed = JSON.parse(raw) as Record<string, DiskCacheEntry<T>>;
          const now = Date.now();
          if (parsed && typeof parsed === 'object') {
            for (const [k, entry] of Object.entries(parsed)) {
              if (
                entry &&
                typeof entry === 'object' &&
                typeof entry.fetchedAt === 'number' &&
                now - entry.fetchedAt < ttlMs &&
                'value' in entry
              ) {
                store.set(k, entry);
              }
            }
          }
        }
      } catch {
        // Missing or unreadable cache file starts empty
      } finally {
        loaded = true;
        loadPromise = null;
      }
    })();
    return loadPromise;
  };

  const get = (key: string): T | undefined => {
    const entry = store.get(key);
    if (!entry) return undefined;
    if (Date.now() - entry.fetchedAt >= ttlMs) {
      store.delete(key);
      return undefined;
    }
    return entry.value;
  };

  const set = (key: string, value: T, fetchedAt = Date.now()): void => {
    store.set(key, { fetchedAt, value });
    scheduleFlush();
  };

  return { ensureLoaded, get, set };
}
