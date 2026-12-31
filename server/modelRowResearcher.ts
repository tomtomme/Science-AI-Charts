import { Type } from '@google/genai';
import {
  extractJsonObject,
  getOptionalGeminiClient as getGeminiClient,
  isGeminiModelCoolingDown,
  isGeminiRateLimitError,
  markGeminiModelRateLimited,
  sanitizeHttpUrl,
} from './utils/geminiPolicy.ts';
import type {
  AaLeaderboardModel,
  ModelResearchRequest,
  NewModelRowDraft,
  ResearchedBenchmarkCell,
} from '../src/types/aaMonitor.ts';
import { getCompanyMeta } from '../src/data/companies.ts';
import { matchMonitoredLabKey } from '../src/data/pricingPlansFallback.ts';
import {
  compareReleaseVariantRank,
  fetchAaModelModalityInfo,
  fetchLiveAaLeaderboard,
  getAaMonitorStatus,
  selectHighestReasoningVariantPerRelease,
} from './aaMonitor.ts';
import { applyKnownModelAliases } from './utils/modelAliases.ts';
import { getRawModelsDevJson, getRawOpenRouterJson } from './utils/modelEvidence.ts';
import { getGdpxMonitorStatus } from './gdpxMonitor.ts';
import { getValsMonitorStatus } from './valsMonitor.ts';
import { getSimpleBenchMonitorStatus } from './simpleBenchMonitor.ts';
import { getIntegrityMonitorStatus } from './integrityMonitor.ts';
import {
  classifyModelPricingLine,
  getActiveLabPlans,
  matchPaidModelToPlan,
} from './pricingMonitor.ts';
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
import { hasPaidChatPrice } from '../src/utils/priceFormat.ts';
import { computeStarterPlanRange } from '../src/utils/starterPlanPricing.ts';

function normalizeCompact(raw: string): string {
  return applyKnownModelAliases(
    (raw || '')
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\bchatgpt[-\s]*/g, 'gpt ')
      .replace(/\bdeepseek\s+v(?=\d)/g, 'deepseek ')
      .replace(/\bqwen(?=\d)/g, 'qwen ')
      .replace(/\bminimax[-\s]*/g, 'minimax ')
      .replace(/\b(\d+)\.0\b/g, '$1')
  ).replace(/[^a-z0-9]/g, '');
}

function normalizeTokenKey(raw: string): string {
  const tokens = applyKnownModelAliases(
    (raw || '')
      .toLowerCase()
      .replace(/\([^)]*\)/g, ' ')
      .replace(/\bchatgpt[-\s]*/g, 'gpt ')
      .replace(/\bqwen(?=\d)/g, 'qwen ')
      .replace(/\b(\d+)\.0\b/g, '$1')
  )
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
  getScoreRank?: (item: T) => number,
  customComparator?: (a: T, b: T) => number
): T | null {
  const needle = normalizeCompact(targetName);
  if (!needle || needle.length < 3) return null;

  const exactMatches: T[] = [];

  for (const item of items) {
    const cand = normalizeCompact(getName(item));
    if (!cand) continue;
    // Strict exact match: NEVER strip or ignore 4-digit date/snapshot tags (e.g. 1214, 1017, 0813),
    // otherwise a brand-new dated checkpoint falsely inherits an older undated leaderboard score.
    if (cand === needle) {
      exactMatches.push(item);
    }
  }

  if (exactMatches.length === 0) return null;
  if (exactMatches.length === 1) return exactMatches[0];
  if (customComparator) return [...exactMatches].sort(customComparator)[0];
  if (!getScoreRank) return exactMatches[0];
  return [...exactMatches].sort((a, b) => getScoreRank(b) - getScoreRank(a))[0];
}

function sanitizeChatLink(raw: unknown): string {
  const s = String(raw || '').trim();
  const low = s.toLowerCase();
  if (!s || low === 'paid' || low.includes('better version') || low.includes('no chat')) {
    return '';
  }
  return sanitizeHttpUrl(s);
}

/**
 * Upgrades bare lab console/developer root URLs (e.g. "https://console.mistral.ai")
 * to the lab's direct API-key management page (e.g. "https://console.mistral.ai/api-keys").
 * Leaves specific model/playground/key subpaths untouched.
 */
const BARE_LAB_API_KEY_UPGRADES: Array<[RegExp, string]> = [
  [/^https?:\/\/console\.mistral\.ai\/?$/i, 'https://console.mistral.ai/api-keys'],
  [/^https?:\/\/admin\.mistral\.ai\/?$/i, 'https://console.mistral.ai/api-keys'],
  [/^https?:\/\/platform\.openai\.com\/?$/i, 'https://platform.openai.com/api-keys'],
  [/^https?:\/\/(?:console\.anthropic\.com|platform\.claude\.com)\/?$/i, 'https://platform.claude.com/settings/keys'],
  [/^https?:\/\/aistudio\.google\.com\/?(?:app\/?)?$/i, 'https://aistudio.google.com/app/api-keys'],
  [/^https?:\/\/platform\.deepseek\.com\/?$/i, 'https://platform.deepseek.com/api_keys'],
  [/^https?:\/\/dashscope\.console\.aliyun\.com\/?$/i, 'https://dashscope.console.aliyun.com/apiKey'],
  [/^https?:\/\/(?:platform\.moonshot\.ai|platform\.kimi\.ai)\/?$/i, 'https://platform.kimi.ai/console/api-keys'],
  [/^https?:\/\/(?:open\.bigmodel\.cn|z\.ai)\/?$/i, 'https://z.ai/manage-apikey/apikey-list'],
  [/^https?:\/\/platform\.minimax\.io\/?$/i, 'https://platform.minimax.io/user-center/basic-information/interface-key'],
  [/^https?:\/\/platform\.xiaomimimo\.com\/?$/i, 'https://platform.xiaomimimo.com/console/api-keys'],
  [/^https?:\/\/platform\.stepfun\.(?:ai|com)\/?$/i, 'https://platform.stepfun.ai/interface-key'],
  [/^https?:\/\/llama\.developer\.meta\.com\/?$/i, 'https://llama.developer.meta.com/api-keys'],
  [/^https?:\/\/dashboard\.cohere\.com\/?$/i, 'https://dashboard.cohere.com/api-keys'],
  [/^https?:\/\/qianfan\.cloud\.baidu\.com\/?$/i, 'https://console.bce.baidu.com/qianfan/ais/console/apiKey'],
  [/^https?:\/\/console\.upstage\.ai\/?$/i, 'https://console.upstage.ai/api-keys'],
  [/^https?:\/\/platform\.inceptionlabs\.ai\/?$/i, 'https://platform.inceptionlabs.ai/dashboard/api-keys'],
  [/^https?:\/\/platform\.agnes-ai\.com\/?$/i, 'https://platform.agnes-ai.com/settings/apiKeys'],
  [/^https?:\/\/platform\.apodex\.ai\/?$/i, 'https://platform.apodex.ai/console/api-keys'],
  [/^https?:\/\/studio\.ai21\.com\/?$/i, 'https://studio.ai21.com/account/api-key'],
  [/^https?:\/\/platform\.reka\.ai\/?$/i, 'https://platform.reka.ai/keys'],
  [/^https?:\/\/(?:dev|app)\.writer\.com\/?$/i, 'https://app.writer.com/api-keys'],
  [/^https?:\/\/docs\.perplexity\.ai\/?$/i, 'https://www.perplexity.ai/account/api/keys'],
  [/^https?:\/\/openrouter\.ai\/?$/i, 'https://openrouter.ai/settings/keys'],
];

export function upgradeToDirectApiKeyUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  for (const [pattern, directUrl] of BARE_LAB_API_KEY_UPGRADES) {
    if (pattern.test(trimmed)) return directUrl;
  }
  return trimmed;
}

