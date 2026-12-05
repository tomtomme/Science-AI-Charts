import { GoogleGenAI, Type } from '@google/genai';
import type {
  AaLeaderboardModel,
  BatchApiModelIdInput,
  BatchApiModelIdResult,
  ModelResearchRequest,
  NewModelRowDraft,
  ResearchedBenchmarkCell,
} from '../src/types/aaMonitor.ts';
import { getCompanyMeta } from '../src/data/companies.ts';
import { DEFAULT_LAB_PLANS } from '../src/data/pricingPlansFallback.ts';
import {
  fetchAaModelModalityInfo,
  fetchLiveAaLeaderboard,
  getAaMonitorStatus,
} from './aaMonitor.ts';
import { getGdpxMonitorStatus } from './gdpxMonitor.ts';
import { getValsMonitorStatus } from './valsMonitor.ts';
import { getSimpleBenchMonitorStatus } from './simpleBenchMonitor.ts';
import { getIntegrityMonitorStatus } from './integrityMonitor.ts';
import { getPricingMonitorStatus } from './pricingMonitor.ts';
import {
  NVIDIA_CHAT_ENDPOINT_URL,
  OPENROUTER_CHAT_ENDPOINT_URL,
  fetchLiveFreeApiCatalog,
  findBestFreeApiCatalogMatch,
  hasOfficialLabFreeApiTier,
} from './freeApiCatalog.ts';
import type { FreeApiCatalogEntry } from '../src/types/freeApiMonitor.ts';
import {
  compactBaseStoryline,
  syncStorylineFreeJaspTag,
} from '../src/utils/storylineUtils.ts';

function normalizeCompact(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bchatgpt[-\s]*/g, 'gpt ')
    .replace(/\bdeepseek\s+v(?=\d)/g, 'deepseek ')
    .replace(/\bqwen(?=\d)/g, 'qwen ')
    .replace(/\bminimax[-\s]*/g, 'minimax ')
    .replace(/\b(\d+)\.0\b/g, '$1')
    .replace(/[^a-z0-9]/g, '');
}

function normalizeTokenKey(raw: string): string {
  const tokens = (raw || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\bchatgpt[-\s]*/g, 'gpt ')
    .replace(/\b(\d+)\.0\b/g, '$1')
    .replace(/(\d+)\.(\d+)/g, '$1_$2')
    .replace(/[^a-z0-9_]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/_/g, '.'));
  if (tokens.length < 2) return '';
  return [...tokens].sort().join('|');
}

function findBestNamedMatch<T>(
  items: T[],
  targetName: string,
  getName: (item: T) => string,
  getScoreRank?: (item: T) => number
): T | null {
  const needle = normalizeCompact(targetName);
  if (!needle || needle.length < 3) return null;

  const exactMatches: T[] = [];
  const prefixMatches: T[] = [];

  for (const item of items) {
    const cand = normalizeCompact(getName(item));
    if (!cand) continue;
    if (cand === needle) {
      exactMatches.push(item);
    } else if (
      needle.length >= 6 &&
      cand.length >= 6 &&
      ((cand.startsWith(needle) && /^\d{4}$/.test(cand.slice(needle.length))) ||
        (needle.startsWith(cand) && /^\d{4}$/.test(needle.slice(cand.length))))
    ) {
      prefixMatches.push(item);
    }
  }

  const pool = exactMatches.length > 0 ? exactMatches : prefixMatches;
  if (pool.length === 0) return null;
  if (pool.length === 1 || !getScoreRank) return pool[0];
  return [...pool].sort((a, b) => getScoreRank(b) - getScoreRank(a))[0];
}

function sanitizeHttpUrl(raw: unknown): string {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^https?:\/\/[^\s]+$/i.test(s)) return s;
  return '';
}

function sanitizeChatLink(raw: unknown, isPaidOnly: boolean): string {
  const s = String(raw || '').trim();
  if (s.toLowerCase() === 'paid') return 'paid';
  const url = sanitizeHttpUrl(s);
  if (url) return url;
  return isPaidOnly ? 'paid' : '';
}

function sanitizeIsoDate(raw: unknown, fallback: string): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}$/.test(s)) return `${s}-01`;
  return fallback;
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = (raw || '').trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function cleanCanonicalModelName(rawName: string): string {
  return (rawName || '')
    .replace(/\s*\((?:max|xhigh|high|medium|med|low|default fallback|non-reasoning)[^)]*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function defaultDisplayNameColB(canonicalName: string, companyName: string): string {
  if (
    companyName.toLowerCase() === 'openai' &&
    /^gpt[-\s]/i.test(canonicalName) &&
    !/^chatgpt/i.test(canonicalName)
  ) {
    return canonicalName.replace(/^gpt/i, 'ChatGPT');
  }
  return canonicalName;
}

function makeBenchCell(
  value: number | null | undefined,
  isOfficial: boolean,
  source?: string
): ResearchedBenchmarkCell {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return { value: null, isOfficial: false };
  }
  return {
    value: Math.round(value * 100) / 100,
    isOfficial,
    ...(source ? { source } : {}),
  };
}

interface OpenRouterRawModel {
  id: string;
  canonical_slug?: string;
  name?: string;
  created?: number;
  description?: string;
  context_length?: number;
  hugging_face_id?: string | null;
  pricing?: {
    prompt?: string;
    completion?: string;
  };
}

interface ModelsDevCompactEntry {
  id: string;
  name: string;
  releaseDate: string | null;
}

interface NvidiaNimEntry {
  id: string;
  displayName?: string;
  isLiveEndpoint: boolean;
}

interface LiveWebModelEvidence {
  aaFaqReleaseDate: string | null;
  officialReleaseDate: string | null;
  openRouterReleaseDate: string | null;
  huggingFaceReleaseDate: string | null;
  releaseDate: string | null;
  releaseDateSource: string | null;
  officialApiModelId: string | null;
  nvidiaApiModelId: string | null;
  nvidiaFreeEntry: FreeApiCatalogEntry | null;
  openRouterFreeEntry: FreeApiCatalogEntry | null;
  description: string | null;
  huggingFaceId: string | null;
  openRouterId: string | null;
  hasFreeOpenRouterTier: boolean;
  contextLength: number | null;
  sources: Array<{ title: string; uri: string }>;
}

const MONTH_NAME_TO_NUM: Record<string, string> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  sept: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

function parseHumanDateToIso(raw: string): string | null {
  const text = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!text) return null;

  const isoDirect = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (isoDirect) return `${isoDirect[1]}-${isoDirect[2]}-${isoDirect[3]}`;

  // "October 23, 2026" or "March 3, 2026" or "Oct 23 2026"
  const mdy = text.match(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i);
  if (mdy) {
    const mm = MONTH_NAME_TO_NUM[mdy[1].toLowerCase()];
    const dd = mdy[2].padStart(2, '0');
    if (mm && Number(dd) >= 1 && Number(dd) <= 31) {
      return `${mdy[3]}-${mm}-${dd}`;
    }
  }

  // "23 October 2026"
  const dmy = text.match(/\b(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/i);
  if (dmy) {
    const mm = MONTH_NAME_TO_NUM[dmy[2].toLowerCase()];
    const dd = dmy[1].padStart(2, '0');
    if (mm && Number(dd) >= 1 && Number(dd) <= 31) {
      return `${dmy[3]}-${mm}-${dd}`;
    }
  }

  // "October 2026" -> fallback to 1st of month
  const my = text.match(/\b([A-Za-z]{3,9})\.?\s+(\d{4})\b/i);
  if (my) {
    const mm = MONTH_NAME_TO_NUM[my[1].toLowerCase()];
    if (mm) return `${my[2]}-${mm}-01`;
  }

  return null;
}

function deriveAaModelSlugs(aaSlug: string | undefined, canonicalName: string): string[] {
  const out: string[] = [];
  const push = (slug: string) => {
    const clean = slug
      .trim()
      .toLowerCase()
      .replace(/^\/+|\/+$/g, '');
    if (clean && !out.includes(clean)) out.push(clean);
  };
  if (aaSlug) push(aaSlug);
  const derived = canonicalName
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[._/\s]+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (derived) push(derived);
  return out.slice(0, 2);
}

const aaFaqCache = new Map<
  string,
  { fetchedAt: number; releaseDate: string | null; pageUrl: string | null }
>();
const AA_FAQ_CACHE_TTL_MS = 30 * 60 * 1000;

function extractAaFaqReleaseDateFromHtml(html: string): string | null {
  if (!html) return null;

  // Strategy A: Schema.org JSON-LD FAQPage ("When was <Model> released?" -> "<Model> was released on October 23, 2026.")
  const ldJsonRegex = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = ldJsonRegex.exec(html)) !== null) {
    const rawJson = match[1]?.trim();
    if (!rawJson || !rawJson.includes('FAQPage')) continue;
    try {
      const parsed = JSON.parse(rawJson) as {
        '@type'?: string;
        mainEntity?: Array<{
          name?: string;
          acceptedAnswer?: { text?: string };
        }>;
      };
      const entities = Array.isArray(parsed?.mainEntity) ? parsed.mainEntity : [];
      for (const q of entities) {
        const qName = String(q?.name || '');
        const aText = String(q?.acceptedAnswer?.text || '');
        if (/when was .* released/i.test(qName) || /was released on/i.test(aText)) {
          const iso = parseHumanDateToIso(aText);
          if (iso) return iso;
        }
      }
    } catch {
      // Fall through to regex fallback
    }
  }

  // Strategy B: Direct FAQ/body text match
  const directPatterns = [
    /was released on\s+([A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{4}-\d{2}-\d{2}|\d{1,2}\s+[A-Za-z]{3,9}\.?\s+\d{4})/i,
    /released\s+(?:on|in)\s+([A-Za-z]{3,9}\.?\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}|\d{4}-\d{2}-\d{2}|[A-Za-z]{3,9}\s+\d{4})/i,
  ];
  for (const re of directPatterns) {
    const m = html.match(re);
    if (m?.[1]) {
      const iso = parseHumanDateToIso(m[1]);
      if (iso) return iso;
    }
  }

  return null;
}

async function fetchArtificialAnalysisReleaseDate(
  aaSlug: string | undefined,
  canonicalName: string
): Promise<{ releaseDate: string | null; pageUrl: string | null }> {
  const slugs = deriveAaModelSlugs(aaSlug, canonicalName);
  if (slugs.length === 0) return { releaseDate: null, pageUrl: null };

  for (const slug of slugs) {
    const cached = aaFaqCache.get(slug);
    if (cached && Date.now() - cached.fetchedAt < AA_FAQ_CACHE_TTL_MS) {
      if (cached.releaseDate) {
        return { releaseDate: cached.releaseDate, pageUrl: cached.pageUrl };
      }
      continue;
    }

    const pageUrl = `https://artificialanalysis.ai/models/${encodeURIComponent(slug)}`;
    try {
      const res = await fetch(pageUrl, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(8000),
      });
      if (!res.ok) {
        aaFaqCache.set(slug, { fetchedAt: Date.now(), releaseDate: null, pageUrl: null });
        continue;
      }
      const html = await res.text();
      const releaseDate = extractAaFaqReleaseDateFromHtml(html);
      aaFaqCache.set(slug, {
        fetchedAt: Date.now(),
        releaseDate,
        pageUrl: releaseDate ? pageUrl : null,
      });
      if (releaseDate) {
        return { releaseDate, pageUrl };
      }
    } catch {
      // Non-fatal: continue to next slug or fallback source
    }
  }

  return { releaseDate: null, pageUrl: null };
}

let openRouterCache: { fetchedAt: number; models: OpenRouterRawModel[] } | null = null;
const OPENROUTER_CACHE_TTL_MS = 15 * 60 * 1000;

async function fetchOpenRouterCatalog(): Promise<OpenRouterRawModel[]> {
  if (openRouterCache && Date.now() - openRouterCache.fetchedAt < OPENROUTER_CACHE_TTL_MS) {
    return openRouterCache.models;
  }
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return openRouterCache?.models ?? [];
    const json = (await res.json()) as { data?: OpenRouterRawModel[] };
    const models = Array.isArray(json.data) ? json.data : [];
    if (models.length > 0) {
      openRouterCache = { fetchedAt: Date.now(), models };
    }
    return models;
  } catch {
    return openRouterCache?.models ?? [];
  }
}

const MODELS_DEV_KEEP_PROVIDERS = new Set([
  'google',
  'openai',
  'anthropic',
  'xai',
  'mistral',
  'cohere',
  'perplexity',
  'deepseek',
  'alibaba',
  'moonshotai',
  'zhipuai',
  'zai',
  'minimax',
  'stepfun',
  'stepfun-ai',
  'xiaomi',
  'meta',
  'nvidia',
]);

