import type { CsvNotesMetadata } from '../types';
import type { CsvHeaderMetadata } from '../utils/csvParser';
import sheetTranslationSnapshot from '../data/sheetTranslationSnapshot.json';
import labTiersTranslationSnapshot from '../data/labTiersTranslationSnapshot.json';
import storylinesTranslationSnapshot from '../data/storylinesTranslationSnapshot.json';
import { isGitHubPagesHost } from './pricingMonitorService';
import { buildAuthJsonHeaders } from './monitorApiClient';
import { fetchWithTimeout as baseFetchWithTimeout } from '../utils/fetchWithTimeout';

export interface WeeklyTranslationRequest {
  a1: string;
  c1: string;
  categoryNames: string[];
  compositeScoreNames?: string[];
  retiredCategoryNames?: string[];
  b34: string;
  c34: string;
  n34: string;
  o34: string;
}

export interface WeeklyTranslationResult {
  titleDe: string;
  subtitleDe: string;
  categoryNamesDe: string[];
  compositeScoreNamesDe?: string[];
  retiredCategoryNamesDe?: string[];
  section1TitleDe: string;
  section1ContentDe: string;
  section2TitleDe: string;
  section2ContentDe: string;
  section2ContentEn: string;
}

export interface WeeklyTranslationApiResponse {
  available: boolean;
  translatedAt: string | null;
  translation: WeeklyTranslationResult | null;
}

interface BundledSheetTranslationSnapshot {
  translatedAt?: string;
  sourceHash?: string;
  translated?: WeeklyTranslationResult;
}

export function getBundledSheetTranslation(): WeeklyTranslationApiResponse | null {
  const snapshot = sheetTranslationSnapshot as BundledSheetTranslationSnapshot;
  if (!snapshot?.translated?.titleDe) {
    return null;
  }
  return {
    available: true,
    translatedAt: snapshot.translatedAt ?? null,
    translation: snapshot.translated,
  };
}

const TRANSLATION_FETCH_TIMEOUT_MS = 15000;
const SHEET_TRANSLATION_CACHE_KEY = 'science_iq_sheet_translation_cache_v1';
const SHEET_TRANSLATION_WEEKLY_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface SheetTranslationLocalCache {
  fingerprint: string;
  translatedAt: string;
  response: WeeklyTranslationApiResponse;
}

const inFlightSheetTranslations = new Map<string, Promise<WeeklyTranslationApiResponse | null>>();
const inFlightLabTiersTranslations = new Map<string, Promise<Record<string, string> | null>>();
const inFlightStorylineTranslations = new Map<
  string,
  Promise<{ translatedAt: string | null; translations: StorylineTranslationMap } | null>
>();

const fetchWithTimeout = (
  url: string,
  init: RequestInit,
  timeoutMs = TRANSLATION_FETCH_TIMEOUT_MS
): Promise<Response> => baseFetchWithTimeout(url, init, timeoutMs);

