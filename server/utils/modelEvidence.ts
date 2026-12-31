import { applyKnownModelAliases } from './modelAliases.ts';
import { createDiskMapCache } from './diskMapCache.ts';
import { fetchTextWithTimeout } from './monitorBase.ts';

export const MODELS_DEV_URL = 'https://models.dev/api.json';
export const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
export const HF_SEARCH_API_URL = 'https://huggingface.co/api/models';

const CATALOG_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const HF_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const HF_TIMEOUT_MS = 5_000;

export const DEFAULT_RESEARCH_BATCH_SIZE = 7;

export interface SharedModelsDevEntry {
  provider: string;
  id: string;
  name: string;
  releaseDate: string;
  openWeights?: boolean;
}

export interface ModelsDevOpenVote {
  openWeight: number;
  closedWeight: number;
  sampleId: string;
}

export interface ModelsDevReasoningVote {
  yesWeight: number;
  noWeight: number;
  yesCount: number;
  noCount: number;
  sampleId: string;
}

export interface OpenRouterReasoningVote {
  yes: number;
  no: number;
  sampleId: string;
}

export interface SharedOpenRouterEntry {
  id: string;
  name: string;
  description: string;
  createdDate: string;
  huggingFaceId: string;
  providerPrefix: string;
}

export interface ModelNameDateHint {
  year?: number;
  month?: number;
  day?: number;
  precision: 'ymd' | 'ym' | 'md' | 'm' | 'y';
  iso?: string;
  ym?: string;
  md?: string;
}

export interface SharedExternalCatalog {
  fetchedAt: number;
  modelsDevByKey: Map<string, SharedModelsDevEntry>;
  modelsDevByDatedKey: Map<string, SharedModelsDevEntry>;
  modelsDevOpenByKey: Map<string, boolean>;
  modelsDevOpenVotesByKey: Map<string, ModelsDevOpenVote>;
  modelsDevReasoningVotesByKey: Map<string, ModelsDevReasoningVote>;
  openRouterByKey: Map<string, SharedOpenRouterEntry>;
  openRouterByDatedKey: Map<string, SharedOpenRouterEntry>;
  openRouterById: Map<string, SharedOpenRouterEntry>;
  openRouterHfByKey: Map<string, { hfId: string; modelId: string }>;
  openRouterReasoningByKey: Map<string, OpenRouterReasoningVote>;
  hfIdByKey: Map<string, string>;
  orDescriptionByKey: Map<string, string>;
}

export const OFFICIAL_PROVIDERS = new Set([
  'openai',
  'anthropic',
  'google',
  'google-vertex',
  'deepseek',
  'xai',
  'mistral',
  'alibaba',
  'qwen',
  'minimax',
  'zhipuai',
  'zai',
  'moonshotai',
  'inception',
  'longcat',
  'stepfun',
  'amazon-bedrock',
  'cohere',
  'meta',
  'upstage',
  'baidu',
  'tencent',
  'xiaomi',
  'nvidia',
  'huggingface',
]);

let sharedCatalogCache: SharedExternalCatalog | null = null;
let sharedCatalogPromise: Promise<SharedExternalCatalog> | null = null;

interface RawJsonCacheEntry<T> {
  fetchedAt: number;
  data: T;
}

let rawModelsDevCache: RawJsonCacheEntry<Record<string, unknown>> | null = null;
let rawModelsDevPromise: Promise<Record<string, unknown> | null> | null = null;
let rawOpenRouterCache: RawJsonCacheEntry<{ data?: Array<Record<string, unknown>> }> | null = null;
let rawOpenRouterPromise: Promise<{ data?: Array<Record<string, unknown>> } | null> | null = null;

const MIN_MODELS_DEV_TTL_MS = 60 * 60_000;
const MIN_OPENROUTER_TTL_MS = 10 * 60_000;

/**
 * Shared single-flight cached loader for https://models.dev/api.json.
 * Falls back to the last good cached payload if a refresh fails.
 */
export async function getRawModelsDevJson<T = Record<string, unknown>>(
  maxAgeMs = CATALOG_CACHE_TTL_MS,
  timeoutMs = 14_000
): Promise<T | null> {
  const effectiveMaxAge = Math.max(maxAgeMs, MIN_MODELS_DEV_TTL_MS);
  if (rawModelsDevCache && Date.now() - rawModelsDevCache.fetchedAt < effectiveMaxAge) {
    return rawModelsDevCache.data as T;
  }
  if (rawModelsDevPromise) {
    return (await rawModelsDevPromise) as T | null;
  }
  rawModelsDevPromise = (async () => {
    try {
      const raw = await fetchTextWithTimeout(
        MODELS_DEV_URL,
        'ScienceAICharts/1.0',
        'application/json',
        timeoutMs
      );
      if (!raw) return rawModelsDevCache?.data ?? null;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        rawModelsDevCache = { fetchedAt: Date.now(), data: parsed };
        return parsed;
      }
      return rawModelsDevCache?.data ?? null;
    } catch {
      return rawModelsDevCache?.data ?? null;
    } finally {
      rawModelsDevPromise = null;
    }
  })();
  return (await rawModelsDevPromise) as T | null;
}

/**
 * Shared single-flight cached loader for https://openrouter.ai/api/v1/models.
 * Falls back to the last good cached payload if a refresh fails.
 */
