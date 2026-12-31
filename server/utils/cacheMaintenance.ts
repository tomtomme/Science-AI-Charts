import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * Authoritative registry of ALL active server-side tmpdir cache files.
 * Any `science-iq-*.json` (or `.tmp`) file in `os.tmpdir()` that is NOT listed
 * here is treated as an orphaned legacy cache version (e.g., `v1..v13`) and is
 * automatically deleted on startup and during periodic sweeps.
 */
export const ACTIVE_SERVER_CACHE_FILES: Record<string, { maxAgeMs: number }> = {
  // Monitor caches (auto-expire after 7 days if untouched)
  'science-iq-pricing-monitor-cache-v18.json': { maxAgeMs: 7 * DAY_MS },
  'science-iq-gdpx-monitor-cache-v4.json': { maxAgeMs: 7 * DAY_MS },
  'science-iq-vals-monitor-cache-v2.json': { maxAgeMs: 7 * DAY_MS },
  'science-iq-integrity-monitor-cache-v3.json': { maxAgeMs: 7 * DAY_MS },
  'science-iq-simplebench-monitor-cache-v2.json': { maxAgeMs: 7 * DAY_MS },
  'science-iq-aa-monitor-cache-v1.json': { maxAgeMs: 7 * DAY_MS },
  'science-iq-aa-modality-cache-v2.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-aa-reasoning-pages-v2.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-free-api-monitor-cache-v1.json': { maxAgeMs: 7 * DAY_MS },
  // Checker evidence & AI decision caches (auto-expire after 14 days if untouched)
  'science-iq-hf-search-cache-v1.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-hf-discovered-cache-v1.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-hf-readme-cache-v1.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-arch-hf-config-cache-v1.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-arch-ai-cache-v1.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-open-weights-ai-cache-v1.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-chat-link-ai-cache-v1.json': { maxAgeMs: 14 * DAY_MS },
  // Translation & weekly fallback caches (auto-expire after 14 days if stale)
  'science-iq-weekly-translations-v4.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-lab-tiers-en-v1.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-weekly-storylines-v1.json': { maxAgeMs: 14 * DAY_MS },
  'science-iq-weekly-fallback-snapshots-v1.json': { maxAgeMs: 14 * DAY_MS },
};

const CACHE_FILE_PREFIX = 'science-iq-';
const SWEEP_INTERVAL_MS = 12 * 60 * 60 * 1000; // Every 12 hours

export interface CacheCleanupSummary {
  removedOrphans: string[];
  removedExpired: string[];
  removedCorrupt: string[];
  keptActive: number;
}

/**
 * Cleans up orphaned legacy cache files, expired caches, stale atomic `.tmp`
 * remnants, and corrupt/unparseable JSON files in `os.tmpdir()`.
 */
export async function runServerCacheCleanup(): Promise<CacheCleanupSummary> {
  const summary: CacheCleanupSummary = {
    removedOrphans: [],
    removedExpired: [],
    removedCorrupt: [],
    keptActive: 0,
  };

  const tmpDir = os.tmpdir();
  let entries: string[] = [];
  try {
    entries = await fs.readdir(tmpDir);
  } catch {
    return summary;
  }

  const now = Date.now();

  for (const name of entries) {
    if (!name.startsWith(CACHE_FILE_PREFIX)) continue;
    const isJson = name.endsWith('.json');
    const isStaleTmp = name.includes('.tmp');
    if (!isJson && !isStaleTmp) continue;

    const fullPath = path.join(tmpDir, name);

    // 1. Delete orphaned legacy version files or stale atomic write temp files
    const spec = ACTIVE_SERVER_CACHE_FILES[name];
    if (!spec) {
      try {
        const stat = await fs.stat(fullPath);
        // For active atomic .tmp writes, only remove if older than 5 minutes
        if (isStaleTmp && now - stat.mtimeMs < 5 * 60 * 1000) {
          continue;
        }
        await fs.unlink(fullPath);
        summary.removedOrphans.push(name);
      } catch {
        // Ignore race conditions if already deleted
      }
      continue;
    }

    // 2. Check active cache file for expiration or JSON corruption
    try {
      const stat = await fs.stat(fullPath);
      if (now - stat.mtimeMs > spec.maxAgeMs) {
        await fs.unlink(fullPath);
        summary.removedExpired.push(name);
        continue;
      }

      const raw = await fs.readFile(fullPath, 'utf-8');
      if (!raw.trim()) {
        await fs.unlink(fullPath);
        summary.removedCorrupt.push(name);
        continue;
      }
      JSON.parse(raw);
      summary.keptActive++;
    } catch {
      try {
        await fs.unlink(fullPath);
        summary.removedCorrupt.push(name);
      } catch {
        // Ignore unlink errors
      }
    }
  }

  return summary;
}

let maintenanceTimer: ReturnType<typeof setInterval> | null = null;

/**
 * Starts automatic server cache cleanup immediately on boot and repeats every 12h.
 */
export function startServerCacheMaintenance(): void {
  runServerCacheCleanup()
    .then((res) => {
      const totalRemoved =
        res.removedOrphans.length + res.removedExpired.length + res.removedCorrupt.length;
      if (totalRemoved > 0) {
        console.info(
          `[CacheMaintenance] Cleaned ${totalRemoved} stale tmpdir cache file(s) ` +
            `(orphans: ${res.removedOrphans.length}, expired: ${res.removedExpired.length}, corrupt: ${res.removedCorrupt.length}).`
        );
      }
    })
    .catch((err) => {
      console.warn('[CacheMaintenance] Cleanup sweep warning:', err);
    });

  if (!maintenanceTimer) {
    maintenanceTimer = setInterval(() => {
      runServerCacheCleanup().catch(() => {});
    }, SWEEP_INTERVAL_MS);
    maintenanceTimer.unref();
  }
}
