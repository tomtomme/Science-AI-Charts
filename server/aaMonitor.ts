import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { writeFileAtomic } from './utils/atomicFileWrite.ts';
import { applyKnownModelAliases } from './utils/modelAliases.ts';
import type {
  AaCheckReport,
  AaDiffItem,
  AaDiffStatus,
  AaLeaderboardModel,
  AaMetricDiffItem,
  AaMetricDiffStatus,
  AaMetricKey,
  AaMetricValues,
  AaMonitorStatusResponse,
  AaRemovedMetricItem,
  AaSheetModelSnapshot,
  AaVersionLabels,
  ReasoningLevel,
} from '../src/types/aaMonitor.ts';
import { AA_METRIC_KEYS } from '../src/types/aaMonitor.ts';
import type { ManualRowMapping } from '../src/types/integrityMonitor.ts';
import {
  computeReleaseDateTiebreaker,
  countDiffStatuses,
  createMonitorRuntime,
  fetchTextWithTimeout,
  matchCompanyName,
  reserveManualMappings,
} from './utils/monitorBase.ts';

const AA_LEADERBOARD_URL = 'https://artificialanalysis.ai/leaderboards/models';
const AA_EVAL_API_URLS = {
  iq: 'https://artificialanalysis.ai/api/evaluations/artificial-analysis-intelligence-index/models',
  omniscience: 'https://artificialanalysis.ai/api/evaluations/omniscience/models',
  mmmuPro: 'https://artificialanalysis.ai/api/evaluations/mmmu-pro/models',
  mlcr: 'https://artificialanalysis.ai/api/evaluations/mlcr-aa/models',
  excelAgent: 'https://artificialanalysis.ai/api/evaluations/aa-analyst-agent/models',
} as const;
const CACHE_FILE_PATH = path.join(os.tmpdir(), 'science-iq-aa-monitor-cache-v1.json');
const MODALITY_CACHE_PATH = path.join(os.tmpdir(), 'science-iq-aa-modality-cache-v2.json');
const MODALITY_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

export interface AaModelModalityInfo {
  slug: string;
  hasImageInput: boolean | null;
  pageMmmuPro: number | null;
  supportsSentence: string | null;
  fetchedAt: number;
}

let modalityCacheMem: Record<string, AaModelModalityInfo> | null = null;
let modalityCacheDirty = false;

async function loadModalityCache(): Promise<Record<string, AaModelModalityInfo>> {
  if (modalityCacheMem) return modalityCacheMem;
  try {
    const raw = await fs.readFile(MODALITY_CACHE_PATH, 'utf8');
    const parsed = JSON.parse(raw);
    modalityCacheMem = parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    modalityCacheMem = {};
  }
  return modalityCacheMem!;
}

async function flushModalityCache(): Promise<void> {
  if (!modalityCacheDirty || !modalityCacheMem) return;
  modalityCacheDirty = false;
  try {
    await writeFileAtomic(MODALITY_CACHE_PATH, JSON.stringify(modalityCacheMem));
  } catch {
    // Non-fatal disk cache write failure
  }
}

export async function fetchAaModelModalityInfo(
  rawSlug: string,
  forceRefresh = false
): Promise<AaModelModalityInfo | null> {
  const slug = String(rawSlug || '').trim().toLowerCase();
  if (!slug || !/^[a-z0-9-]+$/.test(slug)) return null;

  const cache = await loadModalityCache();
  const cached = cache[slug];
  if (
    !forceRefresh &&
    cached &&
    Date.now() - cached.fetchedAt < MODALITY_CACHE_TTL_MS &&
    cached.hasImageInput !== null
  ) {
    return cached;
  }

  try {
    const url = `https://artificialanalysis.ai/models/${slug}`;
    const html = await fetchTextWithTimeout(
      url,
      'Mozilla/5.0 (compatible; Science-AI-Charts-AAMonitor/1.0)',
      'text/html,application/xhtml+xml,*/*',
      12000
    );

    // 1. Primary signal: rendered Input modality table cell icon (lucide-image active vs opacity-25)
    let iconHasImage: boolean | null = null;
    const modIdx = html.search(/Input modalit/i);
    if (modIdx !== -1) {
      const slice = html.slice(modIdx, modIdx + 3500);
      const imgMatch = slice.match(/.{0,180}lucide-image.{0,120}/);
      if (imgMatch) {
        iconHasImage = !/opacity-(?:20|25|30|40)|text-muted|line-through|text-gray-300|text-slate-300/i.test(
          imgMatch[0]
        );
      }
    }

    // 2. Secondary signal: rendered prose sentence ("The model supports text and image input...")
    const supportsMatches = [
      ...html.matchAll(/(?:The model |models? )?supports[^.<]{0,120}input[^.<]{0,40}/gi),
    ].map((m) => m[0].replace(/<[^>]+>/g, '').trim());
    const supportsSentence = supportsMatches[0] || null;
    let sentenceHasImage: boolean | null = null;
    if (supportsSentence) {
      sentenceHasImage = /\b(image|vision|multimodal)\b/i.test(supportsSentence);
    }

    // 3. Exact measured MMMU-Pro from the page's own summary list <li>MMMU-Pro (XX.X%[, effort])</li>
    let pageMmmuPro: number | null = null;
    const liMatch = html.match(/<li>MMMU-Pro\s*\(([0-9.]+)%(?:,\s*[^<)]+)?\)<\/li>/i);
    if (liMatch) {
      const roundedPct = parseFloat(liMatch[1]);
      if (Number.isFinite(roundedPct) && roundedPct > 0) {
        const unescaped = html.replace(/\\"/g, '"');
        const allVals = [...unescaped.matchAll(/"mmmuPro":([0-9.]+)/g)].map((m) =>
          roundOneDecimal(parseFloat(m[1]), true)
        );
        const exact = allVals.find(
          (v): v is number => v !== null && Math.abs(v - roundedPct) <= 0.6
        );
        pageMmmuPro = exact ?? roundOneDecimal(roundedPct, false);
      }
    }

    const hasImageInput =
      pageMmmuPro !== null && pageMmmuPro > 0
        ? true
        : iconHasImage !== null
        ? iconHasImage
        : sentenceHasImage;

    const info: AaModelModalityInfo = {
      slug,
      hasImageInput,
      pageMmmuPro,
      supportsSentence,
      fetchedAt: Date.now(),
    };
    cache[slug] = info;
    modalityCacheDirty = true;
    return info;
  } catch {
    return cached ?? null;
  }
}

async function runConcurrencyPool<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<R>
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (idx < items.length) {
      const i = idx++;
      results[i] = await fn(items[i]);
    }
  });
  await Promise.all(workers);
  return results;
}

interface RawAaEffort {
  slug?: string | null;
  label?: string | null;
  level?: number | null;
}

interface RawAaLeaderboardModel {
  id?: string;
  name?: string;
  shortName?: string;
  suffix?: string | null;
  release?: {
    slug?: string;
    name?: string;
  } | null;
  deprecated?: boolean;
  isReasoning?: boolean;
  effort?: RawAaEffort | null;
  isOpenWeights?: boolean;
  modelCreatorName?: string;
  contextWindowTokens?: number | null;
  intelligenceIndex?: number | null;
  scores?: Record<string, number | null | undefined> | null;
  intelligenceIndexCostPerTask?: number | null;
  intelligenceIndexTimePerTask?: number | null;
  price1mInputTokens?: number | null;
  price1mOutputTokens?: number | null;
}

interface RawAaEvalArchiveModel {
  id?: string;
  slug?: string;
  name?: string;
  shortName?: string;
  suffix?: string | null;
  release?: {
    slug?: string;
    name?: string;
  } | null;
  deprecated?: boolean;
  isReasoning?: boolean;
  effort?: RawAaEffort | null;
  isOpenWeights?: boolean;
  inputModalityImage?: boolean | null;
  creator?: {
    name?: string;
  } | null;
  intelligenceIndex?: number | null;
  score?: number | null;
  accuracy?: number | null;
  hallucinationRate?: number | null;
}

