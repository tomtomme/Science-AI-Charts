/**
 * Automatic client-side cache janitor (`localStorage` & `sessionStorage`).
 *
 * Ensures stale or orphaned transient caches self-heal automatically on app boot
 * while strictly preserving user settings (language, theme, GPS coordinates,
 * daily auto-check toggle, and monitor ignore/mapping preferences).
 */

const CLIENT_CACHE_SCHEMA_VERSION = 3;
const SCHEMA_VERSION_KEY = 'science_iq_client_cache_schema_v';

const DAY_MS = 24 * 60 * 60 * 1000;
const HOUR_MS = 60 * 60 * 1000;

/**
 * User-preference keys and prefixes that MUST NEVER be deleted by cache cleanup.
 */
const PRESERVED_EXACT_KEYS = new Set<string>([
  SCHEMA_VERSION_KEY,
  'science_ai_language',
  'science_iq_theme_preference',
  'science_iq_user_coords',
  'science_iq_daily_pricing_auto',
  'science_iq_monitor_local_uid',
  'science_iq_chunk_reload_guard',
]);

const PRESERVED_KEY_PREFIXES = [
  'science_iq_monitor_ignored_',
  'science_iq_monitor_mappings_',
];

interface TransientCacheRule {
  key: string;
  storage: 'local' | 'session';
  maxAgeMs: number;
  /** Field inside the parsed JSON storing an ISO string or numeric ms timestamp */
  timestampField: 'cachedAt' | 'translatedAt' | 'ts';
}

/**
 * Authoritative list of active transient client caches.
 * Any `science_iq_*` or `science_ai_*` key NOT in PRESERVED_* and NOT listed
 * here is treated as an obsolete legacy cache and purged automatically.
 */
const ACTIVE_TRANSIENT_CACHES: TransientCacheRule[] = [
  {
    key: 'science_iq_lab_tiers_en_cache_v1',
    storage: 'local',
    maxAgeMs: 14 * DAY_MS,
    timestampField: 'cachedAt',
  },
  {
    key: 'science_iq_storylines_translation_cache_v2',
    storage: 'local',
    maxAgeMs: 7 * DAY_MS,
    timestampField: 'translatedAt',
  },
  {
    key: 'science_iq_live_api_token_prices_v1',
    storage: 'session',
    maxAgeMs: 1 * HOUR_MS,
    timestampField: 'ts',
  },
];

function isPreservedKey(key: string): boolean {
  if (PRESERVED_EXACT_KEYS.has(key)) return true;
  return PRESERVED_KEY_PREFIXES.some((prefix) => key.startsWith(prefix));
}

function isManagedAppKey(key: string): boolean {
  return key.startsWith('science_iq_') || key.startsWith('science_ai_');
}

function parseTimestampMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const ms = new Date(raw).getTime();
    return Number.isFinite(ms) ? ms : NaN;
  }
  return NaN;
}

function sweepStorage(storage: Storage, storageKind: 'local' | 'session', forceFlushTransient: boolean): void {
  const activeKeys = new Map<string, TransientCacheRule>();
  for (const rule of ACTIVE_TRANSIENT_CACHES) {
    if (rule.storage === storageKind) {
      activeKeys.set(rule.key, rule);
    }
  }

  const keysToInspect: string[] = [];
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && isManagedAppKey(k)) {
      keysToInspect.push(k);
    }
  }

  const now = Date.now();

  for (const key of keysToInspect) {
    if (isPreservedKey(key)) continue;

    const rule = activeKeys.get(key);
    if (!rule) {
      // Orphaned legacy cache key -> remove automatically
      try {
        storage.removeItem(key);
      } catch {
        // ignore
      }
      continue;
    }

    if (forceFlushTransient) {
      try {
        storage.removeItem(key);
      } catch {
        // ignore
      }
      continue;
    }

    // Validate JSON integrity and TTL freshness
    try {
      const raw = storage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as Record<string, unknown> | null;
      if (!parsed || typeof parsed !== 'object') {
        storage.removeItem(key);
        continue;
      }
      const ts = parseTimestampMs(parsed[rule.timestampField]);
      if (!Number.isFinite(ts) || now - ts > rule.maxAgeMs || ts > now + 5 * 60 * 1000) {
        storage.removeItem(key);
      }
    } catch {
      try {
        storage.removeItem(key);
      } catch {
        // ignore
      }
    }
  }
}

let hasRunClientMaintenance = false;

/**
 * Runs once per page session on app startup.
 * Automatically removes orphaned, expired, or corrupt transient caches.
 */
export function runClientCacheMaintenance(): void {
  if (hasRunClientMaintenance || typeof window === 'undefined') return;
  hasRunClientMaintenance = true;

  try {
    const storedVersionRaw = window.localStorage.getItem(SCHEMA_VERSION_KEY);
    const storedVersion = storedVersionRaw ? Number(storedVersionRaw) : 0;
    const schemaChanged = storedVersion !== CLIENT_CACHE_SCHEMA_VERSION;

    sweepStorage(window.localStorage, 'local', schemaChanged);
    try {
      sweepStorage(window.sessionStorage, 'session', schemaChanged);
    } catch {
      // sessionStorage may be unavailable in restricted contexts
    }

    if (schemaChanged) {
      window.localStorage.setItem(SCHEMA_VERSION_KEY, String(CLIENT_CACHE_SCHEMA_VERSION));
    }
  } catch {
    // Never block app boot on storage restrictions (private mode / quota)
  }
}