export async function getRawOpenRouterJson<T = { data?: Array<Record<string, unknown>> }>(
  maxAgeMs = CATALOG_CACHE_TTL_MS,
  timeoutMs = 14_000
): Promise<T | null> {
  const effectiveMaxAge = Math.max(maxAgeMs, MIN_OPENROUTER_TTL_MS);
  if (rawOpenRouterCache && Date.now() - rawOpenRouterCache.fetchedAt < effectiveMaxAge) {
    return rawOpenRouterCache.data as T;
  }
  if (rawOpenRouterPromise) {
    return (await rawOpenRouterPromise) as T | null;
  }
  rawOpenRouterPromise = (async () => {
    try {
      const raw = await fetchTextWithTimeout(
        OPENROUTER_MODELS_URL,
        'ScienceAICharts/1.0',
        'application/json',
        timeoutMs
      );
      if (!raw) return rawOpenRouterCache?.data ?? null;
      const parsed = JSON.parse(raw) as { data?: Array<Record<string, unknown>> };
      if (parsed && Array.isArray(parsed.data) && parsed.data.length > 0) {
        rawOpenRouterCache = { fetchedAt: Date.now(), data: parsed };
        return parsed;
      }
      return rawOpenRouterCache?.data ?? null;
    } catch {
      return rawOpenRouterCache?.data ?? null;
    } finally {
      rawOpenRouterPromise = null;
    }
  })();
  return (await rawOpenRouterPromise) as T | null;
}

const hfSearchCache = createDiskMapCache<{ repoId: string; downloads: number } | null>({
  filename: 'science-iq-hf-search-cache-v1.json',
  ttlMs: HF_CACHE_TTL_MS,
  maxEntries: 2500,
});
const discoveredHfRepoCache = createDiskMapCache<{ repoId: string; downloads: number }>({
  filename: 'science-iq-hf-discovered-cache-v1.json',
  ttlMs: 7 * 24 * 60 * 60 * 1000,
  maxEntries: 2500,
});
const hfReadmeCache = createDiskMapCache<string>({
  filename: 'science-iq-hf-readme-cache-v1.json',
  ttlMs: 7 * 24 * 60 * 60 * 1000,
  maxEntries: 1500,
});

export async function ensureHfEvidenceCachesLoaded(): Promise<void> {
  await Promise.all([
    hfSearchCache.ensureLoaded(),
    discoveredHfRepoCache.ensureLoaded(),
    hfReadmeCache.ensureLoaded(),
  ]);
}

function sanitizeHfRepoId(raw: string): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  const isUrl = /^https?:\/\//i.test(s);
  const m = isUrl
    ? s.match(/^https?:\/\/(?:www\.)?huggingface\.co\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i)
    : s.match(/^([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)$/);
  if (!m || !m[1]) return null;
  const repoId = m[1].replace(/\.git$/i, '').replace(/[),.\]]+$/, '');
  if (/^(spaces|datasets|docs|chat|models)\//i.test(repoId)) return null;
  return repoId.includes('/') ? repoId : null;
}

/**
 * Registers a verified Hugging Face repo ID (`owner/repo`) under normalized lookup keys
 * so subsequent checkers (e.g. Architecture after Open Weights) reuse it directly.
 */
export function registerDiscoveredHfRepo(
  names: Array<string | undefined>,
  rawRepoId: string,
  downloads = 0
): void {
  const repoId = sanitizeHfRepoId(rawRepoId);
  if (!repoId) return;
  const tail = repoId.split('/').pop() || repoId;
  for (const k of buildLookupKeys([...names, tail])) {
    if (k.length < 4) continue;
    const prev = discoveredHfRepoCache.get(k);
    if (!prev || downloads > prev.downloads) {
      discoveredHfRepoCache.set(k, { repoId, downloads });
    }
  }
}

/**
 * Returns a previously discovered Hugging Face repo ID (`owner/repo`) for any matching model name.
 */
export function getDiscoveredHfRepo(names: Array<string | undefined>): string | null {
  for (const k of buildLookupKeys(names)) {
    if (k.length < 4) continue;
    const entry = discoveredHfRepoCache.get(k);
    if (entry) {
      return entry.repoId;
    }
  }
  return null;
}