async function fetchAaEvalArchiveList(
  url: string,
  userAgent: string
): Promise<RawAaEvalArchiveModel[]> {
  try {
    const text = await fetchTextWithTimeout(url, userAgent, 'application/json,*/*', 15000);
    const parsed = JSON.parse(text);
    if (Array.isArray(parsed)) return parsed as RawAaEvalArchiveModel[];
    if (parsed && Array.isArray(parsed.models)) return parsed.models as RawAaEvalArchiveModel[];
  } catch {
    // Non-fatal: archive endpoint failure must never break main leaderboard check
  }
  return [];
}

function roundOneDecimal(val: number | null | undefined, multiplyBy100 = false): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  const scaled = multiplyBy100 ? val * 100 : val;
  return Math.round(scaled * 10 + 1e-9) / 10;
}

function countPopulatedMetrics(scores: AaMetricValues): number {
  let count = 0;
  for (const key of AA_METRIC_KEYS) {
    if (scores[key] !== null) count += 1;
  }
  return count;
}

function extractBalancedJsonArray(text: string, arrayStartIdx: number): string | null {
  if (arrayStartIdx < 0 || text[arrayStartIdx] !== '[') return null;
  let depth = 0;
  let inStr = false;
  let escaped = false;
  for (let i = arrayStartIdx; i < text.length; i++) {
    const ch = text[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (!inStr) {
      if (ch === '[') depth += 1;
      else if (ch === ']') {
        depth -= 1;
        if (depth === 0) {
          return text.slice(arrayStartIdx, i + 1);
        }
      }
    }
  }
  return null;
}

function extractInitialModelsFromNextHtml(html: string): RawAaLeaderboardModel[] {
  const chunks: string[] = [];
  const pushRegex = /self\.__next_f\.push\(\[1,"((?:[^"\\]|\\.)*)"\]\)/g;
  let match: RegExpExecArray | null;
  while ((match = pushRegex.exec(html)) !== null) {
    try {
      chunks.push(JSON.parse(`"${match[1]}"`) as string);
    } catch {
      // Ignore malformed individual RSC chunks
    }
  }

  const combined = chunks.join('');
  const marker = '"initialModels":[';
  const markerIdx = combined.indexOf(marker);
  if (markerIdx === -1) {
    throw new Error('Could not locate embedded initialModels dataset on artificialanalysis.ai.');
  }

  const arrayStart = markerIdx + '"initialModels":'.length;
  const jsonText = extractBalancedJsonArray(combined, arrayStart);
  if (!jsonText) {
    throw new Error('Could not parse initialModels JSON array from artificialanalysis.ai.');
  }

  const parsed = JSON.parse(jsonText);
  if (!Array.isArray(parsed) || parsed.length === 0) {
    throw new Error('Artificial Analysis initialModels dataset was empty.');
  }
  return parsed as RawAaLeaderboardModel[];
}

