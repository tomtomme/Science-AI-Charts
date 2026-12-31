import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomic } from './utils/atomicFileWrite.ts';
import type {
  AaLeaderboardModel,
  ReasoningLevel,
  ReasoningResolveHit,
  ReasoningResolveResponse,
  ReasoningResolveRowInput,
  ReasoningResolveSource,
} from '../src/types/aaMonitor.ts';
import {
  extractReasoningLevelFromParentheses,
  fetchLiveAaLeaderboard,
  getAaMonitorStatus,
  parseEffortTierToken,
  resolveCanonicalReasoningLevel,
  selectHighestReasoningVariantPerRelease,
} from './aaMonitor.ts';
import { getGdpxMonitorStatus } from './gdpxMonitor.ts';
import { applyKnownModelAliases } from './utils/modelAliases.ts';
import { fetchTextWithTimeout } from './utils/monitorBase.ts';
import {
  cleanCatalogIdTail,
  getSharedExternalCatalogs,
  type ModelsDevReasoningVote,
  normalizeForKey,
  type OpenRouterReasoningVote,
  stripEmojiAndFlags,
} from './utils/modelEvidence.ts';

const LITELLM_MODELS_URL =
  'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json';

const CATALOG_CACHE_TTL_MS = 12 * 60 * 60 * 1000; // 12 hours
const AA_PAGE_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
const AA_PAGE_CACHE_PATH = path.join(os.tmpdir(), 'science-iq-aa-reasoning-pages-v2.json');

// OpenAI released o1-preview on 2024-09-12 (first reasoning LLM).
// Any model released strictly before this date is objectively non-reasoning.
const FIRST_REASONING_ERA_ISO = '2024-09-12';

interface CatalogCacheState {
  fetchedAt: number;
  modelsDevByKey: Map<string, ModelsDevReasoningVote>;
  openRouterByKey: Map<string, OpenRouterReasoningVote>;
  liteLlmByKey: Map<string, { yes: number; no: number; sampleId: string }>;
}

let catalogCache: CatalogCacheState | null = null;
let catalogFetchPromise: Promise<CatalogCacheState> | null = null;

interface AaPageReasoningCacheEntry {
  isReasoning: boolean | null;
  reasoningLevel: ReasoningLevel | null;
  fetchedAt: number;
}
let aaPageCacheMem: Record<string, AaPageReasoningCacheEntry> | null = null;

