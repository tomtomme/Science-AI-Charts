import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import type {
  ReasoningResolveHit,
  ReasoningResolveResponse,
  ReasoningResolveRowInput,
  ReasoningResolveSource,
} from '../src/types/aaMonitor.ts';
import {
  fetchLiveAaLeaderboard,
  getAaMonitorStatus,
  selectHighestReasoningVariantPerRelease,
} from './aaMonitor.ts';
import { getGdpxMonitorStatus } from './gdpxMonitor.ts';
import { applyKnownModelAliases } from './utils/modelAliases.ts';
import { fetchTextWithTimeout } from './utils/monitorBase.ts';

const MODELS_DEV_URL = 'https://models.dev/api.json';
const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
const LITELLM_MODELS_URL =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

const CATALOG_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const AA_PAGE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const AA_PAGE_CACHE_PATH = path.join(os.tmpdir(), 'science-iq-aa-reasoning-pages-v1.json');

// OpenAI released o1-preview on 2024-09-12 (first reasoning LLM).
// Any model released strictly before this date is objectively non-reasoning.
const FIRST_REASONING_ERA_ISO = '2024-09-12';

const OFFICIAL_PROVIDER_HINTS = new Set([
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
  'agnes',
]);

interface ModelsDevVote {
  yesWeight: number;
  noWeight: number;
  yesCount: number;
  noCount: number;
  sampleId: string;
}

interface CatalogCacheState {
  fetchedAt: number;
  modelsDevByKey: Map<string, ModelsDevVote>;
  openRouterByKey: Map<string, { yes: number; no: number; sampleId: string }>;
  liteLlmByKey: Map<string, { yes: number; no: number; sampleId: string }>;
}

let catalogCache: CatalogCacheState | null = null;
let catalogFetchPromise: Promise<CatalogCacheState> | null = null;

interface AaPageReasoningCacheEntry {
  isReasoning: boolean | null;
  fetchedAt: number;
}
let aaPageCacheMem: Record<string, AaPageReasoningCacheEntry> | null = null;