function extractAaVersionMetadataFromHtml(html: string): {
  versionLabels: AaVersionLabels;
  underReviewBenchmarks: string[];
} {
  const versionLabels: AaVersionLabels = {};
  const unescaped = html.replace(/\\"/g, '"');
  const structuredIqMatch = unescaped.match(
    /"Artificial Analysis Intelligence Index\s+(v\d+(?:\.\d+)*)"/i
  );
  const iqMatch =
    structuredIqMatch || html.match(/Intelligence Index\s+(v\d+(?:\.\d+)*)/i);
  if (iqMatch?.[1]) versionLabels.iq = iqMatch[1].toLowerCase();

  const structuredOmniMatch = unescaped.match(
    /"(?:Artificial Analysis\s+)?Omniscience\s+(v\d+(?:\.\d+)*)"/i
  );
  const omniMatch =
    structuredOmniMatch || html.match(/Omniscience\s+(v\d+(?:\.\d+)*)/i);
  if (omniMatch?.[1]) versionLabels.omniscience = omniMatch[1].toLowerCase();

  const underReview = new Set<string>();
  const urRegex = /\\?"([a-z0-9-]+)\\?"\s*:\s*\{\s*\\?"type\\?"\s*:\s*\\?"underReview\\?"/gi;
  let m: RegExpExecArray | null;
  while ((m = urRegex.exec(html)) !== null) {
    if (m[1]) underReview.add(m[1]);
  }
  return {
    versionLabels,
    underReviewBenchmarks: Array.from(underReview),
  };
}

export async function fetchLiveAaLeaderboard(
  previousKnownIds: string[] = []
): Promise<{
  updatedAt: string | null;
  versionLabels: AaVersionLabels;
  underReviewBenchmarks: string[];
  models: AaLeaderboardModel[];
  totalUniqueReleases: number;
  newlyDiscoveredIds: string[];
}> {
  const userAgent =
    'Mozilla/5.0 (compatible; Science-AI-Charts-AAMonitor/1.0; +https://artificialanalysis.ai/leaderboards/models)';
  const [html, iqArchive, omniArchive, mmmuArchive, mlcrArchive, excelArchive] = await Promise.all([
    fetchTextWithTimeout(
      AA_LEADERBOARD_URL,
      userAgent,
      'text/html,application/xhtml+xml,*/*',
      20000
    ),
    fetchAaEvalArchiveList(AA_EVAL_API_URLS.iq, userAgent),
    fetchAaEvalArchiveList(AA_EVAL_API_URLS.omniscience, userAgent),
    fetchAaEvalArchiveList(AA_EVAL_API_URLS.mmmuPro, userAgent),
    fetchAaEvalArchiveList(AA_EVAL_API_URLS.mlcr, userAgent),
    fetchAaEvalArchiveList(AA_EVAL_API_URLS.excelAgent, userAgent),
  ]);

  const { versionLabels, underReviewBenchmarks } = extractAaVersionMetadataFromHtml(html);
  const rawModels = extractInitialModelsFromNextHtml(html);
  const prevSet = new Set(previousKnownIds);
  const hasBaseline = prevSet.size > 0;

  const parsedById = new Map<string, Omit<AaLeaderboardModel, 'rank'>>();

  for (const raw of rawModels) {
    const id = String(raw.id || '').trim();
    const name = String(raw.name || '').trim();
    if (!id || !name || parsedById.has(id)) continue;

    const sc = raw.scores && typeof raw.scores === 'object' ? raw.scores : {};
    const scores: AaMetricValues = {
      iq: roundOneDecimal(raw.intelligenceIndex, false),
      nonHallucination: roundOneDecimal(sc['omniscience-non-hallucination'], true),
      accuracy: roundOneDecimal(sc['omniscience-accuracy'], true),
      mmmuPro: roundOneDecimal(sc['mmmu-pro'], true),
      mlcr: roundOneDecimal(sc['mlcr-aa'], true),
      excelAgent: roundOneDecimal(sc['aa-analyst-agent'], true),
    };

    if (countPopulatedMetrics(scores) === 0) continue;

    const releaseSlug = String(raw.release?.slug || id).trim();
    const releaseName = String(raw.release?.name || name).trim();

    parsedById.set(id, {
      id,
      name,
      shortName: String(raw.shortName || name).trim(),
      suffix: String(raw.suffix || '').trim(),
      releaseSlug,
      releaseName,
      creator: String(raw.modelCreatorName || '').trim(),
      deprecated: Boolean(raw.deprecated),
      isReasoning: Boolean(raw.isReasoning),
      reasoningLevel: resolveCanonicalReasoningLevel({
        isReasoning: Boolean(raw.isReasoning),
        suffix: raw.suffix,
        name,
        effort: raw.effort,
      }),
      isOpenWeights: Boolean(raw.isOpenWeights),
      hasImageInput: scores.mmmuPro !== null && scores.mmmuPro > 0 ? true : null,
      contextWindowTokens:
        typeof raw.contextWindowTokens === 'number' && Number.isFinite(raw.contextWindowTokens)
          ? raw.contextWindowTokens
          : null,
      price1mInputTokens:
        typeof raw.price1mInputTokens === 'number' && Number.isFinite(raw.price1mInputTokens)
          ? raw.price1mInputTokens
          : null,
      price1mOutputTokens:
        typeof raw.price1mOutputTokens === 'number' && Number.isFinite(raw.price1mOutputTokens)
          ? raw.price1mOutputTokens
          : null,
      intelligenceIndexCostPerTask:
        typeof raw.intelligenceIndexCostPerTask === 'number' &&
        Number.isFinite(raw.intelligenceIndexCostPerTask) &&
        raw.intelligenceIndexCostPerTask > 0
          ? Math.round(raw.intelligenceIndexCostPerTask * 10000) / 10000
          : null,
      intelligenceIndexTimePerTask:
        typeof raw.intelligenceIndexTimePerTask === 'number' &&
        Number.isFinite(raw.intelligenceIndexTimePerTask) &&
        raw.intelligenceIndexTimePerTask > 0
          ? Math.round(raw.intelligenceIndexTimePerTask)
          : null,
      scores,
      isNewToSource: hasBaseline && !prevSet.has(id),
    });
  }

  // Merge all 5 AA evaluation archive feeds (including deprecated releases and archive-only metrics)
  const mergeArchiveItem = (
    raw: RawAaEvalArchiveModel,
    patch: Partial<AaMetricValues>
  ) => {
    const id = String(raw.id || '').trim();
    const name = String(raw.name || '').trim();
    if (!id || !name) return;

    const hasPatchMetric = Object.values(patch).some(
      (v) => typeof v === 'number' && Number.isFinite(v)
    );
    if (!hasPatchMetric) return;

    const existing = parsedById.get(id);
    if (existing) {
      for (const key of AA_METRIC_KEYS) {
        const nextVal = patch[key];
        if (existing.scores[key] === null && typeof nextVal === 'number' && Number.isFinite(nextVal)) {
          existing.scores[key] = nextVal;
        }
      }
      if (existing.scores.mmmuPro !== null && existing.scores.mmmuPro > 0) {
        existing.hasImageInput = true;
      } else if (existing.hasImageInput == null && typeof raw.inputModalityImage === 'boolean') {
        existing.hasImageInput = raw.inputModalityImage;
      }
      if (!existing.creator && raw.creator?.name) {
        existing.creator = String(raw.creator.name).trim();
      }
      if (raw.effort && (existing.reasoningLevel === 'Reasoning' || !existing.reasoningLevel)) {
        existing.reasoningLevel = resolveCanonicalReasoningLevel({
          isReasoning: existing.isReasoning,
          suffix: existing.suffix || raw.suffix,
          name: existing.name,
          effort: raw.effort,
        });
      }
      return;
    }

    const scores: AaMetricValues = {
      iq: patch.iq ?? roundOneDecimal(raw.intelligenceIndex, false),
      nonHallucination: patch.nonHallucination ?? null,
      accuracy: patch.accuracy ?? null,
      mmmuPro: patch.mmmuPro ?? null,
      mlcr: patch.mlcr ?? null,
      excelAgent: patch.excelAgent ?? null,
    };
    if (countPopulatedMetrics(scores) === 0) return;

    const releaseSlug = String(raw.release?.slug || raw.slug || id).trim();
    const releaseName = String(raw.release?.name || name).trim();
    const hasImageInput =
      scores.mmmuPro !== null && scores.mmmuPro > 0
        ? true
        : typeof raw.inputModalityImage === 'boolean'
        ? raw.inputModalityImage
        : null;

    parsedById.set(id, {
      id,
      name,
      shortName: String(raw.shortName || name).trim(),
      suffix: String(raw.suffix || '').trim(),
      releaseSlug,
      releaseName,
      creator: String(raw.creator?.name || '').trim(),
      deprecated: Boolean(raw.deprecated),
      isReasoning: Boolean(raw.isReasoning),
      reasoningLevel: resolveCanonicalReasoningLevel({
        isReasoning: Boolean(raw.isReasoning),
        suffix: raw.suffix,
        name,
        effort: raw.effort,
      }),
      isOpenWeights: Boolean(raw.isOpenWeights),
      hasImageInput,
      contextWindowTokens: null,
      price1mInputTokens: null,
      price1mOutputTokens: null,
      intelligenceIndexCostPerTask: null,
      intelligenceIndexTimePerTask: null,
      scores,
      isNewToSource: hasBaseline && !prevSet.has(id),
    });
  };

  for (const raw of iqArchive) {
    mergeArchiveItem(raw, { iq: roundOneDecimal(raw.score ?? raw.intelligenceIndex, false) });
  }
  for (const raw of omniArchive) {
    const nonHallu =
      typeof raw.hallucinationRate === 'number' && Number.isFinite(raw.hallucinationRate)
        ? roundOneDecimal(1 - raw.hallucinationRate, true)
        : null;
    mergeArchiveItem(raw, {
      accuracy: roundOneDecimal(raw.accuracy, true),
      nonHallucination: nonHallu,
    });
  }
  for (const raw of mmmuArchive) {
    mergeArchiveItem(raw, { mmmuPro: roundOneDecimal(raw.score, true) });
  }
  for (const raw of mlcrArchive) {
    mergeArchiveItem(raw, { mlcr: roundOneDecimal(raw.score, true) });
  }
  for (const raw of excelArchive) {
    mergeArchiveItem(raw, { excelAgent: roundOneDecimal(raw.score, true) });
  }

  const parsed = Array.from(parsedById.values());
  const uniqueReleaseSlugs = new Set(parsed.map((m) => m.releaseSlug));

  parsed.sort((a, b) => {
    if (a.deprecated !== b.deprecated) return a.deprecated ? 1 : -1;
    const iqA = a.scores.iq ?? -1;
    const iqB = b.scores.iq ?? -1;
    if (iqB !== iqA) return iqB - iqA;
    return countPopulatedMetrics(b.scores) - countPopulatedMetrics(a.scores);
  });

  const models: AaLeaderboardModel[] = parsed.map((item, idx) => ({
    ...item,
    hasImageInput:
      item.scores.mmmuPro !== null && item.scores.mmmuPro > 0
        ? true
        : item.hasImageInput ?? null,
    rank: idx + 1,
  }));

  // Enrich unique release slugs whose mmmuPro & inputModalityImage are still unknown (cached)
  const slugsToCheck = [
    ...new Set(
      models
        .filter((m) => m.hasImageInput === null && m.scores.mmmuPro === null && m.releaseSlug)
        .map((m) => m.releaseSlug)
    ),
  ];
  if (slugsToCheck.length > 0) {
    const modalityBySlug = new Map<string, AaModelModalityInfo>();
    await runConcurrencyPool(slugsToCheck, 6, async (slug) => {
      const info = await fetchAaModelModalityInfo(slug);
      if (info) modalityBySlug.set(slug, info);
    });
    await flushModalityCache();

    for (const m of models) {
      if (m.hasImageInput === null && m.releaseSlug) {
        const info = modalityBySlug.get(m.releaseSlug);
        if (info) {
          m.hasImageInput = info.hasImageInput;
          if (m.scores.mmmuPro === null && info.pageMmmuPro !== null && info.pageMmmuPro > 0) {
            m.scores.mmmuPro = info.pageMmmuPro;
            m.hasImageInput = true;
          }
        }
      }
    }
  }

  const newlyDiscoveredIds = models.filter((m) => m.isNewToSource).map((m) => m.id);

  return {
    updatedAt: new Date().toISOString(),
    versionLabels,
    underReviewBenchmarks,
    models,
    totalUniqueReleases: uniqueReleaseSlugs.size,
    newlyDiscoveredIds,
  };
}

type EffortTier =
  | 'max'
  | 'xhigh'
  | 'high'
  | 'reasoning'
  | 'medium'
  | 'low'
  | 'minimal'
  | 'nonreasoning'
  | null;

export function parseEffortTierToken(raw: string): EffortTier {
  const low = (raw || '').toLowerCase();
  if (!low.trim()) return null;
  if (/\b(non[-\s]?reasoning|no[-\s]?thinking|instant|none|off)\b/.test(low)) return 'nonreasoning';
  if (/\b(xhigh|extra[-\s_]?high|highest)\b/.test(low)) return 'xhigh';
  if (/\b(max|maximum)\b/.test(low)) return 'max';
  if (/\bhigh\b/.test(low)) return 'high';
  if (/\b(med|medium)\b/.test(low)) return 'medium';
  if (/\b(minimal|min)\b/.test(low)) return 'minimal';
  if (/\blow\b/.test(low)) return 'low';
  if (/\b(reasoning|thinking|adaptive|persistent)\b/.test(low)) return 'reasoning';
  return null;
}

function effortTierToReasoningLevel(tier: EffortTier): ReasoningLevel | null {
  switch (tier) {
    case 'max':
      return 'Max';
    case 'xhigh':
      return 'Xhigh';
    case 'high':
      return 'High';
    case 'medium':
      return 'Medium';
    case 'low':
      return 'Low';
    case 'minimal':
      return 'Minimal';
    case 'reasoning':
      return 'Reasoning';
    case 'nonreasoning':
      return 'None';
    default:
      return null;
  }
}

/**
 * Extracts a canonical ReasoningLevel strictly from parenthesized qualifiers like
 * "(Max)", "(Xhigh)", "(Med, Default Fallback)", "(Reasoning)", "(Non-reasoning)".
 * Never matches brand/model words outside parentheses (e.g. "Qwen3.6 Max", "Mistral Medium").
 */
export function extractReasoningLevelFromParentheses(raw: string): ReasoningLevel | null {
  if (!raw) return null;
  const matches = [...raw.matchAll(/\(([^)]+)\)/g)];
  for (let i = matches.length - 1; i >= 0; i--) {
    const inner = matches[i][1] || '';
    const tier = parseEffortTierToken(inner);
    if (tier) return effortTierToReasoningLevel(tier);
  }
  return null;
}

export function resolveCanonicalReasoningLevel(input: {
  isReasoning?: boolean | null;
  suffix?: string | null;
  name?: string | null;
  effort?: RawAaEffort | null;
}): ReasoningLevel {
  if (input.isReasoning === false) {
    return 'None';
  }
  const effortToken = [input.effort?.slug, input.effort?.label].filter(Boolean).join(' ').trim();
  if (effortToken) {
    const fromEffort = effortTierToReasoningLevel(parseEffortTierToken(effortToken));
    if (fromEffort && (fromEffort !== 'None' || input.isReasoning !== true)) {
      return fromEffort;
    }
  }
  if (input.suffix) {
    const fromSuffix = effortTierToReasoningLevel(parseEffortTierToken(input.suffix));
    if (fromSuffix) {
      if (fromSuffix === 'None' && input.isReasoning === true) {
        return 'Reasoning';
      }
      return fromSuffix;
    }
  }
  if (input.name) {
    const fromParens = extractReasoningLevelFromParentheses(input.name);
    if (fromParens) {
      if (fromParens === 'None' && input.isReasoning === true) {
        return 'Reasoning';
      }
      return fromParens;
    }
  }
  return input.isReasoning ? 'Reasoning' : 'None';
}

function detectEffortTier(raw: string): EffortTier {
  return parseEffortTierToken(raw);
}

function effortPriorityScore(aa: AaLeaderboardModel): number {
  const level =
    aa.reasoningLevel ??
    resolveCanonicalReasoningLevel({
      isReasoning: aa.isReasoning,
      suffix: aa.suffix,
      name: aa.name,
    });
  switch (level) {
    case 'Max':
      return 70;
    case 'Xhigh':
      return 60;
    case 'High':
      return 50;
    case 'Reasoning':
      return 45;
    case 'Medium':
      return 30;
    case 'Low':
      return 20;
    case 'Minimal':
      return 15;
    case 'None':
      return 10;
    default:
      return aa.isReasoning ? 42 : 35;
  }
}

function isPureEffortParen(inner: string): boolean {
  const cleaned = inner
    .toLowerCase()
    .replace(/\b(default\s*fallback|adaptive\s*reasoning|adaptive|reasoning|thinking|non[-\s]?reasoning|no[-\s]?thinking|max|xhigh|extra\s*high|highest|high|medium|med|low|minimal|min|effort|instant)\b/g, '')
    .replace(/[,;/\s_-]+/g, '')
    .trim();
  return cleaned.length === 0;
}

function normalizeModelNameForAa(raw: string): {
  compactFull: string;
  compactBase: string;
  numberTokens: string[];
  effort: EffortTier;
} {
  let s = (raw || '').toLowerCase().trim();
  s = s.replace(/[^\p{L}\p{N}\s()._-]/gu, ' ');
  s = s.replace(/\bchatgpt[-\s]*/g, 'gpt ');
  s = s.replace(/\bdeepseek\s+v(?=\d)/g, 'deepseek ');
  s = s.replace(/\bqwen(?=\d)/g, 'qwen ');
  s = applyKnownModelAliases(s);
  s = s.replace(/\bminimax[-\s]*/g, 'minimax ');
  s = s.replace(/\bprev\b/g, 'preview');
  s = s.replace(/\b(\d+)\.0\b/g, '$1');

  const effortParenTexts: string[] = [];
  const baseWithoutEffortParens = s.replace(/\(([^)]+)\)/g, (_fullMatch, inner: string) => {
    const trimmed = inner.trim().toLowerCase();
    if (isPureEffortParen(trimmed)) {
      effortParenTexts.push(trimmed);
      return ' ';
    }
    // Keep non-effort parenthesized qualifiers (e.g. "(Preview)" or "(2025)") in base,
    // while still scanning for any effort keyword inside.
    if (detectEffortTier(trimmed)) {
      effortParenTexts.push(trimmed);
    }
    return ` ${trimmed} `;
  });

  const effort = detectEffortTier(effortParenTexts.join(' '));
  const numberTokens = (baseWithoutEffortParens.match(/\d+(?:\.\d+)?/g) || []).map((t) =>
    t.replace(/\.0$/, '')
  );

  return {
    compactFull: s.replace(/[^a-z0-9]/g, ''),
    compactBase: baseWithoutEffortParens.replace(/[^a-z0-9]/g, ''),
    numberTokens,
    effort,
  };
}