function normalizeCompactFullWithParens(raw: string): string {
  let s = stripEmojiAndFlags(raw).toLowerCase().trim();
  s = s.replace(/\bchatgpt[-\s]*/g, 'gpt ');
  s = s.replace(/\bdeepseek\s+v(?=\d)/g, 'deepseek ');
  s = s.replace(/\bqwen(?=\d)/g, 'qwen ');
  s = applyKnownModelAliases(s);
  s = s.replace(/\bminimax[-\s]*/g, 'minimax ');
  s = s.replace(/\bprev\b/g, 'preview');
  s = s.replace(/\bmed\b/g, 'medium');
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

    // Strip standalone trailing "preview" / "prev" suffix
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

async function loadExternalCatalogs(): Promise<CatalogCacheState> {
  if (catalogCache && Date.now() - catalogCache.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return catalogCache;
  }
  if (catalogFetchPromise) return catalogFetchPromise;

  catalogFetchPromise = (async () => {
    const ua = 'Science-AI-Charts-ReasoningResolver/1.0';
    const [sharedCatalog, llRaw] = await Promise.all([
      getSharedExternalCatalogs(),
      fetchTextWithTimeout(LITELLM_MODELS_URL, ua, 'application/json,*/*', 18_000)
        .then((t) => JSON.parse(t))
        .catch(() => null),
    ]);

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
      modelsDevByKey: sharedCatalog.modelsDevReasoningVotesByKey,
      openRouterByKey: sharedCatalog.openRouterReasoningByKey,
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
    await writeFileAtomic(AA_PAGE_CACHE_PATH, JSON.stringify(cache));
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
    if (/grok\s*2/i.test(raw) && /dec/i.test(raw)) {
      slugs.add('grok-2-1212');
    }
  }
  return Array.from(slugs).slice(0, 3);
}

async function fetchAaModelPageReasoning(
  slug: string,
  cache: Record<string, AaPageReasoningCacheEntry>
): Promise<{ isReasoning: boolean; reasoningLevel: ReasoningLevel } | null> {
  if (!/^[a-z0-9-]+$/.test(slug)) return null;
  const cached = cache[slug];
  if (cached && Date.now() - cached.fetchedAt < AA_PAGE_CACHE_TTL_MS) {
    if (typeof cached.isReasoning === 'boolean' && cached.reasoningLevel) {
      return { isReasoning: cached.isReasoning, reasoningLevel: cached.reasoningLevel };
    }
    return null;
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
    if (!match) {
      cache[slug] = { isReasoning: null, reasoningLevel: null, fetchedAt: Date.now() };
      return null;
    }
    const isReasoning = match[1] === 'true';
    let effortSlug: string | null = null;
    const effortMatch = unescaped.match(/"effort":\{"slug":"([a-z0-9_-]+)"/i);
    if (effortMatch) {
      effortSlug = effortMatch[1];
    }
    const reasoningLevel = resolveCanonicalReasoningLevel({
      isReasoning,
      effort: effortSlug ? { slug: effortSlug } : null,
    });
    cache[slug] = { isReasoning, reasoningLevel, fetchedAt: Date.now() };
    return { isReasoning, reasoningLevel };
  } catch {
    cache[slug] = { isReasoning: null, reasoningLevel: null, fetchedAt: Date.now() };
    return null;
  }
}

function parseGdpxReasoningLevel(raw: string): ReasoningLevel | null {
  const s = (raw || '').trim().toLowerCase();
  if (!s) return null;
  const tier = parseEffortTierToken(s);
  if (tier === 'max') return 'Max';
  if (tier === 'xhigh') return 'Xhigh';
  if (tier === 'high') return 'High';
  if (tier === 'medium') return 'Medium';
  if (tier === 'low') return 'Low';
  if (tier === 'minimal') return 'Minimal';
  if (tier === 'nonreasoning') return 'None';
  if (tier === 'reasoning') return 'Reasoning';
  if (/^(yes|true|ja)$/.test(s)) return 'Reasoning';
  if (/^(no|false|nein)$/.test(s)) return 'None';
  return null;
}

function parseExistingSheetReasoningFallback(raw: string | undefined): ReasoningLevel | null {
  const s = String(raw || '').trim().toLowerCase();
  if (!s) return null;
  if (s === 'none' || s === 'no' || s === 'nein' || s === 'false' || s === '0' || s === 'non-reasoning') {
    return 'None';
  }
  if (s === 'minimal' || s === 'min') return 'Minimal';
  if (s === 'low') return 'Low';
  if (s === 'medium' || s === 'med') return 'Medium';
  if (s === 'high') return 'High';
  if (s === 'xhigh' || s === 'extra high' || s === 'extra-high') return 'Xhigh';
  if (s === 'max' || s === 'maximum') return 'Max';
  if (s === 'reasoning' || s === 'yes' || s === 'ja' || s === 'true' || s === '1') {
    return 'Reasoning';
  }
  return null;
}

function getAaModelLevel(m: AaLeaderboardModel): ReasoningLevel {
  return (
    m.reasoningLevel ??
    resolveCanonicalReasoningLevel({
      isReasoning: m.isReasoning,
      suffix: m.suffix,
      name: m.name,
    })
  );
}

function isLowEffortOrNonReasoning(level: ReasoningLevel): boolean {
  return level === 'None' || level === 'Minimal' || level === 'Low' || level === 'Medium';
}

function tokenizeModelName(raw: string): string[] {
  return stripEmojiAndFlags(raw)
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0 && !['the', 'preview', 'reasoning', 'non'].includes(t));
}

function tokenJaccard(a: string, b: string): number {
  const sa = new Set(tokenizeModelName(a));
  const sb = new Set(tokenizeModelName(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) {
    if (sb.has(t)) inter += 1;
  }
  return inter / (sa.size + sb.size - inter);
}

const SOURCE_LABELS: Record<ReasoningResolveSource, { de: string; en: string }> = {
  aa_leaderboard: { de: 'AA Leaderboard', en: 'AA Leaderboard' },
  sheet_aa_tag: { de: 'AA-Spalte (Level-Tag)', en: 'AA Column (Level Tag)' },
  aa_page: { de: 'AA Modellseite', en: 'AA Model Page' },
  gdpx: { de: 'GDPx', en: 'GDPx' },
  models_dev: { de: 'models.dev', en: 'models.dev' },
  openrouter: { de: 'OpenRouter', en: 'OpenRouter' },
  litellm: { de: 'LiteLLM', en: 'LiteLLM' },
  pre_o1_era: { de: 'Vor o1-Ära (< 09/2024)', en: 'Pre-o1 era (< 09/2024)' },
  sheet_fallback: { de: 'Sheet-Bestandswert', en: 'Sheet Existing Value' },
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
  const { topVariants, topVariantBySlug, variantsBySlug } =
    selectHighestReasoningVariantPerRelease(aaModels);

  // Exact variant lookups across ALL live AA variants (including Medium / Low / Non-reasoning)
  const aaByExactLower = new Map<string, AaLeaderboardModel>();
  const aaByCompactFull = new Map<string, AaLeaderboardModel>();
  for (const m of aaModels) {
    const exactLow = m.name.trim().toLowerCase();
    if (exactLow && !aaByExactLower.has(exactLow)) {
      aaByExactLower.set(exactLow, m);
    }
    const cf = normalizeCompactFullWithParens(m.name);
    if (cf.length >= 3 && !aaByCompactFull.has(cf)) {
      aaByCompactFull.set(cf, m);
    }
  }

  // Base/release lookup maps -> releaseSlug (so we can pick either the row's explicit tier or topVariant)
  const releaseSlugByKey = new Map<string, string>();
  for (const m of topVariants) {
    for (const k of buildLookupKeys([m.name, m.releaseName, m.shortName])) {
      if (!releaseSlugByKey.has(k)) {
        releaseSlugByKey.set(k, m.releaseSlug);
      }
    }
  }

  // Build GDPx lookup index (preserves granular effort level like high, xhigh, max, medium, low, none)
  const gdpxByKey = new Map<string, { level: ReasoningLevel; evidence: string }>();
  for (const g of gdpxStatus?.report?.models ?? []) {
    const parsed = parseGdpxReasoningLevel(String(g.reasoning || ''));
    if (!parsed) continue;
    for (const k of buildLookupKeys([g.name])) {
      if (!gdpxByKey.has(k)) {
        gdpxByKey.set(k, { level: parsed, evidence: `${g.name} (${g.reasoning})` });
      }
    }
  }

  // Count duplicate AA model names currently assigned in the Sheet
  const sheetAaUsageCounts = new Map<string, number>();
  for (const row of rows) {
    const cur = (row.aaModelName || '').trim().toLowerCase();
    if (cur) sheetAaUsageCounts.set(cur, (sheetAaUsageCounts.get(cur) || 0) + 1);
  }

  type AaNameSuggestion = {
    suggested: string;
    needsUpdate: boolean;
    matchType: 'exact' | 'normalized' | 'fuzzy';
    similarity?: number;
  };

  const findFuzzyAaSuggestion = (
    row: ReasoningResolveRowInput,
    explicitRowLevel: ReasoningLevel | null
  ): AaNameSuggestion | undefined => {
    const currentAa = (row.aaModelName || '').trim();
    const targetName = currentAa || row.displayName;
    const pool = explicitRowLevel
      ? aaModels.filter((m) => !m.deprecated && getAaModelLevel(m) === explicitRowLevel)
      : topVariants.filter((m) => !m.deprecated);
    if (pool.length === 0) return undefined;

    let bestCandidate: AaLeaderboardModel | null = null;
    let bestScore = 0;
    for (const m of pool) {
      const score = Math.max(
        tokenJaccard(targetName, m.name),
        tokenJaccard(row.displayName, m.releaseName || m.name)
      );
      if (score > bestScore && score >= 0.72) {
        bestScore = score;
        bestCandidate = m;
      }
    }
    if (!bestCandidate) return undefined;
    const suggested = bestCandidate.name.trim();
    if (!suggested || suggested === currentAa) return undefined;
    return {
      suggested,
      needsUpdate: true,
      matchType: 'fuzzy',
      similarity: Math.round(bestScore * 100),
    };
  };

  const findCatalogContext = (
    keys: string[]
  ): { hint: string; url?: string } | undefined => {
    for (const k of keys) {
      const md = catalogs.modelsDevByKey.get(k);
      if (md) {
        return {
          hint: `models.dev: ${md.sampleId}`,
          url: 'https://models.dev/',
        };
      }
    }
    for (const k of keys) {
      const or = catalogs.openRouterByKey.get(k);
      if (or) {
        return {
          hint: `OpenRouter: ${or.sampleId}`,
          url: or.sampleId ? `https://openrouter.ai/${or.sampleId}` : undefined,
        };
      }
    }
    return undefined;
  };

  const resolved: ReasoningResolveHit[] = [];
  const pendingForAaPage: ReasoningResolveRowInput[] = [];
  const sourceCounts: Record<string, number> = {};

  const recordHit = (
    row: ReasoningResolveRowInput,
    reasoningLevel: ReasoningLevel,
    source: ReasoningResolveSource,
    evidence: string,
    aaNameSuggestion?: AaNameSuggestion,
    rowKeys?: string[],
    explicitRowLevel?: ReasoningLevel | null,
    isDirectAaMatch = false
  ) => {
    sourceCounts[source] = (sourceCounts[source] || 0) + 1;
    const currentAa = (row.aaModelName || '').trim();
    const dupCount = currentAa ? sheetAaUsageCounts.get(currentAa.toLowerCase()) || 0 : 0;

    // For non-AA hits, offer a safe fuzzy AA name suggestion (never altering reasoningLevel)
    const effectiveAaSuggestion =
      aaNameSuggestion ??
      (!isDirectAaMatch
        ? findFuzzyAaSuggestion(row, explicitRowLevel ?? null)
        : undefined);

    const contextInfo =
      !isDirectAaMatch && !effectiveAaSuggestion && rowKeys
        ? findCatalogContext(rowKeys)
        : undefined;

    resolved.push({
      sheetRowNumber: row.sheetRowNumber,
      displayName: row.displayName,
      isReasoning: reasoningLevel !== 'None',
      reasoningLevel,
      source,
      sourceLabelDe: SOURCE_LABELS[source].de,
      sourceLabelEn: SOURCE_LABELS[source].en,
      evidence,
      ...(currentAa ? { currentAaModelName: currentAa } : {}),
      ...(dupCount > 1 ? { aaDuplicateCount: dupCount } : {}),
      ...(effectiveAaSuggestion
        ? {
            suggestedAaModelName: effectiveAaSuggestion.suggested,
            aaNameNeedsUpdate: effectiveAaSuggestion.needsUpdate,
            aaNameMatchType: effectiveAaSuggestion.matchType,
            ...(typeof effectiveAaSuggestion.similarity === 'number'
              ? { aaNameSimilarity: effectiveAaSuggestion.similarity }
              : {}),
          }
        : {}),
      ...(contextInfo
        ? {
            aaContextHint: contextInfo.hint,
            ...(contextInfo.url ? { aaContextUrl: contextInfo.url } : {}),
          }
        : {}),
    });
  };

  for (const row of rows) {
    const currentAa = (row.aaModelName || '').trim();
    const names = [row.aaModelName, row.displayName, row.name];
    const keys = buildLookupKeys(names);
    const explicitRowLevel =
      extractReasoningLevelFromParentheses(currentAa) ??
      extractReasoningLevelFromParentheses(row.displayName) ??
      extractReasoningLevelFromParentheses(row.name || '');
    const existingSheetLevel = parseExistingSheetReasoningFallback(row.currentReasoningCell);

    // 1A. Exact variant match in ALL live AA models (e.g. exact string, casing diff, or Med -> Medium)
    let matchedAa: AaLeaderboardModel | null = null;
    if (currentAa) {
      matchedAa =
        aaByExactLower.get(currentAa.toLowerCase()) ??
        aaByCompactFull.get(normalizeCompactFullWithParens(currentAa)) ??
        null;
    }

    if (matchedAa) {
      const level = getAaModelLevel(matchedAa);
      const canSuggestName =
        !matchedAa.deprecated &&
        matchedAa.name.trim() !== currentAa &&
        (!explicitRowLevel || explicitRowLevel === level);
      recordHit(
        row,
        level,
        'aa_leaderboard',
        `${matchedAa.name} → ${level}`,
        canSuggestName
          ? { suggested: matchedAa.name.trim(), needsUpdate: true, matchType: 'exact' }
          : undefined,
        keys,
        explicitRowLevel,
        true
      );
      continue;
    }

    // 1B. Release-level match in AA (respecting explicit row tier if specified, else highest tier)
    let matchedSlug: string | null = null;
    for (const k of keys) {
      const slug = releaseSlugByKey.get(k);
      if (slug) {
        matchedSlug = slug;
        break;
      }
    }

    if (matchedSlug) {
      const variants = variantsBySlug.get(matchedSlug) ?? [];
      const topVariant = topVariantBySlug.get(matchedSlug) ?? variants[0] ?? null;

      if (explicitRowLevel) {
        // Row explicitly asks for a specific tier (e.g. Medium, Xhigh, Non-reasoning, Reasoning)
        const sameTierVariant = variants.find((v) => getAaModelLevel(v) === explicitRowLevel);
        if (sameTierVariant) {
          const level = getAaModelLevel(sameTierVariant);
          const canSuggestName =
            !sameTierVariant.deprecated &&
            sameTierVariant.name.trim() !== currentAa;
          recordHit(
            row,
            level,
            'aa_leaderboard',
            `${sameTierVariant.name} → ${level}`,
            canSuggestName
              ? { suggested: sameTierVariant.name.trim(), needsUpdate: true, matchType: 'normalized' }
              : undefined,
            keys,
            explicitRowLevel,
            true
          );
          continue;
        }
        // If AA no longer carries the row's explicit tier (e.g. GPT-5.2 (Xhigh) or Claude 3.7 Sonnet (Reasoning)
        // where only a deprecated lower-effort remnant remains), NEVER downgrade! Fall through to Step 2.
      } else if (topVariant) {
        const topLevel = getAaModelLevel(topVariant);
        const isDeprecatedLowerRemnant =
          topVariant.deprecated &&
          isLowEffortOrNonReasoning(topLevel) &&
          existingSheetLevel !== null &&
          existingSheetLevel !== 'None';
        if (!isDeprecatedLowerRemnant) {
          const canSuggestName =
            !topVariant.deprecated && topVariant.name.trim() !== currentAa;
          recordHit(
            row,
            topLevel,
            'aa_leaderboard',
            `${topVariant.name} → ${topLevel}`,
            canSuggestName
              ? { suggested: topVariant.name.trim(), needsUpdate: true, matchType: 'normalized' }
              : undefined,
            keys,
            explicitRowLevel,
            true
          );
          continue;
        }
      }
    }

    // 2. Explicit effort/reasoning tag already documented in Sheet's AA column or display name
    // (protects historical/retired models like "GPT-5.2 (Xhigh)", "Claude 3.7 Sonnet (Reasoning)",
    // "Grok 3 mini Reasoning (High)", "DeepSeek V4 Flash 0731 (Max)")
    if (explicitRowLevel) {
      recordHit(
        row,
        explicitRowLevel,
        'sheet_aa_tag',
        `${currentAa || row.displayName} → ${explicitRowLevel}`,
        undefined,
        keys,
        explicitRowLevel
      );
      continue;
    }

    // 3. GDPx reasoning column (often carries exact effort tier like high/xhigh/max/medium/low/none)
    let matched = false;
    for (const k of keys) {
      const hit = gdpxByKey.get(k);
      if (hit) {
        recordHit(row, hit.level, 'gdpx', hit.evidence, undefined, keys, explicitRowLevel);
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // 4. Explicit non-parenthesized "Thinking" / "Reasoning" in model name (e.g. "Kimi K2 Thinking")
    if (/\b(thinking|reasoning)\b/i.test(`${currentAa} ${row.displayName}`) && !/\bnon[-\s]?reasoning\b/i.test(`${currentAa} ${row.displayName}`)) {
      recordHit(
        row,
        'Reasoning',
        'sheet_aa_tag',
        `${currentAa || row.displayName} → Reasoning`,
        undefined,
        keys,
        explicitRowLevel
      );
      continue;
    }

    // 5. models.dev catalog (10k+ models, explicit reasoning boolean)
    for (const k of keys) {
      const vote = catalogs.modelsDevByKey.get(k);
      if (vote && vote.yesWeight + vote.noWeight > 0) {
        const isR = vote.yesWeight >= vote.noWeight;
        recordHit(
          row,
          isR ? 'Reasoning' : 'None',
          'models_dev',
          `${vote.sampleId} (${vote.yesCount}Y/${vote.noCount}N)`,
          undefined,
          keys,
          explicitRowLevel
        );
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // 6. OpenRouter live catalog
    for (const k of keys) {
      const hit = catalogs.openRouterByKey.get(k);
      if (hit && hit.yes + hit.no > 0) {
        const isR = hit.yes >= hit.no;
        recordHit(
          row,
          isR ? 'Reasoning' : 'None',
          'openrouter',
          hit.sampleId,
          undefined,
          keys,
          explicitRowLevel
        );
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // 7. LiteLLM explicit supports_reasoning boolean
    for (const k of keys) {
      const hit = catalogs.liteLlmByKey.get(k);
      if (hit && hit.yes + hit.no > 0) {
        const isR = hit.yes >= hit.no;
        recordHit(
          row,
          isR ? 'Reasoning' : 'None',
          'litellm',
          hit.sampleId,
          undefined,
          keys,
          explicitRowLevel
        );
        matched = true;
        break;
      }
    }
    if (matched) continue;

    // 8. Pre-o1 historical era (< 2024-09-12) -> objectively non-reasoning ("None")
    const rel = String(row.releaseDate || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(rel) && rel < FIRST_REASONING_ERA_ISO) {
      recordHit(
        row,
        'None',
        'pre_o1_era',
        `Release ${rel} < ${FIRST_REASONING_ERA_ISO}`,
        undefined,
        keys,
        explicitRowLevel
      );
      continue;
    }

    // 9. Queue remaining post-2024-09-12 rows for AA direct model page lookup
    pendingForAaPage.push(row);
  }

  // Concurrency-capped AA direct model page lookup (max 15 rows, 4 concurrent)
  const unresolved: Array<{ sheetRowNumber: number; displayName: string }> = [];
  let aaCacheDirty = false;
  const toFetch = pendingForAaPage.slice(0, 15);
  const overflow = pendingForAaPage.slice(15);

  const handleFallbackOrUnresolved = (row: ReasoningResolveRowInput) => {
    const fallbackLevel = parseExistingSheetReasoningFallback(row.currentReasoningCell);
    const rowKeys = buildLookupKeys([row.aaModelName, row.displayName, row.name]);
    const explicitRowLevel =
      extractReasoningLevelFromParentheses(row.aaModelName || '') ??
      extractReasoningLevelFromParentheses(row.displayName) ??
      extractReasoningLevelFromParentheses(row.name || '');
    if (fallbackLevel) {
      recordHit(
        row,
        fallbackLevel,
        'sheet_fallback',
        `Sheet "${row.currentReasoningCell}" → ${fallbackLevel}`,
        undefined,
        rowKeys,
        explicitRowLevel
      );
    } else {
      unresolved.push({ sheetRowNumber: row.sheetRowNumber, displayName: row.displayName });
    }
  };

  let idx = 0;
  const workers = Array.from({ length: Math.min(4, toFetch.length) }, async () => {
    while (idx < toFetch.length) {
      const row = toFetch[idx++];
      const slugs = toAaSlugCandidates([row.aaModelName, row.displayName, row.name]);
      let found: { reasoningLevel: ReasoningLevel; slug: string } | null = null;
      for (const slug of slugs) {
        const hadCached = Boolean(aaPageCache[slug]);
        const res = await fetchAaModelPageReasoning(slug, aaPageCache);
        if (!hadCached) aaCacheDirty = true;
        if (res) {
          found = { reasoningLevel: res.reasoningLevel, slug };
          break;
        }
      }
      if (found) {
        const rowKeys = buildLookupKeys([row.aaModelName, row.displayName, row.name]);
        const explicitRowLevel =
          extractReasoningLevelFromParentheses(row.aaModelName || '') ??
          extractReasoningLevelFromParentheses(row.displayName) ??
          extractReasoningLevelFromParentheses(row.name || '');
        recordHit(
          row,
          found.reasoningLevel,
          'aa_page',
          `artificialanalysis.ai/models/${found.slug} → ${found.reasoningLevel}`,
          undefined,
          rowKeys,
          explicitRowLevel,
          true
        );
      } else {
        handleFallbackOrUnresolved(row);
      }
    }
  });
  await Promise.all(workers);

  for (const row of overflow) {
    handleFallbackOrUnresolved(row);
  }

  if (aaCacheDirty) {
    await saveAaPageCache(aaPageCache);
  }

  resolved.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  unresolved.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);

  return { resolved, unresolved, sourceCounts };
}