let modelsDevCache: {
  fetchedAt: number;
  byProvider: Map<string, ModelsDevCompactEntry[]>;
} | null = null;
const MODELS_DEV_CACHE_TTL_MS = 30 * 60 * 1000;

async function fetchModelsDevCatalog(): Promise<Map<string, ModelsDevCompactEntry[]>> {
  if (modelsDevCache && Date.now() - modelsDevCache.fetchedAt < MODELS_DEV_CACHE_TTL_MS) {
    return modelsDevCache.byProvider;
  }
  try {
    const res = await fetch('https://models.dev/api.json', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return modelsDevCache?.byProvider ?? new Map();
    const raw = (await res.json()) as Record<
      string,
      {
        models?: Record<
          string,
          { id?: string; name?: string; release_date?: string }
        >;
      }
    >;
    const byProvider = new Map<string, ModelsDevCompactEntry[]>();
    for (const providerKey of MODELS_DEV_KEEP_PROVIDERS) {
      const providerModels = raw?.[providerKey]?.models;
      if (!providerModels || typeof providerModels !== 'object') continue;
      const list: ModelsDevCompactEntry[] = [];
      for (const [fallbackId, entry] of Object.entries(providerModels)) {
        const id = String(entry?.id || fallbackId || '').trim();
        if (!id) continue;
        const name = String(entry?.name || id).trim();
        const rawDate = String(entry?.release_date || '').trim();
        const releaseDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
        list.push({ id, name, releaseDate });
      }
      if (list.length > 0) {
        byProvider.set(providerKey, list);
      }
    }
    if (byProvider.size > 0) {
      modelsDevCache = { fetchedAt: Date.now(), byProvider };
    }
    return byProvider;
  } catch {
    return modelsDevCache?.byProvider ?? new Map();
  }
}

function getOfficialModelsDevProviders(companyName: string, canonicalName: string): string[] {
  const combined = `${companyName} ${canonicalName}`.toLowerCase();
  const out: string[] = [];
  const add = (...keys: string[]) => {
    for (const k of keys) {
      if (!out.includes(k)) out.push(k);
    }
  };
  if (/\bgoogle\b|\bgemini\b|\bgemma\b/.test(combined)) add('google');
  if (/\bopenai\b|\bgpt\b|\bchatgpt\b|\bo[134](?:\b|-)/.test(combined)) add('openai');
  if (/\banthropic\b|\bclaude\b/.test(combined)) add('anthropic');
  if (/\bxai\b|\bx\.ai\b|\bgrok\b|\bspacex/.test(combined)) add('xai');
  if (/\bmistral\b|\bmixtral\b|\bcodestral\b|\bmagistral\b|\bdevstral\b/.test(combined)) add('mistral');
  if (/\bcohere\b|\bcommand\b/.test(combined)) add('cohere');
  if (/\bperplexity\b|\bsonar\b/.test(combined)) add('perplexity');
  if (/\bdeepseek\b/.test(combined)) add('deepseek');
  if (/\balibaba\b|\bqwen\b/.test(combined)) add('alibaba');
  if (/\bmoonshot\b|\bkimi\b/.test(combined)) add('moonshotai');
  if (/\bzhipu\b|\bz\.ai\b|\bglm\b/.test(combined)) add('zhipuai', 'zai');
  if (/\bminimax\b/.test(combined)) add('minimax');
  if (/\bstepfun\b|\bstep[-\s]/.test(combined)) add('stepfun', 'stepfun-ai');
  if (/\bxiaomi\b|\bmimo\b/.test(combined)) add('xiaomi');
  if (/\bmeta\b|\bllama\b/.test(combined)) add('meta');
  if (/\bnvidia\b|\bnemotron\b/.test(combined)) add('nvidia');
  return out;
}

const NON_CHAT_SPECIALTY_RE =
  /(?:^|[-_/])(image|tts|audio|embed|embedding|live|video|transcribe|realtime|whisper|rerank|guard|safety|parse|clip|asr|ocr|vision-only)(?:$|[-_/])/i;

function findBestOfficialProviderMatch(
  byProvider: Map<string, ModelsDevCompactEntry[]>,
  companyName: string,
  canonicalName: string
): ModelsDevCompactEntry | null {
  const providers = getOfficialModelsDevProviders(companyName, canonicalName);
  if (providers.length === 0) return null;

  const needle = normalizeCompact(canonicalName);
  const needleTokens = normalizeTokenKey(canonicalName);
  if (!needle || needle.length < 3) return null;
  const targetWantsSpecialty = NON_CHAT_SPECIALTY_RE.test(canonicalName);

  const candidates: Array<{ entry: ModelsDevCompactEntry; score: number }> = [];

  for (let pIdx = 0; pIdx < providers.length; pIdx++) {
    const entries = byProvider.get(providers[pIdx]) ?? [];
    for (const entry of entries) {
      const cleanName = entry.name.replace(/\s*\(latest\)\s*$/i, '').trim();
      const idCore = entry.id.includes('/') ? entry.id.split('/').slice(1).join('/') : entry.id;
      const cId = normalizeCompact(idCore);
      const cName = normalizeCompact(cleanName);

      // Also test stripping trailing "-preview" or "-YYYYMMDD" or "-YYYY-MM-DD" on ID
      const idNoDate = idCore
        .replace(/-(?:20\d{2}-?\d{2}-?\d{2}|20\d{2}|preview|latest)$/i, '')
        .trim();
      const cIdNoDate = normalizeCompact(idNoDate);
      const tId = needleTokens ? normalizeTokenKey(idCore) : '';
      const tName = needleTokens ? normalizeTokenKey(cleanName) : '';

      let score = 0;
      if (cId === needle || cName === needle) {
        score = 1000;
      } else if (cIdNoDate === needle) {
        score = 920;
      } else if (needleTokens && (tId === needleTokens || tName === needleTokens)) {
        score = 910;
      } else if (
        needle.length >= 6 &&
        ((cId.startsWith(needle) && /^(?:preview|latest|\d{4,8})$/.test(cId.slice(needle.length))) ||
          (cName.startsWith(needle) && /^\d{4}$/.test(cName.slice(needle.length))))
      ) {
        score = 860;
      }

      if (score === 0) continue;

      if (!targetWantsSpecialty && NON_CHAT_SPECIALTY_RE.test(entry.id)) {
        score -= 400;
      }
      // Prefer canonical un-dated alias (e.g. "gemini-3.1-flash-lite" over "gemini-3.1-flash-lite-20260507")
      if (/-20\d{2}/.test(entry.id)) score -= 40;
      if (/-preview\b/i.test(entry.id)) score -= 25;
      if (/-latest$/i.test(entry.id) && cId !== needle) score -= 20;
      if (pIdx === 0) score += 15;
      if (entry.releaseDate) score += 5;

      candidates.push({ entry, score });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].score >= 700 ? candidates[0].entry : null;
}

let nvidiaNimCache: { fetchedAt: number; entries: NvidiaNimEntry[] } | null = null;
const NVIDIA_NIM_CACHE_TTL_MS = 20 * 60 * 1000;

async function fetchNvidiaNimCatalog(
  modelsDevByProvider: Map<string, ModelsDevCompactEntry[]>
): Promise<NvidiaNimEntry[]> {
  if (nvidiaNimCache && Date.now() - nvidiaNimCache.fetchedAt < NVIDIA_NIM_CACHE_TTL_MS) {
    return nvidiaNimCache.entries;
  }

  const byId = new Map<string, NvidiaNimEntry>();
  const slugToDisplayName = new Map<string, string>();

  const [liveRes, mdRes] = await Promise.all([
    fetch('https://integrate.api.nvidia.com/v1/models', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    }).catch(() => null),
    fetch('https://build.nvidia.com/models.md', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'text/markdown,text/plain,*/*',
      },
      signal: AbortSignal.timeout(7000),
    }).catch(() => null),
  ]);

  if (mdRes?.ok) {
    try {
      const mdText = await mdRes.text();
      // Lines like: - [Mistral Large 4](/qc69jvmznzxy/mistral-large-4-1t-a52b.md) — ...
      const lineRe = /^-\s+\[([^\]]+)\]\(\/[^/]+\/([^/)]+)\.md\)/gm;
      let m: RegExpExecArray | null;
      while ((m = lineRe.exec(mdText)) !== null) {
        const displayName = m[1].trim();
        const slugKey = normalizeCompact(m[2].replace(/_/g, '.'));
        if (slugKey && displayName && !slugToDisplayName.has(slugKey)) {
          slugToDisplayName.set(slugKey, displayName);
        }
      }
    } catch {
      // Ignore models.md parse failures
    }
  }

  if (liveRes?.ok) {
    try {
      const json = (await liveRes.json()) as { data?: Array<{ id?: string }> };
      const items = Array.isArray(json?.data) ? json.data : [];
      for (const item of items) {
        const id = String(item?.id || '').trim();
        if (!id) continue;
        const slugPart = id.includes('/') ? id.split('/').slice(1).join('/') : id;
        const displayName = slugToDisplayName.get(normalizeCompact(slugPart));
        byId.set(id.toLowerCase(), {
          id,
          displayName,
          isLiveEndpoint: true,
        });
      }
    } catch {
      // Ignore live endpoint JSON errors
    }
  }

  // Merge secondary NVIDIA NIM catalog entries from models.dev['nvidia']
  const mdNvidia = modelsDevByProvider.get('nvidia') ?? [];
  for (const entry of mdNvidia) {
    const key = entry.id.toLowerCase();
    const existing = byId.get(key);
    if (existing) {
      if (!existing.displayName && entry.name && entry.name !== entry.id) {
        existing.displayName = entry.name;
      }
    } else {
      byId.set(key, {
        id: entry.id,
        displayName: entry.name !== entry.id ? entry.name : undefined,
        isLiveEndpoint: false,
      });
    }
  }

  const entries = Array.from(byId.values());
  if (entries.length > 0) {
    nvidiaNimCache = { fetchedAt: Date.now(), entries };
  }
  return entries.length > 0 ? entries : nvidiaNimCache?.entries ?? [];
}

function findBestNvidiaNimMatch(
  entries: NvidiaNimEntry[],
  targetName: string
): NvidiaNimEntry | null {
  const needle = normalizeCompact(targetName);
  const needleTokens = normalizeTokenKey(targetName);
  if (!needle || needle.length < 3) return null;
  const targetWantsSpecialty = NON_CHAT_SPECIALTY_RE.test(targetName);

  const candidates: Array<{ entry: NvidiaNimEntry; score: number }> = [];

  for (const entry of entries) {
    const slugPart = entry.id.includes('/') ? entry.id.split('/').slice(1).join('/') : entry.id;
    const cSlug = normalizeCompact(slugPart);
    const cDisplay = entry.displayName ? normalizeCompact(entry.displayName) : '';
    const tSlug = needleTokens ? normalizeTokenKey(slugPart) : '';

    let score = 0;
    if (cSlug === needle || (cDisplay && cDisplay === needle)) {
      score = 1000;
    } else if (needleTokens && tSlug === needleTokens) {
      score = 930;
    } else if (
      needle.length >= 6 &&
      cSlug.startsWith(needle) &&
      /^(?:instruct|it|chat|preview|reasoning|v\d|\d+[bmt](?:a\d+[bm])?|a\d+[bm]|\d{4})+$/i.test(
        cSlug.slice(needle.length)
      )
    ) {
      score = 880;
    } else if (
      needle.length >= 6 &&
      cDisplay &&
      ((cDisplay.startsWith(needle) && /^\d{4}$/.test(cDisplay.slice(needle.length))) ||
        (needle.startsWith(cDisplay) && /^\d{4}$/.test(needle.slice(cDisplay.length))))
    ) {
      score = 840;
    }

    if (score === 0) continue;

    if (!targetWantsSpecialty && NON_CHAT_SPECIALTY_RE.test(entry.id)) {
      score -= 400;
    }
    if (entry.isLiveEndpoint) score += 80;

    candidates.push({ entry, score });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].score >= 700 ? candidates[0].entry : null;
}

function deriveOfficialApiIdFromOpenRouter(
  openRouterId: string | null,
  companyName: string
): string | null {
  if (!openRouterId || !openRouterId.includes('/')) return null;
  const [vendorRaw, ...rest] = openRouterId.split('/');
  const vendor = vendorRaw.toLowerCase();
  const slug = rest.join('/').trim();
  if (!slug) return null;

  // Only derive official provider IDs for well-known first-party closed-weight providers
  if (vendor === 'google' || vendor === 'openai' || vendor === 'x-ai' || vendor === 'cohere' || vendor === 'perplexity') {
    return slug;
  }
  if (vendor === 'anthropic') {
    // Anthropic official API uses hyphens between major/minor version numbers (e.g. claude-sonnet-4-6)
    return slug.replace(/(\d+)\.(\d+)/g, '$1-$2');
  }
  if (vendor === 'mistralai' && /mistral/i.test(companyName)) {
    return slug;
  }
  return null;
}