function arraysEqual(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

export function compareReleaseVariantRank(a: AaLeaderboardModel, b: AaLeaderboardModel): number {
  // 1. Non-deprecated beats deprecated
  if (a.deprecated !== b.deprecated) return a.deprecated ? 1 : -1;
  // 2. Highest reasoning effort tier ALWAYS wins (max > xhigh > high > reasoning > medium > low > nonreasoning)
  const effDiff = effortPriorityScore(b) - effortPriorityScore(a);
  if (effDiff !== 0) return effDiff;
  // 3. Higher IQ wins ties
  const iqDiff = (b.scores.iq ?? -1) - (a.scores.iq ?? -1);
  if (iqDiff !== 0) return iqDiff;
  // 4. More populated metrics
  const cntDiff = countPopulatedMetrics(b.scores) - countPopulatedMetrics(a.scores);
  if (cntDiff !== 0) return cntDiff;
  return a.rank - b.rank;
}

/**
 * Deduplicates AA variants strictly to ONE single highest-reasoning variant per releaseSlug.
 * Lower reasoning variants (e.g. High / Medium / Low / Non-reasoning when Max or Xhigh exists)
 * are excluded so they never leak into other Sheet rows or unmatched diffs.
 */
export function selectHighestReasoningVariantPerRelease(aaModels: AaLeaderboardModel[]): {
  topVariants: AaLeaderboardModel[];
  topVariantBySlug: Map<string, AaLeaderboardModel>;
  variantsBySlug: Map<string, AaLeaderboardModel[]>;
} {
  const variantsBySlug = new Map<string, AaLeaderboardModel[]>();
  for (const aa of aaModels) {
    const slug = aa.releaseSlug || normalizeModelNameForAa(aa.name).compactBase || aa.id;
    const list = variantsBySlug.get(slug);
    if (list) list.push(aa);
    else variantsBySlug.set(slug, [aa]);
  }

  const topVariantBySlug = new Map<string, AaLeaderboardModel>();
  const topVariants: AaLeaderboardModel[] = [];

  for (const [slug, variants] of variantsBySlug.entries()) {
    const sorted = [...variants].sort(compareReleaseVariantRank);
    variantsBySlug.set(slug, sorted);
    const best = sorted[0];
    if (best) {
      topVariantBySlug.set(slug, best);
      topVariants.push(best);
    }
  }

  topVariants.sort((a, b) => a.rank - b.rank);
  return { topVariants, topVariantBySlug, variantsBySlug };
}

function findReleaseSlugByColAh(
  aaModelName: string,
  aaModels: AaLeaderboardModel[],
  topVariants: AaLeaderboardModel[]
): string | null {
  const needleExact = aaModelName.trim().toLowerCase();
  if (!needleExact) return null;

  // 1. Exact case-insensitive match against full name, shortName, or releaseName
  for (const aa of aaModels) {
    if (
      aa.name.trim().toLowerCase() === needleExact ||
      aa.shortName.trim().toLowerCase() === needleExact ||
      aa.releaseName.trim().toLowerCase() === needleExact
    ) {
      return aa.releaseSlug;
    }
  }

  const ahNorm = normalizeModelNameForAa(aaModelName);
  if (ahNorm.compactBase.length < 3) return null;

  // 2. Exact compactFull match
  for (const aa of aaModels) {
    if (normalizeModelNameForAa(aa.name).compactFull === ahNorm.compactFull) {
      return aa.releaseSlug;
    }
  }

  // 3. Exact compactBase + identical numeric version/snapshot tokens against top variants
  for (const aa of topVariants) {
    const aaNameNorm = normalizeModelNameForAa(aa.name);
    const aaRelNorm = normalizeModelNameForAa(aa.releaseName);
    if (
      (ahNorm.compactBase === aaNameNorm.compactBase &&
        arraysEqual(ahNorm.numberTokens, aaNameNorm.numberTokens)) ||
      (ahNorm.compactBase === aaRelNorm.compactBase &&
        arraysEqual(ahNorm.numberTokens, aaRelNorm.numberTokens))
    ) {
      return aa.releaseSlug;
    }
  }

  return null;
}

function scoreAaCandidateForSheet(
  aa: AaLeaderboardModel,
  sheet: AaSheetModelSnapshot
): number {
  const aaNameNorm = normalizeModelNameForAa(aa.name);
  const aaRelNorm = normalizeModelNameForAa(aa.releaseName);

  const sheetCandidates = [
    normalizeModelNameForAa(sheet.displayName),
    normalizeModelNameForAa(sheet.name),
  ];

  let bestNameScore = 0;

  for (const sc of sheetCandidates) {
    if (sc.compactBase.length < 4) continue;
    let score = 0;

    if (sc.compactFull === aaNameNorm.compactFull && sc.compactFull.length >= 4) {
      score = 940;
    } else if (
      (sc.compactBase === aaNameNorm.compactBase &&
        arraysEqual(sc.numberTokens, aaNameNorm.numberTokens)) ||
      (sc.compactBase === aaRelNorm.compactBase &&
        arraysEqual(sc.numberTokens, aaRelNorm.numberTokens))
    ) {
      // Strict exact base + exact version/date-snapshot numbers (e.g. 1017 NEVER matches undated)
      score = 890;
    }

    if (score > bestNameScore) {
      bestNameScore = score;
    }
  }

  if (bestNameScore === 0) return 0;

  let total = bestNameScore;

  // Preview mismatch guard
  const sheetIsPrev = /\bprev(iew)?\b/i.test(sheet.displayName) || /\bprev(iew)?\b/i.test(sheet.name);
  const aaIsPrev = /\bprev(iew)?\b/i.test(aa.name) || /\bprev(iew)?\b/i.test(aa.releaseName);
  if (sheetIsPrev !== aaIsPrev) {
    return 0;
  }

  if (aa.deprecated) total -= 45;
  if (aa.creator && sheet.companyName) {
    if (matchCompanyName(aa.creator, sheet.companyName, { includeMetaLlama: true })) {
      total += 25;
    } else {
      total -= 180;
    }
  }
  total += countPopulatedMetrics(aa.scores) * 3;
  total += computeReleaseDateTiebreaker(sheet.releaseDate, 2025);

  return total;
}

function evaluateMetricDiff(
  metric: AaMetricKey,
  liveScore: number | null,
  currentScore: number | null,
  currentIsBold: boolean | null
): AaMetricDiffItem {
  if (liveScore === null) {
    return {
      metric,
      liveScore: null,
      currentScore,
      currentIsBold,
      status: 'unavailable',
    };
  }

  if (currentScore === null) {
    return {
      metric,
      liveScore,
      currentScore: null,
      currentIsBold,
      status: 'missing',
    };
  }

  // Text-only models already recorded as 0 (whether formatted as "0" or "0,0", bold or non-bold)
  // are already synchronized — never propose overwriting 0 with 0,0.
  if (metric === 'mmmuPro' && liveScore === 0 && Math.abs(currentScore) < 0.05) {
    return {
      metric,
      liveScore,
      currentScore,
      currentIsBold,
      status: 'unchanged',
    };
  }

  if (currentIsBold === false) {
    return {
      metric,
      liveScore,
      currentScore,
      currentIsBold: false,
      status: 'overwrite_estimate',
    };
  }

  const delta = Math.abs(currentScore - liveScore);
  if (delta < 0.05) {
    return {
      metric,
      liveScore,
      currentScore,
      currentIsBold,
      status: 'unchanged',
    };
  }

  // User often transcribed AA chart-rounded integers (e.g. 62,0 for 61.5 or 41,0 for 40.7) as bold official values.
  // Avoid noisy false alarms for pure integer rounding while catching genuine shifts (> 0.55) or decimal diffs.
  const isSheetWholeInteger = Math.abs(currentScore - Math.round(currentScore)) < 1e-4;
  if (isSheetWholeInteger && delta <= 0.55) {
    return {
      metric,
      liveScore,
      currentScore,
      currentIsBold,
      status: 'unchanged',
    };
  }

  const status: AaMetricDiffStatus = 'changed';
  return {
    metric,
    liveScore,
    currentScore,
    currentIsBold,
    status,
  };
}

function resolveOverallMatchedStatus(metricDiffs: AaMetricDiffItem[]): AaDiffStatus {
  if (metricDiffs.some((m) => m.status === 'overwrite_estimate')) return 'overwrite_estimate';
  if (metricDiffs.some((m) => m.status === 'changed')) return 'changed';
  if (metricDiffs.some((m) => m.status === 'missing')) return 'missing';
  return 'unchanged';
}

export interface AaPreferencesInput {
  ignoredIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
}

export function buildAaDiffs(
  aaModels: AaLeaderboardModel[],
  sheetModels: AaSheetModelSnapshot[],
  preferences?: AaPreferencesInput
): AaDiffItem[] {
  const ignoredSet = new Set(preferences?.ignoredIds ?? []);
  const { topVariants, topVariantBySlug } = selectHighestReasoningVariantPerRelease(aaModels);
  const aaById = new Map(aaModels.map((m) => [m.id, m]));

  // Pass 0: User manual overrides (highest priority — always wins over Column AH and auto-matching)
  const { usedSheetRows, resolvedMatches } = reserveManualMappings(
    aaModels,
    sheetModels,
    ignoredSet,
    preferences?.manualMappings ?? {}
  );

  const matchSourceByAaId = new Map<string, 'manual' | 'col_ah' | 'auto'>();
  const usedReleaseSlugs = new Set<string>();

  // Upgrade any manually mapped ID to its release's highest-reasoning variant if needed,
  // and reserve its releaseSlug so no lower reasoning sibling can ever match another row.
  const normalizedManualMatches = new Map<string, AaSheetModelSnapshot>();
  for (const [aaId, sheet] of resolvedMatches.entries()) {
    const rawAa = aaById.get(aaId);
    if (!rawAa) continue;
    const topAa = topVariantBySlug.get(rawAa.releaseSlug) || rawAa;
    normalizedManualMatches.set(topAa.id, sheet);
    matchSourceByAaId.set(topAa.id, 'manual');
    usedReleaseSlugs.add(topAa.releaseSlug);
  }
  resolvedMatches.clear();
  for (const [aaId, sheet] of normalizedManualMatches.entries()) {
    resolvedMatches.set(aaId, sheet);
  }

  // Pass 1: Exact Column AH match (`sheet.aaModelName`) -> ALWAYS resolves to the release's highest reasoning variant
  const sheetsWithAh = sheetModels
    .filter((s) => Boolean(s.aaModelName?.trim()) && !usedSheetRows.has(s.sheetRowNumber))
    .sort((a, b) => {
      // If two rows accidentally share the same Column AH value (e.g. Inkling 2 Small copied into Inkling 2 Mini),
      // let the row whose own name agrees with Column AH claim it first!
      const aNormAh = normalizeModelNameForAa(a.aaModelName || '').compactBase;
      const bNormAh = normalizeModelNameForAa(b.aaModelName || '').compactBase;
      const aAgrees =
        aNormAh === normalizeModelNameForAa(a.displayName).compactBase ||
        aNormAh === normalizeModelNameForAa(a.name).compactBase
          ? 0
          : 1;
      const bAgrees =
        bNormAh === normalizeModelNameForAa(b.displayName).compactBase ||
        bNormAh === normalizeModelNameForAa(b.name).compactBase
          ? 0
          : 1;
      if (aAgrees !== bAgrees) return aAgrees - bAgrees;
      return a.sheetRowNumber - b.sheetRowNumber;
    });

  for (const sheet of sheetsWithAh) {
    if (usedSheetRows.has(sheet.sheetRowNumber)) continue;
    const slug = findReleaseSlugByColAh(sheet.aaModelName || '', aaModels, topVariants);
    if (!slug || usedReleaseSlugs.has(slug)) continue;

    const topAa = topVariantBySlug.get(slug);
    if (!topAa) continue;
    if (ignoredSet.has(topAa.id) || ignoredSet.has(slug)) continue;

    usedSheetRows.add(sheet.sheetRowNumber);
    usedReleaseSlugs.add(slug);
    resolvedMatches.set(topAa.id, sheet);
    matchSourceByAaId.set(topAa.id, 'col_ah');
  }

  // Pass 2: Strict auto-match ONLY against unclaimed highest-reasoning release representatives
  const remainingSheets = [...sheetModels]
    .filter((s) => !usedSheetRows.has(s.sheetRowNumber))
    .sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);

  for (const sheet of remainingSheets) {
    if (usedSheetRows.has(sheet.sheetRowNumber)) continue;

    let bestAa: AaLeaderboardModel | null = null;
    let bestScore = 0;

    for (const aa of topVariants) {
      if (
        usedReleaseSlugs.has(aa.releaseSlug) ||
        ignoredSet.has(aa.id) ||
        ignoredSet.has(aa.releaseSlug)
      ) {
        continue;
      }
      const score = scoreAaCandidateForSheet(aa, sheet);
      if (score >= 820 && score > bestScore) {
        bestScore = score;
        bestAa = aa;
      }
    }

    if (bestAa) {
      usedSheetRows.add(sheet.sheetRowNumber);
      usedReleaseSlugs.add(bestAa.releaseSlug);
      resolvedMatches.set(bestAa.id, sheet);
      matchSourceByAaId.set(bestAa.id, 'auto');
    }
  }

  // Build diffs ONLY for matched highest-reasoning representatives
  const diffs: AaDiffItem[] = [];
  for (const aa of topVariants) {
    const matchedSheet = resolvedMatches.get(aa.id);
    if (!matchedSheet) continue;

    const matchSource = matchSourceByAaId.get(aa.id) || 'auto';
    const aaSuffixTier = detectEffortTier(aa.suffix);
    const sheetEffortLevel =
      extractReasoningLevelFromParentheses(matchedSheet.aaModelName || '') ??
      extractReasoningLevelFromParentheses(matchedSheet.displayName) ??
      extractReasoningLevelFromParentheses(matchedSheet.name);
    const sheetEffortTier = sheetEffortLevel ? detectEffortTier(sheetEffortLevel) : null;
    // When AA archives an older release, sometimes only a lower-effort variant (Medium / Low /
    // Non-reasoning) remains in the JSON archives while the top reasoning variant was removed
    // (e.g. GPT-5.2 (Medium) or Claude 3.7 Sonnet (Non-reasoning)). Never overwrite or fill a
    // full/higher-reasoning Sheet row with a deprecated lower-effort archive remnant unless
    // the Sheet row explicitly targets that same tier or was manually mapped by the user.
    const isDeprecatedLowerEffortRemnant =
      matchSource !== 'manual' &&
      aa.deprecated &&
      (aaSuffixTier === 'nonreasoning' ||
        aaSuffixTier === 'minimal' ||
        aaSuffixTier === 'low' ||
        aaSuffixTier === 'medium') &&
      sheetEffortTier !== aaSuffixTier;

    const effectiveLiveScores: AaMetricValues = isDeprecatedLowerEffortRemnant
      ? {
          iq: null,
          nonHallucination: null,
          accuracy: null,
          mmmuPro: null,
          mlcr: null,
          excelAgent: null,
        }
      : {
          ...aa.scores,
          // For verified text-only (blind) models, MMMU-Pro is structurally 0 (no image input).
          mmmuPro:
            aa.scores.mmmuPro !== null
              ? aa.scores.mmmuPro
              : aa.hasImageInput === false
              ? 0
              : null,
        };

    const metricDiffs = AA_METRIC_KEYS.map((metric) =>
      evaluateMetricDiff(
        metric,
        effectiveLiveScores[metric],
        matchedSheet.scores[metric],
        matchedSheet.boldMask[metric]
      )
    );
    const actionableMetricCount = metricDiffs.filter(
      (m) => m.status === 'missing' || m.status === 'overwrite_estimate' || m.status === 'changed'
    ).length;
    const status = resolveOverallMatchedStatus(metricDiffs);
    const resolvedAaLevel: ReasoningLevel =
      aa.reasoningLevel ??
      resolveCanonicalReasoningLevel({
        isReasoning: aa.isReasoning,
        suffix: aa.suffix,
        name: aa.name,
      });

    diffs.push({
      aaId: aa.id,
      aaName: aa.name,
      releaseSlug: aa.releaseSlug,
      releaseName: aa.releaseName,
      suffix: aa.suffix,
      creator: aa.creator,
      isReasoning: aa.isReasoning,
      reasoningLevel: resolvedAaLevel,
      sheetIsReasoning: matchedSheet.isReasoning ?? null,
      sheetReasoningLevel: matchedSheet.reasoningLevel ?? null,
      reasoningNeedsUpdate:
        !isDeprecatedLowerEffortRemnant &&
        matchedSheet.reasoningLevel !== resolvedAaLevel,
      isOpenWeights: aa.isOpenWeights,
      hasImageInput: aa.hasImageInput ?? null,
      rank: aa.rank,
      liveScores: effectiveLiveScores,
      status,
      matchSource,
      matchedModelId: matchedSheet.id,
      matchedDisplayName: matchedSheet.displayName,
      sheetRowNumber: matchedSheet.sheetRowNumber,
      metricDiffs,
      actionableMetricCount,
      reason: isDeprecatedLowerEffortRemnant
        ? `AA-Archiv enthält nur noch die niedrigere Stufe (${aa.suffix}) — Sheet-Zeile bleibt geschützt.`
        : actionableMetricCount > 0
        ? `${actionableMetricCount} von 6 AA-Indizes aktualisierbar.`
        : 'Alle verfügbaren AA-Indizes sind synchron.',
    });
  }

  // Pass 3: All unmatched releases (active + deprecated archive models) with at least 1 AA metric
  // so the user can decide case-by-case whether to add, map, or persistently ignore them.
  const candidateUnmatched = topVariants
    .filter((aa) => {
      if (usedReleaseSlugs.has(aa.releaseSlug)) return false;
      if (ignoredSet.has(aa.id) || ignoredSet.has(aa.releaseSlug)) return true;
      return countPopulatedMetrics(aa.scores) >= 1;
    })
    .sort((a, b) => {
      if (a.deprecated !== b.deprecated) return a.deprecated ? 1 : -1;
      const iqDiff = (b.scores.iq ?? -1) - (a.scores.iq ?? -1);
      if (iqDiff !== 0) return iqDiff;
      return countPopulatedMetrics(b.scores) - countPopulatedMetrics(a.scores);
    });

  for (const aa of candidateUnmatched) {
    const isIgnored = ignoredSet.has(aa.id) || ignoredSet.has(aa.releaseSlug);
    const effectiveLiveScores: AaMetricValues = {
      ...aa.scores,
      mmmuPro:
        aa.scores.mmmuPro !== null
          ? aa.scores.mmmuPro
          : aa.hasImageInput === false
          ? 0
          : null,
    };
    const metricDiffs: AaMetricDiffItem[] = AA_METRIC_KEYS.map((metric) => ({
      metric,
      liveScore: effectiveLiveScores[metric],
      currentScore: null,
      currentIsBold: null,
      status: effectiveLiveScores[metric] !== null ? 'missing' : 'unavailable',
    }));
    const resolvedAaLevel: ReasoningLevel =
      aa.reasoningLevel ??
      resolveCanonicalReasoningLevel({
        isReasoning: aa.isReasoning,
        suffix: aa.suffix,
        name: aa.name,
      });

    diffs.push({
      aaId: aa.id,
      aaName: aa.name,
      releaseSlug: aa.releaseSlug,
      releaseName: aa.releaseName,
      suffix: aa.suffix,
      creator: aa.creator,
      isReasoning: aa.isReasoning,
      reasoningLevel: resolvedAaLevel,
      sheetIsReasoning: null,
      sheetReasoningLevel: null,
      reasoningNeedsUpdate: false,
      isOpenWeights: aa.isOpenWeights,
      hasImageInput: aa.hasImageInput ?? null,
      rank: aa.rank,
      liveScores: effectiveLiveScores,
      status: isIgnored ? 'ignored' : 'new_unmatched',
      matchedModelId: null,
      matchedDisplayName: null,
      sheetRowNumber: null,
      metricDiffs,
      actionableMetricCount: countPopulatedMetrics(effectiveLiveScores),
      reason: isIgnored
        ? 'Vom Benutzer ignoriert.'
        : aa.deprecated
        ? 'Archiviertes (deprecated) AA-Modell — zuordnen, recherchieren oder ignorieren.'
        : 'Neues Modell auf Artificial Analysis — zuordnen oder komplette Zeile recherchieren.',
    });
  }

  // Sort: matched actionable first, then new_unmatched, then unchanged, then ignored
  const statusOrder: Record<AaDiffStatus, number> = {
    overwrite_estimate: 0,
    changed: 1,
    missing: 2,
    new_unmatched: 3,
    unchanged: 4,
    ignored: 5,
  };
  diffs.sort((a, b) => {
    const oa = statusOrder[a.status];
    const ob = statusOrder[b.status];
    if (oa !== ob) return oa - ob;
    return a.rank - b.rank;
  });

  return diffs;
}