function stripEmojiAndFlags(raw: string): string {
  return (raw || '').replace(/[\u{1F1E6}-\u{1F1FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ');
}

function normalizeForKey(raw: string): string {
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

/**
 * Generates strict, safe lookup keys for a model name.
 * Never strips version numbers or variant tokens (mini, flash, pro, max, air, lite, etc.),
 * so distinct sibling models never collide.
 */
function buildLookupKeys(names: Array<string | undefined>): string[] {
  const keys = new Set<string>();
  for (const raw of names) {
    if (!raw || !raw.trim()) continue;
    const cleaned = stripEmojiAndFlags(raw).trim();
    const base = normalizeForKey(cleaned);
    if (base.length >= 2) keys.add(base);

    // Strip standalone trailing "preview" / "prev" / "beta" / "alpha" suffix
    const withoutPreview = cleaned.replace(/\b(?:preview|prev)\b/gi, ' ').trim();
    const kNoPrev = normalizeForKey(withoutPreview);
    if (kNoPrev.length >= 3) keys.add(kNoPrev);

    // Strip context window length suffixes (e.g. "MiniMax M1 40k" -> "minimaxm1")
    const withoutCtx = withoutPreview.replace(/\b\d+k\b/gi, ' ').trim();
    const kNoCtx = normalizeForKey(withoutCtx);
    if (kNoCtx.length >= 4) keys.add(kNoCtx);

    // Specific Claude 3.5 Sonnet (Oct '24) -> claude35sonnetv2 / claude35sonnet20241022
    if (/claude\s*3\.5\s*sonnet/i.test(cleaned) && /oct\s*'?24|2024-?10/i.test(cleaned)) {
      keys.add('claude35sonnetv2');
      keys.add('claude35sonnet20241022');
    }
    if (/claude\s*3\.5\s*sonnet/i.test(cleaned) && /jun(?:e)?\s*'?24|2024-?06/i.test(cleaned)) {
      keys.add('claude35sonnet20240620');
    }
  }
  return Array.from(keys);
}

function cleanCatalogIdTail(id: string): string {
  const tail = (id || '').split('/').pop() || id;
  return tail
    .replace(/:0$/i, '')
    .replace(/-v\d+$/i, '')
    .replace(/^(?:us|eu|global|apac)\./i, '')
    .replace(/^(?:amazon|anthropic|deepseek|minimax|mistral|meta|cohere)\./i, '');
}

function addModelsDevKey(
  map: Map<string, ModelsDevVote>,
  key: string,
  prov: string,
  sampleId: string,
  reasoning: boolean
) {
  if (key.length < 2) return;
  const weight = OFFICIAL_PROVIDER_HINTS.has(prov.toLowerCase()) ? 3 : 1;
  const cur = map.get(key) ?? {
    yesWeight: 0,
    noWeight: 0,
    yesCount: 0,
    noCount: 0,
    sampleId,
  };
  if (reasoning) {
    cur.yesWeight += weight;
    cur.yesCount += 1;
  } else {
    cur.noWeight += weight;
    cur.noCount += 1;
  }
  if (weight > 1) {
    cur.sampleId = sampleId;
  }
  map.set(key, cur);
}

async function loadExternalCatalogs(): Promise<CatalogCacheState> {
  if (catalogCache && Date.now() - catalogCache.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return catalogCache;
  }
  if (catalogFetchPromise) return catalogFetchPromise;

  catalogFetchPromise = (async () => {
    const ua = 'Science-AI-Charts-ReasoningResolver/1.0';
    const [mdRaw, orRaw, llRaw] = await Promise.all([
      fetchTextWithTimeout(MODELS_DEV_URL, ua, 'application/json,*/*', 18_000)
        .then((t) => JSON.parse(t))
        .catch(() => null),
      fetchTextWithTimeout(OPENROUTER_MODELS_URL, ua, 'application/json,*/*', 15_000)
        .then((t) => JSON.parse(t))
        .catch(() => null),
      fetchTextWithTimeout(LITELLM_MODELS_URL, ua, 'application/json,*/*', 18_000)
        .then((t) => JSON.parse(t))
        .catch(() => null),
    ]);

    const modelsDevByKey = new Map<string, ModelsDevVote>();
    if (mdRaw && typeof mdRaw === 'object') {
      for (const [prov, obj] of Object.entries(mdRaw as Record<string, { models?: Record<string, { name?: string; reasoning?: unknown }> }>)) {
        const provModels = obj?.models;
        if (!provModels || typeof provModels !== 'object') continue;
        for (const [id, m] of Object.entries(provModels)) {
          if (typeof m?.reasoning !== 'boolean') continue;
          const sampleId = `${prov}/${id}`;
          const rawName = String(m.name || '').replace(/^[^:]{2,32}:\s*/, '');
          const idTail = cleanCatalogIdTail(id);
          const idTailNoDate = idTail.replace(/-20\d{2}-?\d{2}-?\d{2}$/, '');
          const keys = new Set([
            normalizeForKey(rawName),
            normalizeForKey(idTail),
            normalizeForKey(idTailNoDate),
          ]);
          for (const k of keys) {
            addModelsDevKey(modelsDevByKey, k, prov, sampleId, m.reasoning);
          }
        }
      }
    }

    const openRouterByKey = new Map<string, { yes: number; no: number; sampleId: string }>();
    const orList = Array.isArray((orRaw as { data?: unknown[] } | null)?.data)
      ? ((orRaw as { data: Array<{ id?: string; name?: string; supported_parameters?: string[] }> })
          .data)
      : [];
    for (const o of orList) {
      const id = String(o.id || '').trim();
      if (!id) continue;
      const reasoning =
        Array.isArray(o.supported_parameters) && o.supported_parameters.includes('reasoning');
      const rawName = String(o.name || '').replace(/^[^:]{2,32}:\s*/, '');
      const idTail = cleanCatalogIdTail(id);
      const keys = new Set([normalizeForKey(rawName), normalizeForKey(idTail)]);
      for (const k of keys) {
        if (k.length < 2) continue;
        const cur = openRouterByKey.get(k) ?? { yes: 0, no: 0, sampleId: id };
        if (reasoning) cur.yes += 1;
        else cur.no += 1;
        openRouterByKey.set(k, cur);
      }
    }

    const liteLlmByKey = new Map<string, { yes: number; no: number; sampleId: string }>();
    if (llRaw && typeof llRaw === 'object') {
      for (const [entryKey, val] of Object.entries(
        llRaw as Record<string, { supports_reasoning?: unknown }>
      )) {
        if (typeof val?.supports_reasoning !== 'boolean') continue;
        const idTail = cleanCatalogIdTail(entryKey);
        const k = normalizeForKey(idTail);
        if (k.length < 2) continue;
        const cur = liteLlmByKey.get(k) ?? { yes: 0, no: 0, sampleId: entryKey };
        if (val.supports_reasoning) cur.yes += 1;
        else cur.no += 1;
        liteLlmByKey.set(k, cur);
      }
    }

    const next: CatalogCacheState = {
      fetchedAt: Date.now(),
      modelsDevByKey,
      openRouterByKey,
      liteLlmByKey,
    };
    catalogCache = next;
    catalogFetchPromise = null;
    return next;
  })().catch((err) => {
    catalogFetchPromise = null;
    throw err;
  });

  return catalogFetchPromise;
}

async function loadAaPageCache(): Promise<Record<string, AaPageReasoningCacheEntry>> {
  if (aaPageCacheMem) return aaPageCacheMem;
  try {
    const raw = await fs.readFile(AA_PAGE_CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    aaPageCacheMem = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    aaPageCacheMem = {};
  }
  return aaPageCacheMem!;
}

async function saveAaPageCache(cache: Record<string, AaPageReasoningCacheEntry>): Promise<void> {
  try {
    await fs.writeFile(AA_PAGE_CACHE_PATH, JSON.stringify(cache), 'utf8');
  } catch {
    // non-fatal disk cache write
  }
}

function toAaSlugCandidates(names: Array<string | undefined>): string[] {
  const slugs = new Set<string>();
  const slugify = (s: string) =>
    stripEmojiAndFlags(s)
      .toLowerCase()
      .replace(/['’]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');

  for (const raw of names) {
    if (!raw || !raw.trim()) continue;
    const s1 = slugify(raw);
    if (s1.length >= 3) slugs.add(s1);
    const noParens = raw.replace(/\([^)]*\)/g, ' ').trim();
    const s2 = slugify(noParens);
    if (s2.length >= 3) slugs.add(s2);
    // e.g. "Grok 2 (Dec '24)" -> grok-2-dec-24, grok-2-1212
    if (/grok\s*2/i.test(raw) && /dec/i.test(raw)) {
      slugs.add('grok-2-1212');
    }
  }
  return Array.from(slugs).slice(0, 3);
}

async function fetchAaModelPageReasoning(
  slug: string,
  cache: Record<string, AaPageReasoningCacheEntry>
): Promise<boolean | null> {
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  const cached = cache[slug];
  if (cached && Date.now() - cached.fetchedAt < AA_PAGE_CACHE_TTL_MS) {
    return cached.isReasoning;
  }
  try {
    const url = `https://artificialanalysis.ai/models/${slug}`;
    const html = await fetchTextWithTimeout(
      url,
      'Mozilla/5.0 (compatible; Science-AI-Charts-ReasoningResolver/1.0)',
      'text/html,application/xhtml+xml,*/*',
      10_000
    );
    const unescaped = html.replace(/\\"/g, '"');
    const match = unescaped.match(/"isReasoning":(true|false)/);
    const result = match ? match[1] === 'true' : null;
    cache[slug] = { isReasoning: result, fetchedAt: Date.now() };
    return result;
  } catch {
    cache[slug] = { isReasoning: null, fetchedAt: Date.now() };
    return null;
  }
}

const SOURCE_LABELS: Record<ReasoningResolveSource, { de: string; en: string }> = {
  aa_leaderboard: { de: 'AA Leaderboard', en: 'AA Leaderboard' },
  aa_page: { de: 'AA Modellseite', en: 'AA Model Page' },
  models_dev: { de: 'models.dev', en: 'models.dev' },
  openrouter: { de: 'OpenRouter', en: 'OpenRouter' },
  litellm: { de: 'LiteLLM', en: 'LiteLLM' },
  gdpx: { de: 'GDPx', en: 'GDPx' },
  pre_o1_era: { de: 'Vor o1-Ära (< 09/2024)', en: 'Pre-o1 era (< 09/2024)' },
};

export async function resolveReasoningForRows(
  rows: ReasoningResolveRowInput[]
): Promise<ReasoningResolveResponse> {
  if (!Array.isArray(rows) || rows.length === 0) {
    return { resolved: [], unresolved: [], sourceCounts: {} };
  }

  const [catalogs, aaStatus, gdpxStatus, aaPageCache] = await Promise.all([
    loadExternalCatalogs(),
    getAaMonitorStatus().catch(() => null),
    getGdpxMonitorStatus().catch(() => null),
    loadAaPageCache(),
  ]);

  let aaModels = aaStatus?.report?.models ?? [];
  if (aaModels.length === 0) {
    try {
      const liveAa = await fetchLiveAaLeaderboard([]);
      aaModels = liveAa.models;
    } catch {
      aaModels = [];
    }
  }
  const { topVariants: dedupedAaModels } = selectHighestReasoningVariantPerRelease(aaModels);

  // Build AA lookup index (by exact normalized name & releaseName)
  const aaByKey = new Map<string, { isReasoning: boolean; name: string }>();
  for (const m of dedupedAaModels) {
    for (const k of buildLookupKeys([m.name, m.releaseName, m.shortName])) {
      if (!aaByKey.has(k)) {
        aaByKey.set(k, { isReasoning: Boolean(m.isReasoning), name: m.name });
      }
    }
  }

  // Build GDPx lookup index
  const gdpxByKey = new Map<string, { isReasoning: boolean; evidence: string }>();
  for (const g of gdpxStatus?.report?.models ?? []) {
    const rLow = String(g.reasoning || '').trim().toLowerCase();
    let parsed: boolean | null = null;
    if (/^(high|xhigh|max|medium|med|low|reasoning|yes|true|adaptive|thinking)$/.test(rLow)) {
      parsed = true;
    } else if (/^(none|no|off|false|non[-\s]?reasoning)$/.test(rLow)) {
      parsed = false;
    }
    if (parsed === null) continue;
    for (const k of buildLookupKeys([g.name])) {
      if (!gdpxByKey.has(k)) {
        gdpxByKey.set(k, { isReasoning: parsed, evidence: `${g.name} (${g.reasoning})` });
      }
    }
  }

  const resolved: ReasoningResolveHit[] = [];
  const pendingForAaPage: ReasoningResolveRowInput[] = [];
  const sourceCounts: Record<string, number> = {};

  const recordHit = (
    row: ReasoningResolveRowInput,
    isReasoning: boolean,
    source: ReasoningResolveSource,
    evidence: string
  ) => {
    sourceCounts[source] = (sourceCounts[source] || 0) + 1;
    resolved.push({
      sheetRowNumber: row.sheetRowNumber,
      displayName: row.displayName,
      isReasoning,
      source,
      sourceLabelDe: SOURCE_LABELS[source].de,
      sourceLabelEn: SOURCE_LABELS[source].en,
      evidence,
    });
  };

  for (const row of rows) {
    const names = [row.aaModelName, row.displayName, row.name];
    const keys = buildLookupKeys(names);

    // 1. AA Leaderboard / Archive
    let matched = false;
    for (const k of keys) {
      const hit = aaByKey.get(k);
      if (hit) {
        recordHit(row, hit.isReasoning, 'aa_leaderboard', hit.name);
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // 2. models.dev catalog (10k+ models, explicit reasoning boolean)
    for (const k of keys) {
      const vote = catalogs.modelsDevByKey.get(k);
      if (vote && vote.yesWeight + vote.noWeight > 0) {
        const isR = vote.yesWeight >= vote.noWeight;
        recordHit(
          row,
          isR,
          'models_dev',
          `${vote.sampleId} (${vote.yesCount}Y/${vote.noCount}N)`
        );
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // 3. OpenRouter live catalog
    for (const k of keys) {
      const hit = catalogs.openRouterByKey.get(k);
      if (hit && hit.yes + hit.no > 0) {
        recordHit(row, hit.yes >= hit.no, 'openrouter', hit.sampleId);
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // 4. GDPx reasoning flag
    for (const k of keys) {
      const hit = gdpxByKey.get(k);
      if (hit) {
        recordHit(row, hit.isReasoning, 'gdpx', hit.evidence);
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // 5. LiteLLM explicit supports_reasoning boolean
    for (const k of keys) {
      const hit = catalogs.liteLlmByKey.get(k);
      if (hit && hit.yes + hit.no > 0) {
        recordHit(row, hit.yes >= hit.no, 'litellm', hit.sampleId);
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // 6. Pre-o1 historical era (< 2024-09-12) -> objectively non-reasoning
    const rel = String(row.releaseDate || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(rel) && rel < FIRST_REASONING_ERA_ISO) {
      recordHit(row, false, 'pre_o1_era', `Release ${rel} < ${FIRST_REASONING_ERA_ISO}`);
      continue;
    }

    // 7. Queue remaining post-2024-09-12 rows for AA direct model page lookup
    pendingForAaPage.push(row);
  }

  // Concurrency-capped AA direct model page lookup (max 15 rows, 4 concurrent)
  const unresolved: Array<{ sheetRowNumber: number; displayName: string }> = [];
  let aaCacheDirty = false;
  const toFetch = pendingForAaPage.slice(0, 15);
  const overflow = pendingForAaPage.slice(15);

  let idx = 0;
  const workers = Array.from({ length: Math.min(4, toFetch.length) }, async () => {
    while (idx < toFetch.length) {
      const row = toFetch[idx++];
      const slugs = toAaSlugCandidates([row.aaModelName, row.displayName, row.name]);
      let found: { isReasoning: boolean; slug: string } | null = null;
      for (const slug of slugs) {
        const hadCached = Boolean(aaPageCache[slug]);
        const res = await fetchAaModelPageReasoning(slug, aaPageCache);
        if (!hadCached) aaCacheDirty = true;
        if (typeof res === 'boolean') {
          found = { isReasoning: res, slug };
          break;
        }
      }
      if (found) {
        recordHit(row, found.isReasoning, 'aa_page', `artificialanalysis.ai/models/${found.slug}`);
      } else {
        unresolved.push({ sheetRowNumber: row.sheetRowNumber, displayName: row.displayName });
      }
    }
  });
  await Promise.all(workers);

  for (const row of overflow) {
    unresolved.push({ sheetRowNumber: row.sheetRowNumber, displayName: row.displayName });
  }

  if (aaCacheDirty) {
    await saveAaPageCache(aaPageCache);
  }

  resolved.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  unresolved.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);

  return { resolved, unresolved, sourceCounts };
}