function sanitizeApiModelId(raw: unknown): string {
  const s = String(raw || '').trim().replace(/^["'`]+|["'`]+$/g, '');
  if (!s || /\s/.test(s) || s.length > 120) return '';
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(s)) return '';
  return s;
}

const OFFICIAL_PROVIDER_ENDPOINTS: Record<string, string> = {
  google: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  openai: 'https://api.openai.com/v1/chat/completions',
  anthropic: 'https://api.anthropic.com/v1/messages',
  xai: 'https://api.x.ai/v1/chat/completions',
  mistral: 'https://api.mistral.ai/v1/chat/completions',
  cohere: 'https://api.cohere.com/v2/chat',
  perplexity: 'https://api.perplexity.ai/chat/completions',
  deepseek: 'https://api.deepseek.com/chat/completions',
  alibaba: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1/chat/completions',
  moonshotai: 'https://api.moonshot.ai/v1/chat/completions',
  zhipuai: 'https://api.z.ai/api/paas/v4/chat/completions',
  zai: 'https://api.z.ai/api/paas/v4/chat/completions',
  minimax: 'https://api.minimax.io/v1/chat/completions',
  stepfun: 'https://api.stepfun.com/v1/chat/completions',
  'stepfun-ai': 'https://api.stepfun.com/v1/chat/completions',
  xiaomi: 'https://api.xiaomimimo.com/v1/chat/completions',
  meta: 'https://api.llama.com/v1/chat/completions',
  nvidia: 'https://integrate.api.nvidia.com/v1/chat/completions',
  amazon: 'https://api.nova.amazon.com/v1/chat/completions',
  baidu: 'https://qianfan.baidubce.com/v2/chat/completions',
  bytedance: 'https://ark.cn-beijing.volces.com/api/v3/chat/completions',
  tencent: 'https://api.hunyuan.cloud.tencent.com/v1/chat/completions',
  upstage: 'https://api.upstage.ai/v1/chat/completions',
  ai21: 'https://api.ai21.com/studio/v1/chat/completions',
  zeroone: 'https://api.lingyiwanwu.com/v1/chat/completions',
  reka: 'https://api.reka.ai/v1/chat',
  writer: 'https://api.writer.com/v1/chat',
  inception: 'https://api.inceptionlabs.ai/v1/chat/completions',
  inflection: 'https://api.inflection.ai/external/api/inference',
};

export function resolveApiEndpointUrl(
  apiModelId: string,
  apiModelIdSource: string | undefined,
  companyName: string,
  modelName: string
): string {
  const cleanId = (apiModelId || '').trim();
  if (!cleanId) return '';

  const srcLow = (apiModelIdSource || '').toLowerCase();
  if (srcLow.includes('nvidia')) {
    return 'https://integrate.api.nvidia.com/v1/chat/completions';
  }
  if (srcLow.includes('openrouter') && !srcLow.includes('official api')) {
    return 'https://openrouter.ai/api/v1/chat/completions';
  }
  if (srcLow.includes('hugging face') || srcLow.includes('huggingface')) {
    return 'https://router.huggingface.co/v1/chat/completions';
  }
  if (srcLow.includes('open-weight') && cleanId.includes('/')) {
    return 'https://openrouter.ai/api/v1/chat/completions';
  }

  // Official first-party provider endpoint resolution
  const idLow = cleanId.toLowerCase();
  const combined = `${companyName} ${modelName} ${cleanId}`.toLowerCase();

  // Direct ID prefix checks take highest precedence
  if (/^(?:gemini|gemma)-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.google;
  if (/^(?:gpt-|chatgpt-|o[134](?:-|$))/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.openai;
  if (/^claude-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.anthropic;
  if (/^grok-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.xai;
  if (/^(?:mistral|mixtral|codestral|magistral|devstral|pixtral|ministral)/.test(idLow)) {
    return OFFICIAL_PROVIDER_ENDPOINTS.mistral;
  }
  if (/^command/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.cohere;
  if (/^sonar/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.perplexity;
  if (/^deepseek-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.deepseek;
  if (/^qwen/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.alibaba;
  if (/^(?:kimi-|moonshot-)/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.moonshotai;
  if (/^glm-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.zai;
  if (/^minimax/i.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.minimax;
  if (/^step-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.stepfun;
  if (/^mimo/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.xiaomi;
  if (/^ernie/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.baidu;
  if (/^(?:doubao|seed-)/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.bytedance;
  if (/^hunyuan/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.tencent;
  if (/^(?:nova-|amazon\.nova)/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.amazon;
  if (/^solar-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.upstage;
  if (/^jamba-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.ai21;
  if (/^yi-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.zeroone;
  if (/^reka-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.reka;
  if (/^palmyra-/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.writer;
  if (/^mercury/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.inception;
  if (/^inflection/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.inflection;

  // If still namespaced ("org/model") and not matched above, treat as OpenRouter
  if (cleanId.includes('/')) {
    return 'https://openrouter.ai/api/v1/chat/completions';
  }

  // Fallback to company/model provider inference
  const providers = getOfficialModelsDevProviders(companyName, `${modelName} ${cleanId}`);
  for (const p of providers) {
    if (OFFICIAL_PROVIDER_ENDPOINTS[p]) return OFFICIAL_PROVIDER_ENDPOINTS[p];
  }

  if (/\bbaidu\b|\bernie\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.baidu;
  if (/\bbytedance\b|\bdoubao\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.bytedance;
  if (/\btencent\b|\bhunyuan\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.tencent;
  if (/\bamazon\b|\bnova\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.amazon;
  if (/\bupstage\b|\bsolar\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.upstage;
  if (/\bai21\b|\bjamba\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.ai21;
  if (/\b01\.ai\b|\byi-\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.zeroone;
  if (/\breka\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.reka;
  if (/\bwriter\b|\bpalmyra\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.writer;
  if (/\binception\b|\bmercury\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.inception;
  if (/\binflection\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.inflection;

  return '';
}

function stripOpenRouterVendorPrefix(name: string): string {
  const idx = name.indexOf(':');
  return idx !== -1 && idx < 28 ? name.slice(idx + 1).trim() : name.trim();
}

function findBestOpenRouterMatch(
  models: OpenRouterRawModel[],
  targetName: string
): { primary: OpenRouterRawModel | null; hasFreeVariant: boolean } {
  const needle = normalizeCompact(targetName);
  const needleTokens = normalizeTokenKey(targetName);
  if (!needle || needle.length < 3) return { primary: null, hasFreeVariant: false };

  const candidates: Array<{ model: OpenRouterRawModel; score: number }> = [];
  let hasFreeVariant = false;

  for (const m of models) {
    const idBase = (m.id || '').split(':')[0];
    const idSlug = idBase.includes('/') ? idBase.split('/').slice(1).join('/') : idBase;
    const isVariantSuffix = (m.id || '').includes(':');
    const isFreeSuffix = /:free$/i.test(m.id || '');
    const isBatchOrNitro = /:(batch|nitro|extended|floor|exacto)$/i.test(m.id || '');

    const cleanName = stripOpenRouterVendorPrefix(m.name || '');
    const cName = normalizeCompact(cleanName);
    const cSlug = normalizeCompact(idSlug);
    const tName = needleTokens ? normalizeTokenKey(cleanName) : '';
    const tSlug = needleTokens ? normalizeTokenKey(idSlug) : '';

    let score = 0;
    if (cName === needle || cSlug === needle) {
      score = 1000;
    } else if (needleTokens && (tName === needleTokens || tSlug === needleTokens)) {
      score = 920;
    } else if (
      needle.length >= 6 &&
      ((cName.startsWith(needle) && /^\d{4}$/.test(cName.slice(needle.length))) ||
        (needle.startsWith(cName) && /^\d{4}$/.test(needle.slice(cName.length))) ||
        (cSlug.startsWith(needle) && /^\d{4}$/.test(cSlug.slice(needle.length))) ||
        (needle.startsWith(cSlug) && /^\d{4}$/.test(needle.slice(cSlug.length))))
    ) {
      score = 820;
    }

    if (score === 0) continue;
    if (isFreeSuffix || m.pricing?.prompt === '0') {
      hasFreeVariant = true;
    }
    if (!isVariantSuffix) score += 60;
    if (isBatchOrNitro) score -= 120;
    if (m.description && m.description.length > 30) score += 20;
    if (m.hugging_face_id) score += 10;

    candidates.push({ model: m, score });
  }

  if (candidates.length === 0) return { primary: null, hasFreeVariant: false };
  candidates.sort((a, b) => b.score - a.score);
  return { primary: candidates[0].model, hasFreeVariant };
}

interface HuggingFaceRawModel {
  id: string;
  createdAt?: string;
  likes?: number;
  downloads?: number;
  pipeline_tag?: string;
}

async function fetchHuggingFaceMatch(targetName: string): Promise<HuggingFaceRawModel | null> {
  const query = targetName
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (query.length < 3) return null;

  try {
    const url = `https://huggingface.co/api/models?search=${encodeURIComponent(query)}&limit=8&sort=likes&direction=-1`;
    const res = await fetch(url, {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return null;
    const items = (await res.json()) as HuggingFaceRawModel[];
    if (!Array.isArray(items) || items.length === 0) return null;

    const needle = normalizeCompact(query);
    let best: HuggingFaceRawModel | null = null;
    let bestScore = 0;

    for (const item of items) {
      const repoName = (item.id || '').includes('/')
        ? item.id.split('/').slice(1).join('/')
        : item.id || '';
      const cand = normalizeCompact(repoName);
      if (!cand) continue;
      // Ignore quantized / GGUF / AWQ community derivatives unless nothing else matches
      const isCommunityQuant = /\b(gguf|awq|gptq|fp8|fp4|int4|int8|bnb|mlx|exl2)\b/i.test(item.id);
      let score = 0;
      if (cand === needle) {
        score = 1000;
      } else if (
        needle.length >= 6 &&
        ((cand.startsWith(needle) && /^\d{4}$/.test(cand.slice(needle.length))) ||
          (needle.startsWith(cand) && /^\d{4}$/.test(needle.slice(cand.length))))
      ) {
        score = 800;
      }
      if (score === 0) continue;
      if (isCommunityQuant) score -= 250;
      score += Math.min(100, Math.log10((item.likes ?? 0) + 1) * 25);
      if (score > bestScore) {
        bestScore = score;
        best = item;
      }
    }

    return bestScore >= 700 ? best : null;
  } catch {
    return null;
  }
}

async function gatherFreeLiveWebEvidence(
  canonicalName: string,
  companyName: string,
  aaSlug?: string
): Promise<LiveWebModelEvidence> {
  const [aaFaq, orCatalog, hfMatch, modelsDevByProvider] = await Promise.all([
    fetchArtificialAnalysisReleaseDate(aaSlug, canonicalName),
    fetchOpenRouterCatalog(),
    fetchHuggingFaceMatch(canonicalName),
    fetchModelsDevCatalog(),
  ]);

  const [nvidiaCatalog, freeApiCatalog] = await Promise.all([
    fetchNvidiaNimCatalog(modelsDevByProvider),
    fetchLiveFreeApiCatalog({ openRouterRawCatalog: orCatalog }),
  ]);
  const nvidiaMatch = findBestNvidiaNimMatch(nvidiaCatalog, canonicalName);
  const nvidiaFreeEntry = findBestFreeApiCatalogMatch(
    freeApiCatalog.nvidiaChatFree,
    canonicalName
  );
  const openRouterFreeEntry = findBestFreeApiCatalogMatch(
    freeApiCatalog.openRouterFreeChat,
    canonicalName
  );
  const officialMatch = findBestOfficialProviderMatch(
    modelsDevByProvider,
    companyName,
    canonicalName
  );
  const { primary: orMatch, hasFreeVariant } = findBestOpenRouterMatch(orCatalog, canonicalName);
  const sources: Array<{ title: string; uri: string }> = [];

  if (aaFaq.pageUrl) {
    sources.push({
      title: `Artificial Analysis FAQ: ${canonicalName}`,
      uri: aaFaq.pageUrl,
    });
  } else if (aaSlug) {
    sources.push({
      title: `Artificial Analysis: ${canonicalName}`,
      uri: `https://artificialanalysis.ai/models/${aaSlug}`,
    });
  }

  let openRouterReleaseDate: string | null = null;
  const slugDateMatch = (orMatch?.canonical_slug || '').match(/-(20\d{2})(\d{2})(\d{2})$/);
  if (slugDateMatch) {
    openRouterReleaseDate = `${slugDateMatch[1]}-${slugDateMatch[2]}-${slugDateMatch[3]}`;
  } else if (orMatch?.created && Number.isFinite(orMatch.created)) {
    const iso = new Date(orMatch.created * 1000).toISOString().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) openRouterReleaseDate = iso;
  }

  let huggingFaceReleaseDate: string | null = null;
  if (hfMatch?.createdAt) {
    const iso = String(hfMatch.createdAt).slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) huggingFaceReleaseDate = iso;
  }

  const aaFaqReleaseDate = aaFaq.releaseDate;
  const officialReleaseDate = officialMatch?.releaseDate ?? null;

  let releaseDate: string | null = null;
  let releaseDateSource: string | null = null;
  if (aaFaqReleaseDate) {
    releaseDate = aaFaqReleaseDate;
    releaseDateSource = 'Artificial Analysis FAQ';
  } else if (officialReleaseDate) {
    releaseDate = officialReleaseDate;
    releaseDateSource = 'models.dev';
  } else if (openRouterReleaseDate) {
    releaseDate = openRouterReleaseDate;
    releaseDateSource = 'OpenRouter';
  } else if (huggingFaceReleaseDate) {
    releaseDate = huggingFaceReleaseDate;
    releaseDateSource = 'Hugging Face';
  }

  const huggingFaceId = (orMatch?.hugging_face_id || hfMatch?.id || '').trim() || null;
  const openRouterId = orMatch?.id ? orMatch.id.split(':')[0] : null;
  const nvidiaApiModelId = nvidiaFreeEntry?.apiModelId || nvidiaMatch?.id || null;
  const officialApiModelId = officialMatch?.id || null;

  if (nvidiaFreeEntry) {
    sources.push({
      title: `NVIDIA NIM Free Endpoint: ${nvidiaFreeEntry.apiModelId}`,
      uri: nvidiaFreeEntry.pageUrl,
    });
  } else if (nvidiaApiModelId) {
    sources.push({
      title: `NVIDIA NIM: ${nvidiaApiModelId}`,
      uri: 'https://build.nvidia.com/models?filters=nimType%3Anim_type_preview',
    });
  }
  if (openRouterFreeEntry) {
    sources.push({
      title: `OpenRouter Free: ${openRouterFreeEntry.apiModelId}`,
      uri: openRouterFreeEntry.pageUrl,
    });
  } else if (openRouterId) {
    sources.push({
      title: `OpenRouter: ${orMatch?.name || openRouterId}`,
      uri: `https://openrouter.ai/${openRouterId}`,
    });
  }
  if (huggingFaceId) {
    sources.push({
      title: `Hugging Face: ${huggingFaceId}`,
      uri: `https://huggingface.co/${huggingFaceId}`,
    });
  }

  const description =
    typeof orMatch?.description === 'string' && orMatch.description.trim().length > 15
      ? orMatch.description.replace(/\s+/g, ' ').trim().slice(0, 700)
      : nvidiaFreeEntry?.description || null;

  return {
    aaFaqReleaseDate,
    officialReleaseDate,
    openRouterReleaseDate,
    huggingFaceReleaseDate,
    releaseDate,
    releaseDateSource,
    officialApiModelId,
    nvidiaApiModelId,
    nvidiaFreeEntry,
    openRouterFreeEntry,
    description,
    huggingFaceId,
    openRouterId,
    hasFreeOpenRouterTier: Boolean(openRouterFreeEntry || hasFreeVariant),
    contextLength:
      typeof orMatch?.context_length === 'number' && Number.isFinite(orMatch.context_length)
        ? orMatch.context_length
        : null,
    sources,
  };
}

interface GeminiResearchPayload {
  canonicalName?: string;
  displayNameColB?: string;
  companyName?: string;
  countryFlag?: string;
  releaseDate?: string;
  apiModelId?: string;
  isPaidOnly?: boolean;
  hasFreeApi?: boolean;
  isOpenWeights?: boolean;
  storyline?: string;
  chatLink?: string;
  apiLink?: string;
  priceDeMonthly?: string;
  priceUsMonthly?: string;
}

export async function researchNewModelRowDraft(
  req: ModelResearchRequest
): Promise<NewModelRowDraft> {
  const rawModelName = String(req.modelName || '').trim();
  if (!rawModelName) {
    throw new Error('Model name is required for row research.');
  }

  const todayIso = new Date().toISOString().slice(0, 10);

  // Stage 1: Deterministic cross-monitor aggregation across AA, GDPx, Vals, SimpleBench, Integrity & Pricing
  const [aaStatus, gdpxStatus, valsStatus, sbStatus, intStatus, pricingStatus] =
    await Promise.all([
      getAaMonitorStatus().catch(() => null),
      getGdpxMonitorStatus().catch(() => null),
      getValsMonitorStatus().catch(() => null),
      getSimpleBenchMonitorStatus().catch(() => null),
      getIntegrityMonitorStatus().catch(() => null),
      getPricingMonitorStatus().catch(() => null),
    ]);

  let aaModels: AaLeaderboardModel[] = aaStatus?.report?.models ?? [];
  if (aaModels.length === 0) {
    try {
      const liveAa = await fetchLiveAaLeaderboard([]);
      aaModels = liveAa.models;
    } catch {
      aaModels = [];
    }
  }

  const aaMatch =
    (req.sourceMonitor === 'aa'
      ? aaModels.find((m) => m.id === req.sourceId)
      : null) ??
    findBestNamedMatch(
      aaModels,
      rawModelName,
      (m) => m.releaseName || m.name,
      (m) => m.scores.iq ?? -1
    );

  const gdpxMatch =
    (req.sourceMonitor === 'gdpx'
      ? gdpxStatus?.report?.models.find((m) => m.id === req.sourceId)
      : null) ??
    findBestNamedMatch(gdpxStatus?.report?.models ?? [], rawModelName, (m) => m.name, (m) => m.score);

  const valsMatch =
    (req.sourceMonitor === 'vals'
      ? valsStatus?.report?.models.find((m) => m.id === req.sourceId)
      : null) ??
    findBestNamedMatch(valsStatus?.report?.models ?? [], rawModelName, (m) => m.name, (m) => m.score);

  const sbMatch =
    (req.sourceMonitor === 'simpleBench'
      ? sbStatus?.report?.models.find((m) => m.id === req.sourceId)
      : null) ??
    findBestNamedMatch(
      sbStatus?.report?.models ?? [],
      rawModelName,
      (m) => m.name,
      (m) => m.score
    );

  const intMatch =
    (req.sourceMonitor === 'integrity'
      ? intStatus?.report?.models.find((m) => m.id === req.sourceId)
      : null) ??
    findBestNamedMatch(
      intStatus?.report?.models ?? [],
      rawModelName,
      (m) => m.name,
      (m) => m.score
    );

  const known = req.knownScores ?? {};

  let aaHasImageInput: boolean | null = aaMatch?.hasImageInput ?? null;
  if (aaHasImageInput === null && aaMatch?.releaseSlug && aaMatch.scores.mmmuPro == null) {
    const modInfo = await fetchAaModelModalityInfo(aaMatch.releaseSlug).catch(() => null);
    if (modInfo) aaHasImageInput = modInfo.hasImageInput;
  }
  const mmmuProVal =
    aaMatch?.scores.mmmuPro ?? known.mmmuPro ?? (aaHasImageInput === false ? 0 : null);
  const mmmuProIsOfficial =
    aaMatch?.scores.mmmuPro != null || known.mmmuPro != null || aaHasImageInput === false;
  const mmmuProSource =
    aaMatch?.scores.mmmuPro != null
      ? 'Artificial Analysis'
      : aaHasImageInput === false
      ? 'Artificial Analysis (Text-only)'
      : undefined;

  const benchmarks: NewModelRowDraft['benchmarks'] = {
    iq: makeBenchCell(
      aaMatch?.scores.iq ?? known.iq,
      aaMatch?.scores.iq != null || known.iq != null,
      aaMatch?.scores.iq != null ? 'Artificial Analysis' : undefined
    ),
    nonHallucination: makeBenchCell(
      aaMatch?.scores.nonHallucination ?? known.nonHallucination,
      aaMatch?.scores.nonHallucination != null || known.nonHallucination != null,
      aaMatch?.scores.nonHallucination != null ? 'Artificial Analysis' : undefined
    ),
    accuracy: makeBenchCell(
      aaMatch?.scores.accuracy ?? known.accuracy,
      aaMatch?.scores.accuracy != null || known.accuracy != null,
      aaMatch?.scores.accuracy != null ? 'Artificial Analysis' : undefined
    ),
    mmmuPro: makeBenchCell(mmmuProVal, mmmuProIsOfficial, mmmuProSource),
    mlcr: makeBenchCell(
      aaMatch?.scores.mlcr ?? known.mlcr,
      aaMatch?.scores.mlcr != null || known.mlcr != null,
      aaMatch?.scores.mlcr != null ? 'Artificial Analysis' : undefined
    ),
    excelAgent: makeBenchCell(
      aaMatch?.scores.excelAgent ?? known.excelAgent,
      aaMatch?.scores.excelAgent != null || known.excelAgent != null,
      aaMatch?.scores.excelAgent != null ? 'Artificial Analysis' : undefined
    ),
    gdpx: makeBenchCell(
      gdpxMatch?.score ?? known.gdpx,
      gdpxMatch?.score != null || known.gdpx != null,
      gdpxMatch ? 'GDPx' : undefined
    ),
    vals: makeBenchCell(
      valsMatch?.score ?? known.vals,
      valsMatch?.score != null || known.vals != null,
      valsMatch ? 'Vals Index v2.2' : undefined
    ),
    simpleBench: makeBenchCell(
      sbMatch?.score ?? known.simpleBench,
      sbMatch?.score != null || known.simpleBench != null,
      sbMatch ? 'SimpleBench' : undefined
    ),
    integrity: makeBenchCell(
      intMatch?.score ?? known.integrity,
      intMatch?.score != null || known.integrity != null,
      intMatch ? 'Integrity-Bench' : undefined
    ),
  };

  const baseCanonical = cleanCanonicalModelName(aaMatch?.releaseName || rawModelName);
  const rawCreator =
    req.creatorHint ||
    aaMatch?.creator ||
    gdpxMatch?.lab ||
    valsMatch?.company ||
    sbMatch?.organization ||
    '';

  const existingCompanies = Array.isArray(req.existingCompanies) ? req.existingCompanies : [];
  const matchedExistingCompany = existingCompanies.find((c) => {
    const a = c.name.toLowerCase();
    const b = rawCreator.toLowerCase();
    return Boolean(b) && (a === b || a.includes(b) || b.includes(a));
  });
  const fallbackCompanyMeta = getCompanyMeta(rawCreator || baseCanonical);

  const baseCompanyName = matchedExistingCompany?.name || rawCreator || fallbackCompanyMeta.name;
  const baseFlag = matchedExistingCompany?.flag || fallbackCompanyMeta.flag || '🌐';

  // Stage 1b: Free, zero-API-key live web lookup (AA FAQ + NVIDIA NIM + models.dev + OpenRouter + HuggingFace)
  const webEvidence = await gatherFreeLiveWebEvidence(
    baseCanonical,
    baseCompanyName,
    aaMatch?.releaseSlug
  );
  const hasLiveWebEvidence = Boolean(
    webEvidence.aaFaqReleaseDate ||
      webEvidence.nvidiaApiModelId ||
      webEvidence.officialApiModelId ||
      webEvidence.description ||
      webEvidence.huggingFaceId ||
      webEvidence.openRouterId
  );

  const baseOpenWeights = Boolean(
    req.isOpenWeightsHint ??
      aaMatch?.isOpenWeights ??
      gdpxMatch?.openWeights ??
      Boolean(webEvidence.huggingFaceId)
  );
  const baseReleaseDate = sanitizeIsoDate(
    webEvidence.releaseDate || req.releaseDateHint || sbMatch?.dateAdded || '',
    todayIso
  );

  // Pull lab consumer pricing summary as context for Gemini (live report or fallback defaults)
  const allLabPlans =
    pricingStatus?.report?.labs && pricingStatus.report.labs.length > 0
      ? pricingStatus.report.labs
      : DEFAULT_LAB_PLANS;
  const matchingLabPlans = allLabPlans.filter((plan) => {
    const a = plan.lab.toLowerCase();
    const b = baseCompanyName.toLowerCase();
    return Boolean(b) && (a === b || a.includes(b) || b.includes(a));
  });

  // Stage 2: Free-Tier Gemini synthesis over live-fetched web metadata (NO paid Google Search Grounding required!)
  let researchTier: NewModelRowDraft['researchTier'] = 'deterministic';
  let researchNote: string | undefined;
  const sources: Array<{ title: string; uri: string }> = [...webEvidence.sources];
  let aiResult: GeminiResearchPayload | null = null;

  const ai = getGeminiClient();
  if (ai) {
    const knownCompanyNames = existingCompanies
      .map((c) => `${c.name} (${c.flag})`)
      .slice(0, 35)
      .join(', ');

    const effectiveCtx = aaMatch?.contextWindowTokens || webEvidence.contextLength;

    const contextLines = [
      `Model to populate: "${baseCanonical}" (raw source name: "${rawModelName}")`,
      `Creator hint: "${baseCompanyName}"`,
      `Open weights: ${baseOpenWeights ? 'yes' : 'no'}`,
      webEvidence.releaseDate
        ? `Verified release date (${webEvidence.releaseDateSource || 'catalog'}): ${webEvidence.releaseDate}`
        : '',
      webEvidence.nvidiaFreeEntry
        ? `PRIMARY FREE ENDPOINT — NVIDIA NIM Free Preview (${webEvidence.nvidiaFreeEntry.pageUrl}): ${webEvidence.nvidiaFreeEntry.apiModelId}`
        : webEvidence.nvidiaApiModelId
        ? `Verified NVIDIA NIM API model ID: ${webEvidence.nvidiaApiModelId}`
        : '',
      webEvidence.openRouterFreeEntry
        ? `SECONDARY FREE ENDPOINT — OpenRouter Free (${webEvidence.openRouterFreeEntry.pageUrl}): ${webEvidence.openRouterFreeEntry.apiModelId}`
        : webEvidence.openRouterId
        ? `Verified OpenRouter API model ID (paid): ${webEvidence.openRouterId}`
        : '',
      webEvidence.officialApiModelId
        ? `Verified Official Provider API model ID: ${webEvidence.officialApiModelId}`
        : '',
      webEvidence.description
        ? `Live model description: ${webEvidence.description}`
        : '',
      webEvidence.huggingFaceId
        ? `Verified HuggingFace repo: https://huggingface.co/${webEvidence.huggingFaceId}`
        : '',
      webEvidence.hasFreeOpenRouterTier ? `Free API tier detected on OpenRouter: yes` : '',
      effectiveCtx ? `Context window: ${effectiveCtx} tokens` : '',
      aaMatch?.price1mInputTokens != null
        ? `API price: $${aaMatch.price1mInputTokens}/1M input, $${aaMatch.price1mOutputTokens ?? '?'}/1M output`
        : '',
      matchingLabPlans.length > 0
        ? `Known lab browser plans for ${matchingLabPlans[0].lab}: ${matchingLabPlans
            .map((p) => `${p.planName} (DE: ${p.deMonthly || '-'}, US: ${p.usMonthly || '-'})`)
            .join('; ')}`
        : '',
      knownCompanyNames
        ? `Existing company names in Sheet (prefer exact match if same lab): ${knownCompanyNames}`
        : '',
      `Today's date: ${todayIso}`,
    ]
      .filter(Boolean)
      .join('\n');

    const promptText = `You are helping populate a new row in the "Science-IQ of ChatBots" Google Sheet.
IMPORTANT:
- Keep the exact model name and version "${baseCanonical}" intact — NEVER rename or downgrade the version number even if this is a brand-new release.
- Prioritize the live verified metadata provided in the Context below (Artificial Analysis FAQ release date, free API endpoints, description, links, lab pricing).
- FREE API PRIORITY: For apiModelId and apiLink, ALWAYS prioritize free endpoints in this strict order:
  1. Primary: NVIDIA NIM Free Endpoint (build.nvidia.com/models?filters=nimType%3Anim_type_preview)
  2. Secondary: OpenRouter Free (:free / $0 on openrouter.ai/models?max_output_price=0&max_price=0)
  3. Tertiary: Original LLM-lab free tier (e.g. Google AI Studio, Mistral Free Tier, Cohere Trial)
  4. Fallback: Paid Official API (closed-weight) or OpenRouter/HuggingFace (open-weight) only if no free endpoint exists.
Return ONLY a single valid JSON object matching the schema:
- canonicalName: "${baseCanonical}"
- displayNameColB: Display name without flag or badges for Column B (for OpenAI GPT consumer models use "ChatGPT-...", otherwise exact same as canonicalName)
- companyName: Exact company/lab name matching the Sheet's existing company list if possible
- countryFlag: 2-letter country flag emoji of the lab headquarters (e.g. 🇺🇸, 🇨🇳, 🇫🇷, 🇩🇪, 🇬🇧, 🇯🇵, 🇰🇷)
- releaseDate: Official release date in YYYY-MM-DD format (use the verified release date if given)
- apiModelId: Exact API model identifier string following the Free API Priority above.
- isPaidOnly: true only if consumer web chat is strictly paid-only with no free tier
- hasFreeApi: true if there is a known free API / free playground tier (NVIDIA NIM Free, OpenRouter :free, Google AI Studio, Mistral free tier, etc.)
- isOpenWeights: ${baseOpenWeights}
- storyline: Ultra-short English micro-note (3 to 8 words, HARD MAX 55 characters, NO trailing period). Match the punchy, informal-factual house style of these real entries from the Sheet:
  * "Spanish 358B model based on GLM-5.3"
  * "Vision now included per default"
  * "Diffusion-based instead of transformer tech"
  * "Open-weights from Korea"
  * "A new leader to locally run on your PC"
  * "Cheap US LLM, strong for its size"
  * "Coders only"
  * "Alibaba back in the top 10"
  Mention ONLY one concrete distinguishing fact (parameter size/MoE, local PC suitability, origin country, architecture, vision/modality, coding niche, speed/price, or predecessor).
  STRICTLY FORBIDDEN: generic PR filler ("Flagship", "Advanced", "Next-generation", "High-performing", "State-of-the-art", "Designed for complex tasks", "Delivering strong performance", "Excels at reasoning and coding", or repeating the model name).
  Do NOT include "+free JASP API use" (the app adds/removes that suffix automatically).
- chatLink: Official browser chat/playground URL (https://...) OR literally "paid" if web chat is strictly paid-only, OR "" if API/weights only
- apiLink: Direct URL to the prioritized free API endpoint page (NVIDIA NIM model page -> OpenRouter :free page -> original lab free API console) or fallback API docs/playground URL (https://...)
- priceDeMonthly: Monthly browser chat subscription cost in Germany (e.g. "23€", "0-8€", "90-180€") or "" if free/API-only/no consumer subscription
- priceUsMonthly: Monthly browser chat subscription cost in USA (e.g. "$20", "$0-8", "$100-200") or "" if free/API-only/no consumer subscription

Context:
${contextLines}`;

    let lastErrMsg = '';
    for (const model of ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const) {
      try {
        const res = await ai.models.generateContent({
          model,
          contents: promptText,
          config: {
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                canonicalName: { type: Type.STRING },
                displayNameColB: { type: Type.STRING },
                companyName: { type: Type.STRING },
                countryFlag: { type: Type.STRING },
                releaseDate: { type: Type.STRING },
                apiModelId: { type: Type.STRING },
                isPaidOnly: { type: Type.BOOLEAN },
                hasFreeApi: { type: Type.BOOLEAN },
                isOpenWeights: { type: Type.BOOLEAN },
                storyline: { type: Type.STRING },
                chatLink: { type: Type.STRING },
                apiLink: { type: Type.STRING },
                priceDeMonthly: { type: Type.STRING },
                priceUsMonthly: { type: Type.STRING },
              },
            },
          },
        });
        const parsed = extractJsonObject(res.text || '');
        if (parsed) {
          aiResult = parsed as GeminiResearchPayload;
          researchTier = hasLiveWebEvidence ? 'gemini_grounded' : 'gemini_free';
          break;
        }
      } catch (err) {
        lastErrMsg = err instanceof Error ? err.message : String(err);
      }
    }

    if (!aiResult && lastErrMsg) {
      const isQuota = /429|RESOURCE_EXHAUSTED|quota/i.test(lastErrMsg);
      const isUnavailable = /503|UNAVAILABLE|high demand|overloaded/i.test(lastErrMsg);
      const shortReason = isQuota
        ? 'API-Kontingent (429)'
        : isUnavailable
        ? 'hohe Auslastung (503)'
        : 'nicht erreichbar';
      researchNote = `Gemini momentan ${shortReason} – alle Live-Benchmarks & Katalogdaten (AA/NVIDIA/OpenRouter/HF) wurden direkt übernommen.`;
    }
  } else {
    researchNote =
      'Kein Gemini-API-Key aktiv – Entwurf direkt aus Live-Benchmarks & Katalogdaten (AA/NVIDIA/OpenRouter/HF) erstellt.';
  }

  // Deterministic lab defaults (used whenever LLM omits a field or is in fallback mode)
  const LAB_DEFAULTS: Array<{
    match: RegExp;
    chatLink: string;
    apiLink: string;
    hasFreeApi?: boolean;
  }> = [
    { match: /openai/i, chatLink: 'https://chatgpt.com', apiLink: 'https://platform.openai.com' },
    { match: /anthropic/i, chatLink: 'https://claude.ai', apiLink: 'https://console.anthropic.com' },
    { match: /google/i, chatLink: 'https://gemini.google.com', apiLink: 'https://aistudio.google.com', hasFreeApi: true },
    { match: /xai|x\.ai/i, chatLink: 'https://grok.com', apiLink: 'https://console.x.ai' },
    { match: /deepseek/i, chatLink: 'https://chat.deepseek.com', apiLink: 'https://platform.deepseek.com' },
    { match: /alibaba|qwen/i, chatLink: 'https://chat.qwen.ai', apiLink: 'https://dashscope.console.aliyun.com' },
    { match: /moonshot|kimi/i, chatLink: 'https://www.kimi.com', apiLink: 'https://platform.moonshot.ai' },
    { match: /zhipu|z\.ai|glm/i, chatLink: 'https://chat.z.ai', apiLink: 'https://open.bigmodel.cn' },
    { match: /mistral/i, chatLink: 'https://chat.mistral.ai', apiLink: 'https://console.mistral.ai', hasFreeApi: true },
    { match: /minimax/i, chatLink: 'https://chat.minimax.io', apiLink: 'https://platform.minimax.io' },
    { match: /xiaomi|mimo/i, chatLink: 'https://aistudio.xiaomimimo.com', apiLink: 'https://aistudio.xiaomimimo.com' },
    { match: /stepfun/i, chatLink: 'https://stepfun.ai', apiLink: 'https://platform.stepfun.com' },
    { match: /meta/i, chatLink: 'https://www.meta.ai', apiLink: 'https://llama.developer.meta.com' },
    { match: /cohere/i, chatLink: 'https://coral.cohere.com', apiLink: 'https://dashboard.cohere.com' },
    { match: /bytedance|doubao|seed/i, chatLink: 'https://www.doubao.com', apiLink: 'https://console.volcengine.com' },
    { match: /tencent|hunyuan/i, chatLink: 'https://yuanbao.tencent.com', apiLink: 'https://cloud.tencent.com' },
    { match: /baidu|ernie/i, chatLink: 'https://yiyan.baidu.com', apiLink: 'https://qianfan.cloud.baidu.com' },
    { match: /nvidia/i, chatLink: 'https://build.nvidia.com', apiLink: 'https://build.nvidia.com', hasFreeApi: true },
    { match: /perplexity/i, chatLink: 'https://www.perplexity.ai', apiLink: 'https://docs.perplexity.ai' },
    { match: /inception|mercury/i, chatLink: 'https://chat.inceptionlabs.ai', apiLink: 'https://platform.inceptionlabs.ai' },
  ];

  // Always keep the authoritative leaderboard model name/version so an LLM never downgrades it
  const finalCanonical = baseCanonical;
  const finalCompany = String(aiResult?.companyName || baseCompanyName).trim() || baseCompanyName;
  const matchedLabDefaults = LAB_DEFAULTS.find(
    (d) => d.match.test(finalCompany) || d.match.test(finalCanonical)
  );

  // Pull sensible default DE/US price from known lab plans if LLM didn't return one
  const stdPlan =
    matchingLabPlans.find((p) => p.tierKey === 'standard') ||
    matchingLabPlans.find((p) => p.tierKey === 'pro') ||
    matchingLabPlans[0];
  const defaultPriceDe = stdPlan?.deMonthly || '';
  const defaultPriceUs = stdPlan?.usMonthly || '';

  const finalDisplayColB = defaultDisplayNameColB(finalCanonical, finalCompany);
  const finalFlag =
    String(aiResult?.countryFlag || '').trim() ||
    matchedExistingCompany?.flag ||
    getCompanyMeta(finalCompany).flag ||
    baseFlag;

  // Release Date Priority:
  // 1. Artificial Analysis model page FAQ ("When was <Model> released?")
  // 2. models.dev official provider release_date
  // 3. OpenRouter canonical_slug / created timestamp
  // 4. HuggingFace createdAt
  // 5. Gemini LLM date -> req.releaseDateHint -> SimpleBench -> todayIso
  const llmDate = sanitizeIsoDate(aiResult?.releaseDate, '');
  const finalReleaseDate = webEvidence.releaseDate || llmDate || baseReleaseDate;
  const finalReleaseDateSource =
    webEvidence.releaseDateSource ||
    (llmDate ? 'Gemini' : req.releaseDateHint ? 'Monitor' : undefined);

  const finalIsPaidOnly = Boolean(aiResult?.isPaidOnly ?? false);
  const officialLabFree = hasOfficialLabFreeApiTier(finalCompany, finalCanonical);
  const finalHasFreeApi = Boolean(
    webEvidence.nvidiaFreeEntry ||
      webEvidence.openRouterFreeEntry ||
      officialLabFree.hasFreeTier ||
      webEvidence.hasFreeOpenRouterTier ||
      matchedLabDefaults?.hasFreeApi ||
      (!matchedLabDefaults && aiResult?.hasFreeApi) ||
      false
  );
  const finalIsOpenWeights = Boolean(aiResult?.isOpenWeights ?? baseOpenWeights);

  // API Model Identifier (Col AO), Source (Col AP), Endpoint URL (Col AQ), and API Link (Col Q)
  // STRICT FREE-ENDPOINT PRIORITY (applies to ALL models):
  // 1. Primary: NVIDIA NIM Free Endpoint (build.nvidia.com/models?filters=nimType%3Anim_type_preview)
  // 2. Secondary: OpenRouter Free (:free / $0 on openrouter.ai/models?max_output_price=0&max_price=0)
  // 3. Tertiary: Original LLM-Lab Free Tier (e.g. Google AI Studio, Mistral Free Tier, Cohere Trial)
  // 4. Fallback (Paid APIs): Official provider API (closed-weight) or OpenRouter / Official / HF (open-weight)
  const llmApiModelId = sanitizeApiModelId(aiResult?.apiModelId);
  const derivedOfficialId = deriveOfficialApiIdFromOpenRouter(
    webEvidence.openRouterId,
    finalCompany
  );

  let finalApiModelId = '';
  let finalApiModelIdSource: string | undefined;
  let prioritizedFreeApiLink = '';
  let prioritizedFreeEndpointUrl = '';

  if (webEvidence.nvidiaFreeEntry) {
    finalApiModelId = webEvidence.nvidiaFreeEntry.apiModelId;
    finalApiModelIdSource = 'NVIDIA NIM (Free)';
    prioritizedFreeApiLink = webEvidence.nvidiaFreeEntry.pageUrl;
    prioritizedFreeEndpointUrl = NVIDIA_CHAT_ENDPOINT_URL;
  } else if (webEvidence.openRouterFreeEntry) {
    finalApiModelId = webEvidence.openRouterFreeEntry.apiModelId;
    finalApiModelIdSource = 'OpenRouter (Free)';
    prioritizedFreeApiLink = webEvidence.openRouterFreeEntry.pageUrl;
    prioritizedFreeEndpointUrl = OPENROUTER_CHAT_ENDPOINT_URL;
  } else if (
    officialLabFree.hasFreeTier &&
    (webEvidence.officialApiModelId || derivedOfficialId || llmApiModelId)
  ) {
    finalApiModelId = webEvidence.officialApiModelId || derivedOfficialId || llmApiModelId;
    finalApiModelIdSource = 'Official API (Free Tier)';
    prioritizedFreeApiLink = officialLabFree.apiLink || matchedLabDefaults?.apiLink || '';
  } else if (!finalIsOpenWeights) {
    if (webEvidence.officialApiModelId) {
      finalApiModelId = webEvidence.officialApiModelId;
      finalApiModelIdSource = 'Official API';
    } else if (derivedOfficialId) {
      finalApiModelId = derivedOfficialId;
      finalApiModelIdSource = 'Official API (OpenRouter)';
    } else if (llmApiModelId) {
      finalApiModelId = llmApiModelId;
      finalApiModelIdSource = 'Official API (Gemini)';
    } else if (webEvidence.openRouterId) {
      finalApiModelId = webEvidence.openRouterId;
      finalApiModelIdSource = 'OpenRouter';
    }
  } else {
    if (webEvidence.nvidiaApiModelId) {
      finalApiModelId = webEvidence.nvidiaApiModelId;
      finalApiModelIdSource = 'NVIDIA NIM';
    } else if (webEvidence.openRouterId) {
      finalApiModelId = webEvidence.openRouterId;
      finalApiModelIdSource = 'OpenRouter';
    } else if (webEvidence.officialApiModelId) {
      finalApiModelId = webEvidence.officialApiModelId;
      finalApiModelIdSource = 'Official API';
    } else if (webEvidence.huggingFaceId) {
      finalApiModelId = webEvidence.huggingFaceId;
      finalApiModelIdSource = 'Hugging Face';
    } else if (llmApiModelId) {
      finalApiModelId = llmApiModelId;
      finalApiModelIdSource = 'Gemini';
    }
  }

  const effectiveHasFreeApi = Boolean(
    finalHasFreeApi ||
      /:free$/i.test(finalApiModelId) ||
      (finalApiModelIdSource && /\bfree\b/i.test(finalApiModelIdSource))
  );

  // Build a crisp, non-generic fallback micro-note (3-7 words, <= 55 chars) matching Sheet house style
  const FLAG_COUNTRY_MAP: Record<string, string> = {
    '🇨🇳': 'China',
    '🇫🇷': 'France',
    '🇰🇷': 'Korea',
    '🇪🇸': 'Spain',
    '🇸🇬': 'Singapore',
    '🇩🇪': 'Germany',
    '🇯🇵': 'Japan',
    '🇬🇧': 'UK',
    '🇨🇦': 'Canada',
    '🇦🇪': 'UAE',
    '🇮🇳': 'India',
    '🇮🇱': 'Israel',
  };
  const combinedHint = `${finalCanonical} ${webEvidence.description || ''}`;
  const paramMatch = combinedHint.match(/\b(\d+(?:\.\d+)?[BM])(?:\s+A\d+(?:\.\d+)?B)?\b/i);
  const paramSizeRaw = paramMatch?.[0]?.trim() || '';
  const paramBillions = paramMatch?.[1]?.toUpperCase().endsWith('B')
    ? parseFloat(paramMatch[1])
    : null;
  const isMoe = /\bA\d+(?:\.\d+)?B\b|\bMoE\b|mixture[- ]of[- ]experts/i.test(combinedHint);
  const isDiffusion = /\bdiffusion\b/i.test(combinedHint);
  const isCoderFocused = /\b(?:coder|codestral|devstral|coding[- ]only)\b/i.test(combinedHint);
  const isVisionNative = /\b(?:vision|multimodal|visual)\b/i.test(combinedHint);
  const isSmallTier = /\b(?:mini|nano|lite|micro|small|flash|air)\b/i.test(finalCanonical);
  const countryLabel = FLAG_COUNTRY_MAP[finalFlag] || '';

  let fallbackBaseStoryline = '';
  if (isDiffusion) {
    fallbackBaseStoryline = 'Diffusion-based instead of transformer tech';
  } else if (isCoderFocused) {
    fallbackBaseStoryline = finalIsOpenWeights ? 'Open-weights coding model' : 'Coders only';
  } else if (finalIsOpenWeights && paramBillions !== null && paramBillions <= 35) {
    fallbackBaseStoryline = `Open-weights ${paramSizeRaw} for local PCs`;
  } else if (finalIsOpenWeights && paramSizeRaw) {
    fallbackBaseStoryline = `Open-weights ${paramSizeRaw}${isMoe && !/A\d/i.test(paramSizeRaw) ? ' MoE' : ''}${
      countryLabel ? ` from ${countryLabel}` : ''
    }`;
  } else if (finalIsOpenWeights && countryLabel) {
    fallbackBaseStoryline = `Open-weights from ${countryLabel}`;
  } else if (finalIsOpenWeights) {
    fallbackBaseStoryline = isVisionNative
      ? 'Open-weights with native vision'
      : `Open-weights by ${finalCompany}`;
  } else if (isSmallTier && aaMatch?.price1mInputTokens != null && aaMatch.price1mInputTokens <= 0.6) {
    fallbackBaseStoryline = `Fast, cheap ${finalCompany} tier`;
  } else if (isVisionNative && countryLabel) {
    fallbackBaseStoryline = `Multimodal release from ${countryLabel}`;
  } else if (countryLabel) {
    fallbackBaseStoryline = `New ${finalCompany} model from ${countryLabel}`;
  } else if (isSmallTier) {
    fallbackBaseStoryline = `Fast ${finalCompany} mini variant`;
  } else {
    fallbackBaseStoryline = `New ${finalCompany} release`;
  }

  const GENERIC_STORYLINE_SLOP_RE =
    /^(?:(?:a|an|the)\s+)?(?:flagship|advanced|powerful|next[- ]gen(?:eration)?|cutting[- ]edge|state[- ]of[- ]the[- ]art|high[- ]performing|versatile|comprehensive|innovative|leading)\b|\b(?:designed for (?:complex|various|diverse)|delivers? strong performance|excels at (?:reasoning|coding|math|a wide range)|wide range of tasks)\b/i;

  const rawAiStoryline = compactBaseStoryline(aiResult?.storyline, 60);
  const useAiStoryline =
    rawAiStoryline.length >= 8 && !GENERIC_STORYLINE_SLOP_RE.test(rawAiStoryline);

  const baseStoryline = useAiStoryline
    ? rawAiStoryline
    : compactBaseStoryline(fallbackBaseStoryline, 60);
  const finalStoryline = syncStorylineFreeJaspTag(baseStoryline, effectiveHasFreeApi);

  const fallbackCatalogApiLink = webEvidence.nvidiaFreeEntry
    ? webEvidence.nvidiaFreeEntry.pageUrl
    : webEvidence.openRouterFreeEntry
    ? webEvidence.openRouterFreeEntry.pageUrl
    : webEvidence.nvidiaApiModelId
    ? 'https://build.nvidia.com/models?filters=nimType%3Anim_type_preview'
    : webEvidence.huggingFaceId
    ? `https://huggingface.co/${webEvidence.huggingFaceId}`
    : webEvidence.openRouterId
    ? `https://openrouter.ai/${webEvidence.openRouterId}`
    : '';

  const finalChatLink =
    sanitizeChatLink(aiResult?.chatLink, finalIsPaidOnly) ||
    matchedLabDefaults?.chatLink ||
    '';
  const finalApiLink =
    prioritizedFreeApiLink ||
    sanitizeHttpUrl(aiResult?.apiLink) ||
    matchedLabDefaults?.apiLink ||
    fallbackCatalogApiLink;
  const finalPriceDe = (String(aiResult?.priceDeMonthly || '').trim() || defaultPriceDe).slice(0, 30);
  const finalPriceUs = (String(aiResult?.priceUsMonthly || '').trim() || defaultPriceUs).slice(0, 30);

  const finalApiEndpointUrl =
    prioritizedFreeEndpointUrl ||
    resolveApiEndpointUrl(
      finalApiModelId,
      finalApiModelIdSource,
      finalCompany,
      finalCanonical
    );

  return {
    sourceMonitor: req.sourceMonitor,
    sourceId: req.sourceId,
    sourceName: rawModelName,
    canonicalName: finalCanonical,
    displayNameColB: finalDisplayColB,
    companyName: finalCompany,
    countryFlag: finalFlag,
    releaseDate: finalReleaseDate,
    ...(finalReleaseDateSource ? { releaseDateSource: finalReleaseDateSource } : {}),
    apiModelId: finalApiModelId,
    ...(finalApiModelIdSource ? { apiModelIdSource: finalApiModelIdSource } : {}),
    ...(finalApiEndpointUrl ? { apiEndpointUrl: finalApiEndpointUrl } : {}),
    isPaidOnly: finalIsPaidOnly,
    hasFreeApi: effectiveHasFreeApi,
    isOpenWeights: finalIsOpenWeights,
    storyline: finalStoryline,
    chatLink: finalChatLink,
    apiLink: finalApiLink,
    priceDeMonthly: finalPriceDe,
    priceUsMonthly: finalPriceUs,
    benchmarks,
    researchTier,
    ...(researchNote ? { researchNote } : {}),
    sources,
  };
}

let liteLlmCache: {
  fetchedAt: number;
  byProvider: Map<string, string[]>;
} | null = null;
const LITELLM_CACHE_TTL_MS = 60 * 60 * 1000;

const LITELLM_SKIP_PREFIX_RE =
  /^(?:vertex_ai|bedrock|azure|openrouter|together_ai|fireworks_ai|groq|deepinfra|replicate|sagemaker|huggingface|ollama|vllm|cloudflare|databricks|snowflake|anyscale|watsonx|github|voyage|jina|elevenlabs|assemblyai|deepgram|ft:|batch\/)/i;

const LITELLM_NON_CHAT_RE =
  /(?:^|[-_/])(image|tts|audio|embed|embedding|live|video|transcribe|realtime|whisper|rerank|guard|safety|parse|clip|asr|ocr|moderation|dall-e|sora|search-preview|babbage|davinci|curie|ada)(?:$|[-_/])/i;

function classifyLiteLlmProviderAndId(rawKey: string, rawProvider?: string): { provider: string; id: string } | null {
  if (!rawKey || rawKey === 'sample_spec' || LITELLM_SKIP_PREFIX_RE.test(rawKey)) return null;
  if (rawKey.includes(':') || /\s/.test(rawKey)) return null;

  let provider = String(rawProvider || '').toLowerCase();
  let id = rawKey;

  if (rawKey.includes('/')) {
    const [prefix, ...rest] = rawKey.split('/');
    const pLow = prefix.toLowerCase();
    const restId = rest.join('/');
    if (!restId || restId.includes('/')) return null;

    if (pLow === 'gemini') {
      provider = 'google';
      id = restId;
    } else if (pLow === 'openai') {
      provider = 'openai';
      id = restId;
    } else if (pLow === 'anthropic') {
      provider = 'anthropic';
      id = restId;
    } else if (pLow === 'xai') {
      provider = 'xai';
      id = restId;
    } else if (pLow === 'mistral') {
      provider = 'mistral';
      id = restId;
    } else if (pLow === 'cohere' || pLow === 'cohere_chat') {
      provider = 'cohere';
      id = restId;
    } else if (pLow === 'perplexity') {
      provider = 'perplexity';
      id = restId;
    } else if (pLow === 'deepseek') {
      provider = 'deepseek';
      id = restId;
    } else if (pLow === 'dashscope' || pLow === 'alibaba') {
      provider = 'alibaba';
      id = restId;
    } else if (pLow === 'moonshot') {
      provider = 'moonshotai';
      id = restId;
    } else if (pLow === 'zai' || pLow === 'zhipu') {
      provider = 'zhipuai';
      id = restId;
    } else if (pLow === 'minimax') {
      provider = 'minimax';
      id = restId;
    } else if (pLow === 'amazon' || pLow === 'nova') {
      provider = 'amazon';
      id = restId;
    } else {
      return null;
    }
  } else {
    if (provider === 'openai' || /^(?:gpt-|chatgpt-|o[134](?:-|$))/i.test(id)) {
      provider = 'openai';
    } else if (provider === 'anthropic' || /^claude-/i.test(id)) {
      provider = 'anthropic';
    } else if (provider === 'gemini' || provider === 'google' || /^gemini-/i.test(id)) {
      provider = 'google';
    } else if (provider === 'xai' || /^grok-/i.test(id)) {
      provider = 'xai';
    } else if (provider === 'mistral' || /^(?:mistral-|mixtral-|codestral|pixtral|ministral|magistral|devstral)/i.test(id)) {
      provider = 'mistral';
    } else if (provider === 'cohere' || provider === 'cohere_chat' || /^command/i.test(id)) {
      provider = 'cohere';
    } else if (provider === 'perplexity' || /^sonar/i.test(id)) {
      provider = 'perplexity';
    } else if (provider === 'deepseek' || /^deepseek-/i.test(id)) {
      provider = 'deepseek';
    } else if (/^qwen/i.test(id)) {
      provider = 'alibaba';
    } else if (/^(?:kimi-|moonshot-)/i.test(id)) {
      provider = 'moonshotai';
    } else if (/^glm-/i.test(id)) {
      provider = 'zhipuai';
    } else if (/^minimax/i.test(id)) {
      provider = 'minimax';
    } else {
      return null;
    }
  }

  return { provider, id };
}

async function fetchLiteLlmOfficialCatalog(): Promise<Map<string, string[]>> {
  if (liteLlmCache && Date.now() - liteLlmCache.fetchedAt < LITELLM_CACHE_TTL_MS) {
    return liteLlmCache.byProvider;
  }
  try {
    const res = await fetch(
      'https://raw.githubusercontent.com/BerriAI/litellm/main/model_prices_and_context_window.json',
      {
        headers: {
          'User-Agent': 'Science-AI-Charts/1.0',
          Accept: 'application/json',
        },
        signal: AbortSignal.timeout(9000),
      }
    );
    if (!res.ok) return liteLlmCache?.byProvider ?? new Map();
    const raw = (await res.json()) as Record<string, { litellm_provider?: string; mode?: string }>;
    const byProviderSets = new Map<string, Set<string>>();

    for (const [key, meta] of Object.entries(raw || {})) {
      if (meta?.mode && meta.mode !== 'chat' && meta.mode !== 'completion' && meta.mode !== 'responses') {
        continue;
      }
      const classified = classifyLiteLlmProviderAndId(key, meta?.litellm_provider);
      if (!classified) continue;
      let set = byProviderSets.get(classified.provider);
      if (!set) {
        set = new Set<string>();
        byProviderSets.set(classified.provider, set);
      }
      set.add(classified.id);
    }

    const byProvider = new Map<string, string[]>();
    for (const [prov, set] of byProviderSets.entries()) {
      byProvider.set(prov, Array.from(set));
    }
    if (byProvider.size > 0) {
      liteLlmCache = { fetchedAt: Date.now(), byProvider };
    }
    return byProvider;
  } catch {
    return liteLlmCache?.byProvider ?? new Map();
  }
}

function findBestLiteLlmMatch(
  byProvider: Map<string, string[]>,
  companyName: string,
  targetName: string
): string | null {
  const providers = getOfficialModelsDevProviders(companyName, targetName);
  if (/\bamazon\b|\bnova\b/i.test(`${companyName} ${targetName}`)) {
    if (!providers.includes('amazon')) providers.push('amazon');
  }
  if (providers.length === 0) return null;

  const needle = normalizeCompact(targetName);
  if (!needle || needle.length < 3) return null;
  const targetWantsSpecialty = LITELLM_NON_CHAT_RE.test(targetName);

  const candidates: Array<{ id: string; score: number }> = [];

  for (let pIdx = 0; pIdx < providers.length; pIdx++) {
    const ids = byProvider.get(providers[pIdx]) ?? [];
    for (const id of ids) {
      const cId = normalizeCompact(id);
      const idNoDate = id
        .replace(/-(?:20\d{2}-?\d{2}-?\d{2}|\d{4}|preview|latest|exp|instruct|chat)$/i, '')
        .trim();
      const cIdNoDate = normalizeCompact(idNoDate);

      let score = 0;
      if (cId === needle) {
        score = 1000;
      } else if (cIdNoDate === needle) {
        score = 920;
      } else if (
        needle.length >= 5 &&
        cId.startsWith(needle) &&
        /^(?:preview|latest|exp|v\d|0\d{3}|\d{4,8}|12|20\d{6})$/i.test(cId.slice(needle.length))
      ) {
        score = 860;
      }

      if (score === 0) continue;
      if (!targetWantsSpecialty && LITELLM_NON_CHAT_RE.test(id)) score -= 450;
      if (/-20\d{2}/.test(id) || /-\d{4}$/.test(id)) score -= 45;
      if (/-preview\b|-exp\b/i.test(id)) score -= 25;
      if (/-latest$/i.test(id) && cId !== needle) score -= 15;
      if (pIdx === 0) score += 15;
      score -= Math.min(20, id.length * 0.2);

      candidates.push({ id, score });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].score >= 700 ? candidates[0].id : null;
}

function buildLookupNameCandidates(
  name: string,
  aaModelName?: string,
  companyName?: string
): string[] {
  const out: string[] = [];
  const push = (raw: string | undefined) => {
    const cleaned = String(raw || '').replace(/\s+/g, ' ').trim();
    if (cleaned.length >= 2 && !out.includes(cleaned)) out.push(cleaned);
  };

  const expandAbbrev = (s: string) =>
    s
      .replace(/\bprev\.?$/i, 'Preview')
      .replace(/\bprev\b/i, 'Preview')
      .replace(/\bChatGPT[-\s]+/i, 'GPT-')
      .replace(/\s+/g, ' ')
      .trim();

  const stripAllParens = (s: string) =>
    s
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  if (aaModelName) {
    push(cleanCanonicalModelName(aaModelName));
    push(stripAllParens(aaModelName));
  }
  push(cleanCanonicalModelName(name));
  push(expandAbbrev(cleanCanonicalModelName(name)));
  push(stripAllParens(name));
  push(expandAbbrev(stripAllParens(name)));

  for (const base of [...out]) {
    // Swap "Claude 4.5 Sonnet" <-> "Claude Sonnet 4.5"
    const claudeVerTier = base.match(/^Claude\s+(\d+(?:\.\d+)?)\s+(Opus|Sonnet|Haiku|Fable)(.*)$/i);
    if (claudeVerTier) {
      push(`Claude ${claudeVerTier[2]} ${claudeVerTier[1]}${claudeVerTier[3]}`);
    }
    const claudeTierVer = base.match(/^Claude\s+(Opus|Sonnet|Haiku|Fable)\s+(\d+(?:\.\d+)?)(.*)$/i);
    if (claudeTierVer) {
      push(`Claude ${claudeTierVer[2]} ${claudeTierVer[1]}${claudeTierVer[3]}`);
    }

    // Strip leading company name if duplicated in model name (e.g. "Tencent Hy4" -> "Hy4", "Baidu ERNIE 5.0" -> "ERNIE 5.0")
    if (companyName) {
      const escapedComp = companyName.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (escapedComp.length >= 3) {
        const stripped = base.replace(new RegExp(`^${escapedComp}\\s+`, 'i'), '').trim();
        if (stripped && stripped.length >= 3 && stripped !== base) push(stripped);
      }
    }

    // Strip trailing 4-digit month/day code like "Qwen3.8 Max 0902" -> "Qwen3.8 Max"
    const noShortDate = base.replace(/\s+(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/, '').trim();
    if (noShortDate && noShortDate !== base) push(noShortDate);
  }

  return out;
}

function inferOpenWeightsForBatchRow(
  item: BatchApiModelIdInput,
  aaMatch: AaLeaderboardModel | null,
  orMatch: OpenRouterRawModel | null,
  nvidiaMatch: NvidiaNimEntry | null
): boolean {
  if (typeof aaMatch?.isOpenWeights === 'boolean') return aaMatch.isOpenWeights;
  if (orMatch?.hugging_face_id) return true;

  const combined = `${item.companyName} ${item.name} ${item.aaModelName || ''}`.toLowerCase();

  // Explicitly closed-weight flagship families
  if (/\bgpt-oss\b/.test(combined)) return true;
  if (/\bgemma\b/.test(combined)) return true;
  if (/\b(?:openai|chatgpt|gpt-[34567]|o1|o3|o4)\b/.test(combined)) return false;
  if (/\b(?:anthropic|claude)\b/.test(combined)) return false;
  if (/\b(?:google|gemini|bard|palm)\b/.test(combined)) return false;
  if (/\b(?:xai|x\.ai|spacex|grok)\b/.test(combined) && !/\bgrok[-\s]?1\b/.test(combined)) {
    return false;
  }
  if (/\b(?:perplexity|sonar|amazon|nova|cohere|command\s*a)\b/.test(combined)) return false;
  if (/\bqwen[\d.]*\s*(?:max|plus|turbo|flash)\b/.test(combined)) return false;

  if (nvidiaMatch) return true;

  if (
    /\b(?:llama|deepseek|kimi|nemotron|mixtral|mistral\s*7b|mistral\s*small\s*3|mistral\s*large\s*4|qwen|glm|minimax|phi-|olmo|mimo|step|ling-|dbrx|yi-|falcon|solar|arctic|command\s*r)\b/.test(
      combined
    )
  ) {
    return true;
  }

  return false;
}

export async function resolveBatchApiModelIds(
  inputs: BatchApiModelIdInput[]
): Promise<{
  results: BatchApiModelIdResult[];
  stats: {
    total: number;
    matched: number;
    matchedDeterministic: number;
    matchedGemini: number;
    unmatched: number;
  };
}> {
  const cleanInputs = inputs.filter((item) => item && item.name && item.sheetRowNumber > 0);
  if (cleanInputs.length === 0) {
    return {
      results: [],
      stats: { total: 0, matched: 0, matchedDeterministic: 0, matchedGemini: 0, unmatched: 0 },
    };
  }

  // Load all live public catalogs ONCE in parallel
  const [aaStatus, orCatalog, modelsDevByProvider, liteLlmByProvider] = await Promise.all([
    getAaMonitorStatus().catch(() => null),
    fetchOpenRouterCatalog(),
    fetchModelsDevCatalog(),
    fetchLiteLlmOfficialCatalog(),
  ]);

  let aaModels: AaLeaderboardModel[] = aaStatus?.report?.models ?? [];
  if (aaModels.length === 0) {
    try {
      const liveAa = await fetchLiveAaLeaderboard([]);
      aaModels = liveAa.models;
    } catch {
      aaModels = [];
    }
  }

  const [nvidiaCatalog, freeApiCatalog] = await Promise.all([
    fetchNvidiaNimCatalog(modelsDevByProvider),
    fetchLiveFreeApiCatalog({ openRouterRawCatalog: orCatalog }),
  ]);
  const nvidiaIdSet = new Set([
    ...nvidiaCatalog.map((e) => e.id.toLowerCase()),
    ...freeApiCatalog.nvidiaAllPreview.map((e) => e.apiModelId.toLowerCase()),
  ]);
  const openRouterIdSet = new Set(orCatalog.map((m) => (m.id || '').split(':')[0].toLowerCase()).filter(Boolean));
  const modelsDevIdSet = new Set<string>();
  for (const list of modelsDevByProvider.values()) {
    for (const entry of list) {
      modelsDevIdSet.add(entry.id.toLowerCase());
    }
  }
  const liteLlmIdSet = new Set<string>();
  for (const list of liteLlmByProvider.values()) {
    for (const id of list) {
      liteLlmIdSet.add(id.toLowerCase());
    }
  }

  const inferSourceForKnownId = (
    knownId: string,
    isOpenWeights: boolean,
    existingSource?: string
  ): string => {
    if (existingSource?.trim()) return existingSource.trim();
    const low = knownId.trim().toLowerCase();
    if (!low) return '';
    if (low.endsWith(':free')) return 'OpenRouter (Free)';
    if (isOpenWeights) {
      if (nvidiaIdSet.has(low)) return 'NVIDIA NIM';
      if (openRouterIdSet.has(low)) return 'OpenRouter';
      if (modelsDevIdSet.has(low)) return 'Official API';
      if (liteLlmIdSet.has(low)) return 'Official API (LiteLLM)';
      return low.includes('/') ? 'OpenRouter' : 'Official API';
    }
    if (modelsDevIdSet.has(low)) return 'Official API';
    if (liteLlmIdSet.has(low)) return 'Official API (LiteLLM)';
    if (nvidiaIdSet.has(low)) return 'NVIDIA NIM';
    if (openRouterIdSet.has(low)) return 'OpenRouter';
    return low.includes('/') ? 'OpenRouter' : 'Official API';
  };

  const results: BatchApiModelIdResult[] = [];
  const unresolvedIndices: number[] = [];

  for (let idx = 0; idx < cleanInputs.length; idx++) {
    const item = cleanInputs[idx];
    const candidates = buildLookupNameCandidates(item.name, item.aaModelName, item.companyName);

    let aaMatch: AaLeaderboardModel | null = null;
    for (const cand of candidates) {
      aaMatch = findBestNamedMatch(
        aaModels,
        cand,
        (m) => m.releaseName || m.name,
        (m) => m.scores.iq ?? -1
      );
      if (aaMatch) break;
    }

    let nvidiaFreeMatch: FreeApiCatalogEntry | null = null;
    for (const cand of candidates) {
      nvidiaFreeMatch = findBestFreeApiCatalogMatch(freeApiCatalog.nvidiaChatFree, cand);
      if (nvidiaFreeMatch) break;
    }

    let openRouterFreeMatch: FreeApiCatalogEntry | null = null;
    if (!nvidiaFreeMatch) {
      for (const cand of candidates) {
        openRouterFreeMatch = findBestFreeApiCatalogMatch(freeApiCatalog.openRouterFreeChat, cand);
        if (openRouterFreeMatch) break;
      }
    }

    let orMatch: OpenRouterRawModel | null = null;
    for (const cand of candidates) {
      const found = findBestOpenRouterMatch(orCatalog, cand);
      if (found.primary) {
        orMatch = found.primary;
        break;
      }
    }

    let nvidiaMatch: NvidiaNimEntry | null = null;
    for (const cand of candidates) {
      nvidiaMatch = findBestNvidiaNimMatch(nvidiaCatalog, cand);
      if (nvidiaMatch) break;
    }

    let officialMatch: ModelsDevCompactEntry | null = null;
    for (const cand of candidates) {
      officialMatch = findBestOfficialProviderMatch(modelsDevByProvider, item.companyName, cand);
      if (officialMatch) break;
    }

    let liteLlmId: string | null = null;
    if (!officialMatch) {
      for (const cand of candidates) {
        liteLlmId = findBestLiteLlmMatch(liteLlmByProvider, item.companyName, cand);
        if (liteLlmId) break;
      }
    }

    const openRouterId = orMatch?.id ? orMatch.id.split(':')[0] : null;
    const isOpenWeights = inferOpenWeightsForBatchRow(item, aaMatch, orMatch, nvidiaMatch);
    const derivedOfficial = deriveOfficialApiIdFromOpenRouter(openRouterId, item.companyName);
    const officialFreeTier = hasOfficialLabFreeApiTier(item.companyName, item.name);

    let apiModelId = (item.existingApiModelId || '').trim();
    let apiModelIdSource: string | undefined = (item.existingApiModelSource || '').trim() || undefined;

    if (apiModelId) {
      if (!apiModelIdSource) {
        apiModelIdSource = inferSourceForKnownId(apiModelId, isOpenWeights, item.existingApiModelSource);
      }
    } else if (nvidiaFreeMatch) {
      apiModelId = nvidiaFreeMatch.apiModelId;
      apiModelIdSource = 'NVIDIA NIM (Free)';
    } else if (openRouterFreeMatch) {
      apiModelId = openRouterFreeMatch.apiModelId;
      apiModelIdSource = 'OpenRouter (Free)';
    } else if (officialFreeTier.hasFreeTier && (officialMatch?.id || liteLlmId || derivedOfficial)) {
      apiModelId = officialMatch?.id || liteLlmId || derivedOfficial || '';
      apiModelIdSource = 'Official API (Free Tier)';
    } else if (!isOpenWeights) {
      if (officialMatch?.id) {
        apiModelId = officialMatch.id;
        apiModelIdSource = 'Official API';
      } else if (liteLlmId) {
        apiModelId = liteLlmId;
        apiModelIdSource = 'Official API (LiteLLM)';
      } else if (derivedOfficial) {
        apiModelId = derivedOfficial;
        apiModelIdSource = 'Official API (OpenRouter)';
      } else if (openRouterId) {
        apiModelId = openRouterId;
        apiModelIdSource = 'OpenRouter';
      }
    } else {
      if (nvidiaMatch?.id) {
        apiModelId = nvidiaMatch.id;
        apiModelIdSource = 'NVIDIA NIM';
      } else if (openRouterId) {
        apiModelId = openRouterId;
        apiModelIdSource = 'OpenRouter';
      } else if (officialMatch?.id) {
        apiModelId = officialMatch.id;
        apiModelIdSource = 'Official API';
      } else if (liteLlmId) {
        apiModelId = liteLlmId;
        apiModelIdSource = 'Official API (LiteLLM)';
      }
    }

    const apiEndpointUrl =
      (item.existingApiEndpointUrl || '').trim() ||
      resolveApiEndpointUrl(apiModelId, apiModelIdSource, item.companyName, item.name);

    results.push({
      sheetRowNumber: item.sheetRowNumber,
      name: item.name,
      companyName: item.companyName,
      ...(item.releaseDate ? { releaseDate: item.releaseDate } : {}),
      isOpenWeights,
      apiModelId,
      ...(apiModelIdSource ? { apiModelIdSource } : {}),
      ...(apiEndpointUrl ? { apiEndpointUrl } : {}),
      ...(item.existingApiModelId ? { existingApiModelId: item.existingApiModelId } : {}),
      ...(item.existingApiModelSource ? { existingApiModelSource: item.existingApiModelSource } : {}),
      ...(item.existingApiEndpointUrl ? { existingApiEndpointUrl: item.existingApiEndpointUrl } : {}),
    });

    if (!apiModelId) {
      unresolvedIndices.push(idx);
    }
  }

  let matchedDeterministic = results.length - unresolvedIndices.length;
  let matchedGemini = 0;

  // Stage 2: Optional Gemini batch fallback ONLY for unresolved released models
  const ai = getGeminiClient();
  if (ai && unresolvedIndices.length > 0) {
    const CHUNK_SIZE = 35;
    const chunks: number[][] = [];
    for (let i = 0; i < unresolvedIndices.length; i += CHUNK_SIZE) {
      chunks.push(unresolvedIndices.slice(i, i + CHUNK_SIZE));
    }

    const resolveChunk = async (chunkIndices: number[]) => {
      const payloadList = chunkIndices.map((idx) => {
        const item = cleanInputs[idx];
        const resRow = results[idx];
        return {
          row: item.sheetRowNumber,
          name: item.name,
          aaName: item.aaModelName || '',
          company: item.companyName,
          releaseDate: item.releaseDate || '',
          openWeights: resRow.isOpenWeights,
        };
      });

      const prompt = `Return exact API model identifier strings for the following AI models.
STRICT PRIORITY RULES:
1. If openWeights is false (closed-weight): return the official first-party provider API model ID (e.g. "gemini-3.1-flash-lite", "claude-sonnet-4-6", "gpt-4.5-preview", "grok-3", "ernie-4.5-turbo-128k", "qwen-max").
2. If openWeights is true (open-weight): return the NVIDIA NIM model ID from build.nvidia.com/models if known (format "publisher/model"), otherwise the OpenRouter model ID from openrouter.ai/models (format "publisher/model", e.g. "meta-llama/llama-3.3-70b-instruct", "deepseek/deepseek-r1").
3. CRITICAL: If a model has NO public API model ID (e.g. research-only, browser-only consumer product like Bard/Pi, unreleased, or you are unsure of the exact API string), return "" (empty string). NEVER invent or guess fake IDs.

Models:
${JSON.stringify(payloadList)}`;

      for (const model of ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const) {
        try {
          const response = await ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  items: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        row: { type: Type.INTEGER },
                        apiModelId: { type: Type.STRING },
                      },
                      required: ['row', 'apiModelId'],
                    },
                  },
                },
                required: ['items'],
              },
            },
          });
          const parsed = extractJsonObject(response.text || '') as {
            items?: Array<{ row?: number; apiModelId?: string }>;
          } | null;
          if (!Array.isArray(parsed?.items)) continue;
          const byRow = new Map<number, string>();
          for (const entry of parsed.items) {
            const rNum = Number(entry?.row);
            const cleanId = sanitizeApiModelId(entry?.apiModelId);
            if (Number.isFinite(rNum) && cleanId) {
              byRow.set(rNum, cleanId);
            }
          }
          for (const idx of chunkIndices) {
            const rowNum = results[idx].sheetRowNumber;
            const foundId = byRow.get(rowNum);
            if (foundId && !results[idx].apiModelId) {
              results[idx].apiModelId = foundId;
              const matchedSource = nvidiaIdSet.has(foundId.toLowerCase())
                ? 'NVIDIA NIM'
                : openRouterIdSet.has(foundId.toLowerCase())
                ? 'OpenRouter'
                : results[idx].isOpenWeights
                ? 'Gemini (Open-Weight)'
                : 'Gemini (Official)';
              results[idx].apiModelIdSource = matchedSource;
              const resolvedUrl = resolveApiEndpointUrl(
                foundId,
                matchedSource,
                results[idx].companyName,
                results[idx].name
              );
              if (resolvedUrl) {
                results[idx].apiEndpointUrl = resolvedUrl;
              }
              matchedGemini++;
            }
          }
          break;
        } catch {
          // Try fallback model
        }
      }
    };

    // Process up to 2 chunks concurrently to stay fast and gentle on rate limits
    for (let i = 0; i < chunks.length; i += 2) {
      await Promise.all(chunks.slice(i, i + 2).map((ch) => resolveChunk(ch)));
    }
  }

  const matched = matchedDeterministic + matchedGemini;
  return {
    results,
    stats: {
      total: results.length,
      matched,
      matchedDeterministic,
      matchedGemini,
      unmatched: results.length - matched,
    },
  };
}