function summarizeAaReportCounts(
  totalModels: number,
  totalUniqueReleases: number,
  diffs: AaDiffItem[],
  hasSheetModels: boolean
) {
  const counts = countDiffStatuses(diffs);
  let summaryDe = '';
  let summaryEn = '';

  if (!hasSheetModels) {
    summaryDe = `Live-Daten geladen (${totalUniqueReleases} Releases / ${totalModels} Varianten).`;
    summaryEn = `Live data loaded (${totalUniqueReleases} releases / ${totalModels} variants).`;
  } else if (counts.actionableCount > 0) {
    const partsDe: string[] = [];
    const partsEn: string[] = [];
    if (counts.unmatchedCount > 0) {
      partsDe.push(`${counts.unmatchedCount} neu`);
      partsEn.push(`${counts.unmatchedCount} new`);
    }
    if (counts.missingCount > 0) {
      partsDe.push(`${counts.missingCount} fehlend`);
      partsEn.push(`${counts.missingCount} missing`);
    }
    if (counts.overwriteEstimateCount > 0) {
      partsDe.push(
        counts.overwriteEstimateCount === 1
          ? '1 Schätzwert'
          : `${counts.overwriteEstimateCount} Schätzwerte`
      );
      partsEn.push(`${counts.overwriteEstimateCount} estimate(s)`);
    }
    if (counts.changedCount > 0) {
      partsDe.push(`${counts.changedCount} geändert`);
      partsEn.push(`${counts.changedCount} changed`);
    }
    summaryDe = `${partsDe.join(', ')}.`;
    summaryEn = `${partsEn.join(', ')}.`;
  } else {
    summaryDe = 'Alle 6 AA-Indizes sind aktuell.';
    summaryEn = 'All 6 AA benchmarks are up to date.';
  }

  return { ...counts, summaryDe, summaryEn };
}

