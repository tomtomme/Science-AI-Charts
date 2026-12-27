import { applyKnownModelAliases } from './modelAliases.ts';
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

export interface SharedOpenRouterEntry {
  id: string;
  name: string;
  description: string;
  createdDate: string;
  huggingFaceId: string;
  providerPrefix: string;
}

export interface SharedExternalCatalog {
  fetchedAt: number;
  modelsDevByKey: Map<string, SharedModelsDevEntry>;
  modelsDevOpenByKey: Map<string, boolean>;
  openRouterByKey: Map<string, SharedOpenRouterEntry>;
  openRouterById: Map<string, SharedOpenRouterEntry>;
  hfIdByKey: Map<string, string>;
  orDescriptionByKey: Map<string, string>;
}

const OFFICIAL_PROVIDERS = new Set([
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
  'stepfun',
  'amazon-bedrock',
  'cohere',
  'meta',
  'upstage',
  'nvidia',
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

const hfSearchCache = new Map<
  string,
  { fetchedAt: number; hit: { repoId: string; downloads: number } | null }
>();
const hfReadmeCache = new Map<string, { fetchedAt: number; excerpt: string }>();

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
 * Groups rows strictly by creator (`companyName`), keeping same-family sibling variants adjacent,
 * and splits into batches of at most `maxBatchSize` (default 7).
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

  const batches: T[][] = [];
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

    let currentBatch: T[] = [];
    for (const fam of families) {
      if (fam.length > maxBatchSize) {
        if (currentBatch.length > 0) {
          batches.push(currentBatch);
          currentBatch = [];
        }
        for (let i = 0; i < fam.length; i += maxBatchSize) {
          batches.push(fam.slice(i, i + maxBatchSize));
        }
        continue;
      }
      if (currentBatch.length + fam.length > maxBatchSize && currentBatch.length > 0) {
        batches.push(currentBatch);
        currentBatch = [];
      }
      currentBatch.push(...fam);
    }
    if (currentBatch.length > 0) {
      batches.push(currentBatch);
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

function parseIsoDatePrefix(raw: string): string {
  const m = (raw || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}` : '';
}

export async function getSharedExternalCatalogs(): Promise<SharedExternalCatalog> {
  if (sharedCatalogCache && Date.now() - sharedCatalogCache.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return sharedCatalogCache;
  }
  if (sharedCatalogPromise) return sharedCatalogPromise;

  sharedCatalogPromise = (async () => {
    const modelsDevByKey = new Map<string, SharedModelsDevEntry>();
    const modelsDevOpenByKey = new Map<string, boolean>();
    const openRouterByKey = new Map<string, SharedOpenRouterEntry>();
    const openRouterById = new Map<string, SharedOpenRouterEntry>();
    const hfIdByKey = new Map<string, string>();
    const orDescriptionByKey = new Map<string, string>();

    const [mdData, orData] = await Promise.all([
      getRawModelsDevJson<
        Record<
          string,
          {
            models?: Record<
              string,
              { id?: string; name?: string; release_date?: string; open_weights?: boolean }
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
        }>;
      }>(CATALOG_CACHE_TTL_MS, 14_000),
    ]);

    if (mdData && typeof mdData === 'object') {
      try {
        for (const [provider, provObj] of Object.entries(mdData)) {
          if (!provObj?.models || typeof provObj.models !== 'object') continue;
          const isOfficial = OFFICIAL_PROVIDERS.has(provider.toLowerCase());
          for (const [modelKey, model] of Object.entries(provObj.models)) {
            const id = String(model?.id || modelKey || '').trim();
            const name = String(model?.name || id).trim();
            const entry: SharedModelsDevEntry = {
              provider: provider.trim(),
              id,
              name,
              releaseDate: parseIsoDatePrefix(String(model?.release_date || '')),
              openWeights:
                typeof model?.open_weights === 'boolean' ? model.open_weights : undefined,
            };
            for (const k of buildLookupKeys([name, cleanCatalogIdTail(id), cleanCatalogIdTail(modelKey)])) {
              const prev = modelsDevByKey.get(k);
              if (
                !prev ||
                (isOfficial && !prev.releaseDate && entry.releaseDate) ||
                (!prev.releaseDate && entry.releaseDate)
              ) {
                modelsDevByKey.set(k, entry);
              }
              if (typeof entry.openWeights === 'boolean' && !modelsDevOpenByKey.has(k)) {
                modelsDevOpenByKey.set(k, entry.openWeights);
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
          for (const k of buildLookupKeys([
            cleanName,
            cleanCatalogIdTail(id),
            hfId ? cleanCatalogIdTail(hfId) : undefined,
          ])) {
            if (!openRouterByKey.has(k)) openRouterByKey.set(k, entry);
            if (hfId && hfId.includes('/') && !hfIdByKey.has(k)) hfIdByKey.set(k, hfId);
            if (description && description.length >= 25 && !orDescriptionByKey.has(k)) {
              orDescriptionByKey.set(k, description);
            }
          }
        }
      } catch {
        // Non-fatal
      }
    }

    const next: SharedExternalCatalog = {
      fetchedAt: Date.now(),
      modelsDevByKey,
      modelsDevOpenByKey,
      openRouterByKey,
      openRouterById,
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
  const cached = hfSearchCache.get(key);
  if (cached && Date.now() - cached.fetchedAt < HF_CACHE_TTL_MS) {
    return cached.hit;
  }
  try {
    const url = `${HF_SEARCH_API_URL}?search=${encodeURIComponent(cleanQuery)}&limit=4&sort=downloads&direction=-1`;
    const raw = await fetchTextWithTimeout(url, 'ScienceAICharts/1.0', 'application/json', HF_TIMEOUT_MS);
    if (!raw) {
      hfSearchCache.set(key, { fetchedAt: Date.now(), hit: null });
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
    hfSearchCache.set(key, { fetchedAt: Date.now(), hit });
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
  const cached = hfReadmeCache.get(hfId);
  if (cached && Date.now() - cached.fetchedAt < HF_CACHE_TTL_MS) {
    return cached.excerpt;
  }
  try {
    const url = `https://huggingface.co/${encodeURI(hfId)}/raw/main/README.md`;
    const raw = await fetchTextWithTimeout(url, 'ScienceAICharts/1.0', 'text/plain', HF_TIMEOUT_MS);
    const excerpt = raw ? extractHfReadmeExcerpt(raw.slice(0, 28_000), topicRegex) : '';
    hfReadmeCache.set(hfId, { fetchedAt: Date.now(), excerpt });
    return excerpt;
  } catch {
    hfReadmeCache.set(hfId, { fetchedAt: Date.now(), excerpt: '' });
    return '';
  }
}