export function stripEmojiAndFlags(raw: string): string {
  return (raw || '').replace(/[\u{1F1E6}-\u{1F1FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ');
}

export function normalizeForKey(raw: string): string {
  let s = stripEmojiAndFlags(raw).toLowerCase().trim();
  s = s.replace(/\([^)]*\)/g, ' ');
  s = s.replace(/\bchatgpt[-\s]*/g, 'gpt ');
  s = s.replace(/\bdeepseek\s+v(?=\d)/g, 'deepseek ');
  s = s.replace(/\bqwen(?=\d)/g, 'qwen ');
  s = applyKnownModelAliases(s);
  s = s.replace(/\bminimax[-\s]*/g, 'minimax ');
  s = s.replace(/\b(\d+)\.0\b/g, '$1');
  return s.replace(/[^a-z0-9]/g, '');
}

export function cleanCatalogIdTail(id: string): string {
  const tail = (id || '').split('/').pop() || id;
  return tail
    .replace(/:free$/i, '')
    .replace(/:0$/i, '')
    .replace(/-v\d+$/i, '')
    .replace(/^(?:us|eu|global|apac)\./i, '')
    .replace(/^(?:amazon|anthropic|deepseek|minimax|mistral|meta|cohere)\./i, '');
}

const MODEL_DATE_MONTH_MAP: Record<string, number> = {
  jan: 1,
  januar: 1,
  january: 1,
  feb: 2,
  februar: 2,
  february: 2,
  mar: 3,
  mär: 3,
  märz: 3,
  march: 3,
  apr: 4,
  april: 4,
  mai: 5,
  may: 5,
  jun: 6,
  june: 6,
  juni: 6,
  jul: 7,
  july: 7,
  juli: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  okt: 10,
  october: 10,
  oktober: 10,
  nov: 11,
  november: 11,
  dec: 12,
  dez: 12,
  december: 12,
  dezember: 12,
};

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function isValidCalendarParts(year: number, month: number, day: number): boolean {
  if (year < 2018 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

function extractMdTuple(s: string): { month: number; day: number } | null {
  const parenMd = s.match(/\(\s*(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\s*\)/);
  if (parenMd) {
    return { month: Number(parenMd[1]), day: Number(parenMd[2]) };
  }
  const mmdd = s.match(/(?:^|[\s(_/-])(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?=$|[\s)_/-])/);
  if (mmdd) {
    return { month: Number(mmdd[1]), day: Number(mmdd[2]) };
  }
  return null;
}

export function extractModelNameDateHint(raw: string): ModelNameDateHint | null {
  const s = stripEmojiAndFlags(raw || '').trim();
  if (!s) return null;

  // 1. Full YYYY-MM-DD / YYYYMMDD / YYYY_MM_DD
  const ymdMatch = s.match(
    /(?:^|[^0-9.])(20[2-3]\d)[-_./]?(0[1-9]|1[0-2])[-_./]?(0[1-9]|[12]\d|3[01])(?=$|[^0-9.])/
  );
  if (ymdMatch) {
    const year = Number(ymdMatch[1]);
    const month = Number(ymdMatch[2]);
    const day = Number(ymdMatch[3]);
    if (isValidCalendarParts(year, month, day)) {
      return {
        year,
        month,
        day,
        precision: 'ymd',
        iso: `${year}-${pad2(month)}-${pad2(day)}`,
        ym: `${year}-${pad2(month)}`,
        md: `${pad2(month)}-${pad2(day)}`,
      };
    }
  }

  // 2. YYMMDD (6 digits at boundary, e.g. 251104)
  const yymmddMatch = s.match(
    /(?:^|[\s(_/-])(2[3-9])(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?=$|[\s)_/-])/
  );
  if (yymmddMatch) {
    const year = 2000 + Number(yymmddMatch[1]);
    const month = Number(yymmddMatch[2]);
    const day = Number(yymmddMatch[3]);
    if (isValidCalendarParts(year, month, day)) {
      return {
        year,
        month,
        day,
        precision: 'ymd',
        iso: `${year}-${pad2(month)}-${pad2(day)}`,
        ym: `${year}-${pad2(month)}`,
        md: `${pad2(month)}-${pad2(day)}`,
      };
    }
  }

  // 3. Named Month + Year (e.g. "Oct '24", "June '24", "März '25", "June 2026")
  const monYrMatch = s.match(
    /\b(jan(?:uar(?:y)?)?|feb(?:ruar(?:y)?)?|märz|mär|march|mar|april|apr|mai|may|june|juni|jun|july|juli|jul|aug(?:ust)?|sept(?:ember)?|sep|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|dez(?:ember)?)\.?\s*['’]?\s*(?:(20[2-3]\d)|(2[0-9]))(?=$|[^0-9a-z])/i
  );
  if (monYrMatch) {
    const month = MODEL_DATE_MONTH_MAP[monYrMatch[1].toLowerCase()];
    const year = monYrMatch[2] ? Number(monYrMatch[2]) : 2000 + Number(monYrMatch[3]);
    if (month && year >= 2020 && year <= 2035) {
      const md = extractMdTuple(s);
      if (md && md.month === month && isValidCalendarParts(year, month, md.day)) {
        return {
          year,
          month,
          day: md.day,
          precision: 'ymd',
          iso: `${year}-${pad2(month)}-${pad2(md.day)}`,
          ym: `${year}-${pad2(month)}`,
          md: `${pad2(month)}-${pad2(md.day)}`,
        };
      }
      return {
        year,
        month,
        precision: 'ym',
        ym: `${year}-${pad2(month)}`,
      };
    }
  }

  // 4. YYYY-MM (separated)
  const ymSepMatch = s.match(/(?:^|[\s(_/-])(20[2-3]\d)[-_/](0[1-9]|1[0-2])(?=$|[\s)_/-])/);
  if (ymSepMatch) {
    const year = Number(ymSepMatch[1]);
    const month = Number(ymSepMatch[2]);
    return {
      year,
      month,
      precision: 'ym',
      ym: `${year}-${pad2(month)}`,
    };
  }

  // 5. YYMM (4 digits with year 23..29 and month 01..12, e.g. 2411, 2507, 2512, 2603)
  const yymmMatch = s.match(/(?:^|[\s(_/-])(2[3-9])(0[1-9]|1[0-2])(?=$|[\s)_/-])/);
  if (yymmMatch) {
    const year = 2000 + Number(yymmMatch[1]);
    const month = Number(yymmMatch[2]);
    return {
      year,
      month,
      precision: 'ym',
      ym: `${year}-${pad2(month)}`,
    };
  }

  // 6. (MM-DD) or standalone MMDD (e.g. (0902), 1017, 1214, 0420, (03-25))
  const md = extractMdTuple(s);
  if (md) {
    return {
      month: md.month,
      day: md.day,
      precision: 'md',
      md: `${pad2(md.month)}-${pad2(md.day)}`,
    };
  }

  // 7. Standalone parenthesized month name e.g. "(June)"
  const parenMonth = s.match(
    /\(\s*(jan(?:uar(?:y)?)?|feb(?:ruar(?:y)?)?|märz|mär|march|mar|april|apr|mai|may|june|juni|jun|july|juli|jul|aug(?:ust)?|sept(?:ember)?|sep|oct(?:ober)?|okt(?:ober)?|nov(?:ember)?|dec(?:ember)?|dez(?:ember)?)\s*\)/i
  );
  if (parenMonth) {
    const month = MODEL_DATE_MONTH_MAP[parenMonth[1].toLowerCase()];
    if (month) {
      return { month, precision: 'm' };
    }
  }

  // 8. Standalone parenthesized year e.g. "(2025)"
  const parenYear = s.match(/\(\s*(20[2-3]\d)\s*\)/);
  if (parenYear) {
    return { year: Number(parenYear[1]), precision: 'y' };
  }

  return null;
}

export function combineDateHints(
  primary: ModelNameDateHint | null,
  secondary: ModelNameDateHint | null
): ModelNameDateHint | null {
  if (!primary) return secondary;
  if (!secondary) return primary;
  if (primary.year && secondary.year && primary.year !== secondary.year) return primary;
  if (primary.month && secondary.month && primary.month !== secondary.month) return primary;
  if (primary.precision === 'ymd') return primary;
  if (secondary.precision === 'ymd') return secondary;

  const year = primary.year ?? secondary.year;
  const month = primary.month ?? secondary.month;
  const day = primary.day ?? secondary.day;

  if (year && month && day && isValidCalendarParts(year, month, day)) {
    return {
      year,
      month,
      day,
      precision: 'ymd',
      iso: `${year}-${pad2(month)}-${pad2(day)}`,
      ym: `${year}-${pad2(month)}`,
      md: `${pad2(month)}-${pad2(day)}`,
    };
  }
  if (year && month) {
    return { year, month, precision: 'ym', ym: `${year}-${pad2(month)}` };
  }
  if (month && day) {
    return { month, day, precision: 'md', md: `${pad2(month)}-${pad2(day)}` };
  }
  return primary;
}

function daysBetweenUtcIso(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 9999;
  return Math.abs(Math.round((ta - tb) / (24 * 60 * 60 * 1000)));
}

export function doesDateMatchHint(isoDate: string, hint: ModelNameDateHint | null): boolean {
  if (!hint) return true;
  const parsed = parseIsoDateFlexible(isoDate);
  if (!parsed) return false;
  const [yStr, mStr, dStr] = parsed.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const d = Number(dStr);

  if (hint.precision === 'ymd' && hint.iso) {
    return daysBetweenUtcIso(parsed, hint.iso) <= 20;
  }
  if (hint.precision === 'ym' && hint.year && hint.month) {
    const startMs = Date.UTC(hint.year, hint.month - 1, 1) - 14 * 86_400_000;
    const endMs = Date.UTC(hint.year, hint.month, 0) + 14 * 86_400_000;
    const curMs = Date.UTC(y, m - 1, d);
    return curMs >= startMs && curMs <= endMs;
  }
  if (hint.precision === 'md' && hint.month && hint.day) {
    let best = 9999;
    for (const candidateYear of [y - 1, y, y + 1]) {
      if (isValidCalendarParts(candidateYear, hint.month, hint.day)) {
        const cand = `${candidateYear}-${pad2(hint.month)}-${pad2(hint.day)}`;
        best = Math.min(best, daysBetweenUtcIso(parsed, cand));
      }
    }
    return best <= 20;
  }
  if (hint.precision === 'm' && hint.month) {
    let best = 9999;
    for (const candidateYear of [y - 1, y, y + 1]) {
      const startMs = Date.UTC(candidateYear, hint.month - 1, 1);
      const endMs = Date.UTC(candidateYear, hint.month, 0);
      const curMs = Date.UTC(y, m - 1, d);
      if (curMs >= startMs && curMs <= endMs) return true;
      best = Math.min(
        best,
        Math.round(Math.min(Math.abs(curMs - startMs), Math.abs(curMs - endMs)) / 86_400_000)
      );
    }
    return best <= 14;
  }
  if (hint.precision === 'y' && hint.year) {
    const startMs = Date.UTC(hint.year, 0, 1) - 14 * 86_400_000;
    const endMs = Date.UTC(hint.year, 11, 31) + 14 * 86_400_000;
    const curMs = Date.UTC(y, m - 1, d);
    return curMs >= startMs && curMs <= endMs;
  }
  return true;
}

export function stripModelNameDates(raw: string): string {
  let s = stripEmojiAndFlags(raw || '').trim();
  if (!s) return '';
  s = s.replace(/\([^)]*\)/g, ' ');
  s = s.replace(
    /(?:^|[\s_-])(?:20[2-3]\d[-_./]?(?:0[1-9]|1[0-2])[-_./]?(?:0[1-9]|[12]\d|3[01])|2[3-9](?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])|20[2-3]\d[-_/](?:0[1-9]|1[0-2])|2[3-9](?:0[1-9]|1[0-2])|(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01]))(?=$|[\s_-])/gi,
    ' '
  );
  return s.replace(/\s+/g, ' ').trim();
}

function buildDateSuffixTokens(hint: ModelNameDateHint | null): string[] {
  if (!hint) return [];
  const out: string[] = [];
  if (hint.year && hint.month && hint.day) {
    out.push(`${hint.year}${pad2(hint.month)}${pad2(hint.day)}`);
    out.push(`${hint.year}${pad2(hint.month)}`);
    out.push(`${String(hint.year).slice(-2)}${pad2(hint.month)}`);
    out.push(`md${pad2(hint.month)}${pad2(hint.day)}`);
  } else if (hint.year && hint.month) {
    out.push(`${hint.year}${pad2(hint.month)}`);
    out.push(`${String(hint.year).slice(-2)}${pad2(hint.month)}`);
  } else if (hint.month && hint.day) {
    out.push(`md${pad2(hint.month)}${pad2(hint.day)}`);
  } else if (hint.month) {
    out.push(`m${pad2(hint.month)}`);
  } else if (hint.year) {
    out.push(`y${hint.year}`);
  }
  return out;
}

export function buildDatedLookupKeys(
  names: Array<string | undefined>,
  overrideHint?: ModelNameDateHint | null
): string[] {
  const keys = new Set<string>();
  let combinedHint: ModelNameDateHint | null = overrideHint ?? null;
  if (!combinedHint) {
    for (const raw of names) {
      if (!raw || !raw.trim()) continue;
      combinedHint = combineDateHints(combinedHint, extractModelNameDateHint(raw));
    }
  }
  const suffixes = buildDateSuffixTokens(combinedHint);
  if (suffixes.length === 0) return [];

  for (const suffix of suffixes) {
    for (const raw of names) {
      if (!raw || !raw.trim()) continue;
      const stripped = stripModelNameDates(raw);
      for (const baseKey of buildLookupKeys([stripped, raw])) {
        if (baseKey.length >= 2) {
          keys.add(`${baseKey}@${suffix}`);
        }
      }
    }
  }
  return Array.from(keys);
}

export function buildLookupKeys(names: Array<string | undefined>): string[] {
  const keys = new Set<string>();
  for (const raw of names) {
    if (!raw || !raw.trim()) continue;
    const cleaned = stripEmojiAndFlags(raw).trim();
    const tail = cleaned.includes('/') ? cleaned.split('/').pop() || cleaned : cleaned;
    for (const candidate of [cleaned, tail]) {
      const base = normalizeForKey(candidate);
      if (base.length >= 2) keys.add(base);

      const withoutPreview = candidate
        .replace(/\b(?:preview|prev|exp|experimental|instruct|chat|it|free)\b/gi, ' ')
        .trim();
      const kNoPrev = normalizeForKey(withoutPreview);
      if (kNoPrev.length >= 3) keys.add(kNoPrev);

      const withoutCtx = withoutPreview.replace(/\b\d+k\b/gi, ' ').trim();
      const kNoCtx = normalizeForKey(withoutCtx);
      if (kNoCtx.length >= 4) keys.add(kNoCtx);
    }
  }
  return Array.from(keys);
}

export function normalizeCompanyKey(raw: string | undefined): string {
  const s = stripEmojiAndFlags(raw || '').toLowerCase().trim();
  const compact = s.replace(/[^a-z0-9]/g, '');
  if (!compact) return 'unknown';
  if (compact === 'xai' || compact === 'spacexsi') return 'xai';
  if (compact === 'zai' || compact === 'zhipu' || compact === 'zhipuai') return 'zai';
  return compact;
}

/**
 * Stable family key linking preview/release/instruct/thinking/effort variants
 * (e.g. "Step 5 Preview" and "Step 5") while keeping distinct architectures separate
 * (e.g. "DeepSeek R1" vs "DeepSeek R1 Distill", "GPT-5" vs "GPT-5 mini").
 */
export function buildBaseFamilyKey(
  companyName: string | undefined,
  displayName: string | undefined
): string {
  const compKey = normalizeCompanyKey(companyName);
  let s = stripEmojiAndFlags(displayName || '').toLowerCase().trim();
  s = s.replace(/\([^)]*\)/g, ' ');
  s = s.replace(/\bchatgpt[-\s]*/g, 'gpt ');
  s = s.replace(/\bdeepseek\s+v(?=\d)/g, 'deepseek ');
  s = s.replace(/\bqwen(?=\d)/g, 'qwen ');
  s = applyKnownModelAliases(s);
  s = s.replace(/\bminimax[-\s]*/g, 'minimax ');
  s = s.replace(/\b(\d+)\.0\b/g, '$1');
  s = s.replace(
    /\b(?:preview|prev|exp|experimental|instruct|chat|it|base|thinking|reasoning|non[-\s]?reasoning|non[-\s]?thinking|beta|alpha|hf|free|api|latest|snapshot|release|fp8|bf16|int4|int8|gguf|awq|gptq|fast|extended|high|medium|low|xhigh|minimal)\b/gi,
    ' '
  );
  s = s.replace(/\b20\d{2}[-_/]?\d{2}[-_/]?\d{2}\b/g, ' ');
  s = s.replace(/\b(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])\b$/g, ' ');
  const modelKey = s.replace(/[^a-z0-9.]/g, '').replace(/\.+$/g, '');
  if (!modelKey) return `${compKey}:unknown`;
  return `${compKey}:${modelKey}`;
}

export function simpleTextHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

/**
 * Groups rows by creator (`companyName`) and family (`buildBaseFamilyKey`), keeping
 * same-family sibling variants strictly together, and packs smaller creator chunks into
 * batches of at most `maxBatchSize` (default 7) to minimize per-request LLM quota usage.
 */
export function buildSameCreatorBatches<
  T extends { sheetRowNumber: number; companyName?: string; displayName: string },
>(rows: T[], maxBatchSize = DEFAULT_RESEARCH_BATCH_SIZE): T[][] {
  const byCreator = new Map<string, T[]>();
  for (const row of rows) {
    const key = normalizeCompanyKey(row.companyName);
    const list = byCreator.get(key) || [];
    list.push(row);
    byCreator.set(key, list);
  }

  const creatorChunks: T[][] = [];
  for (const creatorRows of byCreator.values()) {
    const byFamily = new Map<string, T[]>();
    for (const row of creatorRows) {
      const fKey = buildBaseFamilyKey(row.companyName, row.displayName);
      const fam = byFamily.get(fKey) || [];
      fam.push(row);
      byFamily.set(fKey, fam);
    }

    const families = Array.from(byFamily.values()).sort(
      (a, b) => b.length - a.length || a[0].sheetRowNumber - b[0].sheetRowNumber
    );

    let currentChunk: T[] = [];
    for (const fam of families) {
      if (fam.length > maxBatchSize) {
        if (currentChunk.length > 0) {
          creatorChunks.push(currentChunk);
          currentChunk = [];
        }
        for (let i = 0; i < fam.length; i += maxBatchSize) {
          creatorChunks.push(fam.slice(i, i + maxBatchSize));
        }
        continue;
      }
      if (currentChunk.length + fam.length > maxBatchSize && currentChunk.length > 0) {
        creatorChunks.push(currentChunk);
        currentChunk = [];
      }
      currentChunk.push(...fam);
    }
    if (currentChunk.length > 0) {
      creatorChunks.push(currentChunk);
    }
  }

  // First-fit pack small single-creator chunks (e.g. 1-3 rows) without splitting any creator chunk
  creatorChunks.sort(
    (a, b) => b.length - a.length || a[0].sheetRowNumber - b[0].sheetRowNumber
  );

  const batches: T[][] = [];
  for (const chunk of creatorChunks) {
    if (chunk.length >= maxBatchSize) {
      batches.push(chunk);
      continue;
    }
    const target = batches.find((b) => b.length + chunk.length <= maxBatchSize);
    if (target) {
      target.push(...chunk);
    } else {
      batches.push([...chunk]);
    }
  }
  return batches;
}

function unixToIsoDate(unixSeconds: unknown): string {
  const num = Number(unixSeconds);
  if (!Number.isFinite(num) || num < 1_500_000_000 || num > 2_200_000_000) return '';
  try {
    return new Date(num * 1000).toISOString().slice(0, 10);
  } catch {
    return '';
  }
}

function isValidIsoDate(raw: string): boolean {
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return year >= 2018 && year <= 2035 && month >= 1 && month <= 12 && day >= 1 && day <= 31;
}

export function parseIsoDateFlexible(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (isValidIsoDate(trimmed)) return trimmed;
  const prefix = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (prefix) {
    const candidate = `${prefix[1]}-${prefix[2]}-${prefix[3]}`;
    if (isValidIsoDate(candidate)) return candidate;
  }
  const ym = trimmed.match(/^(\d{4})-(\d{2})$/);
  if (ym) {
    const candidate = `${ym[1]}-${ym[2]}-01`;
    if (isValidIsoDate(candidate)) return candidate;
  }
  const dmy = trimmed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dmy) {
    const candidate = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    if (isValidIsoDate(candidate)) return candidate;
  }
  return '';
}