function computeRemovedAaMetrics(
  report: AaCheckReport,
  sheetModels: AaSheetModelSnapshot[],
  diffs: AaDiffItem[]
): AaRemovedMetricItem[] {
  const aaById = new Map(report.models.map((m) => [m.id, m]));
  const sheetByRow = new Map(sheetModels.map((s) => [s.sheetRowNumber, s]));
  const removed: AaRemovedMetricItem[] = [];

  for (const diff of diffs) {
    if (typeof diff.sheetRowNumber !== 'number' || diff.sheetRowNumber <= 0) continue;
    const aaModel = aaById.get(diff.aaId);
    if (!aaModel) continue;

    const sheet = sheetByRow.get(diff.sheetRowNumber);
    if (!sheet) continue;

    const isDeprecated = Boolean(aaModel.deprecated);
    const hasAnyOtherLiveMetric = countPopulatedMetrics(aaModel.scores) > 0;

    for (const md of diff.metricDiffs) {
      if (md.status !== 'unavailable') continue;
      const cur = md.currentScore;
      if (cur === null || md.currentIsBold === false) continue;
      // Blind/text-only models recorded as 0 in MMMU-Pro are structurally valid, not removed.
      if (md.metric === 'mmmuPro' && Math.abs(cur) < 0.05) continue;

      // For Intelligence Index (IQ), AA drops old scores on almost all deprecated models
      // during version upgrades (e.g. v5.0 -> v5.1 dropped IQ for 248/250 deprecated models,
      // incl. Claude 4.5 Haiku and Gemini 3.1 Flash-Lite). Leaving them in IQ Raw mixes
      // incompatible benchmark versions, so flag them for cleanup even when deprecated.
      // For the other 5 AA metrics, keep the strict active-model-only guard so valid
      // archived scores are never false-flagged.
      if (md.metric !== 'iq' && (isDeprecated || !hasAnyOtherLiveMetric)) {
        continue;
      }

      removed.push({
        sheetRowNumber: sheet.sheetRowNumber,
        modelId: sheet.id,
        displayName: sheet.displayName,
        aaId: diff.aaId,
        aaName: diff.aaName,
        metric: md.metric,
        currentScore: cur,
        reason: isDeprecated
          ? `Archiviertes AA-Modell hat keinen aktuellen Intelligence-Index-Wert mehr (vermutlich Alt-Wert aus vorheriger Version, Sheet: ${cur}).`
          : `Aktives AA-Modell hat diesen Einzelwert (${cur}) aktuell nicht mehr in der AA-Datenbank.`,
      });
    }
  }

  removed.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  return removed;
}