export async function fetchWeeklySheetTranslations(
  headerMeta: CsvHeaderMetadata,
  notesMeta: CsvNotesMetadata
): Promise<WeeklyTranslationApiResponse | null> {
  const categoryNames = headerMeta.categoryNames || [];
  if (categoryNames.length !== 9 && !headerMeta.cellA1 && !notesMeta.section1Content) {
    return null;
  }

  if (isGitHubPagesHost()) {
    return getBundledSheetTranslation();
  }

  const payload: WeeklyTranslationRequest = {
    a1: headerMeta.cellA1 || '',
    c1: headerMeta.cellC1 || '',
    categoryNames,
    compositeScoreNames: headerMeta.compositeScoreNames || [],
    retiredCategoryNames: headerMeta.retiredCategoryNames || [],
    b34: notesMeta.section1Title || '',
    c34: notesMeta.section1Content || '',
    n34: notesMeta.section2Title || '',
    o34: notesMeta.section2Content || '',
  };
  const fingerprint = JSON.stringify(payload);

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(SHEET_TRANSLATION_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as SheetTranslationLocalCache;
        const ts = parsed?.translatedAt ? new Date(parsed.translatedAt).getTime() : NaN;
        const isFresh = Number.isFinite(ts) && Date.now() - ts < SHEET_TRANSLATION_WEEKLY_TTL_MS;
        if (isFresh && parsed?.fingerprint === fingerprint && parsed.response?.translation) {
          return parsed.response;
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  const existing = inFlightSheetTranslations.get(fingerprint);
  if (existing) return existing;

  const promise = (async (): Promise<WeeklyTranslationApiResponse | null> => {
    try {
      const headers = await buildAuthJsonHeaders();
      const res = await fetchWithTimeout('/api/translations/sheet', {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });

      if (!res.ok) return getBundledSheetTranslation();
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return getBundledSheetTranslation();

      const data = (await res.json()) as WeeklyTranslationApiResponse;
      if (data?.translation) {
        if (typeof window !== 'undefined') {
          try {
            window.localStorage.setItem(
              SHEET_TRANSLATION_CACHE_KEY,
              JSON.stringify({
                fingerprint,
                translatedAt: data.translatedAt || new Date().toISOString(),
                response: data,
              } satisfies SheetTranslationLocalCache)
            );
          } catch {
            // ignore storage quota errors
          }
        }
        return data;
      }
      return getBundledSheetTranslation();
    } catch {
      return getBundledSheetTranslation();
    } finally {
      inFlightSheetTranslations.delete(fingerprint);
    }
  })();

  inFlightSheetTranslations.set(fingerprint, promise);
  return promise;
}

const LAB_TIERS_EN_CACHE_KEY = 'science_iq_lab_tiers_en_cache_v1';
const LAB_TIERS_EN_TTL_MS = 14 * 24 * 60 * 60 * 1000;

interface LabTiersEnLocalCache {
  fingerprint: string;
  cachedAt: string;
  translations: Record<string, string>;
}

interface BundledLabTiersSnapshot {
  translatedAt?: string;
  sourceHash?: string;
  sources?: Record<string, string>;
  translations?: Record<string, string>;
}

export function getBundledLabTiersEnTranslations(
  entries: Record<string, string>
): Record<string, string> | null {
  const snapshot = labTiersTranslationSnapshot as BundledLabTiersSnapshot;
  const bundledTranslations = snapshot?.translations;
  if (!bundledTranslations || Object.keys(bundledTranslations).length === 0) {
    return null;
  }

  const bundledSources = snapshot.sources || {};
  const bySourceText = new Map<string, string>();
  for (const [id, src] of Object.entries(bundledSources)) {
    const trimmed = (src || '').trim();
    const tr = bundledTranslations[id];
    if (trimmed && tr) {
      bySourceText.set(trimmed, tr);
    }
  }

  const matched: Record<string, string> = {};
  for (const [id, rawText] of Object.entries(entries)) {
    const trimmed = (rawText || '').trim();
    if (!trimmed) continue;
    const direct = bundledTranslations[id];
    const directSource = bundledSources[id]?.trim();
    if (direct && (!directSource || directSource === trimmed)) {
      matched[id] = direct;
      continue;
    }
    const byText = bySourceText.get(trimmed);
    if (byText) {
      matched[id] = byText;
    }
  }

  return Object.keys(matched).length > 0 ? matched : null;
}

export async function fetchLabTiersEnTranslations(
  entries: Record<string, string>
): Promise<Record<string, string> | null> {
  const keys = Object.keys(entries)
    .filter((k) => entries[k]?.trim())
    .sort();
  if (keys.length === 0) return null;

  if (isGitHubPagesHost()) {
    return getBundledLabTiersEnTranslations(entries);
  }

  const fingerprint = JSON.stringify(keys.map((k) => [k, entries[k].trim()]));

  if (typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(LAB_TIERS_EN_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as LabTiersEnLocalCache;
        const ts = parsed?.cachedAt ? new Date(parsed.cachedAt).getTime() : NaN;
        const isFresh = Number.isFinite(ts) && Date.now() - ts < LAB_TIERS_EN_TTL_MS;
        if (isFresh && parsed?.fingerprint === fingerprint && parsed.translations) {
          return parsed.translations;
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  const existing = inFlightLabTiersTranslations.get(fingerprint);
  if (existing) return existing;

  const promise = (async (): Promise<Record<string, string> | null> => {
    try {
      const headers = await buildAuthJsonHeaders();
      const res = await fetchWithTimeout('/api/translations/lab-tiers', {
        method: 'POST',
        headers,
        body: JSON.stringify({ entries }),
      });
      if (!res.ok) return getBundledLabTiersEnTranslations(entries);
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) return getBundledLabTiersEnTranslations(entries);

      const data = (await res.json()) as {
        available?: boolean;
        translations?: Record<string, string>;
      };
      if (!data?.translations || Object.keys(data.translations).length === 0) {
        return getBundledLabTiersEnTranslations(entries);
      }

      if (typeof window !== 'undefined') {
        try {
          window.localStorage.setItem(
            LAB_TIERS_EN_CACHE_KEY,
            JSON.stringify({
              fingerprint,
              cachedAt: new Date().toISOString(),
              translations: data.translations,
            } satisfies LabTiersEnLocalCache)
          );
        } catch {
          // ignore storage quota errors
        }
      }

      return data.translations;
    } catch {
      return getBundledLabTiersEnTranslations(entries);
    } finally {
      inFlightLabTiersTranslations.delete(fingerprint);
    }
  })();

  inFlightLabTiersTranslations.set(fingerprint, promise);
  return promise;
}

export interface StorylineTranslationEntry {
  de: string;
  en: string;
}

export type StorylineTranslationMap = Record<string, StorylineTranslationEntry>;

const STORYLINES_CACHE_KEY = 'science_iq_storylines_translation_cache_v2';
const STORYLINES_WEEKLY_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const STORYLINES_FETCH_TIMEOUT_MS = 35000;

interface StorylinesLocalCache {
  fingerprint: string;
  translatedAt: string;
  translations: StorylineTranslationMap;
}

interface BundledStorylinesSnapshot {
  translatedAt?: string;
  sourceHash?: string;
  translations?: StorylineTranslationMap;
}

export function getBundledStorylineTranslations(): StorylineTranslationMap {
  const snapshot = storylinesTranslationSnapshot as BundledStorylinesSnapshot;
  if (!snapshot?.translations || typeof snapshot.translations !== 'object') {
    return {};
  }
  return snapshot.translations;
}

export async function fetchWeeklyStorylineTranslations(
  storylines: string[],
  force = false
): Promise<{
  translatedAt: string | null;
  translations: StorylineTranslationMap;
} | null> {
  const orderedUnique = Array.from(
    new Set(
      storylines
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter((s) => s.length > 0)
    )
  ).sort();

  if (orderedUnique.length === 0) return null;

  const bundled = getBundledStorylineTranslations();
  if (isGitHubPagesHost()) {
    return Object.keys(bundled).length > 0
      ? {
          translatedAt: (storylinesTranslationSnapshot as BundledStorylinesSnapshot).translatedAt ?? null,
          translations: bundled,
        }
      : null;
  }

  const fingerprint = JSON.stringify(orderedUnique);

  if (!force && typeof window !== 'undefined') {
    try {
      const raw = window.localStorage.getItem(STORYLINES_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as StorylinesLocalCache;
        const ts = parsed?.translatedAt ? new Date(parsed.translatedAt).getTime() : NaN;
        const isFresh = Number.isFinite(ts) && Date.now() - ts < STORYLINES_WEEKLY_TTL_MS;
        if (
          isFresh &&
          parsed.fingerprint === fingerprint &&
          parsed.translations &&
          orderedUnique.every((s) => Boolean(parsed.translations[s]?.de || bundled[s]?.de))
        ) {
          return {
            translatedAt: parsed.translatedAt,
            translations: {
              ...bundled,
              ...parsed.translations,
            },
          };
        }
      }
    } catch {
      // ignore storage errors
    }
  }

  const inFlightKey = `${force ? 'force' : 'normal'}::${fingerprint}`;
  const existing = inFlightStorylineTranslations.get(inFlightKey);
  if (existing) return existing;

  const promise = (async () => {
    try {
      const headers = await buildAuthJsonHeaders();
      const res = await fetchWithTimeout(
        '/api/translations/storylines',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({ storylines: orderedUnique, force }),
        },
        STORYLINES_FETCH_TIMEOUT_MS
      );

      if (!res.ok) {
        return Object.keys(bundled).length > 0
          ? { translatedAt: null, translations: bundled }
          : null;
      }
      const ct = res.headers.get('content-type') || '';
      if (!ct.includes('application/json')) {
        return Object.keys(bundled).length > 0
          ? { translatedAt: null, translations: bundled }
          : null;
      }

      const data = (await res.json()) as {
        available?: boolean;
        complete?: boolean;
        translatedAt?: string | null;
        translations?: StorylineTranslationMap;
      };

      const merged: StorylineTranslationMap = {
        ...bundled,
        ...(data?.translations || {}),
      };

      if (
        typeof window !== 'undefined' &&
        data?.complete &&
        data.translatedAt &&
        data.translations &&
        Object.keys(data.translations).length > 0
      ) {
        try {
          window.localStorage.setItem(
            STORYLINES_CACHE_KEY,
            JSON.stringify({
              fingerprint,
              translatedAt: data.translatedAt,
              translations: data.translations,
            } satisfies StorylinesLocalCache)
          );
        } catch {
          // ignore storage quota errors
        }
      }

      return Object.keys(merged).length > 0
        ? {
            translatedAt: data?.translatedAt ?? null,
            translations: merged,
          }
        : null;
    } catch {
      return Object.keys(bundled).length > 0
        ? { translatedAt: null, translations: bundled }
        : null;
    } finally {
      inFlightStorylineTranslations.delete(inFlightKey);
    }
  })();

  inFlightStorylineTranslations.set(inFlightKey, promise);
  return promise;
}