export async function getSharedExternalCatalogs(): Promise<SharedExternalCatalog> {
  if (sharedCatalogCache && Date.now() - sharedCatalogCache.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return sharedCatalogCache;
  }
  if (sharedCatalogPromise) return sharedCatalogPromise;

  sharedCatalogPromise = (async () => {
    const modelsDevByKey = new Map<string, SharedModelsDevEntry>();
    const modelsDevByDatedKey = new Map<string, SharedModelsDevEntry>();
    const modelsDevOpenByKey = new Map<string, boolean>();
    const modelsDevOpenVotesByKey = new Map<string, ModelsDevOpenVote>();
    const modelsDevReasoningVotesByKey = new Map<string, ModelsDevReasoningVote>();
    const openRouterByKey = new Map<string, SharedOpenRouterEntry>();
    const openRouterByDatedKey = new Map<string, SharedOpenRouterEntry>();
    const openRouterById = new Map<string, SharedOpenRouterEntry>();
    const openRouterHfByKey = new Map<string, { hfId: string; modelId: string }>();
    const openRouterReasoningByKey = new Map<string, OpenRouterReasoningVote>();
    const hfIdByKey = new Map<string, string>();
    const orDescriptionByKey = new Map<string, string>();

    const [mdData, orData] = await Promise.all([
      getRawModelsDevJson<
        Record<
          string,
          {
            models?: Record<
              string,
              {
                id?: string;
                name?: string;
                release_date?: string;
                open_weights?: boolean;
                reasoning?: boolean;
              }
            >;
          }
        >
      >(CATALOG_CACHE_TTL_MS, 14_000),
      getRawOpenRouterJson<{
        data?: Array<{
          id?: string;
          name?: string;
          description?: string | null;
          created?: number;
          hugging_face_id?: string | null;
          supported_parameters?: string[];
        }>;
      }>(CATALOG_CACHE_TTL_MS, 14_000),
    ]);

    if (mdData && typeof mdData === 'object') {
      try {
        for (const [provider, provObj] of Object.entries(mdData)) {
          if (!provObj?.models || typeof provObj.models !== 'object') continue;
          const isOfficial = OFFICIAL_PROVIDERS.has(provider.toLowerCase());
          const weight = isOfficial ? 3 : 1;
          for (const [modelKey, model] of Object.entries(provObj.models)) {
            const id = String(model?.id || modelKey || '').trim();
            const name = String(model?.name || id).trim();
            const sampleId = `${provider.trim()}/${id}`;
            const entry: SharedModelsDevEntry = {
              provider: provider.trim(),
              id,
              name,
              releaseDate: parseIsoDateFlexible(String(model?.release_date || '')),
              openWeights:
                typeof model?.open_weights === 'boolean' ? model.open_weights : undefined,
            };
            const idTail = cleanCatalogIdTail(id);
            const keyTail = cleanCatalogIdTail(modelKey);
            const explicitHint = combineDateHints(
              extractModelNameDateHint(id),
              extractModelNameDateHint(name)
            );
            const catalogDateHint = combineDateHints(
              explicitHint,
              entry.releaseDate ? extractModelNameDateHint(entry.releaseDate) : null
            );

            for (const dk of buildDatedLookupKeys([name, id, idTail, keyTail], catalogDateHint)) {
              const prev = modelsDevByDatedKey.get(dk);
              if (
                !prev ||
                (isOfficial && !prev.releaseDate && entry.releaseDate) ||
                (!prev.releaseDate && entry.releaseDate)
              ) {
                modelsDevByDatedKey.set(dk, entry);
              }
            }

            const hasExplicitDate = Boolean(explicitHint);
            for (const k of buildLookupKeys([name, id, idTail, keyTail])) {
              const prev = modelsDevByKey.get(k);
              const prevHasExplicitDate = prev
                ? Boolean(
                    combineDateHints(
                      extractModelNameDateHint(prev.id),
                      extractModelNameDateHint(prev.name)
                    )
                  )
                : false;
              const shouldReplaceBare =
                !prev ||
                (prevHasExplicitDate && !hasExplicitDate) ||
                ((!hasExplicitDate || prevHasExplicitDate) &&
                  ((isOfficial && !prev.releaseDate && entry.releaseDate) ||
                    (!prev.releaseDate && entry.releaseDate)));
              if (shouldReplaceBare) {
                modelsDevByKey.set(k, entry);
              }
              if (typeof entry.openWeights === 'boolean') {
                if (!modelsDevOpenByKey.has(k)) {
                  modelsDevOpenByKey.set(k, entry.openWeights);
                }
                const vote = modelsDevOpenVotesByKey.get(k) ?? {
                  openWeight: 0,
                  closedWeight: 0,
                  sampleId,
                };
                if (entry.openWeights) vote.openWeight += weight;
                else vote.closedWeight += weight;
                if (weight >= 3) vote.sampleId = sampleId;
                modelsDevOpenVotesByKey.set(k, vote);
              }
            }

            if (typeof model?.reasoning === 'boolean') {
              const rawName = name.replace(/^[^:]{2,32}:\s*/, '');
              const idTailNoDate = idTail.replace(/-20\d{2}-?\d{2}-?\d{2}$/, '');
              const rKeys = new Set([
                normalizeForKey(rawName),
                normalizeForKey(idTail),
                normalizeForKey(idTailNoDate),
              ]);
              for (const rk of rKeys) {
                if (rk.length < 2) continue;
                const rVote = modelsDevReasoningVotesByKey.get(rk) ?? {
                  yesWeight: 0,
                  noWeight: 0,
                  yesCount: 0,
                  noCount: 0,
                  sampleId,
                };
                if (model.reasoning) {
                  rVote.yesWeight += weight;
                  rVote.yesCount += 1;
                } else {
                  rVote.noWeight += weight;
                  rVote.noCount += 1;
                }
                if (weight > 1) rVote.sampleId = sampleId;
                modelsDevReasoningVotesByKey.set(rk, rVote);
              }
            }
          }
        }
      } catch {
        // Non-fatal
      }
    }

    if (orData && Array.isArray(orData.data)) {
      try {
        for (const item of orData.data) {
          const id = String(item?.id || '').trim();
          if (!id) continue;
          const name = String(item?.name || id).trim();
          const cleanName = name.replace(/^[^:]+:\s*/, '').trim();
          const hfId =
            typeof item?.hugging_face_id === 'string' ? item.hugging_face_id.trim() : '';
          const description =
            typeof item?.description === 'string'
              ? item.description.replace(/\s+/g, ' ').trim().slice(0, 420)
              : '';
          const entry: SharedOpenRouterEntry = {
            id,
            name,
            description,
            createdDate: unixToIsoDate(item?.created),
            huggingFaceId: hfId,
            providerPrefix: id.includes('/') ? id.split('/')[0].toLowerCase() : '',
          };
          openRouterById.set(id.toLowerCase(), entry);

          const idTail = cleanCatalogIdTail(id);
          const explicitHint = combineDateHints(
            extractModelNameDateHint(id),
            extractModelNameDateHint(cleanName)
          );
          const catalogDateHint = combineDateHints(
            explicitHint,
            entry.createdDate ? extractModelNameDateHint(entry.createdDate) : null
          );
          const orNames = [
            cleanName,
            name,
            id,
            idTail,
            hfId ? cleanCatalogIdTail(hfId) : undefined,
          ];

          for (const dk of buildDatedLookupKeys(orNames, catalogDateHint)) {
            if (!openRouterByDatedKey.has(dk)) openRouterByDatedKey.set(dk, entry);
          }

          const hasExplicitDate = Boolean(explicitHint);
          for (const k of buildLookupKeys(orNames)) {
            const prev = openRouterByKey.get(k);
            const prevHasExplicitDate = prev
              ? Boolean(
                  combineDateHints(
                    extractModelNameDateHint(prev.id),
                    extractModelNameDateHint(prev.name)
                  )
                )
              : false;
            if (!prev || (prevHasExplicitDate && !hasExplicitDate)) {
              openRouterByKey.set(k, entry);
            }
            if (hfId && hfId.includes('/') && !hfIdByKey.has(k)) hfIdByKey.set(k, hfId);
            if (hfId && !openRouterHfByKey.has(k)) {
              openRouterHfByKey.set(k, { hfId, modelId: id });
            }
            if (description && description.length >= 25 && !orDescriptionByKey.has(k)) {
              orDescriptionByKey.set(k, description);
            }
          }

          const hasReasoningParam =
            Array.isArray(item?.supported_parameters) &&
            item.supported_parameters.includes('reasoning');
          const rRawName = name.replace(/^[^:]{2,32}:\s*/, '');
          for (const rk of new Set([normalizeForKey(rRawName), normalizeForKey(idTail)])) {
            if (rk.length < 2) continue;
            const cur = openRouterReasoningByKey.get(rk) ?? { yes: 0, no: 0, sampleId: id };
            if (hasReasoningParam) cur.yes += 1;
            else cur.no += 1;
            openRouterReasoningByKey.set(rk, cur);
          }
        }
      } catch {
        // Non-fatal
      }
    }

    const next: SharedExternalCatalog = {
      fetchedAt: Date.now(),
      modelsDevByKey,
      modelsDevByDatedKey,
      modelsDevOpenByKey,
      modelsDevOpenVotesByKey,
      modelsDevReasoningVotesByKey,
      openRouterByKey,
      openRouterByDatedKey,
      openRouterById,
      openRouterHfByKey,
      openRouterReasoningByKey,
      hfIdByKey,
      orDescriptionByKey,
    };
    sharedCatalogCache = next;
    return next;
  })().finally(() => {
    sharedCatalogPromise = null;
  });

  return sharedCatalogPromise;
}