const PRIVATE_OR_LOCAL_HOST_RE =
  /^(?:localhost|127(?:\.\d{1,3}){3}|10(?:\.\d{1,3}){3}|169\.254(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7])(?:\.\d{1,3}){2}|0\.0\.0\.0|\[?::1\]?|\[?::\]?|\[?fe[89ab][0-9a-f]:.*|\[?f[cd][0-9a-f]{2}:.*|\[?::ffff:.*|metadata\.google\.internal|.*\.local|.*\.internal)$/i;

function isSafePublicProbeUrl(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    if (!parsed.hostname || PRIVATE_OR_LOCAL_HOST_RE.test(parsed.hostname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Verifies that an LLM-suggested HTTP(S) URL points to a live, reachable public host/page
 * (rejecting 404/410/5xx, DNS failures, timeouts, private/link-local/metadata targets, and
 * redirects pointing to internal addresses).
 * Status 2xx/3xx and bot/auth gates (401/403/405/429) count as reachable.
 */
async function verifyHttpUrlReachable(rawUrl: string): Promise<string> {
  const clean = sanitizeHttpUrl(rawUrl);
  if (!clean) return '';

  const initialParsed = isSafePublicProbeUrl(clean);
  if (!initialParsed) return '';

  const isStatusReachable = (status: number): boolean =>
    (status >= 200 && status < 300) ||
    status === 401 ||
    status === 403 ||
    status === 405 ||
    status === 429;

  const headers = {
    'User-Agent':
      'Mozilla/5.0 (compatible; Science-AI-Charts/1.0; +https://github.com/tomtomme/Science-AI-Charts)',
    Accept: 'text/html,application/xhtml+xml,application/json,*/*;q=0.8',
  };

  const probeWithSafeRedirects = async (method: 'HEAD' | 'GET'): Promise<number | null> => {
    let currentUrl = initialParsed.href;
    for (let hop = 0; hop < 4; hop++) {
      const res = await fetch(currentUrl, {
        method,
        redirect: 'manual',
        headers,
        signal: AbortSignal.timeout(3500),
      });
      if (method === 'GET') {
        await res.body?.cancel().catch(() => {});
      }
      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get('location');
        if (!loc) return res.status;
        const nextUrl = isSafePublicProbeUrl(new URL(loc, currentUrl).href);
        if (!nextUrl) return null;
        currentUrl = nextUrl.href;
        continue;
      }
      return res.status;
    }
    return null;
  };

  try {
    const headStatus = await probeWithSafeRedirects('HEAD');
    if (headStatus !== null) {
      if (isStatusReachable(headStatus)) return clean;
      if (headStatus === 404 || headStatus === 410) return '';
    }
  } catch {
    // Fall through to lightweight GET probe (some hosts drop HEAD connections)
  }

  try {
    const getStatus = await probeWithSafeRedirects('GET');
    return getStatus !== null && isStatusReachable(getStatus) ? clean : '';
  } catch {
    return '';
  }
}

function sanitizeIsoDate(raw: unknown, fallback: string): string {
  const s = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  if (/^\d{4}-\d{2}$/.test(s)) return `${s}-01`;
  return fallback;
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
  providerKey: string;
  providerApiUrl: string | null;
  providerDocUrl: string | null;
}

interface ZenMuxRawModel {
  id: string;
  display_name?: string;
  created?: number;
  owned_by?: string;
  input_modalities?: string[];
  output_modalities?: string[];
  context_length?: number;
  publish_time?: string;
  pricings?: {
    prompt?: Array<{ value?: number }>;
    completion?: Array<{ value?: number }>;
  };
}

interface ZenMuxMatchResult {
  model: ZenMuxRawModel;
  isFree: boolean;
  releaseDate: string | null;
}

interface NvidiaNimEntry {
  id: string;
  displayName?: string;
  isLiveEndpoint: boolean;
}

interface OpenWeightAggregatorEntry {
  id: string;
  displayName?: string;
  type?: string;
  description?: string;
}

interface LiveWebModelEvidence {
  aaFaqReleaseDate: string | null;
  officialReleaseDate: string | null;
  openRouterReleaseDate: string | null;
  zenMuxReleaseDate: string | null;
  huggingFaceReleaseDate: string | null;
  releaseDate: string | null;
  releaseDateSource: string | null;
  officialApiModelId: string | null;
  officialProviderApiUrl: string | null;
  officialProviderDocUrl: string | null;
  liteLlmApiModelId: string | null;
  nvidiaApiModelId: string | null;
  nvidiaFreeEntry: FreeApiCatalogEntry | null;
  openRouterFreeEntry: FreeApiCatalogEntry | null;
  zenMuxId: string | null;
  zenMuxIsFree: boolean;
  zenMuxInputModalities: string[];
  deepInfraId: string | null;
  novitaId: string | null;
  chutesId: string | null;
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
  const withoutEffortParens = canonicalName
    .toLowerCase()
    .replace(
      /\(\s*(?:max|xhigh|high|medium|med|low|minimal|reasoning|non-reasoning|thinking|preview|prev|default)[^)]*\)/gi,
      ' '
    )
    .replace(/[()]/g, ' ')
    .replace(/[._/\s]+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (withoutEffortParens) push(withoutEffortParens);
  const derived = canonicalName
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[._/\s]+/g, '-')
    .replace(/[^a-z0-9-]+/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  if (derived) push(derived);
  return out.slice(0, 3);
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

export async function fetchArtificialAnalysisReleaseDate(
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
  const json = await getRawOpenRouterJson<{ data?: OpenRouterRawModel[] }>(
    OPENROUTER_CACHE_TTL_MS,
    8000
  );
  const models = Array.isArray(json?.data) ? json.data : [];
  if (models.length > 0) {
    openRouterCache = { fetchedAt: Date.now(), models };
    return models;
  }
  return openRouterCache?.models ?? [];
}

const ZENMUX_CHAT_ENDPOINT_URL = 'https://zenmux.ai/api/v1/chat/completions';

let zenMuxCache: { fetchedAt: number; models: ZenMuxRawModel[] } | null = null;
const ZENMUX_CACHE_TTL_MS = 15 * 60 * 1000;

const DEEPINFRA_CHAT_ENDPOINT_URL = 'https://api.deepinfra.com/v1/openai/chat/completions';
const NOVITA_CHAT_ENDPOINT_URL = 'https://api.novita.ai/v3/openai/chat/completions';
const CHUTES_CHAT_ENDPOINT_URL = 'https://llm.chutes.ai/v1/chat/completions';

let deepInfraCache: { fetchedAt: number; entries: OpenWeightAggregatorEntry[] } | null = null;
let novitaCache: { fetchedAt: number; entries: OpenWeightAggregatorEntry[] } | null = null;
let chutesCache: { fetchedAt: number; entries: OpenWeightAggregatorEntry[] } | null = null;
const AGGREGATOR_CACHE_TTL_MS = 15 * 60 * 1000;

async function fetchDeepInfraCatalog(): Promise<OpenWeightAggregatorEntry[]> {
  if (deepInfraCache && Date.now() - deepInfraCache.fetchedAt < AGGREGATOR_CACHE_TTL_MS) {
    return deepInfraCache.entries;
  }
  try {
    const res = await fetch('https://api.deepinfra.com/models/list', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return deepInfraCache?.entries ?? [];
    const raw = (await res.json()) as Array<{
      model_name?: string;
      type?: string;
      description?: string;
    }>;
    if (!Array.isArray(raw)) return deepInfraCache?.entries ?? [];
    const entries: OpenWeightAggregatorEntry[] = [];
    for (const item of raw) {
      const id = String(item?.model_name || '').trim();
      const type = String(item?.type || '').toLowerCase();
      if (!id) continue;
      if (type && type !== 'text-generation' && type !== 'chat' && type !== 'image-text-to-text') {
        continue;
      }
      entries.push({
        id,
        type: type || undefined,
        description:
          typeof item?.description === 'string' && item.description.trim().length > 15
            ? item.description.replace(/\s+/g, ' ').trim().slice(0, 500)
            : undefined,
      });
    }
    if (entries.length > 0) {
      deepInfraCache = { fetchedAt: Date.now(), entries };
    }
    return entries;
  } catch {
    return deepInfraCache?.entries ?? [];
  }
}

async function fetchNovitaCatalog(): Promise<OpenWeightAggregatorEntry[]> {
  if (novitaCache && Date.now() - novitaCache.fetchedAt < AGGREGATOR_CACHE_TTL_MS) {
    return novitaCache.entries;
  }
  try {
    const res = await fetch('https://api.novita.ai/v3/openai/models', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return novitaCache?.entries ?? [];
    const json = (await res.json()) as {
      data?: Array<{ id?: string; title?: string; description?: string }>;
    };
    const items = Array.isArray(json?.data) ? json.data : [];
    const entries: OpenWeightAggregatorEntry[] = [];
    for (const item of items) {
      const id = String(item?.id || '').trim();
      if (!id) continue;
      entries.push({
        id,
        displayName: typeof item?.title === 'string' ? item.title.trim() : undefined,
        description:
          typeof item?.description === 'string' && item.description.trim().length > 15
            ? item.description.replace(/\s+/g, ' ').trim().slice(0, 500)
            : undefined,
      });
    }
    if (entries.length > 0) {
      novitaCache = { fetchedAt: Date.now(), entries };
    }
    return entries;
  } catch {
    return novitaCache?.entries ?? [];
  }
}

async function fetchChutesCatalog(): Promise<OpenWeightAggregatorEntry[]> {
  if (chutesCache && Date.now() - chutesCache.fetchedAt < AGGREGATOR_CACHE_TTL_MS) {
    return chutesCache.entries;
  }
  try {
    const res = await fetch('https://llm.chutes.ai/v1/models', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return chutesCache?.entries ?? [];
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const items = Array.isArray(json?.data) ? json.data : [];
    const entries: OpenWeightAggregatorEntry[] = items
      .map((item) => ({ id: String(item?.id || '').trim() }))
      .filter((item) => Boolean(item.id));
    if (entries.length > 0) {
      chutesCache = { fetchedAt: Date.now(), entries };
    }
    return entries;
  } catch {
    return chutesCache?.entries ?? [];
  }
}

function findBestAggregatorMatch(
  entries: OpenWeightAggregatorEntry[],
  targetName: string
): OpenWeightAggregatorEntry | null {
  const needle = normalizeCompact(targetName);
  const needleTokens = normalizeTokenKey(targetName);
  if (!needle || needle.length < 3) return null;
  const targetWantsSpecialty = NON_CHAT_SPECIALTY_RE.test(targetName);

  const candidates: Array<{ entry: OpenWeightAggregatorEntry; score: number }> = [];

  for (const entry of entries) {
    const slugPart = entry.id.includes('/') ? entry.id.split('/').slice(1).join('/') : entry.id;
    const slugNoQuant = slugPart.replace(/-(?:fp8|bf16|fp16|int4|int8|turbo|tee|instruct|it)$/i, '').trim();
    const cSlug = normalizeCompact(slugPart);
    const cSlugNoQuant = normalizeCompact(slugNoQuant);
    const cDisplay = entry.displayName ? normalizeCompact(entry.displayName) : '';
    const tSlug = needleTokens ? normalizeTokenKey(slugPart) : '';
    const tDisplay = needleTokens && entry.displayName ? normalizeTokenKey(entry.displayName) : '';

    let score = 0;
    if (cSlug === needle || (cDisplay && cDisplay === needle)) {
      score = 1000;
    } else if (cSlugNoQuant === needle) {
      score = 940;
    } else if (needleTokens && (tSlug === needleTokens || tDisplay === needleTokens)) {
      score = 920;
    } else if (
      needle.length >= 6 &&
      ((cSlug.startsWith(needle) && /^(?:\d{4}|instruct|it|fp8|turbo|preview)$/i.test(cSlug.slice(needle.length))) ||
        (needle.startsWith(cSlug) && /^\d{4}$/.test(needle.slice(cSlug.length))))
    ) {
      score = 840;
    }

    if (score === 0) continue;
    if (!targetWantsSpecialty && NON_CHAT_SPECIALTY_RE.test(entry.id)) score -= 400;
    if (/-tee$/i.test(entry.id)) score -= 35;
    if (/-fp8|-int4|-int8/i.test(entry.id)) score -= 20;

    candidates.push({ entry, score });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  return candidates[0].score >= 700 ? candidates[0].entry : null;
}

async function fetchZenMuxCatalog(): Promise<ZenMuxRawModel[]> {
  if (zenMuxCache && Date.now() - zenMuxCache.fetchedAt < ZENMUX_CACHE_TTL_MS) {
    return zenMuxCache.models;
  }
  try {
    const res = await fetch('https://zenmux.ai/api/v1/models', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return zenMuxCache?.models ?? [];
    const json = (await res.json()) as { data?: ZenMuxRawModel[] };
    const models = Array.isArray(json.data) ? json.data : [];
    if (models.length > 0) {
      zenMuxCache = { fetchedAt: Date.now(), models };
    }
    return models;
  } catch {
    return zenMuxCache?.models ?? [];
  }
}

function findBestZenMuxMatch(
  models: ZenMuxRawModel[],
  targetName: string
): ZenMuxMatchResult | null {
  const needle = normalizeCompact(targetName);
  const needleTokens = normalizeTokenKey(targetName);
  if (!needle || needle.length < 3) return null;
  const targetWantsSpecialty = NON_CHAT_SPECIALTY_RE.test(targetName);

  const candidates: Array<{ model: ZenMuxRawModel; score: number; isFree: boolean }> = [];

  for (const m of models) {
    const id = String(m.id || '').trim();
    if (!id) continue;
    // Skip video/image-only generators unless explicitly requested
    const outMods = Array.isArray(m.output_modalities) ? m.output_modalities : [];
    if (outMods.length > 0 && !outMods.includes('text')) continue;

    const idSlug = id.includes('/') ? id.split('/').slice(1).join('/') : id;
    const cleanName = stripOpenRouterVendorPrefix(m.display_name || idSlug);
    const idNoFree = idSlug.replace(/-free$/i, '').trim();

    const cName = normalizeCompact(cleanName);
    const cSlug = normalizeCompact(idSlug);
    const cSlugNoFree = normalizeCompact(idNoFree);
    const tName = needleTokens ? normalizeTokenKey(cleanName) : '';
    const tSlug = needleTokens ? normalizeTokenKey(idSlug) : '';

    let score = 0;
    if (cName === needle || cSlug === needle) {
      score = 1000;
    } else if (cSlugNoFree === needle) {
      score = 960;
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
    if (!targetWantsSpecialty && NON_CHAT_SPECIALTY_RE.test(id)) {
      score -= 400;
    }

    const promptPrice = m.pricings?.prompt?.[0]?.value;
    const compPrice = m.pricings?.completion?.[0]?.value;
    const isFree =
      (typeof promptPrice === 'number' &&
        typeof compPrice === 'number' &&
        promptPrice === 0 &&
        compPrice === 0) ||
      /-free$/i.test(id);
    if (isFree) score += 25;

    candidates.push({ model: m, score, isFree });
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => b.score - a.score);
  if (candidates[0].score < 700) return null;

  const best = candidates[0];
  let releaseDate: string | null = null;
  const pubRaw = String(best.model.publish_time || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(pubRaw)) {
    releaseDate = pubRaw;
  } else if (best.model.created && Number.isFinite(best.model.created)) {
    const iso = new Date(best.model.created * 1000).toISOString().slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) releaseDate = iso;
  }

  return { model: best.model, isFree: best.isFree, releaseDate };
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
  'alibaba-cn',
  'moonshotai',
  'moonshotai-cn',
  'zhipuai',
  'zai',
  'minimax',
  'minimax-cn',
  'stepfun',
  'stepfun-ai',
  'xiaomi',
  'bailing',
  'longcat',
  'byteplus',
  'tencent-tokenhub',
  'inception',
  'upstage',
  'amazon-bedrock',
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
    const raw = await getRawModelsDevJson<
      Record<
        string,
        {
          api?: string;
          doc?: string;
          models?: Record<
            string,
            { id?: string; name?: string; release_date?: string }
          >;
        }
      >
    >(MODELS_DEV_CACHE_TTL_MS, 9000);
    if (!raw || typeof raw !== 'object') return modelsDevCache?.byProvider ?? new Map();
    const byProvider = new Map<string, ModelsDevCompactEntry[]>();
    for (const providerKey of MODELS_DEV_KEEP_PROVIDERS) {
      const providerObj = raw?.[providerKey];
      const providerModels = providerObj?.models;
      if (!providerModels || typeof providerModels !== 'object') continue;
      const providerApiUrl = sanitizeHttpUrl(providerObj?.api) || null;
      const providerDocUrl = sanitizeHttpUrl(providerObj?.doc) || null;
      const list: ModelsDevCompactEntry[] = [];
      for (const [fallbackId, entry] of Object.entries(providerModels)) {
        const id = String(entry?.id || fallbackId || '').trim();
        if (!id) continue;
        const name = String(entry?.name || id).trim();
        const rawDate = String(entry?.release_date || '').trim();
        const releaseDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : null;
        list.push({
          id,
          name,
          releaseDate,
          providerKey,
          providerApiUrl,
          providerDocUrl,
        });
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
  if (/\balibaba\b|\bqwen\b/.test(combined)) add('alibaba', 'alibaba-cn');
  if (/\bmoonshot\b|\bkimi\b/.test(combined)) add('moonshotai', 'moonshotai-cn');
  if (/\bzhipu\b|\bz\.ai\b|\bglm\b/.test(combined)) add('zhipuai', 'zai');
  if (/\bminimax\b/.test(combined)) add('minimax', 'minimax-cn');
  if (/\bstepfun\b|\bstep[-\s]/.test(combined)) add('stepfun-ai', 'stepfun');
  if (/\bxiaomi\b|\bmimo\b/.test(combined)) add('xiaomi');
  if (/\bant\s*group\b|\binclusion\s*ai\b|\bbailing\b|\bant-ling\b|\bling[-\s]?\d/.test(combined)) {
    add('bailing');
  }
  if (/\bmeituan\b|\blongcat\b/.test(combined)) add('longcat');
  if (/\bbytedance\b|\bbyteplus\b|\bdoubao\b|\bseed[-\s]/.test(combined)) add('byteplus');
  if (/\btencent\b|\bhunyuan\b/.test(combined)) add('tencent-tokenhub');
  if (/\binception\b|\bmercury\b/.test(combined)) add('inception');
  if (/\bupstage\b|\bsolar\b/.test(combined)) add('upstage');
  if (/\bamazon\b|\bnova\b/.test(combined)) add('amazon-bedrock');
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
  'alibaba-cn': 'https://dashscope.aliyuncs.com/compatible-mode/v1/chat/completions',
  moonshotai: 'https://api.moonshot.ai/v1/chat/completions',
  'moonshotai-cn': 'https://api.moonshot.cn/v1/chat/completions',
  zhipuai: 'https://api.z.ai/api/paas/v4/chat/completions',
  zai: 'https://api.z.ai/api/paas/v4/chat/completions',
  minimax: 'https://api.minimax.io/v1/chat/completions',
  'minimax-cn': 'https://api.minimax.cn/v1/chat/completions',
  stepfun: 'https://api.stepfun.com/v1/chat/completions',
  'stepfun-ai': 'https://api.stepfun.ai/v1/chat/completions',
  xiaomi: 'https://api.xiaomimimo.com/v1/chat/completions',
  bailing: 'https://api.ant-ling.com/v1/chat/completions',
  longcat: 'https://api.longcat.chat/openai/v1/chat/completions',
  byteplus: 'https://ark.ap-southeast.bytepluses.com/api/v3/chat/completions',
  'tencent-tokenhub': 'https://tokenhub.tencentmaas.com/v1/chat/completions',
  meta: 'https://api.llama.com/v1/chat/completions',
  nvidia: 'https://integrate.api.nvidia.com/v1/chat/completions',
  amazon: 'https://api.nova.amazon.com/v1/chat/completions',
  'amazon-bedrock': 'https://api.nova.amazon.com/v1/chat/completions',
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

function normalizeChatCompletionsEndpoint(baseOrFullUrl: string): string {
  const clean = sanitizeHttpUrl(baseOrFullUrl).replace(/\/+$/, '');
  if (!clean) return '';
  if (/\/(?:chat\/completions|messages|chat)$/i.test(clean)) return clean;
  return `${clean}/chat/completions`;
}

export function resolveApiEndpointUrl(
  apiModelId: string,
  apiModelIdSource: string | undefined,
  companyName: string,
  modelName: string,
  providerApiUrlHint?: string | null
): string {
  const cleanId = (apiModelId || '').trim();
  if (!cleanId) return '';

  const srcLow = (apiModelIdSource || '').toLowerCase();
  if (srcLow.includes('nvidia')) {
    return 'https://integrate.api.nvidia.com/v1/chat/completions';
  }
  if (srcLow.includes('zenmux')) {
    return ZENMUX_CHAT_ENDPOINT_URL;
  }
  if (srcLow.includes('deepinfra')) {
    return DEEPINFRA_CHAT_ENDPOINT_URL;
  }
  if (srcLow.includes('novita')) {
    return NOVITA_CHAT_ENDPOINT_URL;
  }
  if (srcLow.includes('chutes')) {
    return CHUTES_CHAT_ENDPOINT_URL;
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
  if (/^ling[-_]/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.bailing;
  if (/^longcat/.test(idLow)) return OFFICIAL_PROVIDER_ENDPOINTS.longcat;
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

  // Dynamic models.dev provider API URL hint (e.g. brand-new labs listed in models.dev)
  if (providerApiUrlHint && srcLow.includes('official api')) {
    const normalized = normalizeChatCompletionsEndpoint(providerApiUrlHint);
    if (normalized) return normalized;
  }

  // Only route slash-namespaced IDs to OpenRouter when source explicitly indicates OpenRouter
  if (cleanId.includes('/') && srcLow.includes('openrouter')) {
    return 'https://openrouter.ai/api/v1/chat/completions';
  }

  // Fallback to company/model provider inference
  const providers = getOfficialModelsDevProviders(companyName, `${modelName} ${cleanId}`);
  for (const p of providers) {
    if (OFFICIAL_PROVIDER_ENDPOINTS[p]) return OFFICIAL_PROVIDER_ENDPOINTS[p];
  }

  if (/\b(ant\s*group|inclusion\s*ai|bailing|ant-ling)\b|\bling[-\s]?\d/.test(combined)) {
    return OFFICIAL_PROVIDER_ENDPOINTS.bailing;
  }
  if (/\b(meituan|longcat)\b/.test(combined)) return OFFICIAL_PROVIDER_ENDPOINTS.longcat;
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
        cand.startsWith(needle) &&
        /^\d{4}$/.test(cand.slice(needle.length))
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
  const [
    aaFaq,
    orCatalog,
    zenMuxCatalog,
    deepInfraCatalog,
    novitaCatalog,
    chutesCatalog,
    hfMatch,
    modelsDevByProvider,
    liteLlmByProvider,
  ] = await Promise.all([
    fetchArtificialAnalysisReleaseDate(aaSlug, canonicalName),
    fetchOpenRouterCatalog(),
    fetchZenMuxCatalog(),
    fetchDeepInfraCatalog(),
    fetchNovitaCatalog(),
    fetchChutesCatalog(),
    fetchHuggingFaceMatch(canonicalName),
    fetchModelsDevCatalog(),
    fetchLiteLlmOfficialCatalog(),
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
  const liteLlmApiModelId = !officialMatch
    ? findBestLiteLlmMatch(liteLlmByProvider, companyName, canonicalName)
    : null;
  const { primary: orMatch, hasFreeVariant } = findBestOpenRouterMatch(orCatalog, canonicalName);
  const zenMuxMatch = findBestZenMuxMatch(zenMuxCatalog, canonicalName);
  const deepInfraMatch = findBestAggregatorMatch(deepInfraCatalog, canonicalName);
  const novitaMatch = findBestAggregatorMatch(novitaCatalog, canonicalName);
  const chutesMatch = findBestAggregatorMatch(chutesCatalog, canonicalName);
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
  const zenMuxReleaseDate = zenMuxMatch?.releaseDate ?? null;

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
  } else if (zenMuxReleaseDate) {
    releaseDate = zenMuxReleaseDate;
    releaseDateSource = 'ZenMux';
  } else if (huggingFaceReleaseDate) {
    releaseDate = huggingFaceReleaseDate;
    releaseDateSource = 'Hugging Face';
  }

  const huggingFaceId = (orMatch?.hugging_face_id || hfMatch?.id || '').trim() || null;
  const openRouterId = orMatch?.id ? orMatch.id.split(':')[0] : null;
  const nvidiaApiModelId = nvidiaFreeEntry?.apiModelId || nvidiaMatch?.id || null;
  const officialApiModelId = officialMatch?.id || null;
  const officialProviderApiUrl = officialMatch?.providerApiUrl || null;
  const officialProviderDocUrl = officialMatch?.providerDocUrl || null;
  const zenMuxId = zenMuxMatch?.model.id || null;
  const zenMuxIsFree = Boolean(zenMuxMatch?.isFree);
  const zenMuxInputModalities = Array.isArray(zenMuxMatch?.model.input_modalities)
    ? zenMuxMatch.model.input_modalities.map((m) => String(m).toLowerCase())
    : [];
  const deepInfraId = deepInfraMatch?.id || null;
  const novitaId = novitaMatch?.id || null;
  const chutesId = chutesMatch?.id || null;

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
  if (officialApiModelId && officialProviderDocUrl) {
    sources.push({
      title: `Official API (models.dev): ${officialApiModelId}`,
      uri: officialProviderDocUrl,
    });
  }
  if (zenMuxId) {
    sources.push({
      title: `ZenMux${zenMuxIsFree ? ' (Free)' : ''}: ${zenMuxMatch?.model.display_name || zenMuxId}`,
      uri: `https://zenmux.ai/models/${zenMuxId}`,
    });
  }
  if (deepInfraId) {
    sources.push({
      title: `DeepInfra: ${deepInfraId}`,
      uri: `https://deepinfra.com/${deepInfraId}`,
    });
  }
  if (novitaId) {
    sources.push({
      title: `Novita AI: ${novitaId}`,
      uri: 'https://novita.ai/models',
    });
  }
  if (chutesId) {
    sources.push({
      title: `Chutes: ${chutesId}`,
      uri: 'https://chutes.ai',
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
      : nvidiaFreeEntry?.description ||
        deepInfraMatch?.description ||
        novitaMatch?.description ||
        null;

  const contextLength =
    typeof orMatch?.context_length === 'number' && Number.isFinite(orMatch.context_length)
      ? orMatch.context_length
      : typeof zenMuxMatch?.model.context_length === 'number' &&
        Number.isFinite(zenMuxMatch.model.context_length)
      ? zenMuxMatch.model.context_length
      : null;

  return {
    aaFaqReleaseDate,
    officialReleaseDate,
    openRouterReleaseDate,
    zenMuxReleaseDate,
    huggingFaceReleaseDate,
    releaseDate,
    releaseDateSource,
    officialApiModelId,
    officialProviderApiUrl,
    officialProviderDocUrl,
    liteLlmApiModelId,
    nvidiaApiModelId,
    nvidiaFreeEntry,
    openRouterFreeEntry,
    zenMuxId,
    zenMuxIsFree,
    zenMuxInputModalities,
    deepInfraId,
    novitaId,
    chutesId,
    description,
    huggingFaceId,
    openRouterId,
    hasFreeOpenRouterTier: Boolean(openRouterFreeEntry || hasFreeVariant),
    contextLength,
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
  const [aaStatus, gdpxStatus, valsStatus, sbStatus, intStatus, allLabPlans] =
    await Promise.all([
      getAaMonitorStatus().catch(() => null),
      getGdpxMonitorStatus().catch(() => null),
      getValsMonitorStatus().catch(() => null),
      getSimpleBenchMonitorStatus().catch(() => null),
      getIntegrityMonitorStatus().catch(() => null),
      getActiveLabPlans().catch(() => []),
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

  // Always deduplicate AA variants to the exact same highest-reasoning representative per release
  // used by aaMonitor.ts so Non-reasoning archive variants never beat Reasoning variants.
  const { topVariants: dedupedAaModels } = selectHighestReasoningVariantPerRelease(aaModels);

  const aaMatch =
    (req.sourceMonitor === 'aa'
      ? dedupedAaModels.find((m) => m.id === req.sourceId) ??
        aaModels.find((m) => m.id === req.sourceId)
      : null) ??
    findBestNamedMatch(
      dedupedAaModels,
      rawModelName,
      (m) => m.releaseName || m.name,
      undefined,
      compareReleaseVariantRank
    );

  const gdpxMatch =
    (req.sourceMonitor === 'gdpx'
      ? gdpxStatus?.report?.models.find((m) => m.id === req.sourceId)
      : null) ??
    findBestNamedMatch(gdpxStatus?.report?.models ?? [], rawModelName, (m) => m.name, (m) => m.score);

  const allValsModels = valsStatus?.report?.models ?? [];
  const liveValsModels = allValsModels.filter((m) => !m.archiveOnlyVersion);
  const archiveValsModels = allValsModels.filter((m) => Boolean(m.archiveOnlyVersion));

  const valsMatch =
    (req.sourceMonitor === 'vals'
      ? liveValsModels.find((m) => m.id === req.sourceId)
      : null) ??
    findBestNamedMatch(liveValsModels, rawModelName, (m) => m.name, (m) => m.score);

  const valsArchiveMatch =
    (req.sourceMonitor === 'vals'
      ? archiveValsModels.find((m) => m.id === req.sourceId || m.id === `archive:${req.sourceId}`)
      : null) ??
    findBestNamedMatch(archiveValsModels, rawModelName, (m) => m.name, (m) => m.score);

  const mergedValsArchiveScores: Partial<Record<'v2.2' | 'v2.1' | 'v2' | 'v1', number>> = {
    ...(valsArchiveMatch?.archiveScores ?? {}),
    ...(valsMatch?.archiveScores ?? {}),
    ...(req.valsArchiveScores ?? {}),
  };
  const hasValsArchiveScores = Object.keys(mergedValsArchiveScores).length > 0;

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
      (m) => (m.snapshotTag ? `${m.name} ${m.snapshotTag}` : m.name),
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
      valsMatch ? 'Vals Index' : undefined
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
    valsArchiveMatch?.company ||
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

  // Stage 1b: Free, zero-API-key live web lookup (AA FAQ + NVIDIA NIM + models.dev + LiteLLM + OpenRouter + ZenMux + HuggingFace)
  const webEvidence = await gatherFreeLiveWebEvidence(
    baseCanonical,
    baseCompanyName,
    aaMatch?.releaseSlug
  );
  const hasLiveWebEvidence = Boolean(
    webEvidence.aaFaqReleaseDate ||
      webEvidence.nvidiaApiModelId ||
      webEvidence.officialApiModelId ||
      webEvidence.liteLlmApiModelId ||
      webEvidence.zenMuxId ||
      webEvidence.deepInfraId ||
      webEvidence.novitaId ||
      webEvidence.chutesId ||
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

  // Pull canonical lab consumer pricing summary (live cached report merged with 15-lab defaults)
  const matchedMonitoredLab = matchMonitoredLabKey(baseCompanyName) || matchMonitoredLabKey(baseCanonical);
  const matchingLabPlans = allLabPlans.filter((plan) => {
    if (matchedMonitoredLab) return plan.lab === matchedMonitoredLab;
    const a = plan.lab.toLowerCase();
    const b = baseCompanyName.toLowerCase();
    return Boolean(b) && (a === b || a.includes(b) || b.includes(a));
  });
  const baseStarterPlanRange = !baseOpenWeights
    ? computeStarterPlanRange(baseCompanyName, baseCanonical, false, allLabPlans)
    : null;
  const basePricingLine =
    !baseOpenWeights && matchedMonitoredLab
      ? classifyModelPricingLine(
          {
            id: baseCanonical,
            displayName: baseCanonical,
            companyName: baseCompanyName,
            sheetRowNumber: 0,
            isAvailable: true,
            isPaid: false,
            priceDeMonthly: '',
            priceUsMonthly: '',
          },
          matchedMonitoredLab
        )
      : null;
  const baseKnownPaidPlan =
    !baseOpenWeights && !baseStarterPlanRange && matchedMonitoredLab && basePricingLine?.kind === 'paid'
      ? matchPaidModelToPlan(
          {
            id: baseCanonical,
            displayName: baseCanonical,
            companyName: baseCompanyName,
            sheetRowNumber: 0,
            isAvailable: true,
            isPaid: true,
            priceDeMonthly: '',
            priceUsMonthly: '',
          },
          matchedMonitoredLab,
          allLabPlans
        )
      : null;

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
        ? `Verified Official Provider API model ID (models.dev): ${webEvidence.officialApiModelId}`
        : webEvidence.liteLlmApiModelId
        ? `Verified Official Provider API model ID (LiteLLM): ${webEvidence.liteLlmApiModelId}`
        : '',
      webEvidence.zenMuxId
        ? `Verified ZenMux API model ID (${webEvidence.zenMuxIsFree ? 'free' : 'paid'}): ${webEvidence.zenMuxId}`
        : '',
      webEvidence.deepInfraId
        ? `Verified DeepInfra API model ID: ${webEvidence.deepInfraId}`
        : '',
      webEvidence.novitaId
        ? `Verified Novita AI API model ID: ${webEvidence.novitaId}`
        : '',
      webEvidence.chutesId
        ? `Verified Chutes API model ID: ${webEvidence.chutesId}`
        : '',
      webEvidence.zenMuxInputModalities.length > 0
        ? `Verified input modalities: ${webEvidence.zenMuxInputModalities.join(', ')}`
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
      !baseOpenWeights && matchingLabPlans.length > 0
        ? `Known lab browser plans for ${matchingLabPlans[0].lab}: ${matchingLabPlans
            .map((p) => `${p.planName} (DE: ${p.deMonthly || '-'}, US: ${p.usMonthly || '-'})`)
            .join('; ')}`
        : '',
      baseStarterPlanRange
        ? `Authoritative consumer pricing for this free-plus-starter model line (${baseStarterPlanRange.lab} / ${baseStarterPlanRange.planName}): free browser chat + optional starter subscription -> priceDeMonthly="${baseStarterPlanRange.deRange}", priceUsMonthly="${baseStarterPlanRange.usRange}", isPaidOnly=false`
        : baseKnownPaidPlan
        ? `Authoritative consumer pricing for this paid-only model line (${baseKnownPaidPlan.planName}): priceDeMonthly="${baseKnownPaidPlan.liveDe}", priceUsMonthly="${baseKnownPaidPlan.liveUs}", isPaidOnly=true`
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
- Prioritize the live verified metadata provided in the Context below (Artificial Analysis FAQ release date, verified live catalog endpoints, modalities, description, links, lab pricing).
- NEVER invent or guess API model IDs, OpenRouter slugs, or free-tier claims that are not present in the Context below! If no verified API model ID is given in the Context, return "" for apiModelId.
Return ONLY a single valid JSON object matching the schema:
- canonicalName: "${baseCanonical}"
- displayNameColB: Display name without flag or badges for Column B (for OpenAI GPT consumer models use "ChatGPT-...", otherwise exact same as canonicalName)
- companyName: Exact company/lab name matching the Sheet's existing company list if possible
- countryFlag: 2-letter country flag emoji of the lab headquarters (e.g. 🇺🇸, 🇨🇳, 🇫🇷, 🇩🇪, 🇬🇧, 🇯🇵, 🇰🇷)
- releaseDate: Official release date in YYYY-MM-DD format (use the verified release date if given)
- apiModelId: Copy ONLY a verified API model identifier from the Context above, otherwise ""
- isPaidOnly: true only if consumer web chat is strictly paid-only with no free tier
- hasFreeApi: true ONLY if a verified free API tier is explicitly listed in the Context above, otherwise false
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
- chatLink: Official browser chat/app/playground URL (https://...). ALWAYS provide the real Chat/App URL even for paid models (NEVER write "paid" or "better version above"), OR "" if unknown/API-only (NEVER invent unverified URLs)
- apiLink: Direct URL to the provider's API-keys management page (e.g. https://console.mistral.ai/api-keys, https://platform.openai.com/api-keys, https://platform.claude.com/settings/keys, https://aistudio.google.com/app/api-keys — NOT just the bare console homepage!), or verified catalog page (https://...), OR "" if unknown
- priceDeMonthly: Monthly browser chat subscription cost in Germany (e.g. "23€", "0-8€", "90-180€") or "" if free/open-weights/API-only/no consumer subscription. For open-weight models (e.g. Gemma, Llama, gpt-oss, Qwen, DeepSeek), return "" — NEVER enter API token prices or an unrelated flagship subscription of the same lab!
- priceUsMonthly: Monthly browser chat subscription cost in USA (e.g. "$20", "$0-8", "$100-200") or "" if free/open-weights/API-only/no consumer subscription. For open-weight models, return "" — NEVER enter API token prices or an unrelated flagship subscription of the same lab!

Context:
${contextLines}`;

    let lastErrMsg = '';
    for (const model of ['gemini-helium', 'gemini-4-hydrogen'] as const) {
      if (isGeminiModelCoolingDown(model)) {
        if (!lastErrMsg) lastErrMsg = '429 rate-limit cooldown';
        continue;
      }
      try {
        const res = await ai.models.generateContent({
          model,
          contents: promptText,
          config: {
            ...(model === 'gemini-helium' || model === 'gemini-4-hydrogen' ? { seed: 42 } : { temperature: 0 }),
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
        if (isGeminiRateLimitError(err)) {
          markGeminiModelRateLimited(model, err);
        }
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
      researchNote = `Gemini momentan ${shortReason} – alle Live-Benchmarks & Katalogdaten (AA/NVIDIA/models.dev/OpenRouter/ZenMux/HF) wurden direkt übernommen.`;
    }
  } else {
    researchNote =
      'Kein Gemini-API-Key aktiv – Entwurf direkt aus Live-Benchmarks & Katalogdaten (AA/NVIDIA/models.dev/OpenRouter/ZenMux/HF) erstellt.';
  }

  // Deterministic lab defaults (curated & verified official Chat + direct API-Key management URLs + HQ country flag)
  const LAB_DEFAULTS: Array<{
    match: RegExp;
    chatLink: string;
    apiLink: string;
    paidDeveloperPortalUrl?: string;
    countryFlag?: string;
    hasFreeApi?: boolean;
  }> = [
    { match: /openai/i, chatLink: 'https://chatgpt.com', apiLink: 'https://platform.openai.com/api-keys', paidDeveloperPortalUrl: 'https://platform.openai.com/chat/', countryFlag: '🇺🇸' },
    { match: /anthropic/i, chatLink: 'https://claude.ai', apiLink: 'https://platform.claude.com/settings/keys', paidDeveloperPortalUrl: 'https://platform.claude.com/workspaces/default/playground', countryFlag: '🇺🇸' },
    { match: /google/i, chatLink: 'https://gemini.google.com', apiLink: 'https://aistudio.google.com/app/api-keys', paidDeveloperPortalUrl: 'https://console.cloud.google.com/agent-platform/studio', countryFlag: '🇺🇸', hasFreeApi: true },
    { match: /xai|x\.ai|spacex/i, chatLink: 'https://grok.com', apiLink: 'https://console.x.ai', paidDeveloperPortalUrl: 'https://console.x.ai', countryFlag: '🇺🇸' },
    { match: /deepseek/i, chatLink: 'https://chat.deepseek.com', apiLink: 'https://platform.deepseek.com/api_keys', countryFlag: '🇨🇳' },
    { match: /alibaba|qwen/i, chatLink: 'https://chat.qwen.ai', apiLink: 'https://dashscope.console.aliyun.com/apiKey', countryFlag: '🇨🇳' },
    { match: /moonshot|kimi/i, chatLink: 'https://www.kimi.com', apiLink: 'https://platform.kimi.ai/console/api-keys', countryFlag: '🇨🇳' },
    { match: /zhipu|z\.ai|glm/i, chatLink: 'https://chat.z.ai', apiLink: 'https://z.ai/manage-apikey/apikey-list', countryFlag: '🇨🇳' },
    // Mistral discontinued its official Free API tier on 2026-11-05 (do NOT set hasFreeApi: true).
    { match: /mistral/i, chatLink: 'https://chat.mistral.ai', apiLink: 'https://console.mistral.ai/api-keys', paidDeveloperPortalUrl: 'https://chat.mistral.ai', countryFlag: '🇫🇷' },
    { match: /minimax/i, chatLink: 'https://chat.minimax.io', apiLink: 'https://platform.minimax.io/user-center/basic-information/interface-key', countryFlag: '🇨🇳' },
    { match: /xiaomi|mimo/i, chatLink: 'https://aistudio.xiaomimimo.com', apiLink: 'https://platform.xiaomimimo.com/console/api-keys', paidDeveloperPortalUrl: 'https://platform.xiaomimimo.com/console/api-keys', countryFlag: '🇨🇳' },
    { match: /stepfun/i, chatLink: 'https://studio.stepfun.ai/', apiLink: 'https://platform.stepfun.ai/interface-key', countryFlag: '🇨🇳' },
    {
      match: /ant\s*group|inclusion\s*ai|bailing|ant-ling|\bling[-\s]?\d/i,
      chatLink: 'https://chat.ant-ling.com/chat',
      apiLink: 'https://chat.ant-ling.com/open',
      countryFlag: '🇨🇳',
    },
    { match: /meituan|longcat/i, chatLink: 'https://longcat.chat', apiLink: 'https://longcat.chat/platform', countryFlag: '🇨🇳' },
    { match: /meta/i, chatLink: 'https://www.meta.ai', apiLink: 'https://llama.developer.meta.com/api-keys', paidDeveloperPortalUrl: 'https://dev.meta.ai/playground', countryFlag: '🇺🇸' },
    { match: /cohere/i, chatLink: 'https://coral.cohere.com', apiLink: 'https://dashboard.cohere.com/api-keys', countryFlag: '🇨🇦' },
    { match: /bytedance|byteplus|doubao|\bseed[-\s]/i, chatLink: 'https://www.doubao.com', apiLink: 'https://console.volcengine.com/ark/region:ark+cn-beijing/apiKey', countryFlag: '🇨🇳' },
    { match: /tencent|hunyuan/i, chatLink: 'https://yuanbao.tencent.com', apiLink: 'https://console.cloud.tencent.com/cam/capi', countryFlag: '🇨🇳' },
    { match: /baidu|ernie/i, chatLink: 'https://yiyan.baidu.com', apiLink: 'https://console.bce.baidu.com/qianfan/ais/console/apiKey', paidDeveloperPortalUrl: 'https://console.bce.baidu.com/qianfan/ais/console/apiKey', countryFlag: '🇨🇳' },
    { match: /nvidia/i, chatLink: 'https://build.nvidia.com', apiLink: 'https://build.nvidia.com/settings/api-keys', countryFlag: '🇺🇸', hasFreeApi: true },
    { match: /perplexity/i, chatLink: 'https://www.perplexity.ai', apiLink: 'https://www.perplexity.ai/account/api/keys', countryFlag: '🇺🇸' },
    { match: /inception|mercury/i, chatLink: 'https://chat.inceptionlabs.ai', apiLink: 'https://platform.inceptionlabs.ai/dashboard/api-keys', countryFlag: '🇺🇸' },
    { match: /amazon|\bnova\b|\bergo\b/i, chatLink: 'https://nova.amazon.com', apiLink: 'https://console.aws.amazon.com/bedrock/', paidDeveloperPortalUrl: 'https://console.aws.amazon.com/bedrock/', countryFlag: '🇺🇸' },
    { match: /upstage|\bsolar\b/i, chatLink: 'https://console.upstage.ai', apiLink: 'https://console.upstage.ai/api-keys', countryFlag: '🇰🇷' },
    { match: /sapiens|agnes/i, chatLink: 'https://agnes-ai.com', apiLink: 'https://platform.agnes-ai.com/settings/apiKeys', countryFlag: '🇸🇬' },
    { match: /apodex/i, chatLink: 'https://apodex.ai', apiLink: 'https://platform.apodex.ai/console/api-keys', countryFlag: '🇺🇸' },
    { match: /ai21|jamba/i, chatLink: 'https://studio.ai21.com', apiLink: 'https://studio.ai21.com/account/api-key', countryFlag: '🇮🇱' },
    { match: /reka/i, chatLink: 'https://chat.reka.ai', apiLink: 'https://platform.reka.ai/keys', countryFlag: '🇺🇸' },
    { match: /writer|palmyra/i, chatLink: 'https://app.writer.com', apiLink: 'https://app.writer.com/api-keys', countryFlag: '🇺🇸' },
  ];

  // Always keep the authoritative leaderboard model name/version so an LLM never downgrades it
  const finalCanonical = baseCanonical;
  const finalCompany = String(aiResult?.companyName || baseCompanyName).trim() || baseCompanyName;
  const matchedLabDefaults = LAB_DEFAULTS.find(
    (d) => d.match.test(finalCompany) || d.match.test(finalCanonical)
  );

  // Pull sensible default DE/US price from known lab plans ONLY for closed-weight models when Gemini is unavailable
  const stdPlan =
    !baseOpenWeights
      ? matchingLabPlans.find((p) => p.tierKey === 'standard') ||
        matchingLabPlans.find((p) => p.tierKey === 'pro') ||
        matchingLabPlans[0]
      : undefined;
  const defaultPriceDe =
    baseStarterPlanRange?.deRange || baseKnownPaidPlan?.liveDe || stdPlan?.deMonthly || '';
  const defaultPriceUs =
    baseStarterPlanRange?.usRange || baseKnownPaidPlan?.liveUs || stdPlan?.usMonthly || '';

  const finalDisplayColB = defaultDisplayNameColB(finalCanonical, finalCompany);
  const finalFlag =
    matchedExistingCompany?.flag ||
    matchedLabDefaults?.countryFlag ||
    String(aiResult?.countryFlag || '').trim() ||
    getCompanyMeta(finalCompany).flag ||
    baseFlag;

  // Release Date Priority:
  // 1. Artificial Analysis model page FAQ ("When was <Model> released?")
  // 2. models.dev official provider release_date
  // 3. OpenRouter canonical_slug / created timestamp
  // 4. ZenMux publish_time / created timestamp
  // 5. HuggingFace createdAt
  // 6. Gemini LLM date -> req.releaseDateHint -> SimpleBench -> todayIso
  const llmDate = sanitizeIsoDate(aiResult?.releaseDate, '');
  const finalReleaseDate = webEvidence.releaseDate || llmDate || baseReleaseDate;
  const finalReleaseDateSource =
    webEvidence.releaseDateSource ||
    (llmDate ? 'Gemini' : req.releaseDateHint ? 'Monitor' : undefined);

  const finalIsPaidOnly = Boolean(aiResult?.isPaidOnly ?? false);
  const officialLabFree = hasOfficialLabFreeApiTier(finalCompany, finalCanonical);
  // STRICT: Free-Tier API flag comes ONLY from verified live catalogs or verified official free-tier labs — NEVER ungrounded LLM guesses!
  const finalHasFreeApi = Boolean(
    webEvidence.nvidiaFreeEntry ||
      webEvidence.openRouterFreeEntry ||
      webEvidence.zenMuxIsFree ||
      officialLabFree.hasFreeTier ||
      webEvidence.hasFreeOpenRouterTier ||
      matchedLabDefaults?.hasFreeApi ||
      false
  );
  const finalIsOpenWeights = Boolean(aiResult?.isOpenWeights ?? baseOpenWeights);

  // API Model Identifier (Col AO), Source (Col AP), Endpoint URL (Col AQ), and API Link (Col Q)
  // STRICT VERIFIED-CATALOG ONLY (ZERO LLM HALLUCINATIONS!):
  // 1. Primary Free: NVIDIA NIM Free Endpoint
  // 2. Secondary Free: OpenRouter Free (:free / $0)
  // 3. Tertiary Free: Original LLM-Lab Free Tier (with verified catalog ID)
  // 4. Quaternary Free: ZenMux Free ($0)
  // 5. Verified Paid Fallback: Official API (models.dev / LiteLLM / OpenRouter-derived) -> OpenRouter -> ZenMux -> NVIDIA NIM / Hugging Face
  // If NO verified live catalog lists an API ID yet, leave apiModelId & apiEndpointUrl empty ("")!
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
    (webEvidence.officialApiModelId || webEvidence.liteLlmApiModelId || derivedOfficialId)
  ) {
    finalApiModelId =
      webEvidence.officialApiModelId || webEvidence.liteLlmApiModelId || derivedOfficialId || '';
    finalApiModelIdSource = 'Official API (Free Tier)';
    prioritizedFreeApiLink = officialLabFree.apiLink || matchedLabDefaults?.apiLink || '';
  } else if (webEvidence.zenMuxId && webEvidence.zenMuxIsFree) {
    finalApiModelId = webEvidence.zenMuxId;
    finalApiModelIdSource = 'ZenMux (Free)';
    prioritizedFreeApiLink = `https://zenmux.ai/models/${webEvidence.zenMuxId}`;
    prioritizedFreeEndpointUrl = ZENMUX_CHAT_ENDPOINT_URL;
  } else if (!finalIsOpenWeights) {
    if (webEvidence.officialApiModelId) {
      finalApiModelId = webEvidence.officialApiModelId;
      finalApiModelIdSource = 'Official API';
    } else if (webEvidence.liteLlmApiModelId) {
      finalApiModelId = webEvidence.liteLlmApiModelId;
      finalApiModelIdSource = 'Official API (LiteLLM)';
    } else if (derivedOfficialId) {
      finalApiModelId = derivedOfficialId;
      finalApiModelIdSource = 'Official API (OpenRouter)';
    } else if (webEvidence.openRouterId) {
      finalApiModelId = webEvidence.openRouterId;
      finalApiModelIdSource = 'OpenRouter';
    } else if (webEvidence.zenMuxId) {
      finalApiModelId = webEvidence.zenMuxId;
      finalApiModelIdSource = 'ZenMux';
    } else if (webEvidence.deepInfraId) {
      finalApiModelId = webEvidence.deepInfraId;
      finalApiModelIdSource = 'DeepInfra';
    } else if (webEvidence.novitaId) {
      finalApiModelId = webEvidence.novitaId;
      finalApiModelIdSource = 'Novita AI';
    } else if (webEvidence.chutesId) {
      finalApiModelId = webEvidence.chutesId;
      finalApiModelIdSource = 'Chutes';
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
    } else if (webEvidence.liteLlmApiModelId) {
      finalApiModelId = webEvidence.liteLlmApiModelId;
      finalApiModelIdSource = 'Official API (LiteLLM)';
    } else if (webEvidence.zenMuxId) {
      finalApiModelId = webEvidence.zenMuxId;
      finalApiModelIdSource = 'ZenMux';
    } else if (webEvidence.deepInfraId) {
      finalApiModelId = webEvidence.deepInfraId;
      finalApiModelIdSource = 'DeepInfra';
    } else if (webEvidence.novitaId) {
      finalApiModelId = webEvidence.novitaId;
      finalApiModelIdSource = 'Novita AI';
    } else if (webEvidence.chutesId) {
      finalApiModelId = webEvidence.chutesId;
      finalApiModelIdSource = 'Chutes';
    } else if (webEvidence.huggingFaceId) {
      finalApiModelId = webEvidence.huggingFaceId;
      finalApiModelIdSource = 'Hugging Face';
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
  const isVisionNative =
    /\b(?:vision|multimodal|visual)\b/i.test(combinedHint) ||
    webEvidence.zenMuxInputModalities.includes('image') ||
    webEvidence.zenMuxInputModalities.includes('video');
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
    : webEvidence.openRouterId
    ? `https://openrouter.ai/${webEvidence.openRouterId}`
    : webEvidence.zenMuxId
    ? `https://zenmux.ai/models/${webEvidence.zenMuxId}`
    : webEvidence.deepInfraId
    ? `https://deepinfra.com/${webEvidence.deepInfraId}`
    : webEvidence.novitaId
    ? 'https://novita.ai/models'
    : webEvidence.chutesId
    ? 'https://chutes.ai'
    : webEvidence.huggingFaceId
    ? `https://huggingface.co/${webEvidence.huggingFaceId}`
    : '';

  // Idea 1: Automatic HTTP reachability verification for any LLM-suggested Chat / API links
  const rawAiChatLink = sanitizeChatLink(aiResult?.chatLink);
  const rawAiApiLink = sanitizeHttpUrl(aiResult?.apiLink);
  const needsAiChatCheck = !matchedLabDefaults?.chatLink && Boolean(rawAiChatLink);
  const needsAiApiCheck =
    !prioritizedFreeApiLink &&
    !matchedLabDefaults?.apiLink &&
    !webEvidence.officialProviderDocUrl &&
    !fallbackCatalogApiLink &&
    Boolean(rawAiApiLink);

  const [verifiedAiChatLink, verifiedAiApiLink] = await Promise.all([
    needsAiChatCheck ? verifyHttpUrlReachable(rawAiChatLink) : Promise.resolve(''),
    needsAiApiCheck ? verifyHttpUrlReachable(rawAiApiLink) : Promise.resolve(''),
  ]);

  // Authoritative consumer pricing:
  // 1. Open-weight models never inherit a lab's paid flagship subscription (e.g. Google AI Plus 5€ for Gemma 4).
  // 2. Known free-plus-starter model lines (e.g. Claude Sonnet, Gemini Helium/Hydrogen, GPT Luna, Grok 4/5/6, Kimi K3)
  //    authoritatively receive their "0-x€" / "$0-x" starter range and isPaidOnly = false (never overwritten by Opus/Pro!).
  // 3. Known paid-only model lines (e.g. Claude Opus/Fable, GPT Sol/Terra/Astra, Gemini Neon/Carbon) inherit their exact plan.
  // 4. Otherwise respect Gemini's explicit "" (= free / no consumer subscription) instead of overwriting with a paid lab plan.
  const finalMonitoredLab = matchMonitoredLabKey(finalCompany) || matchMonitoredLabKey(finalCanonical);
  const finalStarterPlanRange = !finalIsOpenWeights
    ? computeStarterPlanRange(finalCompany, finalCanonical, false, allLabPlans)
    : null;
  const finalPricingLine =
    !finalIsOpenWeights && finalMonitoredLab
      ? classifyModelPricingLine(
          {
            id: finalCanonical,
            displayName: finalCanonical,
            companyName: finalCompany,
            sheetRowNumber: 0,
            isAvailable: true,
            isPaid: false,
            priceDeMonthly: '',
            priceUsMonthly: '',
          },
          finalMonitoredLab
        )
      : null;
  const finalKnownPaidPlan =
    !finalIsOpenWeights &&
    !finalStarterPlanRange &&
    finalMonitoredLab &&
    finalPricingLine?.kind === 'paid'
      ? matchPaidModelToPlan(
          {
            id: finalCanonical,
            displayName: finalCanonical,
            companyName: finalCompany,
            sheetRowNumber: 0,
            isAvailable: true,
            isPaid: true,
            priceDeMonthly: '',
            priceUsMonthly: '',
          },
          finalMonitoredLab,
          allLabPlans
        )
      : null;

  const aiProvidedPriceDe = aiResult ? String(aiResult.priceDeMonthly || '').trim() : null;
  const aiProvidedPriceUs = aiResult ? String(aiResult.priceUsMonthly || '').trim() : null;
  const finalPriceDe = (
    finalIsOpenWeights
      ? ''
      : finalStarterPlanRange
      ? finalStarterPlanRange.deRange
      : finalKnownPaidPlan
      ? finalKnownPaidPlan.liveDe
      : aiProvidedPriceDe !== null
      ? aiProvidedPriceDe
      : defaultPriceDe
  ).slice(0, 30);
  const finalPriceUs = (
    finalIsOpenWeights
      ? ''
      : finalStarterPlanRange
      ? finalStarterPlanRange.usRange
      : finalKnownPaidPlan
      ? finalKnownPaidPlan.liveUs
      : aiProvidedPriceUs !== null
      ? aiProvidedPriceUs
      : defaultPriceUs
  ).slice(0, 30);
  const effectiveIsPaidOnly = finalIsOpenWeights
    ? false
    : finalStarterPlanRange
    ? false
    : finalKnownPaidPlan
    ? true
    : hasPaidChatPrice(finalPriceDe, finalPriceUs) || finalIsPaidOnly;

  // Consequent links: for paid-only models, use the developer portal link directly so archived/unpriced rows
  // never slip back into "Free Chat". For free models, use the official Chat/App URL.
  const isGoogleGemma = /\bgemma\b/i.test(finalCanonical);
  const rawFinalApiLink =
    prioritizedFreeApiLink ||
    matchedLabDefaults?.apiLink ||
    webEvidence.officialProviderDocUrl ||
    fallbackCatalogApiLink ||
    verifiedAiApiLink;
  const finalApiLink = upgradeToDirectApiKeyUrl(rawFinalApiLink);
  const paidDeveloperPortalLink =
    matchedLabDefaults?.paidDeveloperPortalUrl ||
    matchedLabDefaults?.apiLink ||
    (webEvidence.openRouterId ? `https://openrouter.ai/${webEvidence.openRouterId}` : '') ||
    finalApiLink;
  const labChatLink = isGoogleGemma
    ? 'https://aistudio.google.com'
    : matchedLabDefaults?.chatLink || '';
  const finalChatLink = effectiveIsPaidOnly
    ? paidDeveloperPortalLink || labChatLink || verifiedAiChatLink
    : labChatLink ||
      verifiedAiChatLink ||
      (finalIsOpenWeights && webEvidence.huggingFaceId
        ? `https://huggingface.co/${webEvidence.huggingFaceId}`
        : '');

  const finalApiEndpointUrl =
    prioritizedFreeEndpointUrl ||
    resolveApiEndpointUrl(
      finalApiModelId,
      finalApiModelIdSource,
      finalCompany,
      finalCanonical,
      webEvidence.officialProviderApiUrl
    );

  return {
    sourceMonitor: req.sourceMonitor,
    sourceId: req.sourceId,
    sourceName: rawModelName,
    ...(aaMatch?.name ? { aaModelName: aaMatch.name } : {}),
    canonicalName: finalCanonical,
    displayNameColB: finalDisplayColB,
    companyName: finalCompany,
    countryFlag: finalFlag,
    releaseDate: finalReleaseDate,
    ...(finalReleaseDateSource ? { releaseDateSource: finalReleaseDateSource } : {}),
    apiModelId: finalApiModelId,
    ...(finalApiModelIdSource ? { apiModelIdSource: finalApiModelIdSource } : {}),
    ...(finalApiEndpointUrl ? { apiEndpointUrl: finalApiEndpointUrl } : {}),
    isPaidOnly: effectiveIsPaidOnly,
    hasFreeApi: effectiveHasFreeApi,
    isOpenWeights: finalIsOpenWeights,
    ...(aaMatch ? { isReasoning: aaMatch.isReasoning } : {}),
    ...(aaMatch?.reasoningLevel ? { reasoningLevel: aaMatch.reasoningLevel } : {}),
    storyline: finalStoryline,
    chatLink: finalChatLink,
    apiLink: finalApiLink,
    priceDeMonthly: finalPriceDe,
    priceUsMonthly: finalPriceUs,
    benchmarks,
    ...(hasValsArchiveScores ? { valsArchiveScores: mergedValsArchiveScores } : {}),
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