const runtime = createMonitorRuntime<
  AaLeaderboardModel,
  AaSheetModelSnapshot,
  AaDiffItem,
  AaCheckReport,
  {
    updatedAt: string | null;
    versionLabels: AaVersionLabels;
    underReviewBenchmarks: string[];
    models: AaLeaderboardModel[];
    totalUniqueReleases: number;
    newlyDiscoveredIds: string[];
  }
>({
  label: 'Artificial Analysis',
  cacheFilePath: CACHE_FILE_PATH,
  sourceUrl: AA_LEADERBOARD_URL,
  reportSchemaVersion: 5,
  checkFailureFallbackMessage: 'Artificial Analysis leaderboard check failed.',
  fetchLiveLeaderboard: fetchLiveAaLeaderboard,
  buildDiffs: buildAaDiffs,
  summarizeCounts: (live, diffs, hasSheetModels, existingReport) =>
    summarizeAaReportCounts(
      live.models.length,
      typeof live.totalUniqueReleases === 'number'
        ? live.totalUniqueReleases
        : existingReport?.totalUniqueReleases ?? live.models.length,
      diffs,
      hasSheetModels
    ),
  createReport: ({
    checkedAt,
    nextCheckDueAt,
    live,
    baselineKnownCount,
    trigger,
    diffs,
    counts,
  }) => ({
    checkedAt,
    nextCheckDueAt,
    sourceUpdatedAt: live.updatedAt,
    versionLabels: live.versionLabels,
    underReviewBenchmarks: live.underReviewBenchmarks,
    sourceUrl: AA_LEADERBOARD_URL,
    totalSourceModels: live.models.length,
    totalUniqueReleases: live.totalUniqueReleases,
    baselineKnownCount,
    newlyDiscoveredSourceIds: live.newlyDiscoveredIds,
    trigger,
    models: live.models,
    diffs,
    ...counts,
  }),
  getDiffSourceId: (d) => d.aaId,
  markDiffIgnored: (d) => ({
    ...d,
    status: 'ignored',
    matchedModelId: null,
    matchedDisplayName: null,
    sheetRowNumber: null,
    reason: 'Vom Benutzer ignoriert.',
  }),
  enrichReportWithSheetModels: (report, sheetModels, diffs) => {
    const removedMetrics = computeRemovedAaMetrics(report, sheetModels, diffs);
    return {
      removedMetrics,
      removedCount: removedMetrics.length,
    };
  },
});