export async function searchHfRepoIdCached(
  query: string,
  minDownloads = 300
): Promise<{ repoId: string; downloads: number } | null> {
  const cleanQuery = stripEmojiAndFlags(query).trim();
  const key = normalizeForKey(cleanQuery);
  if (key.length < 4) return null;
  await ensureHfEvidenceCachesLoaded();
  const cached = hfSearchCache.get(key);
  if (cached !== undefined) {
    return cached;
  }
  try {
    const url = `${HF_SEARCH_API_URL}?search=${encodeURIComponent(cleanQuery)}&limit=4&sort=downloads&direction=-1`;
    const raw = await fetchTextWithTimeout(url, 'ScienceAICharts/1.0', 'application/json', HF_TIMEOUT_MS);
    if (!raw) {
      hfSearchCache.set(key, null);
      return null;
    }
    const list = JSON.parse(raw) as Array<{ id?: string; private?: boolean; downloads?: number }>;
    const match = (list || []).find((entry) => {
      if (!entry?.id || entry.private || !entry.id.includes('/')) return false;
      const tail = entry.id.split('/').pop() || entry.id;
      const normTail = normalizeForKey(tail);
      return (
        (normTail === key || (normTail.startsWith(key) && normTail.length <= key.length + 10)) &&
        (entry.downloads ?? 0) >= minDownloads
      );
    });
    const hit = match?.id ? { repoId: match.id, downloads: match.downloads ?? 0 } : null;
    hfSearchCache.set(key, hit);
    if (hit) {
      registerDiscoveredHfRepo([cleanQuery], hit.repoId, hit.downloads);
    }
    return hit;
  } catch {
    return null;
  }
}

export function extractHfReadmeExcerpt(markdown: string, topicRegex?: RegExp): string {
  if (!markdown) return '';
  const cleaned = markdown
    .replace(/^---[\s\S]*?---\s*/m, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_|`]+/g, ' ');
  const chunks = cleaned
    .split(/\n{2,}|(?<=[.!?])\s+(?=[A-Z0-9])/)
    .map((c) => c.replace(/\s+/g, ' ').trim())
    .filter((c) => c.length >= 35 && c.length <= 400);

  const rx =
    topicRegex ||
    /\b(moe|mixture[\s-]+of[\s-]+experts|dense|active\s+param|total\s+param|loop(?:ed)?|recurrent|diffusion|block[-\s]?diffus|semi[-\s]?ar|mla|latent\s+attention|sliding[\s-]+window|sparse\s+attention|linear\s+attention|mamba|ssm|deltanet|gated\s+delta|hybrid|architecture|backbone|routed\s+expert|transformer|license|open[\s-]?weights|apache|mit)\b/i;

  const hits: string[] = [];
  for (const chunk of chunks) {
    if (rx.test(chunk)) {
      hits.push(chunk);
      if (hits.join(' | ').length >= 780) break;
    }
  }
  const result = hits.length > 0 ? hits.join(' | ') : chunks.slice(0, 2).join(' | ');
  return result.slice(0, 820);
}

export async function fetchHfReadmeExcerptCached(
  hfId: string,
  topicRegex?: RegExp
): Promise<string> {
  await hfReadmeCache.ensureLoaded();
  const cached = hfReadmeCache.get(hfId);
  if (cached !== undefined) {
    return cached;
  }
  try {
    const url = `https://huggingface.co/${encodeURI(hfId)}/raw/main/README.md`;
    const raw = await fetchTextWithTimeout(url, 'ScienceAICharts/1.0', 'text/plain', HF_TIMEOUT_MS);
    const excerpt = raw ? extractHfReadmeExcerpt(raw.slice(0, 28_000), topicRegex) : '';
    hfReadmeCache.set(hfId, excerpt);
    return excerpt;
  } catch {
    hfReadmeCache.set(hfId, '');
    return '';
  }
}