function backfillOmittedSmallReleasesInReport(report: AaCheckReport): AaCheckReport {
  if (!Array.isArray(report.models) || !Array.isArray(report.diffs) || report.diffs.length === 0) {
    return report;
  }
  const existingSlugs = new Set(report.diffs.map((d) => d.releaseSlug));
  const existingIds = new Set(report.diffs.map((d) => d.aaId));
  const ignoredSet = new Set(report.ignoredIds || []);
  const { topVariants } = selectHighestReasoningVariantPerRelease(report.models);

  const missingTopReleases = topVariants.filter(
    (aa) =>
      !existingSlugs.has(aa.releaseSlug) &&
      !existingIds.has(aa.id) &&
      (ignoredSet.has(aa.id) ||
        ignoredSet.has(aa.releaseSlug) ||
        countPopulatedMetrics(aa.scores) >= 1)
  );

  if (missingTopReleases.length === 0) {
    return report;
  }

  const nextDiffs: AaDiffItem[] = [...report.diffs];
  for (const aa of missingTopReleases) {
    const isIgnored = ignoredSet.has(aa.id) || ignoredSet.has(aa.releaseSlug);
    const effectiveLiveScores: AaMetricValues = {
      ...aa.scores,
      mmmuPro:
        aa.scores.mmmuPro !== null
          ? aa.scores.mmmuPro
          : aa.hasImageInput === false
          ? 0
          : null,
    };
    const metricDiffs: AaMetricDiffItem[] = AA_METRIC_KEYS.map((metric) => ({
      metric,
      liveScore: effectiveLiveScores[metric],
      currentScore: null,
      currentIsBold: null,
      status: effectiveLiveScores[metric] !== null ? 'missing' : 'unavailable',
    }));

    nextDiffs.push({
      aaId: aa.id,
      aaName: aa.name,
      releaseSlug: aa.releaseSlug,
      releaseName: aa.releaseName,
      suffix: aa.suffix,
      creator: aa.creator,
      isOpenWeights: aa.isOpenWeights,
      hasImageInput: aa.hasImageInput ?? null,
      rank: aa.rank,
      liveScores: effectiveLiveScores,
      status: isIgnored ? 'ignored' : 'new_unmatched',
      matchedModelId: null,
      matchedDisplayName: null,
      sheetRowNumber: null,
      metricDiffs,
      actionableMetricCount: countPopulatedMetrics(effectiveLiveScores),
      reason: isIgnored
        ? 'Vom Benutzer ignoriert.'
        : aa.deprecated
        ? 'Archiviertes (deprecated) AA-Modell — zuordnen, recherchieren oder ignorieren.'
        : 'Neues Modell auf Artificial Analysis — zuordnen oder komplette Zeile recherchieren.',
    });
  }

  const statusOrder: Record<AaDiffStatus, number> = {
    overwrite_estimate: 0,
    changed: 1,
    missing: 2,
    new_unmatched: 3,
    unchanged: 4,
    ignored: 5,
  };
  nextDiffs.sort((a, b) => {
    const oa = statusOrder[a.status];
    const ob = statusOrder[b.status];
    if (oa !== ob) return oa - ob;
    return a.rank - b.rank;
  });

  const counts = summarizeAaReportCounts(
    report.totalSourceModels,
    report.totalUniqueReleases,
    nextDiffs,
    true
  );

  return {
    ...report,
    diffs: nextDiffs,
    ...counts,
  };
}

export async function getAaMonitorStatus(): Promise<AaMonitorStatusResponse> {
  const status = await runtime.getStatus();
  if (status.report) {
    status.report = backfillOmittedSmallReleasesInReport(status.report);
  }
  return status;
}

export async function runAaCheck(options?: {
  models?: AaSheetModelSnapshot[];
  trigger?: 'manual' | 'daily_auto';
  replaceAll?: boolean;
  ignoredIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
}): Promise<AaCheckReport> {
  return runtime.runCheck(options);
}

export async function updateAaPreferences(options: {
  replaceAll?: boolean;
  ignoredIds?: string[];
  ignoreIds?: string[];
  unignoreIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
  unmapIds?: string[];
  models?: AaSheetModelSnapshot[];
}): Promise<AaCheckReport | null> {
  return runtime.updatePreferences(options);
}

