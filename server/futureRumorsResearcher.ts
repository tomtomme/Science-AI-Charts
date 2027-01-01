import { createHash, randomUUID } from 'node:crypto';
import {
  createInteractionWithThinkingFallback,
  getGeminiCooldownSummary,
  getOptionalGeminiClient,
  isGeminiModelCoolingDown,
  RESEARCH_GEMINI_MODELS,
  sanitizeHttpUrl,
  type GeminiThinkingLevel,
} from './utils/geminiPolicy.ts';
import { fetchWithTimeout as baseFetchWithTimeout } from '../src/utils/fetchWithTimeout.ts';
import { TOP_LLM_RUMOR_SOURCES } from '../src/data/futureRumorSources.ts';
import { matchMonitoredLabKey } from '../src/data/pricingPlansFallback.ts';
import { getActiveLabPlans } from './pricingMonitor.ts';
import { upgradeToDirectApiKeyUrl } from './modelRowResearcher.ts';
import { getRawModelsDevJson, getRawOpenRouterJson } from './utils/modelEvidence.ts';
import type {
  ExistingFutureRumorSnapshot,
  FutureEstimatedScores,
  FutureRumorConfidence,
  FutureRumorDiffField,
  FutureRumorDiffUpdate,
  FutureRumorModel,
  FutureRumorsGroundingSource,
  FutureRumorsJobPhase,
  FutureRumorsJobSnapshot,
  FutureRumorsReport,
  FutureRumorsResearchRequest,
  LabTrajectoryBaseline,
  RumorSourceDescriptor,
} from '../src/types/futureRumors';

export { TOP_LLM_RUMOR_SOURCES };

interface LiveRumorSnippet {
  sourceId: string;
  sourceName: string;
  title: string;
  url: string;
  publishedAt?: string;
  isStealth?: boolean;
}

/**
 * Evergreen rumor/leak/stealth/pre-release signal matcher (not hardcoded to a single month's model numbers).
 */
const RUMOR_KEYWORD_REGEX =
  /\b(leak|leaked|leaks|rumor|rumour|rumored|upcoming|unreleased|stealth|cloaked|codename|spotted|mystery|arena|delayed|delay|incoming|teaser|roadmap|preview|alpha|beta|weights|checkpoint|silent\s+routing|routing\s+you|next\s+(?:gpt|claude|opus|sonnet|gemini|grok|deepseek|qwen|glm|mistral|kimi|muse|llama|minimax)|released\s+(?:by|on)|gpt-?\d|astra|claude\s*\d|sonnet\s*\d|opus\s*\d|opera\s*\d|fable\s*\d|gemini\s*\d|deepseek\s*[vr]\d|grok\s*\d|qwen\s*\d|glm-?\d|mistral\s*(?:large|medium|small)?\s*\d|devstral|magistral|kimi\s*k?\d|muse\s*(?:spark|wonder|ember)|llama\s*\d|minimax\s*m\d|hunyuan\s*\d|hy\d|amazon.*ergo|nova\s*\d|nemotron|step\s*\d|ling\s*\d)\b/i;

/**
 * Positive LLM anchor used to rescue multi-topic news roundups & YouTube chapter videos
 * that mention an image/video tool in one chapter alongside genuine LLM leaks in other chapters.
 */
const EXPLICIT_LLM_MENTION_REGEX =
  /\b(gpt-?\d|astra|claude|sonnet|opus|opera|fable|gemini\s*\d|deepseek|grok\s*\d|qwen\s*\d|glm-?\d|mistral|kimi|muse\s*(?:spark|wonder|ember)|llama\s*\d|minimax|hunyuan|ergo|nemotron|stepfun|stealth\s+model|llm|reasoning\s+model|language\s+model|open-weight|open-source\s+model)\b/i;

/**
 * Evergreen stealth/cloaked/alpha model detector across OpenCode, models.dev & OpenRouter.
 * CRITICAL: Keep strictly evergreen — NEVER hardcode historical or already-shipped model names
 * (like flint, optimus, quasar, sonoma) and NEVER treat OpenRouter's `~*-latest` redirect aliases
 * or GA `-preview`/`-exp` suffixes as stealth models.
 */
const STEALTH_MODEL_REGEX =
  /(\bstealth\b|\bcloaked\b|\balpha\b|\bmystery\b|\/stealth\/)/i;

/**
 * Strictly excludes non-LLM releases:
 * - Video generation models
 * - Image generation / diffusion models
 * - Audio / speech / music generation models
 * - Standalone agent apps, coding IDEs, harnesses & wrappers
 */
const NON_LLM_MODEL_EXCLUSION_REGEX =
  /\b(sora|veo\s*\d*|runway|gen-[345]|kling|movie\s*gen|pika|luma\s*(?:dream|ray)|wan\s*2|happy\s*wan|magi-?2|higgsfield|black\s*falcon|hunyuan\s*video|cog\s*video|seedance|vidu|hailuo|midjourney|flux(?:\.\d+|\s+pro|\s+dev|\s+schnell)?|imagen\s*\d*|ideogram|dall-?e|recraft|stable\s*diffusion|sdxl|sd3\.?\d*|seedream|aurora|nano\s*banana|lyria|suno|udio|elevenlabs|whisper|audiolm|musiclm|voxtral|operator|project\s*mariner|mariner|devin|claude\s*(?:code|cowork|duet)|manus|cursor|windsurf|openhands|aider|codex\s*(?:cli|harness|agent)|antigravity|muse\s*(?:app|code|hatch)|qoder|kimi\s*(?:claw|code|work)|perplexity\s*comet|notebook\s*lm|dotmail|pixelbots?)\b/i;

const NON_LLM_CATEGORY_EXCLUSION_REGEX =
  /\b(text-to-video|video\s+generat(?:or|ion)|video\s+model|text-to-image|image\s+generat(?:or|ion)|diffusion\s+model|text-to-speech|music\s+generat(?:or|ion)|voice\s+clon(?:e|ing)|audio\s+generat(?:or|ion)|coding\s+ide|browser\s+agent|standalone\s+agent\s+app|embedding\s+model|ocr\s+model)\b/i;

/**
 * Explicitly excluded model series requested by the project owner (must never be added or proposed in Future Rumors).
 */
const EXCLUDED_FUTURE_SERIES_REGEX = /\b(?:mythos(?:\b|\d)|model[\s\-_]*x(?:\b|\d))/i;

function isExcludedNonLlmText(titleOrName: string, extraContext = ''): boolean {
  const nameClean = titleOrName.trim();
  if (!nameClean) return true;
  if (EXCLUDED_FUTURE_SERIES_REGEX.test(nameClean)) return true;
  if (NON_LLM_MODEL_EXCLUSION_REGEX.test(nameClean)) return true;
  const combined = `${nameClean} ${extraContext}`.trim();
  if (NON_LLM_CATEGORY_EXCLUSION_REGEX.test(combined)) return true;
  return false;
}

/**
 * Meta-routers, generic placeholders, and bare capability/tier words that are NEVER real LLM names
 * (e.g. "vercel/auto", "openrouter/auto", "Auto Route", "Toolcall", "Batch", "Latest").
 */
const ROUTER_OR_GENERIC_ID_REGEX =
  /(?:^|\/)(?:auto|auto[-_]?route(?:r)?|router|default|fallback|cheapest|fastest|best|universal|toolcall|batch|spot|flex|free)(?:[:\-/_]|$)|:(?:batch|spot|flex|ultrafast|low[-_]?cost)$/i;

const GENERIC_NON_MODEL_NAMES = new Set([
  'auto',
  'auto route',
  'auto router',
  'router',
  'default',
  'fallback',
  'cheapest',
  'fastest',
  'best',
  'latest',
  'universal',
  'any',
  'all',
  'unknown',
  'model',
  'models',
  'ai',
  'ai model',
  'llm',
  'chat',
  'api',
  'free',
  'test',
  'beta',
  'alpha',
  'preview',
  'exp',
  'experimental',
  'stealth',
  'cloaked',
  'mystery',
  'toolcall',
  'tool',
  'batch',
  'spot',
  'flex',
  'custom',
  'assistant',
  'agent',
  'search',
  'browse',
  'browser',
  'vision',
  'audio',
  'voice',
  'speech',
  'video',
  'image',
  'embed',
  'embedding',
  'rerank',
  'moderation',
  'guard',
  'shield',
  'safety',
  'classifier',
  'ocr',
  'asr',
  'tts',
  'stt',
  'realtime',
  'live',
  'fast',
  'turbo',
  'mini',
  'nano',
  'flash',
  'pro',
  'ultra',
  'max',
  'plus',
  'lite',
  'air',
  'small',
  'large',
  'medium',
  'heavy',
  'reasoning',
  'thinking',
  'non reasoning',
  'general purpose',
  'next',
  'new',
  'public',
  'vercel',
  'openrouter',
  'opencode',
  'google',
  'openai',
  'anthropic',
  'meta',
  'xai',
  'spacexsi',
  'deepseek',
  'alibaba',
  'qwen',
  'mistral',
  'moonshot',
  'kimi',
  'zhipu',
  'minimax',
  'microsoft',
  'amazon',
  'nvidia',
  'baidu',
  'tencent',
  'bytedance',
  'cohere',
]);

const RECOGNIZED_MODEL_FAMILY_REGEX =
  /\b(gpt|chatgpt|claude|opus|sonnet|haiku|opera|fable|gemini|grok|deepseek|qwen|glm|kimi|mistral|devstral|magistral|llama|muse|minimax|step|nemotron|hunyuan|hy\d|mai|ssi|ergo|nova|ernie|subq|savant|inkling|ling|kolibri|intellect|command|sonar|r1|r2|v3|v4|v5|o[3-9])\b/i;

const NON_RELEASE_POLYMARKET_REGEX =
  /\b(go(?:es|ing)?\s+down|outage|downtime|status\s+page|ipo|agi|acquired|acquire|acquisition|hardware|device|glasses|phone|leave\s+|resign|fired|sue[sd]?|lawsuit|criminally|charged|retract|ticker|valuation|market\s+cap|stock|ban[ns]?|banned|removes?\s+public\s+access|pulls?\s+a\s+model|highest\s+.*score|arena\s+score|humanity|hle|reach\s+___|robotaxi|waymo|data\s+centers?\s+in\s+space|best\s+ai\s+model|top\s+ai\s+model|top\s+___|\b#1\b|higher\s+valuation|what\s+kind\s+of\s+product|social\s+network|pinterest|token|dllm|chinese\s+company|which\s+compan(?:y|ies)|which\s+cities|any\s+ai\s+model|another\s+major)\b/i;

/**
 * For multi-topic news headlines / YouTube chapter roundups:
 * keep the snippet if it explicitly mentions a frontier LLM or stealth model,
 * even if another chapter/bullet mentions a sponsor or image/video tool.
 */
function isExcludedRoundupText(title: string, extraContext = ''): boolean {
  if (!title.trim()) return true;
  const combined = `${title} ${extraContext}`.trim();
  if (EXPLICIT_LLM_MENTION_REGEX.test(combined)) return false;
  return isExcludedNonLlmText(title, extraContext);
}

function decodeXmlEntities(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;|&#x27;|&#039;/gi, "'")
    .replace(/&#8217;|&#8216;/gi, "'")
    .replace(/&#8220;|&#8221;/gi, '"')
    .replace(/&#8211;|&#8212;/gi, '–')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/<[^>]+>/g, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim();
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 5500
): Promise<Response> {
  return baseFetchWithTimeout(
    url,
    {
      ...init,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        Accept: 'application/json, application/xml, text/xml, text/plain, */*',
        ...(init.headers || {}),
      },
    },
    timeoutMs
  );
}

function parseRssOrAtomItems(
  xml: string,
  maxItems = 30
): Array<{ title: string; url: string; publishedAt?: string; description?: string }> {
  const out: Array<{ title: string; url: string; publishedAt?: string; description?: string }> = [];
  const isAtom = /<entry[\s>]/i.test(xml) && !/<item[\s>]/i.test(xml);
  const blockRegex = isAtom ? /<entry[\s>]([\s\S]*?)<\/entry>/gi : /<item[\s>]([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(xml)) !== null && out.length < maxItems) {
    const block = match[1];
    const titleMatch = block.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    const linkMatch = isAtom
      ? block.match(/<link[^>]+href="([^"]+)"/i)
      : block.match(/<link[^>]*>([\s\S]*?)<\/link>/i);
    const dateMatch = block.match(
      /<(?:pubDate|published|updated)>([\s\S]*?)<\/(?:pubDate|published|updated)>/i
    );
    const descMatch = block.match(/<(?:description|summary)[^>]*>([\s\S]*?)<\/(?:description|summary)>/i);
    const title = decodeXmlEntities(titleMatch?.[1] || '');
    const url = decodeXmlEntities(linkMatch?.[1] || '').trim();
    const description = decodeXmlEntities(descMatch?.[1] || '').slice(0, 240);
    if (!title || !/^https?:\/\//i.test(url)) continue;

    let publishedAt: string | undefined;
    if (dateMatch?.[1]) {
      const parsed = Date.parse(dateMatch[1].trim());
      publishedAt = Number.isFinite(parsed)
        ? new Date(parsed).toISOString().slice(0, 10)
        : dateMatch[1].trim().slice(0, 16);
    }
    out.push({ title, url, publishedAt, description: description || undefined });
  }
  return out;
}

const TESTINGCATALOG_MODEL_SIGNAL_REGEX =
  /\b(early\s+outputs?|arena|checkpoint|codename|stealth|cloaked|teaser|leak|leaked|rumor|rumored|spotted|routes?\s+some|a\/b\s+testing|prepares\s+to\s+release|preps?\s+(?:gpt|claude|gemini|grok|deepseek|qwen|glm|kimi|mistral)|gpt-?\d|astra|claude\s*(?:opus|sonnet|haiku|fable|opera)?\s*\d|gemini\s*\d|helium|krypton|gallium|cobalt|grok\s*\d|deepseek\s*[vr]\d|qwen\s*\d|glm-?\d|kimi\s*k?\d|minimax\s*m\d)\b/i;

const TESTINGCATALOG_UI_ONLY_NOISE_REGEX =
  /\b(wallet|flashcards?|movie\s+showtimes|gift\s+cards?|email\s+inbox|new\s+look|explore\s+for\s+sharing|workspace|comics?\s+powered|writing\s+modes?|personal\s+finance|memory\s+controls?|drive\s+file\s+browser|collaborative\s+projects?|live\s+event\s+search|dotmail|dots\s+their\s+own|dots\s+to\s+chatgpt)\b/i;

/**
 * 1. TestingCatalog RSS (app/web datamining & hidden model IDs)
 */
async function fetchTestingCatalogSnippets(): Promise<LiveRumorSnippet[]> {
  try {
    const res = await fetchWithTimeout('https://www.testingcatalog.com/rss/', {}, 5500);
    if (!res.ok) return [];
    const xml = await res.text();
    const items = parseRssOrAtomItems(xml, 95);
    const snippets: LiveRumorSnippet[] = [];
    for (const item of items) {
      if (isExcludedRoundupText(item.title, item.description || '')) continue;
      if (TESTINGCATALOG_UI_ONLY_NOISE_REGEX.test(item.title) && !/\b(early\s+outputs?|arena|checkpoint|stealth|codename)\b/i.test(item.title)) {
        continue;
      }
      if (!TESTINGCATALOG_MODEL_SIGNAL_REGEX.test(item.title)) {
        continue;
      }
      const combinedTitle =
        item.description && /\b(early\s+outputs?|arena|checkpoint|rumored|stealth|codename|leak)\b/i.test(`${item.title} ${item.description}`)
          ? `${item.title} — ${item.description.slice(0, 170)}`
          : item.title;
      snippets.push({
        sourceId: 'testingcatalog',
        sourceName: 'TestingCatalog',
        title: combinedTitle,
        url: item.url,
        publishedAt: item.publishedAt,
      });
      if (snippets.length >= 20) break;
    }
    return snippets;
  } catch {
    return [];
  }
}

interface OpenCodeModelsDevResult {
  snippets: LiveRumorSnippet[];
  stealthCandidates: LiveRumorSnippet[];
  recentlyShippedGa: string[];
}

/**
 * 2. OpenCode & models.dev (live stealth/alpha endpoints + pre-release PRs in anomalyco/opencode & anomalyco/models.dev)
 */
async function fetchOpenCodeAndModelsDev(): Promise<OpenCodeModelsDevResult> {
  const snippets: LiveRumorSnippet[] = [];
  const stealthCandidates: LiveRumorSnippet[] = [];
  const recentlyShippedGa: string[] = [];
  const seen = new Set<string>();
  const cutoff35dMs = Date.now() - 35 * 86400_000;

  const apiPromise = (async () => {
    try {
      const catalog = await getRawModelsDevJson<
        Record<
          string,
          {
            name?: string;
            models?: Record<
              string,
              {
                name?: string;
                release_date?: string;
                last_updated?: string;
                status?: string;
              }
            >;
          }
        >
      >(10 * 60_000, 8_000);
      if (!catalog || typeof catalog !== 'object') return;

      const priorityProviders = ['opencode', 'opencode-go', 'vercel', 'openrouter'];
      const entries: Array<{
        provider: string;
        id: string;
        name: string;
        date: string;
        isStealth: boolean;
      }> = [];

      for (const provKey of priorityProviders) {
        const prov = catalog?.[provKey];
        if (!prov?.models) continue;
        for (const [id, m] of Object.entries(prov.models)) {
          // Never surface deprecated/retired stealth endpoints as upcoming future models
          if (m?.status === 'deprecated') continue;
          const name = String(m?.name || id).trim();
          const date = String(m?.release_date || m?.last_updated || '').slice(0, 10);
          if (isExcludedNonLlmText(`${id} ${name}`)) continue;
          // Ignore OpenRouter `~...-latest` redirect aliases and meta-router/utility endpoints (e.g. vercel/auto)
          if (/^~|[-/]latest(?::|$)/i.test(id)) continue;
          if (ROUTER_OR_GENERIC_ID_REGEX.test(id)) continue;
          if (GENERIC_NON_MODEL_NAMES.has(normalizeModelKey(name))) continue;
          const dateMs = date ? Date.parse(`${date}T00:00:00Z`) : 0;
          const isRecent = Number.isFinite(dateMs) && dateMs >= cutoff35dMs;
          const isStealth =
            isRecent &&
            (STEALTH_MODEL_REGEX.test(`${provKey}/${id} ${name}`) ||
              m?.status === 'alpha' ||
              m?.status === 'beta');
          if (isStealth || (isRecent && (provKey === 'opencode' || provKey === 'opencode-go'))) {
            entries.push({ provider: provKey, id, name, date, isStealth });
          }
        }
      }

      entries.sort((a, b) => (b.date || '').localeCompare(a.date || ''));

      for (const item of entries) {
        const dedupKey = `${item.provider}/${item.id}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);
        const url = `https://models.dev/?search=${encodeURIComponent(item.id)}`;
        if (item.isStealth) {
          const s: LiveRumorSnippet = {
            sourceId: 'opencode_modelsdev',
            sourceName: `models.dev (${item.provider} Stealth)`,
            title: `[STEALTH / PREVIEW] ${item.name} (${item.provider}/${item.id})`,
            url,
            publishedAt: item.date || undefined,
            isStealth: true,
          };
          stealthCandidates.push(s);
          if (snippets.length < 10) snippets.push(s);
        } else {
          // Confirmed non-stealth GA model on OpenCode — helps keep exclusion list fresh
          recentlyShippedGa.push(`${item.provider}: ${item.name} (${item.id}, ${item.date || 'recent'})`);
        }
      }
    } catch {
      // ignore timeout
    }
  })();

  const prsPromise = Promise.allSettled(
    ['anomalyco/models.dev', 'anomalyco/opencode'].map(async (repo) => {
      const res = await fetchWithTimeout(
        `https://api.github.com/repos/${repo}/pulls?state=all&sort=updated&direction=desc&per_page=15`,
        { headers: { Accept: 'application/vnd.github+json' } },
        4500
      );
      if (!res.ok) return [];
      const prs = (await res.json()) as Array<{
        title?: string;
        html_url?: string;
        updated_at?: string;
      }>;
      return Array.isArray(prs) ? prs.map((pr) => ({ repo, ...pr })) : [];
    })
  );

  const [, prResults] = await Promise.all([apiPromise, prsPromise]);
  for (const r of prResults) {
    if (r.status !== 'fulfilled') continue;
    for (const pr of r.value) {
      const title = String(pr.title || '').trim();
      const url = String(pr.html_url || '').trim();
      if (!title || !/^https?:\/\//i.test(url) || seen.has(url)) continue;
      if (isExcludedRoundupText(title)) continue;
      if (!/\b(add|model|stealth|alpha|beta|preview|feat)\b/i.test(title) && !RUMOR_KEYWORD_REGEX.test(title)) {
        continue;
      }
      seen.add(url);
      snippets.push({
        sourceId: 'opencode_modelsdev',
        sourceName: `GitHub (${pr.repo.split('/')[1]})`,
        title,
        url,
        publishedAt: pr.updated_at ? String(pr.updated_at).slice(0, 10) : undefined,
      });
      if (snippets.length >= 14) break;
    }
  }

  return {
    snippets: snippets.slice(0, 14),
    stealthCandidates: stealthCandidates.slice(0, 8),
    recentlyShippedGa: recentlyShippedGa.slice(0, 10),
  };
}

interface OpenRouterHfResult {
  snippets: LiveRumorSnippet[];
  stealthCandidates: LiveRumorSnippet[];
  recentlyShippedGa: string[];
}

/**
 * 3. OpenRouter & Hugging Face Live Watch
 *    - Cloaked/stealth models -> HIGH-PRIORITY stealthCandidates (NEVER excluded!)
 *    - Confirmed GA releases (non-stealth) -> recentlyShippedGa exclusion ground truth
 */
async function fetchOpenRouterAndHuggingFace(): Promise<OpenRouterHfResult> {
  const snippets: LiveRumorSnippet[] = [];
  const stealthCandidates: LiveRumorSnippet[] = [];
  const recentlyShippedGa: string[] = [];
  const seenUrls = new Set<string>();
  const cutoff21dMs = Date.now() - 21 * 86400_000;

  const openRouterPromise = (async () => {
    try {
      const data = await getRawOpenRouterJson<{
        data?: Array<{ id?: string; name?: string; created?: number; description?: string }>;
      }>(10 * 60_000, 8_000);
      if (!data || !Array.isArray(data.data)) return;
      const sorted = data.data
        .filter((m) => m.id && typeof m.created === 'number')
        .sort((a, b) => (b.created || 0) - (a.created || 0))
        .slice(0, 35);

      for (const m of sorted) {
        const id = String(m.id || '').trim();
        const name = String(m.name || id).trim();
        const createdMs = (m.created || 0) * 1000;
        const createdIso = createdMs > 0 ? new Date(createdMs).toISOString().slice(0, 10) : undefined;
        const desc = String(m.description || '').slice(0, 160);
        if (isExcludedNonLlmText(`${id} ${name}`, desc)) continue;

        const isRedirectAlias =
          /^~|[-/]latest(?::|$)/i.test(id) ||
          /always redirects to the latest/i.test(desc) ||
          ROUTER_OR_GENERIC_ID_REGEX.test(id) ||
          GENERIC_NON_MODEL_NAMES.has(normalizeModelKey(name.replace(/^[^:]+:\s*/, '')));
        const isStealth =
          !isRedirectAlias &&
          createdMs >= cutoff21dMs &&
          STEALTH_MODEL_REGEX.test(`${id} ${name} ${desc}`);
        const url = `https://openrouter.ai/models/${encodeURIComponent(id.replace(/:free$|:tee$/, ''))}`;

        if (isStealth) {
          // Stealth models are ALWAYS rumor candidates, NEVER in recentlyShippedGa!
          if (!seenUrls.has(url)) {
            seenUrls.add(url);
            const s: LiveRumorSnippet = {
              sourceId: 'openrouter_hf',
              sourceName: 'OpenRouter (Stealth Watch)',
              title: `[STEALTH / CLOAKED] ${name} (${id})${desc ? ` — ${desc}` : ''}`,
              url,
              publishedAt: createdIso,
              isStealth: true,
            };
            stealthCandidates.push(s);
            snippets.push(s);
          }
        } else if (createdMs >= cutoff21dMs) {
          // Confirmed GA release -> exclude from future predictions
          recentlyShippedGa.push(`OpenRouter GA: ${name} (${id}, ${createdIso || 'recent'})`);
        }
      }
    } catch {
      // ignore timeout
    }
  })();

  const hfOrgs = ['Qwen', 'zai-org', 'deepseek-ai', 'mistralai', 'moonshotai', 'MiniMaxAI', 'stepfun-ai'];
  const hfPromise = Promise.allSettled(
    hfOrgs.map(async (org) => {
      const res = await fetchWithTimeout(
        `https://huggingface.co/api/models?author=${encodeURIComponent(org)}&sort=lastModified&direction=-1&limit=5`,
        {},
        4500
      );
      if (!res.ok) return [];
      const items = (await res.json()) as Array<{
        id?: string;
        lastModified?: string;
        gated?: boolean | string;
      }>;
      return Array.isArray(items) ? items.map((item) => ({ org, ...item })) : [];
    })
  );

  const [, hfResults] = await Promise.all([openRouterPromise, hfPromise]);

  for (const r of hfResults) {
    if (r.status !== 'fulfilled') continue;
    const recentForOrg: string[] = [];
    for (const item of r.value) {
      const repoId = String(item.id || '').trim();
      const modIso = item.lastModified ? String(item.lastModified).slice(0, 10) : undefined;
      if (!repoId || isExcludedNonLlmText(repoId)) continue;

      const modMs = modIso ? Date.parse(`${modIso}T00:00:00Z`) : 0;
      const isGatedOrPreview = Boolean(item.gated) || STEALTH_MODEL_REGEX.test(repoId);
      const url = `https://huggingface.co/${repoId}`;

      if (isGatedOrPreview) {
        if (!seenUrls.has(url) && snippets.length < 14) {
          seenUrls.add(url);
          snippets.push({
            sourceId: 'openrouter_hf',
            sourceName: `Hugging Face (${item.org})`,
            title: `${item.gated ? '[Gated Pre-Release] ' : '[Preview] '}${repoId}`,
            url,
            publishedAt: modIso,
            isStealth: true,
          });
        }
      } else {
        if (recentForOrg.length < 2) {
          recentForOrg.push(`${repoId} (${modIso || '?'})`);
        }
        if (
          !seenUrls.has(url) &&
          Number.isFinite(modMs) &&
          modMs >= cutoff21dMs &&
          snippets.length < 12
        ) {
          seenUrls.add(url);
          snippets.push({
            sourceId: 'openrouter_hf',
            sourceName: `Hugging Face (${item.org})`,
            title: `Recent open-weight upload: ${repoId}`,
            url,
            publishedAt: modIso,
          });
        }
      }
    }
    if (recentForOrg.length > 0) {
      recentlyShippedGa.push(`HF ${r.value[0]?.org || ''}: ${recentForOrg.join(', ')}`);
    }
  }

  return {
    snippets: snippets.slice(0, 14),
    stealthCandidates: stealthCandidates.slice(0, 8),
    recentlyShippedGa: recentlyShippedGa.slice(0, 16),
  };
}

/**
 * 4. Polymarket AI Release Markets (live crowd-priced release dates & confirmed upcoming model names)
 */
async function fetchPolymarketAiMarkets(): Promise<LiveRumorSnippet[]> {
  const snippets: LiveRumorSnippet[] = [];
  const seen = new Set<string>();

  const urls = [
    'https://gamma-api.polymarket.com/events?active=true&closed=false&tag_slug=ai&limit=60&order=volume24hr&ascending=false',
    'https://gamma-api.polymarket.com/public-search?q=model+released',
  ];

  const results = await Promise.allSettled(
    urls.map(async (u) => {
      const res = await fetchWithTimeout(u, {}, 5000);
      if (!res.ok) return [];
      const json = (await res.json()) as
        | Array<{
            title?: string;
            slug?: string;
            active?: boolean;
            closed?: boolean;
            endDate?: string;
            markets?: Array<{
              groupItemTitle?: string;
              question?: string;
              outcomePrices?: string;
            }>;
          }>
        | {
            events?: Array<{
              title?: string;
              slug?: string;
              active?: boolean;
              closed?: boolean;
              endDate?: string;
              markets?: Array<{
                groupItemTitle?: string;
                question?: string;
                outcomePrices?: string;
              }>;
            }>;
          };
      return Array.isArray(json) ? json : Array.isArray(json?.events) ? json.events : [];
    })
  );

  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const ev of r.value) {
      if (ev.closed || ev.active === false) continue;
      const title = String(ev.title || '').trim();
      if (!title) continue;
      // Keep only concrete model-release / next-model timing markets (strictly skip outages/scores/IPO/policy/hardware)
      if (!/\b(released?|launch(?:es|ed|ing)?|debut|announce[ds]?|ship(?:s|ped)?|drop(?:s|ped)?|come\s+out)\b/i.test(title)) {
        continue;
      }
      if (NON_RELEASE_POLYMARKET_REGEX.test(title)) {
        continue;
      }
      const slug = String(ev.slug || '').trim();
      const url = slug ? `https://polymarket.com/event/${slug}` : 'https://polymarket.com/predictions/ai';
      if (seen.has(url)) continue;
      const normPolyTitle = normalizeModelKey(
        title
          .replace(/\b(?:released|release|launch|debut)\s+(?:by|on|before|in)\b.*$/i, '')
          .replace(/\?.*$/, '')
      );
      if (normPolyTitle && seen.has(`title:${normPolyTitle}`)) continue;
      seen.add(url);
      if (normPolyTitle) seen.add(`title:${normPolyTitle}`);

      // Extract top 3 active date/probability legs from sub-markets
      const legs: string[] = [];
      for (const m of (ev.markets || []).slice(0, 6)) {
        const label = String(m.groupItemTitle || m.question || '').trim();
        let yesPct = '';
        try {
          const prices = JSON.parse(String(m.outcomePrices || '[]')) as string[];
          const p = Number(prices[0]);
          if (Number.isFinite(p) && p > 0.03 && p < 0.99) {
            yesPct = `${Math.round(p * 100)}%`;
          }
        } catch {
          // ignore
        }
        if (label && yesPct) {
          legs.push(`${label}: ${yesPct}`);
        }
        if (legs.length >= 3) break;
      }

      snippets.push({
        sourceId: 'polymarket_ai',
        sourceName: 'Polymarket (AI Release Odds)',
        title: legs.length > 0 ? `${title} — Market odds: ${legs.join(' | ')}` : title,
        url,
        publishedAt: ev.endDate ? String(ev.endDate).slice(0, 10) : undefined,
      });
      if (snippets.length >= 10) break;
    }
  }

  return snippets;
}

/**
 * 5. GitHub PRs across vLLM, llama.cpp, transformers, LiteLLM, SGLang
 */
async function fetchGithubPrSnippets(): Promise<LiveRumorSnippet[]> {
  const sinceDate = new Date(Date.now() - 40 * 86400_000).toISOString().slice(0, 10);
  const reposQualifier =
    'repo:vllm-project/vllm repo:ggml-org/llama.cpp repo:huggingface/transformers repo:BerriAI/litellm repo:sgl-project/sglang';
  const searchQueries = [
    `${reposQualifier} is:pr updated:>${sinceDate} in:title Qwen OR GLM OR Kimi OR DeepSeek OR Mistral`,
    `${reposQualifier} is:pr updated:>${sinceDate} in:title Grok OR Claude OR GPT OR Gemini OR Muse`,
    `${reposQualifier} is:pr updated:>${sinceDate} in:title MiniMax OR Ergo OR Hy4 OR Nemotron OR model`,
  ];

  const snippets: LiveRumorSnippet[] = [];
  const seenUrls = new Set<string>();

  const results = await Promise.allSettled(
    searchQueries.map(async (q) => {
      const res = await fetchWithTimeout(
        `https://api.github.com/search/issues?q=${encodeURIComponent(q)}&sort=updated&order=desc&per_page=10`,
        { headers: { Accept: 'application/vnd.github+json' } },
        5000
      );
      if (!res.ok) return [];
      const data = (await res.json()) as {
        items?: Array<{
          title?: string;
          html_url?: string;
          updated_at?: string;
          repository_url?: string;
        }>;
      };
      return Array.isArray(data.items) ? data.items : [];
    })
  );

  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    for (const pr of res.value) {
      const title = String(pr.title || '').trim();
      const url = String(pr.html_url || '').trim();
      if (!title || !/^https?:\/\//i.test(url) || seenUrls.has(url)) continue;
      if (isExcludedRoundupText(title)) continue;
      if (!RUMOR_KEYWORD_REGEX.test(title) && !/\b(add|support|feat|model)\b/i.test(title)) {
        continue;
      }
      seenUrls.add(url);
      const repoName = pr.repository_url?.split('/').pop() || 'GitHub';
      snippets.push({
        sourceId: 'github_prs',
        sourceName: `GitHub (${repoName})`,
        title,
        url,
        publishedAt: pr.updated_at ? String(pr.updated_at).slice(0, 10) : undefined,
      });
      if (snippets.length >= 12) break;
    }
  }

  return snippets;
}

/**
 * 6. YouTube Latest Videos + FULL Chapter Extraction
 *    Targets @UniverseofAIz (UCYwLV1gDwzGbg7jXQ52bVnQ) and @intheworldofai.
 *    Extracts the full `Chapters` timestamp section from each video's description (stripping sponsor/outro lines),
 *    preserving concrete leaked names like "1:01 Reuters: GLM-5.5 and Kimi K4 delayed" or "1:14 Astra Next vs Opus Next".
 */
async function fetchYouTubeChaptersSnippets(): Promise<LiveRumorSnippet[]> {
  const channels = [
    {
      channelId: 'UCYwLV1gDwzGbg7jXQ52bVnQ',
      sourceName: 'Universe of AI (YouTube Chapters)',
    },
    {
      channelId: 'UC2WmuBuFq6gL08QYG-JjXKw',
      sourceName: 'World of AI (YouTube)',
    },
  ];

  const extractChaptersOrSummary = (rawDesc: string): string => {
    // Preserve newlines when decoding XML entities so chapter lines stay distinct
    const decoded = rawDesc
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/gi, '$1')
      .replace(/&amp;/gi, '&')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;|&#x27;|&#039;/gi, "'")
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>');

    const lines = decoded
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    // 1. Prefer explicit timestamped chapter lines (e.g. "1:01 Reuters: GLM-5.5 and Kimi K4 delayed", "33:38 - Qwen 4 27B Incoming")
    const chapterLines = lines.filter((l) => {
      if (!/^\d{1,2}:\d{2}(?::\d{2})?\s+/.test(l)) return false;
      // Drop pure sponsor/intro/outro chapter lines
      if (/\b(sponsor|outro|higgsfield|subscribe|merch|patreon|giveaway)\b/i.test(l)) return false;
      return true;
    });

    // Also keep the first meaningful non-promotional intro/summary line when it mentions concrete LLM leaks
    const leadSummaryLine = lines.find((l) => {
      if (l.length < 28 || /^\d{1,2}:\d{2}/.test(l)) return false;
      if (/^https?:\/\//i.test(l)) return false;
      if (
        /\b(patreon|buymeacoffee|ko-fi|discord\.gg|subscribe|sponsor|business inquiries|follow me on|my twitter|merch|affiliate|referral|youtu\.be|youtube\.com|tags:)\b/i.test(
          l
        )
      ) {
        return false;
      }
      return RUMOR_KEYWORD_REGEX.test(l) || EXPLICIT_LLM_MENTION_REGEX.test(l);
    });

    if (chapterLines.length > 0) {
      const chaptersPart = `Chapters: ${chapterLines.slice(0, 28).join(' | ')}`;
      const combined = leadSummaryLine
        ? `Intro: ${leadSummaryLine.slice(0, 240)} || ${chaptersPart}`
        : chaptersPart;
      return combined.slice(0, 700);
    }

    // 2. Fallback to meaningful non-promotional description lines
    const cleanLines = lines.filter((l) => {
      if (l.length < 15) return false;
      if (
        /\b(patreon|buymeacoffee|ko-fi|discord\.gg|subscribe|sponsor|business inquiries|follow me on|my twitter|merch|affiliate|referral|youtu\.be|youtube\.com|tags:)\b/i.test(
          l
        )
      ) {
        return false;
      }
      return true;
    });
    return cleanLines.slice(0, 8).join(' | ').slice(0, 680);
  };

  const results = await Promise.allSettled(
    channels.map(async (ch) => {
      const feedRes = await fetchWithTimeout(
        `https://www.youtube.com/feeds/videos.xml?channel_id=${encodeURIComponent(ch.channelId)}`,
        {},
        5500
      );
      if (!feedRes.ok) return [];
      const xml = await feedRes.text();
      const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
      const items: LiveRumorSnippet[] = [];
      let match: RegExpExecArray | null;
      // Scan ALL 15 RSS entries (~2 weeks) so slightly older scoops like GLM-5.5 / Gemini 4 Helium / Qwen 4 27B aren't cut off
      while ((match = entryRegex.exec(xml)) !== null && items.length < 12) {
        const block = match[1];
        const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
        const linkMatch = block.match(/<link[^>]+href="([^"]+)"/i);
        const dateMatch = block.match(/<published>([\s\S]*?)<\/published>/i);
        const descMatch = block.match(/<media:description>([\s\S]*?)<\/media:description>/i);

        const videoTitle = decodeXmlEntities(titleMatch?.[1] || '');
        const videoUrl = (linkMatch?.[1] || '').trim();
        const chaptersText = extractChaptersOrSummary(descMatch?.[1] || '');
        const combinedText = `${videoTitle} ${chaptersText}`.trim();

        if (!videoTitle || !/^https?:\/\//i.test(videoUrl)) continue;
        // Rescue multi-topic news videos whenever title OR chapters mention an LLM/leak
        if (isExcludedRoundupText(videoTitle, chaptersText)) continue;
        if (
          !RUMOR_KEYWORD_REGEX.test(combinedText) &&
          !EXPLICIT_LLM_MENTION_REGEX.test(combinedText)
        ) {
          continue;
        }

        items.push({
          sourceId: 'youtube_leaks',
          sourceName: ch.sourceName,
          title: chaptersText ? `${videoTitle} — [${chaptersText}]` : videoTitle,
          url: videoUrl,
          publishedAt: dateMatch?.[1]?.trim().slice(0, 10),
        });
      }
      return items;
    })
  );

  const combined: LiveRumorSnippet[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled') combined.push(...r.value);
  }
  return combined.slice(0, 24);
}

/**
 * 7 & 8. Reddit via Arctic Shift live mirror (direct reddit.com blocks datacenter IPs with 403/429)
 */
async function fetchRedditViaArcticShift(
  subreddits: string[],
  sourceId: string,
  sourceName: string,
  perSubLimit = 55
): Promise<LiveRumorSnippet[]> {
  const snippets: LiveRumorSnippet[] = [];
  const seenUrls = new Set<string>();

  const results = await Promise.allSettled(
    subreddits.map(async (sub) => {
      const res = await fetchWithTimeout(
        `https://arctic-shift.photon-reddit.com/api/posts/search?subreddit=${encodeURIComponent(
          sub
        )}&limit=${perSubLimit}&sort=desc`,
        {},
        5500
      );
      if (!res.ok) return [];
      const json = (await res.json()) as {
        data?: Array<{
          title?: string;
          permalink?: string;
          url?: string;
          created_utc?: number;
          subreddit?: string;
        }>;
      };
      return Array.isArray(json.data) ? json.data : [];
    })
  );

  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    for (const post of r.value) {
      const title = String(post.title || '').trim();
      if (!title || !RUMOR_KEYWORD_REGEX.test(title) || isExcludedRoundupText(title)) continue;
      const url = post.permalink
        ? `https://www.reddit.com${post.permalink}`
        : String(post.url || '');
      if (!/^https?:\/\//i.test(url) || seenUrls.has(url)) continue;
      seenUrls.add(url);
      const publishedAt =
        typeof post.created_utc === 'number'
          ? new Date(post.created_utc * 1000).toISOString().slice(0, 10)
          : undefined;
      snippets.push({
        sourceId,
        sourceName: post.subreddit ? `Reddit r/${post.subreddit}` : sourceName,
        title,
        url,
        publishedAt,
      });
      if (snippets.length >= 16) break;
    }
  }

  return snippets;
}

/**
 * 9. Insider-Presse & X-Leaker Watch via Google News RSS
 *    Uses 3 clean flat queries (Google News RSS returns 0 items on deeply nested OR/AND queries!)
 *    covering stealth/Arena scouts, Chinese/open-weight frontier families (GLM, Kimi, Qwen, DeepSeek),
 *    and US/EU frontier leaks (Gemini, Claude, GPT, Grok, Mistral) over the last 45–60 days.
 */
async function fetchInsiderPressAndXLeaks(): Promise<LiveRumorSnippet[]> {
  const queries = [
    '("stealth model" OR "model leak" OR "LMArena" OR "TestingCatalog" OR "Tibor Blaho" OR "OrcaRouter") when:45d',
    '("GLM 5.5" OR "GLM-5.5" OR "Kimi K3.1" OR "Kimi 3.1" OR "Kimi Flash" OR "Kimi K4" OR "Qwen 4" OR "Qwen4" OR "DeepSeek V5") (leak OR rumor OR delayed OR preview OR upcoming OR Arena) when:60d',
    '("Gemini 4" OR "Gemini 5" OR "Claude 5.6" OR "Claude 6" OR "GPT-6.3" OR "Grok 4.8" OR "Grok 5" OR "Mistral") (leak OR rumor OR stealth OR delayed OR Arena OR preview) when:60d',
  ];

  const results = await Promise.allSettled(
    queries.map(async (query) => {
      const res = await fetchWithTimeout(
        `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=en-US&gl=US&ceid=US:en`,
        {},
        5500
      );
      if (!res.ok) return [];
      const xml = await res.text();
      return parseRssOrAtomItems(xml, 25);
    })
  );

  const snippets: LiveRumorSnippet[] = [];
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();

  for (const r of results) {
    if (r.status !== 'fulfilled') continue;
    let addedForQuery = 0;
    for (const item of r.value) {
      if (seenUrls.has(item.url)) continue;
      const titleKey = item.title.toLowerCase().slice(0, 65);
      if (seenTitles.has(titleKey)) continue;
      if (isExcludedRoundupText(item.title)) continue;
      if (!RUMOR_KEYWORD_REGEX.test(item.title) && !EXPLICIT_LLM_MENTION_REGEX.test(item.title)) {
        continue;
      }
      seenUrls.add(item.url);
      seenTitles.add(titleKey);
      snippets.push({
        sourceId: 'insider_press_x',
        sourceName: 'Insider-Presse & X-Watch',
        title: item.title,
        url: item.url,
        publishedAt: item.publishedAt,
      });
      addedForQuery += 1;
      if (addedForQuery >= 9 || snippets.length >= 24) break;
    }
    if (snippets.length >= 24) break;
  }

  return snippets;
}

/**
 * 10. THE DECODER (RSS) & Hacker News (Algolia) — leak/rumor filtered
 */
async function fetchDecoderAndHackerNews(): Promise<LiveRumorSnippet[]> {
  const snippets: LiveRumorSnippet[] = [];
  const seenUrls = new Set<string>();
  const cutoffTs = Math.floor(Date.now() / 1000) - 30 * 24 * 3600;

  const decoderPromise = (async () => {
    try {
      const res = await fetchWithTimeout('https://the-decoder.com/feed/', {}, 4800);
      if (!res.ok) return [];
      const xml = await res.text();
      return parseRssOrAtomItems(xml, 18);
    } catch {
      return [];
    }
  })();

  const hnPromise = (async () => {
    try {
      const q = 'LLM leak rumor stealth model upcoming';
      const apiUrl = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(
        q
      )}&optionalWords=${encodeURIComponent(
        q.split(/\s+/).join(',')
      )}&tags=story&numericFilters=created_at_i>${cutoffTs}&hitsPerPage=20`;
      const res = await fetchWithTimeout(apiUrl, {}, 4800);
      if (!res.ok) return [];
      const data = (await res.json()) as {
        hits?: Array<{ title?: string; url?: string; objectID?: string; created_at?: string }>;
      };
      return Array.isArray(data.hits) ? data.hits : [];
    } catch {
      return [];
    }
  })();

  const [decoderItems, hnHits] = await Promise.all([decoderPromise, hnPromise]);

  for (const item of decoderItems) {
    if (seenUrls.has(item.url) || isExcludedRoundupText(item.title)) continue;
    if (!RUMOR_KEYWORD_REGEX.test(item.title) && !EXPLICIT_LLM_MENTION_REGEX.test(item.title)) {
      continue;
    }
    seenUrls.add(item.url);
    snippets.push({
      sourceId: 'the_decoder_hn',
      sourceName: 'THE DECODER',
      title: item.title,
      url: item.url,
      publishedAt: item.publishedAt,
    });
    if (snippets.length >= 5) break;
  }

  for (const hit of hnHits) {
    const title = String(hit.title || '').trim();
    if (!title || isExcludedRoundupText(title)) continue;
    if (!RUMOR_KEYWORD_REGEX.test(title)) continue;
    const url =
      typeof hit.url === 'string' && /^https?:\/\//i.test(hit.url)
        ? hit.url
        : hit.objectID
        ? `https://news.ycombinator.com/item?id=${hit.objectID}`
        : '';
    if (!url || seenUrls.has(url)) continue;
    seenUrls.add(url);
    snippets.push({
      sourceId: 'the_decoder_hn',
      sourceName: 'Hacker News',
      title,
      url,
      publishedAt: hit.created_at ? String(hit.created_at).slice(0, 10) : undefined,
    });
    if (snippets.length >= 10) break;
  }

  return snippets;
}

const COUNTRY_FLAG_BY_COMPANY: Array<{ match: RegExp; flag: string }> = [
  { match: /\b(openai|anthropic|google|deepmind|meta|xai|x\.ai|spacexsi|amazon|nvidia|microsoft|apple|perplexity|inception|mercury|cursor|reflection|subquadratic|subq|allen\s*institute|ai2|cohere|liquid|prime\s*intellect|nous)\b/i, flag: '🇺🇸' },
  { match: /\b(deepseek|alibaba|qwen|bytedance|doubao|dola|seed|moonshot|kimi|zhipu|z\.ai|glm|minimax|xiaomi|mimo|stepfun|step|ant\s*group|ling|tencent|hunyuan|baidu|ernie|meituan|longcat|01\.ai|yi|baichuan|sensetime|kuaishou|nanbeige)\b/i, flag: '🇨🇳' },
  { match: /\b(mistral|kyutai|h\s*company)\b/i, flag: '🇫🇷' },
  { match: /\b(aleph\s*alpha|black\s*forest)\b/i, flag: '🇩🇪' },
  { match: /\b(cohere)\b/i, flag: '🇨🇦' },
  { match: /\b(tii|falcon|g42|jais|mbzuai|k2)\b/i, flag: '🇦🇪' },
  { match: /\b(sakana|preferred\s*networks)\b/i, flag: '🇯🇵' },
  { match: /\b(naver|lg\s*ai|exaone|upstage|kakao)\b/i, flag: '🇰🇷' },
  { match: /\b(sea\s*ai|agnes|sail)\b/i, flag: '🇸🇬' },
  { match: /\b(ai21)\b/i, flag: '🇮🇱' },
  { match: /\b(sarvam|krutrim)\b/i, flag: '🇮🇳' },
];

function extractCanonicalRumorCompany(rawCompany: string): string {
  const trimmed = String(rawCompany || '').trim();
  if (!trimmed) return '';
  const stripped = trimmed
    .replace(/^(?:suspected|rumored|rumoured|probable|likely|attributed\s+to)\s*:\s*/i, '')
    .replace(
      /\s*\((?:stealth|cloaked|rumor|rumour|rumored|preview|alpha|beta|leak|unconfirmed)\)\s*/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped || /^(?:unknown|stealth|unattributed|tba|n\/a|-)$/i.test(stripped)) {
    return trimmed;
  }
  return stripped;
}

function inferFlag(companyName: string, rawFlag?: string): string {
  const cleaned = String(rawFlag || '').trim();
  if (/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/.test(cleaned)) {
    return cleaned.match(/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/)![0];
  }
  for (const entry of COUNTRY_FLAG_BY_COMPANY) {
    if (entry.match.test(companyName)) return entry.flag;
  }
  return '🌐';
}

function normalizeModelKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Evergreen regex scanner that surfaces concrete model-name tokens mentioned anywhere in the
 * live RSS/YouTube/GitHub/Reddit/Stealth snippets (excluding already-released and already-tracked
 * future models) so even fast/lite synthesis models don't miss models buried deep in video chapters.
 */
function extractCandidateModelMentions(
  snippets: LiveRumorSnippet[],
  existingReleasedNorm: Set<string>,
  existingFutureNorm: Set<string>
): Array<{ label: string; count: number; sampleSource: string }> {
  const CANDIDATE_MODEL_REGEX =
    /\b(?:GPT[-\s]?\d(?:\.\d+)?(?:\s+(?:Astra|Sol|Mini|Nano|Pro|Max|Turbo|Codex|Cyber))?|Claude\s+(?:Opus|Sonnet|Haiku|Opera|Fable|Model)?\s*\d(?:\.\d+)?|Gemini\s+\d(?:\.\d+)?(?:\s+(?:Pro|Flash|Flash-Lite|Ultra|Max|Nano|Helium|Neon|Argon|Krypton|Xenon|Gallium|Cobalt|Gluon|Hydrogen|Carbon|Preview))?|DeepSeek[-\s]?[VR]\d(?:\.\d+)?(?:\s+(?:Flash|Lite|Pro|Turbo))?|Grok[-\s]?\d(?:\.\d+)?(?:\s+(?:Mini|Fast|Heavy|Pro))?|Qwen[-\s]?\d(?:\.\d+)?(?:[-\s]+(?:Max|Plus|Turbo|Flash|Air|Mini|Coder|\d+B(?:[-\s]A\d+B)?))?|GLM[-\s]?\d(?:\.\d+)?(?:\s+(?:Air|Flash|Turbo|Pro|Plus|Max))?|Kimi[-\s]?(?:K\d(?:\.\d+)?|\d(?:\.\d+)?)(?:\s+(?:Pro|Flash|Turbo|Mini|Thinking))?|Kimi\s+Flash|Mistral\s+(?:Large|Medium|Small)\s*\d(?:\.\d+)?|MiniMax[-\s]?M\d(?:\.\d+)?(?:\s+(?:Max|Pro|Flash))?|Llama[-\s]?\d(?:\.\d+)?(?:\s+(?:Scout|Maverick|Behemoth|Mini))?|Step[-\s]?\d(?:\.\d+)?(?:\s+(?:Flash|Pro))?|Nemotron[-\s]?\d(?:\.\d+)?(?:\s+(?:Super|Ultra|Mini|Nano|Bolt))?|Amazon\s+Ergo(?:\s+\d+(?:\.\d+)?[TB])?|Muse\s+(?:Spark|Wonder|Ember))\b/gi;

  const byNorm = new Map<string, { label: string; count: number; sampleSource: string }>();

  for (const s of snippets) {
    const matches = s.title.match(CANDIDATE_MODEL_REGEX) || [];
    const seenInSnippet = new Set<string>();
    for (const raw of matches) {
      const cleaned = raw.replace(/\s+/g, ' ').trim();
      if (!cleaned || isExcludedNonLlmText(cleaned)) continue;
      const norm = normalizeModelKey(cleaned);
      if (!norm || seenInSnippet.has(norm)) continue;
      seenInSnippet.add(norm);

      // Skip bare generation headers without variant when already released (e.g. plain "Qwen 4" or "Gemini 4")
      if (/^(?:gpt|gemini|claude|qwen|glm|kimi|grok|deepseek|llama)\s+\d$/i.test(norm) && !/^(?:grok 5|gemini 5|claude 6|kimi k4)$/i.test(norm)) {
        continue;
      }

      if (existingReleasedNorm.has(norm) || existingFutureNorm.has(norm)) continue;
      // Also check prefix match against existing future models (e.g. "GPT 6 3" matching "GPT 6 3 Astra")
      let matchesExisting = false;
      for (const ex of existingFutureNorm) {
        if (ex === norm || (norm.length >= 6 && ex.includes(norm)) || (ex.length >= 6 && norm.includes(ex))) {
          matchesExisting = true;
          break;
        }
      }
      if (matchesExisting) continue;

      const prev = byNorm.get(norm);
      if (prev) {
        prev.count += 1;
        if (cleaned.length > prev.label.length) prev.label = cleaned;
      } else {
        byNorm.set(norm, { label: cleaned, count: 1, sampleSource: s.sourceName });
      }
    }
  }

  return Array.from(byNorm.values())
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
    .slice(0, 28);
}

function extractJsonPayloadFromText(rawText: string): {
  isValid: boolean;
  models: unknown[];
  updates: unknown[];
} {
  const tryParse = (str: string): { isValid: boolean; models: unknown[]; updates: unknown[] } | null => {
    try {
      const parsed = JSON.parse(str);
      if (Array.isArray(parsed)) {
        return { isValid: true, models: parsed, updates: [] };
      }
      if (parsed && typeof parsed === 'object') {
        const obj = parsed as { models?: unknown; updates?: unknown };
        if (Array.isArray(obj.models) || Array.isArray(obj.updates)) {
          return {
            isValid: true,
            models: Array.isArray(obj.models) ? obj.models : [],
            updates: Array.isArray(obj.updates) ? obj.updates : [],
          };
        }
      }
    } catch {
      // ignore
    }
    return null;
  };

  const trimmed = rawText.trim();
  const direct = tryParse(trimmed);
  if (direct) return direct;

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    const fenced = tryParse(fenceMatch[1].trim());
    if (fenced) return fenced;
  }

  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    const objParsed = tryParse(trimmed.slice(firstObj, lastObj + 1));
    if (objParsed) return objParsed;
  }

  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    const arrParsed = tryParse(trimmed.slice(firstArr, lastArr + 1));
    if (arrParsed) return arrParsed;
  }

  return { isValid: false, models: [], updates: [] };
}

function sanitizeConfidence(raw: unknown): FutureRumorConfidence {
  const v = String(raw || '').toLowerCase().trim();
  if (v === 'high' || v === 'hoch') return 'high';
  if (v === 'medium' || v === 'mittel') return 'medium';
  return 'speculative';
}

function clampNumber(val: unknown, min: number, max: number, decimals = 1): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = typeof val === 'number' ? val : Number(String(val).replace(',', '.').replace(/%/g, '').trim());
  if (!Number.isFinite(num)) return null;
  const clamped = Math.max(min, Math.min(max, num));
  const factor = Math.pow(10, decimals);
  return Math.round(clamped * factor) / factor;
}

function computeProjectedNewScore(s: {
  iq: number | null;
  nonHallucination: number | null;
  scienceKnowledge: number | null;
  integrity: number | null;
  diagnostics: number | null;
  excelAnalyst: number | null;
  gdpx: number | null;
  vals: number | null;
  plotReading?: number | null;
}): number | null {
  const weighted: Array<{ val: number; weight: number }> = [];
  const push = (
    v: number | null | undefined,
    weight: number,
    options?: { isIntegrity?: boolean; quadratic?: boolean }
  ) => {
    if (typeof v !== 'number' || !Number.isFinite(v)) return;
    const norm =
      options?.isIntegrity && v < 0
        ? Math.max(0, Math.min(100, (v + 300) / 4))
        : Math.max(0, Math.min(100, v));
    weighted.push({ val: options?.quadratic ? (norm * norm) / 100 : norm, weight });
  };
  push(s.iq, 0.5);
  push(s.nonHallucination, 1.0);
  push(s.scienceKnowledge, 1.0);
  push(s.integrity, 0.5, { isIntegrity: true });
  push(s.diagnostics, 1.0);
  push(s.excelAnalyst, 0.5);
  push(s.gdpx, 1.0);
  push(s.vals, 0.5);
  push(s.plotReading, 1.0, { quadratic: true });
  const totalWeight = weighted.reduce((acc, item) => acc + item.weight, 0);
  if (totalWeight <= 0) return null;
  const sum = weighted.reduce((acc, item) => acc + item.val * item.weight, 0);
  return Math.round((sum / totalWeight) * 10) / 10;
}

/**
 * Enforces the 4-month (~125 day) near-term horizon (allowing up to ~150 days max if explicitly
 * backed by a concrete reported delay/quarter, never hallucinating 9–18+ months away).
 */
function inferEstimatedFutureDate(
  rawDate: unknown,
  expectedWindow: string,
  todayIso: string,
  fallbackIndex: number,
  isLiveStealth = false
): string {
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const baseMs = Number.isFinite(todayMs) ? todayMs : Date.now();
  const minFutureMs = baseMs + 2 * 86400_000;
  const minStealthMs = baseMs - 60 * 86400_000;
  const maxHorizonMs = baseMs + 150 * 86400_000;

  const candidate = String(rawDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
    const parsedMs = Date.parse(`${candidate}T00:00:00Z`);
    if (
      Number.isFinite(parsedMs) &&
      parsedMs >= (isLiveStealth ? minStealthMs : minFutureMs) &&
      parsedMs <= maxHorizonMs
    ) {
      return candidate;
    }
    if (Number.isFinite(parsedMs) && parsedMs > maxHorizonMs) {
      return new Date(baseMs + Math.min(125, 75 + fallbackIndex * 5) * 86400_000)
        .toISOString()
        .slice(0, 10);
    }
  }

  const w = expectedWindow.toLowerCase();
  const yearMatch = w.match(/\b(20\d{2})\b/);
  const baseYear = yearMatch ? Number(yearMatch[1]) : new Date(minFutureMs).getUTCFullYear();
  let month = -1;
  if (/\bjan/.test(w)) month = 1;
  else if (/\bfeb/.test(w)) month = 2;
  else if (/\bmar|mär/.test(w)) month = 3;
  else if (/\bapr/.test(w)) month = 4;
  else if (/\bma[iy]/.test(w)) month = 5;
  else if (/\bjun/.test(w)) month = 6;
  else if (/\bjul/.test(w)) month = 7;
  else if (/\baug/.test(w)) month = 8;
  else if (/\bsep/.test(w)) month = 9;
  else if (/\bo[ck]t/.test(w)) month = 10;
  else if (/\bnov/.test(w)) month = 11;
  else if (/\bde[cz]/.test(w)) month = 12;

  if (month > 0) {
    const guessed = `${baseYear}-${String(month).padStart(2, '0')}-15`;
    const guessedMs = Date.parse(`${guessed}T00:00:00Z`);
    if (Number.isFinite(guessedMs) && guessedMs >= minFutureMs && guessedMs <= maxHorizonMs) {
      return guessed;
    }
  }

  return new Date(minFutureMs + (8 + fallbackIndex * 7) * 86400_000).toISOString().slice(0, 10);
}

type FutureRumorsPassId = 'primary' | 'community';

interface CachedLiveFeedsSnapshot {
  fetchedAtMs: number;
  enrichedSources: RumorSourceDescriptor[];
  liveSnippets: LiveRumorSnippet[];
  stealthSnippets: LiveRumorSnippet[];
  recentlyShippedGa: string[];
}

interface CachedPassResult {
  cachedAtMs: number;
  models: unknown[];
  updates: unknown[];
  modelUsed: string;
}

const LIVE_FEED_CACHE_TTL_MS = 15 * 60_000;
const PASS_CACHE_TTL_MS = 20 * 60_000;
const MAX_PASS_CACHE_ENTRIES = 24;

let cachedLiveFeeds: CachedLiveFeedsSnapshot | null = null;
const passResultCache = new Map<string, CachedPassResult>();

function computeShortHash(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 20);
}

function getCachedPassResult(key: string): CachedPassResult | null {
  const hit = passResultCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.cachedAtMs > PASS_CACHE_TTL_MS) {
    passResultCache.delete(key);
    return null;
  }
  return hit;
}

function setCachedPassResult(key: string, entry: Omit<CachedPassResult, 'cachedAtMs'>): void {
  if (passResultCache.size >= MAX_PASS_CACHE_ENTRIES) {
    const oldestKey = passResultCache.keys().next().value;
    if (oldestKey) passResultCache.delete(oldestKey);
  }
  passResultCache.set(key, {
    cachedAtMs: Date.now(),
    ...entry,
  });
}

async function fetchOrGetCachedLiveFeeds(): Promise<CachedLiveFeedsSnapshot & { fromCache: boolean }> {
  if (cachedLiveFeeds && Date.now() - cachedLiveFeeds.fetchedAtMs <= LIVE_FEED_CACHE_TTL_MS) {
    return { ...cachedLiveFeeds, fromCache: true };
  }

  // Gather LIVE intelligence from all 10 verified leak/stealth sources in parallel
  const [
    tcRes,
    ocRes,
    orHfRes,
    polyRes,
    ghRes,
    ytRes,
    llamaRes,
    frontierRes,
    pressRes,
    decHnRes,
  ] = await Promise.allSettled([
    fetchTestingCatalogSnippets(),
    fetchOpenCodeAndModelsDev(),
    fetchOpenRouterAndHuggingFace(),
    fetchPolymarketAiMarkets(),
    fetchGithubPrSnippets(),
    fetchYouTubeChaptersSnippets(),
    fetchRedditViaArcticShift(
      ['LocalLLaMA', 'opencode', 'LocalLLM'],
      'reddit_localllama',
      'Reddit r/LocalLLaMA',
      100
    ),
    fetchRedditViaArcticShift(
      ['singularity', 'ClaudeAI', 'Bard'],
      'reddit_frontier',
      'Reddit r/singularity',
      100
    ),
    fetchInsiderPressAndXLeaks(),
    fetchDecoderAndHackerNews(),
  ]);

  const liveSnippets: LiveRumorSnippet[] = [];
  const stealthSnippets: LiveRumorSnippet[] = [];
  const recentlyShippedGa: string[] = [];
  const countBySource = new Map<string, number>();
  const fetchedSources = new Set<string>();

  const collect = (
    res: PromiseSettledResult<LiveRumorSnippet[]>,
    sourceId: string
  ) => {
    if (res.status === 'fulfilled') {
      fetchedSources.add(sourceId);
      countBySource.set(sourceId, res.value.length);
      liveSnippets.push(...res.value);
    } else {
      countBySource.set(sourceId, 0);
    }
  };

  collect(tcRes, 'testingcatalog');

  if (ocRes.status === 'fulfilled') {
    fetchedSources.add('opencode_modelsdev');
    countBySource.set('opencode_modelsdev', ocRes.value.snippets.length);
    liveSnippets.push(...ocRes.value.snippets);
    stealthSnippets.push(...ocRes.value.stealthCandidates);
    recentlyShippedGa.push(...ocRes.value.recentlyShippedGa);
  } else {
    countBySource.set('opencode_modelsdev', 0);
  }

  if (orHfRes.status === 'fulfilled') {
    fetchedSources.add('openrouter_hf');
    countBySource.set('openrouter_hf', orHfRes.value.snippets.length);
    liveSnippets.push(...orHfRes.value.snippets);
    stealthSnippets.push(...orHfRes.value.stealthCandidates);
    recentlyShippedGa.push(...orHfRes.value.recentlyShippedGa);
  } else {
    countBySource.set('openrouter_hf', 0);
  }

  collect(polyRes, 'polymarket_ai');
  collect(ghRes, 'github_prs');
  collect(ytRes, 'youtube_leaks');
  collect(llamaRes, 'reddit_localllama');
  collect(frontierRes, 'reddit_frontier');
  collect(pressRes, 'insider_press_x');
  collect(decHnRes, 'the_decoder_hn');

  const enrichedSources: RumorSourceDescriptor[] = TOP_LLM_RUMOR_SOURCES.map((src) => ({
    ...src,
    liveFetched: fetchedSources.has(src.id),
    signalCount: countBySource.get(src.id) ?? 0,
  }));

  const snapshot: CachedLiveFeedsSnapshot = {
    fetchedAtMs: Date.now(),
    enrichedSources,
    liveSnippets,
    stealthSnippets,
    recentlyShippedGa,
  };
  cachedLiveFeeds = snapshot;
  return { ...snapshot, fromCache: false };
}

interface ResearchProgressUpdate {
  phase: FutureRumorsJobPhase;
  progressMessage: string;
  partialReport?: FutureRumorsReport;
}

interface InternalResearchOptions {
  isBackgroundJob?: boolean;
  onProgress?: (update: ResearchProgressUpdate) => void;
}

function formatSingleAttemptDiagnostic(rawEntry: string): string {
  const trimmed = rawEntry.trim();
  if (/Tageslimit erreicht|Rate-Limit-Pause/i.test(trimmed)) {
    return trimmed;
  }
  const colonIdx = trimmed.indexOf(':');
  const modelPart = colonIdx > 0 ? trimmed.slice(0, colonIdx).trim() : '';
  const body = colonIdx > 0 ? trimmed.slice(colonIdx + 1).trim() : trimmed;
  const prefix = modelPart ? `${modelPart}: ` : '';

  if (/429|RESOURCE_EXHAUSTED|quota|Cooldown/i.test(body)) {
    const isDaily = /per\s+day|retry\s+in\s+\d+\s*h|GenerateRequestsPerDay|Tageslimit/i.test(body);
    return `${prefix}${isDaily ? 'HTTP 429 Tageslimit' : 'HTTP 429 Quota'}`;
  }
  if (/503|UNAVAILABLE|overloaded|high demand/i.test(body)) {
    return `${prefix}HTTP 503 überlastet`;
  }
  const timeoutMatch = body.match(/timed out after\s+(\d+)\s*ms/i);
  if (timeoutMatch) {
    const secs = Math.max(1, Math.round(Number(timeoutMatch[1]) / 1000));
    return `${prefix}Timeout nach ${secs}s`;
  }
  if (/timed out|timeout|aborted|budget|Zeitbudget|deadline/i.test(body)) {
    return `${prefix}Timeout`;
  }
  if (/401|403|API_KEY_INVALID|PERMISSION_DENIED|GEMINI_API_KEY/i.test(body)) {
    return `${prefix}Auth/Key-Fehler`;
  }
  if (/ungültiges\/leeres JSON/i.test(body)) {
    return `${prefix}ungültiges JSON`;
  }
  return `${prefix}${body.slice(0, 72)}`;
}

function formatGeminiAttemptSummary(rawErrors: string): string {
  const entries = rawErrors
    .split(/\s*\|\s*/)
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const concise: string[] = [];
  for (const entry of entries) {
    const formatted = formatSingleAttemptDiagnostic(entry);
    if (!seen.has(formatted)) {
      seen.add(formatted);
      concise.push(formatted);
    }
  }
  return concise.slice(0, 4).join(' · ') || 'Keine Antwort von Gemini erhalten';
}

function inferCompanyFromModelText(text: string): string {
  const s = text.toLowerCase();
  if (/\b(openai|gpt[-\s]?\d|astra|codex|chatgpt|o[3-9])\b/.test(s)) return 'OpenAI';
  if (/\b(anthropic|claude|opus|sonnet|haiku|opera|fable|mythos)\b/.test(s)) return 'Anthropic';
  if (/\b(google|gemini|bard|helium|hydrogen|argon|neon|krypton|xenon|gallium|cobalt|gluon)\b/.test(s)) return 'Google';
  if (/\b(xai|x\.ai|spacexsi|grok)\b/.test(s)) return 'xAI';
  if (/\bdeepseek\b/.test(s)) return 'DeepSeek';
  if (/\b(qwen|alibaba)\b/.test(s)) return 'Alibaba';
  if (/\b(glm|z\.ai|zhipu)\b/.test(s)) return 'Z.AI';
  if (/\b(kimi|moonshot)\b/.test(s)) return 'Moonshot';
  if (/\b(mistral|devstral|magistral)\b/.test(s)) return 'Mistral';
  if (/\b(meta|llama|muse\s+(?:spark|wonder|ember))\b/.test(s)) return 'Meta';
  if (/\bminimax\b/.test(s)) return 'MiniMax';
  if (/\bstepfun|step[-\s]?\d/.test(s)) return 'StepFun';
  if (/\b(amazon|nova|ergo)\b/.test(s)) return 'Amazon';
  if (/\b(nvidia|nemotron)\b/.test(s)) return 'NVIDIA';
  if (/\b(microsoft|mai\b)/.test(s)) return 'Microsoft AI';
  if (/\bssi\b/.test(s)) return 'SSI';
  if (/\b(subq|subquadratic|savant)\b/.test(s)) return 'Subquadratic';
  if (/\b(baidu|ernie)\b/.test(s)) return 'Baidu';
  if (/\b(tencent|hunyuan|\bhy\d)/.test(s)) return 'Tencent';
  if (/\b(recursive|flint)\b/.test(s)) return 'Recursive';
  return 'Unknown (Stealth)';
}

/**
 * Strips redundant lab prefixes, trailing router/build/variant suffixes, and normalizes `.0`
 * decimal suffixes so "Google Gemini 4.0 Hydrogen Latest", "google/gemini-4-hydrogen:batch",
 * and "Gemini 4 Hydrogen" collapse to the same comparison key.
 */
function buildCanonicalModelComparisonKeys(rawName: string): string[] {
  let base = String(rawName || '')
    .replace(/^🔮\s*/, '')
    .replace(/^\[(?:LIVE\s+)?STEALTH[^\]]*\]\s*/i, '')
    .replace(/^[^:\s/]{2,28}:\s+/, '') // e.g. "Google: Gemini Helium"
    .replace(/^[a-z0-9._-]+\//i, '') // e.g. "vercel/auto", "deepseek/deepseek-v4.1-flash"
    .replace(/:[a-z0-9_-]+$/i, '') // e.g. ":free", ":batch", ":low-cost"
    .replace(/\([^)]*\b(?:free|batch|us|spot|flex|low[\s-]?cost|reasoning|non[\s-]?reasoning|latest|preview|beta|alpha|stealth|cloaked|xhigh|high|medium|max|minimal)\b[^)]*\)/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!base) return [];

  const toCleanKey = (str: string): string =>
    str
      .toLowerCase()
      .replace(/(\d+)\.0(?=\b|[^0-9])/g, '$1') // 4.0 -> 4
      .replace(/\b(?:new|latest|preview|exp|experimental|beta|alpha|free|batch|spot|flex|ultrafast|ultra[- ]?fast|fast|low[- ]?cost|non[- ]?reasoning|reasoning|thinking|model|ai|public|next|us)\b/gi, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const exactNoEmoji = base
    .toLowerCase()
    .replace(/(\d+)\.0(?=\b|[^0-9])/g, '$1')
    .replace(/\b(?:new|latest|preview|exp|experimental|beta|alpha|free|batch|spot|flex|ultrafast|ultra[- ]?fast|low[- ]?cost|non[- ]?reasoning|reasoning|us)\b/gi, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const stripLeadingLab = (k: string): string =>
    k.replace(/^(?:google|openai|anthropic|xai|spacexsi|meta|alibaba|moonshot|z\s*ai|zhipu|microsoft|tencent|baidu|amazon|nvidia|subquadratic)\s+/, '').trim();

  const stripLeadingFamily = (k: string): string =>
    k.replace(/^(?:gemini|claude|gpt|llama|qwen|kimi|glm)\s+/, '').trim();

  const keys = new Set<string>();
  const add = (k: string) => {
    if (k && k.length >= 3 && !GENERIC_NON_MODEL_NAMES.has(k)) {
      keys.add(k);
    }
  };

  add(exactNoEmoji);
  add(stripLeadingLab(exactNoEmoji));
  const relaxed = toCleanKey(base);
  add(relaxed);
  add(stripLeadingLab(relaxed));

  // Add comparison keys stripping trailing MMDD build stamps (e.g. "DeepSeek V4.1 Flash 1214" <-> "DeepSeek V4.1 Flash")
  const MMDD_SUFFIX_RE = /\s+(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])$/;
  const exactNoStamp = exactNoEmoji.replace(MMDD_SUFFIX_RE, '').trim();
  if (exactNoStamp !== exactNoEmoji) {
    add(exactNoStamp);
    add(stripLeadingLab(exactNoStamp));
  }
  const relaxedNoStamp = relaxed.replace(MMDD_SUFFIX_RE, '').trim();
  if (relaxedNoStamp !== relaxed) {
    add(relaxedNoStamp);
    add(stripLeadingLab(relaxedNoStamp));
  }

  // If the candidate has NO numeric version (e.g. "Google Helium" vs "Gemini Helium"),
  // also add the lab+codename-stripped bare codename key so Google Helium <-> Gemini Helium matches!
  const noLab = stripLeadingLab(exactNoEmoji);
  const noLabNoFamily = stripLeadingFamily(noLab);
  const hasDigit = /\d/.test(noLab);
  if (!hasDigit && noLabNoFamily && noLabNoFamily.length >= 4 && !GENERIC_NON_MODEL_NAMES.has(noLabNoFamily)) {
    add(`codename:${noLabNoFamily}`);
  }

  return Array.from(keys);
}

function buildKnownModelLookup(
  existingNames: Iterable<string>,
  existingFutureNames: Iterable<string>,
  recentlyShippedGa: Iterable<string>
): { keys: Set<string>; codenames: Set<string> } {
  const keys = new Set<string>();
  const codenames = new Set<string>();

  const register = (raw: string) => {
    if (!raw) return;
    const normExact = normalizeModelKey(raw);
    if (normExact && normExact.length >= 3) keys.add(normExact);
    for (const k of buildCanonicalModelComparisonKeys(raw)) {
      if (k.startsWith('codename:')) {
        codenames.add(k.slice('codename:'.length));
      } else {
        keys.add(k);
      }
    }
    // Extract display name from recentlyShippedGa entries like "OpenRouter GA: Google: Gemini Helium (google/gemini-helium, 2026-12-18)"
    const gaMatch = raw.match(/^(?:OpenRouter\s+GA|opencode(?:-go)?|vercel|openrouter):\s*([^(]+?)(?:\s*\(|$)/i);
    if (gaMatch) {
      for (const k of buildCanonicalModelComparisonKeys(gaMatch[1])) {
        if (k.startsWith('codename:')) {
          codenames.add(k.slice('codename:'.length));
        } else {
          keys.add(k);
        }
      }
    }
  };

  for (const n of existingNames) register(n);
  for (const n of existingFutureNames) register(n);
  for (const n of recentlyShippedGa) register(n);

  return { keys, codenames };
}

function isKnownOrReleasedModel(
  candidateName: string,
  lookup: { keys: Set<string>; codenames: Set<string> }
): boolean {
  const normExact = normalizeModelKey(candidateName);
  if (!normExact || GENERIC_NON_MODEL_NAMES.has(normExact)) return true;
  if (lookup.keys.has(normExact)) return true;

  for (const k of buildCanonicalModelComparisonKeys(candidateName)) {
    if (k.startsWith('codename:')) {
      if (lookup.codenames.has(k.slice('codename:'.length))) return true;
    } else if (lookup.keys.has(k)) {
      return true;
    }
  }
  return false;
}

function isPlausibleLlmModelName(cleanName: string): boolean {
  const trimmed = cleanName.trim();
  if (trimmed.length < 4 || trimmed.length > 64) return false;
  if (/___|\?|\b(?:which|what|who|how|when|where|will\s+any|chinese\s+company|highest|another|go\s+down|outage)\b/i.test(trimmed)) {
    return false;
  }
  const norm = normalizeModelKey(trimmed);
  if (!norm || norm.length < 4) return false;
  if (GENERIC_NON_MODEL_NAMES.has(norm)) return false;

  // Reject single-word generic terms without a version number or recognized model family
  const words = norm.split(' ').filter(Boolean);
  if (words.length === 1 && !/\d/.test(norm) && !RECOGNIZED_MODEL_FAMILY_REGEX.test(norm)) {
    return false;
  }
  // Reject vague "<Company> Next" or "<Family> Next" with no version or tier/codename (e.g. "Gemini Next", "OpenAI Next")
  if (/^(?:google|openai|anthropic|meta|xai|deepseek|alibaba|qwen|mistral|moonshot|kimi|gemini|claude|gpt|grok|llama|muse)\s+next$/i.test(norm)) {
    return false;
  }
  // Reject long natural-language sentences masquerading as model names
  if (words.length > 5) return false;
  return true;
}

function stripRedundantLabPrefix(name: string): string {
  return name
    .replace(/^Google\s+(Gemini\b)/i, '$1')
    .replace(/^Alibaba\s+(Qwen\b)/i, '$1')
    .replace(/^Anthropic\s+(Claude\b)/i, '$1')
    .replace(/^OpenAI\s+(GPT\b|ChatGPT\b)/i, '$1')
    .replace(/^(?:xAI|SpaceXSI)\s+(Grok\b)/i, '$1')
    .replace(/^Meta\s+(Llama\b|Muse\b)/i, '$1')
    .replace(/^Moonshot(?:\s+AI)?\s+(Kimi\b)/i, '$1')
    .replace(/^Zhipu\s+(GLM\b)/i, '$1')
    .replace(/^Microsoft\s+(MAI\b|Phi\b)/i, '$1')
    .replace(/^DeepSeek\s+(DeepSeek\b)/i, '$1')
    .trim();
}

function extractStealthModelNameFromTitle(title: string): string | null {
  let cleaned = title
    .replace(/^\[(?:LIVE\s+)?STEALTH[^\]]*\]\s*/i, '')
    .replace(/^(?:OPENROUTER|MODELS\.DEV|OPENCODE)\s*(?:STEALTH|CLOAKED|NEW)?\s*[:\-–—]\s*/i, '')
    .split(/\s*(?:\||—|–|\s-\s|\()\s*/)[0]
    .replace(/^[^:\s/]{2,28}:\s+/, '') // strip "Google: " prefix
    .replace(/^[a-z0-9._-]+\//i, '') // strip "vercel/" or "provider/" namespace
    .replace(/:(?:free|batch|tee|spot|flex|ultrafast|low[-_]?cost)$/i, '')
    .replace(/\b(?:ultrafast|ultra[- ]?fast|spot|flex|batch|latest)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();

  cleaned = stripRedundantLabPrefix(cleaned);
  if (!cleaned || ROUTER_OR_GENERIC_ID_REGEX.test(cleaned)) return null;
  if (!isPlausibleLlmModelName(cleaned)) return null;
  return cleaned.slice(0, 64);
}

function extractPolymarketModelNameFromTitle(title: string): string | null {
  let raw = title
    .replace(/^\[POLYMARKET[^\]]*\]\s*/i, '')
    .replace(/\s*—\s*Market odds:.*$/i, '')
    .trim();

  if (NON_RELEASE_POLYMARKET_REGEX.test(raw)) return null;

  // Strip leading "Will ", "Next ", "New " and trailing release/launch phrases
  let cleaned = raw
    .replace(/^(?:will\s+(?:a\s+|an\s+|the\s+)?|next\s+|new\s+)/i, '')
    .replace(/\s+(?:be\s+)?(?:released?|launch(?:ed)?|debut|announced?|ship(?:ped)?|drop(?:ped)?|come\s+out)\b.*$/i, '')
    .replace(/[:?…]+$/g, '')
    .replace(/\.{2,}$/g, '')
    .trim();

  // Extract inline parenthesized minimum version like "Grok Model (4.8+)" -> "Grok 4.8"
  // or "Alibaba Qwen Plus (3.8+)" -> "Qwen 3.8 Plus"
  const parenVerMatch = cleaned.match(/^(.*?)\s*\(\s*(\d+(?:\.\d+)?)\+?\s*\)\s*$/);
  if (parenVerMatch) {
    const basePart = parenVerMatch[1]
      .replace(/\b(?:general[- ]?purpose|ai\s+model|model|llm)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    const ver = parenVerMatch[2];
    const tierTailMatch = basePart.match(/^(.*?)\s+(Pro|Plus|Flash|Mini|Ultra|Max|Lite|Air|Spark|Neon|Carbon|Argon|Helium|Hydrogen)$/i);
    if (tierTailMatch && /^(?:alibaba\s+qwen|qwen|deepseek|kimi|glm|mistral|llama|claude|gpt|grok|gemini)$/i.test(tierTailMatch[1].trim())) {
      cleaned = `${tierTailMatch[1].trim()} ${ver} ${tierTailMatch[2]}`;
    } else {
      cleaned = `${basePart} ${ver}`;
    }
  } else {
    const hadNextOrNew = /^(?:next|new)\b/i.test(raw);
    cleaned = cleaned
      .replace(/\b(?:general[- ]?purpose|ai\s+model|model|llm)\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (hadNextOrNew && cleaned && !/\d/.test(cleaned) && !/\bnext\b/i.test(cleaned)) {
      cleaned = `${cleaned} Next`;
    }
  }

  cleaned = stripRedundantLabPrefix(cleaned)
    .replace(/\b(thinking|public|next|pro|plus|flash|mini|nano|ultra|max|lite|air|spark|ember|wonder|neon|carbon|argon|helium|hydrogen|codex|cyber)\b/gi, (w) =>
      w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (/^(?:SSI|MAI)\s+Public$/i.test(cleaned)) {
    cleaned = `${cleaned} Next`;
  }
  if (!RECOGNIZED_MODEL_FAMILY_REGEX.test(cleaned)) return null;
  if (!isPlausibleLlmModelName(cleaned)) return null;
  return cleaned.slice(0, 64);
}

function getIndependentSourceBucket(snippet: LiveRumorSnippet): string {
  if (snippet.sourceId === 'insider_press_x' || snippet.sourceId === 'the_decoder_hn') {
    try {
      const host = new URL(snippet.url).hostname.replace(/^www\./i, '').toLowerCase();
      if (host) return `${snippet.sourceId}:${host}`;
    } catch {
      // fall through
    }
  }
  if (snippet.sourceId === 'reddit_localllama' || snippet.sourceId === 'reddit_frontier') {
    return 'reddit';
  }
  return snippet.sourceId;
}

function isSnippetRecentForCorroboration(
  snippet: LiveRumorSnippet,
  todayMs: number,
  maxAgeDays = 14
): boolean {
  if (snippet.sourceId === 'polymarket_ai') return true;
  if (!snippet.publishedAt || !/^\d{4}-\d{2}-\d{2}$/.test(snippet.publishedAt)) return true;
  const pubMs = Date.parse(`${snippet.publishedAt}T00:00:00Z`);
  if (!Number.isFinite(pubMs)) return true;
  return pubMs >= todayMs - maxAgeDays * 86400_000;
}

function buildSnippetMatchTokens(modelName: string): string[] {
  const clean = stripRedundantLabPrefix(modelName)
    .replace(/\bnext\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  const baseKeys = new Set<string>();
  const normFull = normalizeModelKey(modelName);
  if (normFull && normFull.length >= 4) baseKeys.add(normFull);
  const normNoNext = normalizeModelKey(clean);
  if (normNoNext && normNoNext.length >= 4) baseKeys.add(normNoNext);
  for (const k of buildCanonicalModelComparisonKeys(modelName)) {
    if (!k.startsWith('codename:') && k.length >= 4) baseKeys.add(k);
  }
  return Array.from(baseKeys);
}

function evaluateModelCorroboration(params: {
  modelName: string;
  isLiveStealthFlag?: boolean;
  stealthSnippets: LiveRumorSnippet[];
  allSnippets: LiveRumorSnippet[];
  todayIso: string;
  maxAgeDays?: number;
}): {
  hasHardPrimary: boolean;
  distinctRecentSourceCount: number;
  sourceLabels: string[];
} {
  const {
    modelName,
    isLiveStealthFlag = false,
    stealthSnippets,
    allSnippets,
    todayIso,
    maxAgeDays = 14,
  } = params;
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const safeTodayMs = Number.isFinite(todayMs) ? todayMs : Date.now();
  const matchTokens = buildSnippetMatchTokens(modelName);

  const matchesText = (text: string): boolean => {
    const normTitle = normalizeModelKey(text);
    if (!normTitle) return false;
    return matchTokens.some((tok) => {
      if (!tok || tok.length < 4) return false;
      const paddedTitle = ` ${normTitle} `;
      return paddedTitle.includes(` ${tok} `);
    });
  };

  let hasHardPrimary = Boolean(isLiveStealthFlag);
  if (!hasHardPrimary) {
    hasHardPrimary = stealthSnippets.some((s) => {
      const stealthClean = extractStealthModelNameFromTitle(s.title);
      if (!stealthClean) return false;
      const sKeys = buildCanonicalModelComparisonKeys(stealthClean).filter(
        (k) => !k.startsWith('codename:')
      );
      return sKeys.some((k) => matchTokens.includes(k));
    });
  }
  if (!hasHardPrimary) {
    hasHardPrimary = allSnippets.some((s) => {
      if (s.sourceId !== 'polymarket_ai') return false;
      const polyClean = extractPolymarketModelNameFromTitle(s.title);
      if (!polyClean) return false;
      const pKeys = buildCanonicalModelComparisonKeys(polyClean).filter(
        (k) => !k.startsWith('codename:')
      );
      return pKeys.some((k) => matchTokens.includes(k));
    });
  }

  const distinctBuckets = new Set<string>();
  const labels: string[] = [];
  const seenLabels = new Set<string>();
  for (const s of allSnippets) {
    if (!isSnippetRecentForCorroboration(s, safeTodayMs, maxAgeDays)) continue;
    if (!matchesText(s.title)) continue;
    const bucket = getIndependentSourceBucket(s);
    distinctBuckets.add(bucket);
    if (!seenLabels.has(s.sourceName)) {
      seenLabels.add(s.sourceName);
      labels.push(s.sourceName);
    }
  }

  return {
    hasHardPrimary,
    distinctRecentSourceCount: distinctBuckets.size,
    sourceLabels: labels.slice(0, 3),
  };
}

function normalizeGeminiOutputModelName(rawName: string): string {
  const cleaned = String(rawName || '')
    .replace(/^🔮\s*/, '')
    .replace(/^\[(?:LIVE\s+)?STEALTH[^\]]*\]\s*/i, '')
    .replace(/^[^:\s/]{2,28}:\s+/, '')
    .replace(/^[a-z0-9._-]+\//i, '')
    .replace(/:(?:free|batch|tee|spot|flex|ultrafast|low[-_]?cost)$/i, '')
    .replace(/\b(?:ultrafast|ultra[- ]?fast|spot|flex|batch|latest)\b/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
  return stripRedundantLabPrefix(cleaned).slice(0, 80);
}

function buildDeterministicFallbackModels(params: {
  stealthSnippets: LiveRumorSnippet[];
  dedupedSnippets: LiveRumorSnippet[];
  knownLookup: { keys: Set<string>; codenames: Set<string> };
  existingNormSet: Set<string>;
  existingFutureNormSet: Set<string>;
  todayIso: string;
  targetCount: number;
  findLabFallbackBaseline: (companyName: string) => LabTrajectoryBaseline | undefined;
  findTierMatchedPriceBaseline: (
    companyName: string,
    modelName: string
  ) => { dePrice?: string; usPrice?: string } | undefined;
}): FutureRumorModel[] {
  const {
    stealthSnippets,
    dedupedSnippets,
    knownLookup,
    existingNormSet,
    existingFutureNormSet,
    todayIso,
    targetCount,
    findLabFallbackBaseline,
    findTierMatchedPriceBaseline,
  } = params;
  const seenKeys = new Set<string>();
  const out: FutureRumorModel[] = [];

  const isDuplicateOrExcluded = (name: string | null, contextText: string): string | null => {
    if (!name || !isPlausibleLlmModelName(name)) return null;
    if (isExcludedNonLlmText(name, contextText)) return null;
    if (isKnownOrReleasedModel(name, knownLookup)) return null;

    const norm = normalizeModelKey(name);
    if (!norm || seenKeys.has(norm)) return null;
    const canonKeys = buildCanonicalModelComparisonKeys(name).filter((k) => !k.startsWith('codename:'));
    for (const k of canonKeys) {
      if (seenKeys.has(k)) return null;
    }

    seenKeys.add(norm);
    for (const k of canonKeys) seenKeys.add(k);
    return norm;
  };

  const makeFallbackScores = (companyName: string): {
    scores: FutureEstimatedScores;
    newScore: number | null;
    labEntry?: LabTrajectoryBaseline;
  } => {
    const labEntry = findLabFallbackBaseline(companyName);
    const b = labEntry?.scores;
    const bump = (v: number | null | undefined, d: number, max = 100) =>
      typeof v === 'number' && Number.isFinite(v) ? clampNumber(v + d, 0, max, 1) : null;
    const scores: FutureEstimatedScores = {
      iq: bump(b?.iq, 2.0) ?? 66.0,
      nonHallucination: bump(b?.nonHallucination, 1.0) ?? 68.0,
      scienceKnowledge: bump(b?.scienceKnowledge, 2.0) ?? 70.0,
      integrity: bump(b?.integrity, 1.0),
      diagnostics: bump(b?.diagnostics, 1.5),
      excelAnalyst: bump(b?.excelAnalyst, 1.5),
      gdpx: bump(b?.gdpx, 1.5),
      vals: bump(b?.vals, 1.0),
      trickQuestions: bump(b?.trickQuestions, 1.0),
      plotReading: bump(b?.plotReading, 1.0),
    };
    return { scores, newScore: computeProjectedNewScore(scores), labEntry };
  };

  const pushPreview = (entry: {
    norm: string;
    modelName: string;
    companyName: string;
    confidence: FutureRumorConfidence;
    storyline: string;
    sourceName: string;
    sourceUrl: string;
    estimatedReleaseDate: string;
    expectedWindow: string;
    signals: string[];
    isLiveStealth?: boolean;
    chatUrl?: string;
    apiUrl?: string;
  }) => {
    const companyName = extractCanonicalRumorCompany(entry.companyName) || 'Unknown (Stealth)';
    const isStealth = /stealth|unknown/i.test(companyName);
    const { scores, newScore, labEntry } = makeFallbackScores(companyName);
    const priceBase = !isStealth ? findTierMatchedPriceBaseline(companyName, entry.modelName) : undefined;
    const defaultSlug = entry.modelName
      .toLowerCase()
      .replace(/[^a-z0-9.+-]+/g, '-')
      .replace(/^-+|-+$/g, '');

    out.push({
      id: `preview-${entry.norm.replace(/\s+/g, '-')}-${out.length + 1}`,
      modelName: entry.modelName,
      companyName,
      flag: inferFlag(companyName),
      expectedWindow: entry.expectedWindow,
      estimatedReleaseDate: entry.estimatedReleaseDate,
      confidence: entry.confidence,
      storyline: entry.storyline.replace(/\s+/g, ' ').trim().slice(0, 220),
      sourceUrl: sanitizeHttpUrl(entry.sourceUrl, 'https://www.testingcatalog.com/'),
      sourceName: entry.sourceName.slice(0, 60),
      signals: entry.signals.slice(0, 3),
      estimatedScores: scores,
      rawAnchorKeys: ['iq', 'nonHallucination', 'scienceKnowledge'],
      estimatedNewScore: newScore,
      forecastBasis: 'Ohne-KI-Live-Vorschau (Stealth/Polymarket/Regex)',
      dePrice: !isStealth ? priceBase?.dePrice || undefined : undefined,
      usPrice: !isStealth ? priceBase?.usPrice || undefined : undefined,
      aaModelName: entry.modelName,
      apiModelName: defaultSlug || undefined,
      apiProviderSource: isStealth ? 'Stealth Endpoint' : labEntry?.apiProviderSource || 'Official API',
      apiEndpointUrl: !isStealth ? labEntry?.apiEndpointUrl || undefined : undefined,
      isLiveStealth: entry.isLiveStealth || undefined,
      chatUrl: entry.chatUrl || undefined,
      apiUrl: entry.apiUrl || undefined,
    });
  };

  const resolvePreviewCompany = (modelName: string, fallbackText: string): string => {
    const fromName = inferCompanyFromModelText(modelName);
    if (fromName !== 'Unknown (Stealth)') return fromName;
    return inferCompanyFromModelText(fallbackText);
  };

  // 1) Live Stealth endpoints (highest signal, already testable right now)
  for (const s of stealthSnippets) {
    if (out.length >= targetCount) break;
    const modelName = extractStealthModelNameFromTitle(s.title);
    if (!modelName) continue;
    const norm = isDuplicateOrExcluded(modelName, s.title);
    if (!norm) continue;
    const rawCompany = resolvePreviewCompany(modelName, s.title);
    const dateIso =
      s.publishedAt && /^\d{4}-\d{2}-\d{2}$/.test(s.publishedAt)
        ? s.publishedAt
        : new Date(Date.parse(`${todayIso}T00:00:00Z`) + 2 * 86400_000).toISOString().slice(0, 10);
    const safeUrl = sanitizeHttpUrl(s.url, 'https://openrouter.ai/models');
    const upgradedApiUrl = safeUrl ? upgradeToDirectApiKeyUrl(safeUrl) : '';
    pushPreview({
      norm,
      modelName,
      companyName: rawCompany,
      confidence: 'high',
      storyline: `Live-Stealth-Sichtung via ${s.sourceName}: ${s.title}`,
      sourceName: s.sourceName,
      sourceUrl: safeUrl,
      estimatedReleaseDate: dateIso,
      expectedWindow: 'Live (Stealth)',
      signals: ['Live-Stealth-Endpoint', s.sourceName],
      isLiveStealth: true,
      chatUrl: safeUrl || undefined,
      apiUrl: upgradedApiUrl || safeUrl || undefined,
    });
  }

  // 2) Active Polymarket AI release markets
  const polySnippets = dedupedSnippets.filter((s) => s.sourceId === 'polymarket_ai');
  for (const s of polySnippets) {
    if (out.length >= targetCount) break;
    const modelName = extractPolymarketModelNameFromTitle(s.title);
    if (!modelName) continue;
    const norm = isDuplicateOrExcluded(modelName, s.title);
    if (!norm) continue;
    const companyName = resolvePreviewCompany(modelName, s.title);
    const estDate = inferEstimatedFutureDate(s.publishedAt, 'Next 4 Months', todayIso, out.length, false);
    pushPreview({
      norm,
      modelName,
      companyName,
      confidence: 'medium',
      storyline: `Polymarket-Wettmarkt: ${s.title}`,
      sourceName: s.sourceName,
      sourceUrl: sanitizeHttpUrl(s.url, 'https://polymarket.com/'),
      estimatedReleaseDate: estDate,
      expectedWindow: 'Polymarket-Frist',
      signals: ['Polymarket', ...(s.publishedAt ? [`Stand ${s.publishedAt}`] : [])],
    });
  }

  // 3) Corroborated candidate model mentions across >= 2 independent recent sources (last 14 days)
  const candidates = extractCandidateModelMentions(
    dedupedSnippets,
    existingNormSet,
    existingFutureNormSet
  ).sort((a, b) => {
    const wordsDiff = b.label.trim().split(/\s+/).length - a.label.trim().split(/\s+/).length;
    if (wordsDiff !== 0) return wordsDiff;
    return b.count - a.count || b.label.length - a.label.length;
  });
  for (const cand of candidates) {
    if (out.length >= targetCount) break;
    const normalizedLabel = stripRedundantLabPrefix(cand.label);
    if (!isPlausibleLlmModelName(normalizedLabel)) continue;
    const candNormCheck = normalizeModelKey(normalizedLabel);
    const coveredByMoreSpecific = out.some((existing) => {
      const exNorm = normalizeModelKey(existing.modelName);
      return exNorm !== candNormCheck && candNormCheck.length >= 6 && exNorm.startsWith(`${candNormCheck} `);
    });
    if (coveredByMoreSpecific) continue;
    const corroboration = evaluateModelCorroboration({
      modelName: normalizedLabel,
      stealthSnippets,
      allSnippets: dedupedSnippets,
      todayIso,
      maxAgeDays: 14,
    });
    // Tiered rule: sections 1 & 2 already add hard primary signals (stealth & Polymarket);
    // plain rumor/regex mentions require >= 2 independent recent sources (last 14 days).
    if (corroboration.distinctRecentSourceCount < 2) continue;
    const norm = isDuplicateOrExcluded(normalizedLabel, cand.label);
    if (!norm) continue;
    const candKey = normalizeModelKey(cand.label);
    const matchingSnippet =
      dedupedSnippets.find((s) => normalizeModelKey(s.title).includes(candKey)) ||
      dedupedSnippets.find((s) => s.sourceName === cand.sampleSource);
    const companyName = resolvePreviewCompany(normalizedLabel, matchingSnippet?.title || '');
    const estDate = inferEstimatedFutureDate(
      undefined,
      'Next 4 Months',
      todayIso,
      out.length + 1,
      false
    );
    pushPreview({
      norm,
      modelName: normalizedLabel,
      companyName,
      confidence: corroboration.distinctRecentSourceCount >= 3 ? 'medium' : 'speculative',
      storyline: matchingSnippet
        ? `${matchingSnippet.sourceName}: ${matchingSnippet.title}`
        : `Erwähnt in ${corroboration.distinctRecentSourceCount} Quellen (14 Tage)`,
      sourceName: matchingSnippet?.sourceName || cand.sampleSource,
      sourceUrl: sanitizeHttpUrl(matchingSnippet?.url, 'https://www.testingcatalog.com/'),
      estimatedReleaseDate: estDate,
      expectedWindow: 'Nächste 4 Monate',
      signals: [
        `${corroboration.distinctRecentSourceCount} unabhängige Quellen (14d)`,
        ...(corroboration.sourceLabels.slice(0, 2)),
      ],
    });
  }

  out.sort((a, b) => a.estimatedReleaseDate.localeCompare(b.estimatedReleaseDate));
  return out;
}

const JOB_TTL_MS = 30 * 60_000;
const MAX_STORED_JOBS = 20;

interface StoredFutureRumorsJob {
  ownerUid: string;
  createdAtMs: number;
  snapshot: FutureRumorsJobSnapshot;
}

const futureRumorsJobs = new Map<string, StoredFutureRumorsJob>();

function pruneExpiredJobs(): void {
  const now = Date.now();
  for (const [id, entry] of futureRumorsJobs.entries()) {
    if (now - entry.createdAtMs > JOB_TTL_MS) {
      futureRumorsJobs.delete(id);
    }
  }
  while (futureRumorsJobs.size >= MAX_STORED_JOBS) {
    const oldestKey = futureRumorsJobs.keys().next().value;
    if (!oldestKey) break;
    futureRumorsJobs.delete(oldestKey);
  }
}

export function getFutureRumorsJob(
  jobId: string,
  ownerUid: string
): FutureRumorsJobSnapshot | null {
  pruneExpiredJobs();
  const entry = futureRumorsJobs.get(jobId);
  if (!entry || entry.ownerUid !== ownerUid) return null;
  return entry.snapshot;
}

export function startFutureRumorsJob(
  input: FutureRumorsResearchRequest,
  ownerUid: string
): FutureRumorsJobSnapshot {
  pruneExpiredJobs();
  const jobId = randomUUID();
  const nowIso = new Date().toISOString();
  const initialSnapshot: FutureRumorsJobSnapshot = {
    jobId,
    status: 'running',
    phase: 'feeds',
    progressMessage: 'Lade 10 Live-Quellen (Stealth-APIs, Polymarket, RSS, GitHub, Reddit)…',
    startedAt: nowIso,
    updatedAt: nowIso,
  };
  const record: StoredFutureRumorsJob = {
    ownerUid,
    createdAtMs: Date.now(),
    snapshot: initialSnapshot,
  };
  futureRumorsJobs.set(jobId, record);

  void (async () => {
    try {
      const report = await runFutureRumorsResearchInternal(input, {
        isBackgroundJob: true,
        onProgress: (upd) => {
          record.snapshot = {
            ...record.snapshot,
            status: 'running',
            phase: upd.phase,
            progressMessage: upd.progressMessage,
            updatedAt: new Date().toISOString(),
            ...(upd.partialReport ? { report: upd.partialReport } : {}),
          };
        },
      });
      record.snapshot = {
        ...record.snapshot,
        status: 'completed',
        phase: 'done',
        progressMessage: 'Recherche abgeschlossen.',
        updatedAt: new Date().toISOString(),
        report,
      };
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Future rumors background research failed.';
      record.snapshot = {
        ...record.snapshot,
        status: 'failed',
        phase: 'done',
        progressMessage: 'Recherche fehlgeschlagen.',
        updatedAt: new Date().toISOString(),
        error: message,
      };
    }
  })();

  return initialSnapshot;
}

export async function researchFutureRumoredModels(
  input: FutureRumorsResearchRequest
): Promise<FutureRumorsReport> {
  return runFutureRumorsResearchInternal(input, { isBackgroundJob: false });
}

async function runFutureRumorsResearchInternal(
  input: FutureRumorsResearchRequest,
  options: InternalResearchOptions
): Promise<FutureRumorsReport> {
  const { isBackgroundJob = false, onProgress } = options;
  const targetCount = Math.max(5, Math.min(18, Number(input.targetCount) || 14));
  const warnings: string[] = [];

  // 1. Gather (or reuse cached 15-min snapshot of) LIVE intelligence from all 10 sources
  const {
    enrichedSources,
    liveSnippets,
    stealthSnippets,
    recentlyShippedGa,
    fromCache: feedsFromCache,
  } = await fetchOrGetCachedLiveFeeds();
  if (feedsFromCache) {
    warnings.push('Live-Feeds aus dem 15-Minuten-Zwischenspeicher verwendet (schnellerer Wiederholungs-Lauf).');
  }

  // 2. Build exclusion list from already-released Sheet models + existing future models already tracked in Sheet
  const existingNames = Array.isArray(input.existingModelNames)
    ? input.existingModelNames
        .map((n) => String(n || '').trim())
        .filter(Boolean)
        .slice(0, 260)
    : [];
  const existingNormSet = new Set(existingNames.map(normalizeModelKey));

  const existingFutureList: ExistingFutureRumorSnapshot[] = Array.isArray(input.existingFutureModels)
    ? input.existingFutureModels
        .filter(
          (f): f is ExistingFutureRumorSnapshot =>
            Boolean(f) &&
            typeof f.sheetRowNumber === 'number' &&
            Number.isFinite(f.sheetRowNumber) &&
            typeof f.modelName === 'string' &&
            f.modelName.trim().length > 0
        )
        .slice(0, 40)
        .map((f) => ({
          sheetRowNumber: Math.round(f.sheetRowNumber),
          modelName: f.modelName.replace(/^🔮\s*/, '').trim().slice(0, 90),
          companyName: String(f.companyName || '').trim().slice(0, 60),
          estimatedReleaseDate: String(f.estimatedReleaseDate || '').trim().slice(0, 20),
          storyline: String(f.storyline || '').replace(/\s+/g, ' ').trim().slice(0, 220),
          dePrice: f.dePrice ? String(f.dePrice).trim().slice(0, 32) : '',
          usPrice: f.usPrice ? String(f.usPrice).trim().slice(0, 32) : '',
          aaModelName: f.aaModelName ? String(f.aaModelName).trim().slice(0, 90) : undefined,
          apiModelName: f.apiModelName ? String(f.apiModelName).trim().slice(0, 90) : undefined,
          chatUrl: f.chatUrl ? String(f.chatUrl).trim().slice(0, 240) : undefined,
          apiUrl: f.apiUrl ? String(f.apiUrl).trim().slice(0, 240) : undefined,
          scoreNew: typeof f.scoreNew === 'number' && Number.isFinite(f.scoreNew) ? f.scoreNew : null,
        }))
    : [];

  const existingFutureByRow = new Map<number, ExistingFutureRumorSnapshot>();
  const existingFutureNormSet = new Set<string>();
  for (const ef of existingFutureList) {
    existingFutureByRow.set(ef.sheetRowNumber, ef);
    const n1 = normalizeModelKey(ef.modelName);
    if (n1) existingFutureNormSet.add(n1);
    if (ef.aaModelName) {
      const n2 = normalizeModelKey(ef.aaModelName);
      if (n2) existingFutureNormSet.add(n2);
    }
  }

  const existingFutureBlockText =
    existingFutureList.length > 0
      ? existingFutureList
          .map(
            (ef) =>
              `- Row ${ef.sheetRowNumber} | Name="${ef.modelName}" | Company="${ef.companyName || '?'}" | Date="${ef.estimatedReleaseDate || '?'}" | dePrice="${ef.dePrice || ''}" | usPrice="${ef.usPrice || ''}" | Chat="${ef.chatUrl || ''}" | API="${ef.apiUrl || ''}" | Storyline="${ef.storyline || ''}"`
          )
          .join('\n')
      : '(none currently in Sheet)';

  // Include up to 160 released models (instead of 65) so Gemini excludes older/existing names too
  const recentReleasedList = existingNames.slice(0, 160).join(', ');
  const expectationsNote = String(input.existingExpectationsNote || '').trim().slice(0, 600);

  const labTrajectories = Array.isArray(input.labTrajectories)
    ? input.labTrajectories.slice(0, 42)
    : [];

  // Compact baseline: ONLY core anchors (IQ, NH, Sci) + price + API endpoint (dependent 7 scores are live-imputed!)
  const labTrajectoriesText =
    labTrajectories.length > 0
      ? labTrajectories
          .slice(0, 30)
          .map((t) => {
            const s = t.scores;
            const priceStr =
              t.dePrice || t.usPrice ? ` | ${t.dePrice || '-'}/${t.usPrice || '-'}` : '';
            const apiStr = t.apiEndpointUrl ? ` | ${t.apiEndpointUrl}` : '';
            return `- ${t.companyName} | ${t.modelName} (${t.releaseDate || '?'}) IQ=${s.iq ?? '-'}, NH=${s.nonHallucination ?? '-'}, Sci=${s.scienceKnowledge ?? '-'}${priceStr}${apiStr}`;
          })
          .join('\n')
      : '(no historical score baseline provided)';

  const dedupeSnippetList = (items: LiveRumorSnippet[], maxCount: number): LiveRumorSnippet[] => {
    const out: LiveRumorSnippet[] = [];
    const seenKeys = new Set<string>();
    for (const s of items) {
      const key = `${s.sourceId}:${s.url}:${s.title.slice(0, 50)}`;
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      out.push(s);
      if (out.length >= maxCount) break;
    }
    return out;
  };

  // Pass 1 (primary): Polymarket, live stealth/cloaked models, YouTube chapters, TestingCatalog
  const primarySnippets = dedupeSnippetList(
    [
      ...liveSnippets.filter((s) => s.sourceId === 'polymarket_ai'),
      ...stealthSnippets,
      ...liveSnippets.filter((s) => s.sourceId === 'youtube_leaks'),
      ...liveSnippets.filter((s) => s.sourceId === 'testingcatalog'),
    ],
    26
  );

  // Pass 2 (community): Insider Press / X-Watch, GitHub PRs, Reddit, THE DECODER / HN, non-stealth catalog hints
  const communitySnippets = dedupeSnippetList(
    [
      ...liveSnippets.filter((s) => s.sourceId === 'insider_press_x'),
      ...liveSnippets.filter((s) => s.sourceId === 'github_prs'),
      ...liveSnippets.filter((s) => s.sourceId === 'reddit_localllama'),
      ...liveSnippets.filter((s) => s.sourceId === 'reddit_frontier'),
      ...liveSnippets.filter((s) => s.sourceId === 'the_decoder_hn'),
      ...liveSnippets.filter(
        (s) =>
          (s.sourceId === 'opencode_modelsdev' || s.sourceId === 'openrouter_hf') &&
          !s.isStealth
      ),
    ],
    28
  );

  const dedupedSnippets = dedupeSnippetList([...primarySnippets, ...communitySnippets], 54);

  const stealthBlockText =
    stealthSnippets.length > 0
      ? stealthSnippets
          .map(
            (s, idx) =>
              `[S${idx + 1}] (${s.sourceName}${s.publishedAt ? `, ${s.publishedAt}` : ''}) ${s.title} — ${s.url}`
          )
          .join('\n')
      : '(none)';

  const recentlyShippedText =
    recentlyShippedGa.length > 0
      ? Array.from(new Set(recentlyShippedGa)).slice(0, 14).join('\n')
      : '(none)';

  const todayIso = new Date().toISOString().slice(0, 10);
  const fourMonthHorizonIso = new Date(Date.now() + 125 * 86400_000).toISOString().slice(0, 10);

  // Pull verified live/default consumer subscription plans from single canonical pricing engine
  const activeLabPlans = await getActiveLabPlans();
  const officialLabPlansBlockText = (() => {
    const byLab = new Map<string, string[]>();
    for (const p of activeLabPlans) {
      if (p.lab === 'Poe' || p.lab === 'Kagi') continue;
      const arr = byLab.get(p.lab) || [];
      arr.push(`${p.planName}: DE ${p.deMonthly || '-'} / US ${p.usMonthly || '-'}`);
      byLab.set(p.lab, arr);
    }
    return Array.from(byLab.entries())
      .map(([lab, items]) => {
        const extraNote =
          lab === 'Mistral'
            ? ' (Vibe/Le Chat Free + Pro 15€ + Max 75€; NOTE: Mistral discontinued its free API tier on 2026-11-05)'
            : '';
        return `- ${lab}: ${items.join('; ')}${extraNote}`;
      })
      .join('\n');
  })();

  const groundingSources: FutureRumorsGroundingSource[] = [];
  const seenGroundingUrls = new Set<string>();
  for (const snippet of dedupedSnippets.slice(0, 20)) {
    const uri = snippet.url;
    if (typeof uri === 'string' && /^https?:\/\//i.test(uri) && !seenGroundingUrls.has(uri)) {
      seenGroundingUrls.add(uri);
      groundingSources.push({
        title: `${snippet.sourceName}: ${snippet.title}`.slice(0, 120),
        url: uri,
      });
    }
  }

  const parsePriceUpper = (s: string | undefined): number => {
    const nums = (s || '').match(/\d+(?:[.,]\d+)?/g);
    if (!nums || nums.length === 0) return -1;
    return Math.max(...nums.map((n) => Number(n.replace(',', '.'))).filter(Number.isFinite));
  };

  const findLabFallbackBaseline = (companyName: string) => {
    const low = companyName.toLowerCase();
    return (
      labTrajectories.find(
        (b) =>
          b.companyName.toLowerCase() === low ||
          b.companyName.toLowerCase().includes(low) ||
          low.includes(b.companyName.toLowerCase())
      ) || labTrajectories[0]
    );
  };

  const findTierMatchedPriceBaseline = (
    companyName: string,
    modelName: string
  ): { dePrice?: string; usPrice?: string } | undefined => {
    const low = companyName.toLowerCase();
    const nm = modelName.toLowerCase();
    const labMatches = labTrajectories.filter(
      (b) =>
        (b.dePrice || b.usPrice) &&
        (b.companyName.toLowerCase() === low ||
          b.companyName.toLowerCase().includes(low) ||
          low.includes(b.companyName.toLowerCase()))
    );
    if (labMatches.length === 1) return labMatches[0];
    if (labMatches.length > 1) {
      const sorted = [...labMatches].sort(
        (a, b) => parsePriceUpper(a.usPrice || a.dePrice) - parsePriceUpper(b.usPrice || b.dePrice)
      );
      if (/\b(opera|fable|krypton|carbon|astra|ultra|heavy|max|pro\s*max|flagship|full)\b/i.test(nm)) {
        return sorted[sorted.length - 1];
      }
      if (/\b(helium|hydrogen|flash|lite|mini|nano|haiku|small|air|fast|spark|ember|luna|grok)\b/i.test(nm)) {
        return sorted[0];
      }
      return sorted[Math.floor((sorted.length - 1) / 2)];
    }

    const monitoredLab = matchMonitoredLabKey(`${companyName} ${modelName}`);
    if (!monitoredLab || monitoredLab === 'Poe') return undefined;
    const labPlans = activeLabPlans.filter((p) => p.lab === monitoredLab);
    if (labPlans.length === 0) return undefined;

    if (monitoredLab === 'Mistral') {
      const pro = labPlans.find((p) => p.tierKey === 'pro') || labPlans[0];
      return { dePrice: pro.deMonthly, usPrice: pro.usMonthly };
    }
    if (/\b(opera|fable|krypton|carbon|astra|ultra|heavy|max|pro\s*max|flagship|full)\b/i.test(nm)) {
      const ultra = labPlans.find((p) => p.tierKey === 'ultra') || labPlans[labPlans.length - 1];
      return { dePrice: ultra.deMonthly, usPrice: ultra.usMonthly };
    }
    if (/\b(helium|hydrogen|flash|lite|mini|nano|haiku|small|air|fast|luna)\b/i.test(nm)) {
      const std = labPlans.find((p) => p.tierKey === 'standard') || labPlans[0];
      return { dePrice: std.deMonthly, usPrice: std.usMonthly };
    }
    const pro = labPlans.find((p) => p.tierKey === 'pro') || labPlans[0];
    return { dePrice: pro.deMonthly, usPrice: pro.usMonthly };
  };

  // Shared alias/GA/router lookup used by BOTH the no-AI fallback AND Gemini Pass 1 + Pass 2 output validation
  const knownLookup = buildKnownModelLookup(
    existingNames,
    existingFutureList.map((f) => f.modelName),
    recentlyShippedGa
  );

  // Option 3: Precompute cleaned deterministic no-AI fallback models (shown ONLY if both Gemini passes fail)
  const fallbackPreviewModels = buildDeterministicFallbackModels({
    stealthSnippets,
    dedupedSnippets,
    knownLookup,
    existingNormSet,
    existingFutureNormSet,
    todayIso,
    targetCount,
    findLabFallbackBaseline,
    findTierMatchedPriceBaseline,
  });

  if (onProgress) {
    const liveFeedCount = enrichedSources.filter((s) => s.liveFetched).length;
    onProgress({
      phase: 'pass1_primary',
      progressMessage: `${liveFeedCount}/${enrichedSources.length} Quellen geladen — starte Gemini Pass 1/2 (Primärquellen)…`,
    });
  }

  const ai = getOptionalGeminiClient();
  if (!ai) {
    if (fallbackPreviewModels.length > 0 || dedupedSnippets.length > 0) {
      return {
        generatedAt: new Date().toISOString(),
        modelUsed: 'Ohne-KI-Live-Vorschau (kein GEMINI_API_KEY)',
        sources: enrichedSources,
        models: fallbackPreviewModels,
        updates: [],
        groundingSources: groundingSources.slice(0, 20),
        warnings: [
          ...warnings,
          'GEMINI_API_KEY fehlt auf dem Server — zeige die deterministische Live-Vorschau (Stealth/Polymarket/Regex).',
        ],
      };
    }
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }

  // Compute empirical recent frontier pace from labTrajectories so Gemini doesn't under-predict distant releases
  const frontierPaceSummary = (() => {
    const dated = labTrajectories
      .filter((b) => /^\d{4}-\d{2}-\d{2}$/.test(b.releaseDate) && typeof b.scoreNew === 'number')
      .sort((a, b) => a.releaseDate.localeCompare(b.releaseDate));
    if (dated.length < 3) return '';
    let maxIq = 0;
    let maxSci = 0;
    let maxFinal = 0;
    for (const b of dated) {
      if (typeof b.scores.iq === 'number' && b.scores.iq > maxIq) maxIq = b.scores.iq;
      if (typeof b.scores.scienceKnowledge === 'number' && b.scores.scienceKnowledge > maxSci) {
        maxSci = b.scores.scienceKnowledge;
      }
      if (typeof b.scoreNew === 'number' && b.scoreNew > maxFinal) maxFinal = b.scoreNew;
    }
    const topByDate: Array<{ date: string; iq: number; sci: number; final: number }> = [];
    let runIq = 0;
    let runSci = 0;
    let runFinal = 0;
    for (const b of dated) {
      runIq = Math.max(runIq, b.scores.iq ?? 0);
      runSci = Math.max(runSci, b.scores.scienceKnowledge ?? 0);
      runFinal = Math.max(runFinal, b.scoreNew ?? 0);
      topByDate.push({ date: b.releaseDate, iq: runIq, sci: runSci, final: runFinal });
    }
    const latest = topByDate[topByDate.length - 1];
    const cutoffMs = Date.parse(`${latest.date}T00:00:00Z`) - 180 * 86400_000;
    const earlier =
      topByDate.find((p) => Date.parse(`${p.date}T00:00:00Z`) >= cutoffMs) || topByDate[0];
    const spanMonths = Math.max(
      1,
      (Date.parse(`${latest.date}T00:00:00Z`) - Date.parse(`${earlier.date}T00:00:00Z`)) /
        (30.4 * 86400_000)
    );
    const iqPerMonth = Math.max(1.2, (latest.iq - earlier.iq) / spanMonths);
    const sciPerMonth = Math.max(1.2, (latest.sci - earlier.sci) / spanMonths);
    const finalPerMonth = Math.max(1.0, (latest.final - earlier.final) / spanMonths);
    return `Current Released Frontier Peak: Final=${maxFinal.toFixed(1)}, IQ=${maxIq.toFixed(1)}, Science=${maxSci.toFixed(1)}. Recent ~${spanMonths.toFixed(1)}-month empirical frontier velocity: ~+${iqPerMonth.toFixed(1)} IQ/month, ~+${sciPerMonth.toFixed(1)} Science/month, ~+${finalPerMonth.toFixed(1)} Final/month (accelerating non-linearly!).`;
  })();

  const buildCompactPassPrompt = (params: {
    passId: FutureRumorsPassId;
    snippets: LiveRumorSnippet[];
    maxNewModels: number;
    alreadyFoundNames: string[];
  }): string => {
    const { passId, snippets, maxNewModels, alreadyFoundNames } = params;
    const isPrimary = passId === 'primary';
    const passLabel = isPrimary
      ? 'PASS 1/2 — PRIMARY SIGNALS (Polymarket, Stealth Endpoints, YouTube Chapters, TestingCatalog)'
      : 'PASS 2/2 — PRESS, CODE & COMMUNITY (Insider Press/X, GitHub PRs, Reddit, THE DECODER/HN)';
    const feedText =
      snippets.length > 0
        ? snippets
            .map(
              (s, idx) =>
                `[${idx + 1}] (${s.sourceName}${s.publishedAt ? `, ${s.publishedAt}` : ''}) ${s.title} — ${s.url}`
            )
            .join('\n')
        : '(no snippets in this pass)';
    const passCandidates = extractCandidateModelMentions(
      snippets,
      existingNormSet,
      existingFutureNormSet
    ).slice(0, 16);
    const candidatesText =
      passCandidates.length > 0
        ? passCandidates.map((c) => `- ${c.label} (${c.count}x, ${c.sampleSource})`).join('\n')
        : '(none)';
    const alreadyFoundBlock =
      alreadyFoundNames.length > 0
        ? `\nALREADY FOUND IN PASS 1 (DO NOT DUPLICATE IN "models"): ${alreadyFoundNames.join(', ')}\n`
        : '';

    return `You are an investigative frontier-AI analyst curating "Upcoming Leaks & Rumors (Next 4 Months)".
Today: ${todayIso}. Window: ${todayIso} to ${fourMonthHorizonIso}.
${passLabel}

TASKS (STRICTLY SEPARATED, NON-DESTRUCTIVE):
A) "updates": Check EXISTING FUTURE MODELS below for concrete NEW diffs in THIS pass's signals only (renamed/attributed stealth codename, release date shifted >= 10d or real stealth sighting ISO date replacing YYYY-MM-01, materially new leak/price for paid labs, or newly live stealth chatUrl/apiUrl). Omit unchanged models completely.
B) "models": Find up to ${maxNewModels} ADDITIONAL unreleased general-purpose multimodal LLMs (+vision; include leaked Flash/Air/Lite/Mini/open-weight tiers) backed by THIS pass's signals, ordered soonest→latest.

STRICT RULES:
- EXCLUDE existing future models, already-released Sheet models (${recentReleasedList || '(none)'}), and recently shipped GA below.${alreadyFoundBlock}
- EXCLUDE the "Mythos" series (e.g. Claude Mythos*) and the "Model X" series (e.g. Model X*, Model-X*) completely from both "models" and "updates".
- CORROBORATION RULE: Single-source items are allowed ONLY for active live stealth endpoints or active Polymarket release markets. For plain mentions (YouTube, RSS, Reddit, GitHub), include ONLY models backed by >= 2 independent recent sources (last 14 days).
- NEVER invent far-future major version jumps. If a version number is unconfirmed, append "Next" (e.g. "Kimi Flash Next").
- NO video/image/diffusion/audio/TTS/OCR/embedding models, NO router/auto endpoints, and NO standalone agent apps/IDEs/harnesses/wrappers.
- At most 3 new models per company in this pass.
- Set isLiveStealth=true + chatUrl/apiUrl ONLY when already live/testable right now (OpenRouter/LMArena/OpenCode/Playground); else "".
- For paid labs (OpenAI, Anthropic, Google, SpaceXSI/xAI, Meta paid, Mistral, Perplexity, Kimi Pro), set tier-matched dePrice (EUR) & usPrice (USD) from Official Plans below; leave "" ONLY for free/open-weight/stealth labs.
- SCORE FORECAST: Output ONLY the 3 core anchors (0–100 scale): "iq" (peak ~62–72, Q1/Q2 2027 ~70–84), "nonHallucination" (Google ~85–96, Meta ~75–85, Anthropic/OpenAI ~36–68), "scienceKnowledge" (peak ~65–80, Q1/Q2 2027 ~74–90). Add "plotReading": 0 ONLY if strictly text-only. Scale forward by horizon (+2.5..6 IQ/Sci for +0.5–1.5m; +6..14 IQ/+5..13 Sci for +2–4m new gen). All other 7 metrics are live-imputed automatically.
${frontierPaceSummary ? `- Pace: ${frontierPaceSummary}` : ''}

OFFICIAL LAB PLANS:
${officialLabPlansBlockText}

EXISTING FUTURE MODELS (TASK A diffs only; never duplicate in "models"):
${existingFutureBlockText}

RELEASED BASELINE (core anchors):
${labTrajectoriesText}

WATCHLIST (Row 36): ${expectationsNote || '(none)'}

RECENTLY SHIPPED GA (EXCLUDE):
${recentlyShippedText}

PRE-EXTRACTED CANDIDATES IN THIS PASS:
${candidatesText}
${isPrimary ? `\nLIVE STEALTH MODELS (HIGH PRIORITY):\n${stealthBlockText}\n` : ''}
LIVE SIGNALS (${snippets.length} items):
${feedText}

RETURN ONLY VALID JSON:
{"updates":[{"sheetRowNumber":36,"proposedModelName":"","proposedCompanyName":"","proposedReleaseDate":"YYYY-MM-DD","proposedStoryline":"max 140 chars","proposedDePrice":"","proposedUsPrice":"","proposedChatUrl":"","proposedApiUrl":"","changeSummary":"max 100 chars","sourceName":"","sourceUrl":"https://...","confidence":"high|medium|speculative"}],"models":[{"modelName":"","aaModelName":"","companyName":"","flag":"🇺🇸","expectedWindow":"Jan 2027","estimatedReleaseDate":"YYYY-MM-DD","confidence":"high|medium|speculative","storyline":"max 140 chars citing live signal","forecastBasis":"max 70 chars","sourceName":"","sourceUrl":"https://...","signals":["evidence 1","evidence 2"],"isLiveStealth":false,"chatUrl":"","apiUrl":"","dePrice":"","usPrice":"","apiModelName":"","apiProviderSource":"","apiEndpointUrl":"","estimatedScores":{"iq":74.0,"nonHallucination":86.0,"scienceKnowledge":79.0}}]}`;
  };

  // Policy: NEVER use Google Search Grounding (no paid Search Grounding subscription).
  // Run 2 compact sequential passes (primary -> community) with 20-min per-pass cache & partial-success resilience.
  // Thinking policy: start directly on `low` (`gemini-4-hydrogen` does NOT support `minimal`).
  // Only `gemini-helium` falls back from `low` -> `minimal` on timeout; HTTP 503 fails fast to the next model.
  const TOTAL_GEMINI_BUDGET_MS = isBackgroundJob ? 220_000 : 102_000;
  const PER_PASS_MAX_BUDGET_MS = isBackgroundJob ? 110_000 : 50_000;
  const totalDeadlineMs = Date.now() + TOTAL_GEMINI_BUDGET_MS;

  const getThinkingConfigForModel = (
    modelName: string
  ): {
    thinkingLevels: GeminiThinkingLevel[];
    timeoutsMs: Partial<Record<GeminiThinkingLevel, number>>;
  } => {
    if (/gemini-helium/i.test(modelName)) {
      return isBackgroundJob
        ? { thinkingLevels: ['low', 'minimal'], timeoutsMs: { low: 45_000, minimal: 35_000 } }
        : { thinkingLevels: ['low', 'minimal'], timeoutsMs: { low: 24_000, minimal: 18_000 } };
    }
    // gemini-4-hydrogen does NOT support `minimal` (see server/utils/geminiPolicy.ts)
    return isBackgroundJob
      ? { thinkingLevels: ['low'], timeoutsMs: { low: 65_000 } }
      : { thinkingLevels: ['low'], timeoutsMs: { low: 30_000 } };
  };

  const baseContextHash = computeShortHash(
    JSON.stringify({
      todayIso,
      existingFutureList: existingFutureList.map((f) => [
        f.sheetRowNumber,
        f.modelName,
        f.companyName,
        f.estimatedReleaseDate,
        f.dePrice,
        f.usPrice,
        f.chatUrl,
        f.apiUrl,
        f.storyline,
      ]),
      existingNamesCount: existingNames.length,
      existingNamesHead: existingNames.slice(0, 20),
      existingNamesTail: existingNames.slice(-10),
      expectationsNote,
    })
  );

  const runCompactPass = async (params: {
    passId: FutureRumorsPassId;
    labelDe: string;
    snippets: LiveRumorSnippet[];
    maxNewModels: number;
    alreadyFoundNames: string[];
  }): Promise<{
    ok: boolean;
    fromCache: boolean;
    models: unknown[];
    updates: unknown[];
    modelUsed: string;
    errorMessage?: string;
  }> => {
    const { passId, labelDe, snippets, maxNewModels, alreadyFoundNames } = params;
    if (snippets.length === 0) {
      return {
        ok: true,
        fromCache: false,
        models: [],
        updates: [],
        modelUsed: `${passId}: leer`,
      };
    }

    const cacheKey = `${passId}:${baseContextHash}:${computeShortHash(
      snippets.map((s) => `${s.sourceId}|${s.url}|${s.title.slice(0, 80)}`).join('\n')
    )}`;
    const cached = getCachedPassResult(cacheKey);
    if (cached) {
      return {
        ok: true,
        fromCache: true,
        models: cached.models,
        updates: cached.updates,
        modelUsed: cached.modelUsed,
      };
    }

    const candidateModels = RESEARCH_GEMINI_MODELS.filter((m) => !isGeminiModelCoolingDown(m));
    const attemptErrors: string[] = [];
    if (candidateModels.length === 0) {
      const cooldownInfo = getGeminiCooldownSummary(RESEARCH_GEMINI_MODELS);
      const cooldownMsg =
        cooldownInfo.labelDe || 'Alle Gemini-Modelle im Rate-Limit-Cooldown (HTTP 429).';
      console.info(
        `[futureRumorsResearcher] Pass "${passId}" (${labelDe}) übersprungen — ${cooldownMsg}`
      );
      return {
        ok: false,
        fromCache: false,
        models: [],
        updates: [],
        modelUsed: '',
        errorMessage: cooldownMsg,
      };
    }

    const passDeadlineMs = Math.min(totalDeadlineMs, Date.now() + PER_PASS_MAX_BUDGET_MS);
    const passPrompt = buildCompactPassPrompt({
      passId,
      snippets,
      maxNewModels,
      alreadyFoundNames,
    });

    for (let idx = 0; idx < candidateModels.length; idx++) {
      const modelName = candidateModels[idx];
      const remainingBeforeDelay = passDeadlineMs - Date.now() - 1_000;
      if (remainingBeforeDelay < 5_000) {
        attemptErrors.push(`${modelName}: skipped (Pass-Zeitbudget erreicht)`);
        break;
      }
      if (idx > 0 && remainingBeforeDelay > 8_000) {
        await new Promise((resolve) => setTimeout(resolve, 400));
      }

      try {
        const modelThinking = getThinkingConfigForModel(modelName);
        const { interaction, thinkingLevel } = await createInteractionWithThinkingFallback({
          ai,
          model: modelName,
          input: passPrompt,
          response_format: { type: 'text', mime_type: 'application/json' },
          thinkingLevels: modelThinking.thinkingLevels,
          timeoutsMs: modelThinking.timeoutsMs,
          deadlineMs: passDeadlineMs - 500,
          label: `${modelName} [${passId}]`,
        });
        const fbText = (interaction.output_text || '').trim();
        const parsed = fbText ? extractJsonPayloadFromText(fbText) : { isValid: false, models: [], updates: [] };
        if (parsed.isValid) {
          const used = `${modelName} (${thinkingLevel})`;
          setCachedPassResult(cacheKey, {
            models: parsed.models,
            updates: parsed.updates,
            modelUsed: used,
          });
          return {
            ok: true,
            fromCache: false,
            models: parsed.models,
            updates: parsed.updates,
            modelUsed: used,
          };
        }
        attemptErrors.push(`${modelName}: ungültiges/leeres JSON`);
      } catch (fbErr) {
        const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr || '');
        attemptErrors.push(`${modelName}: ${fbMsg}`);
        if (/GEMINI_API_KEY|API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(fbMsg)) {
          break;
        }
      }
    }

    const combined = attemptErrors.join(' | ');
    // Use info instead of warn so graceful degradation (Option 3 live preview fallback)
    // does not trigger false-positive runtime error alerts while still logging diagnostics.
    console.info(`[futureRumorsResearcher] Pass "${passId}" (${labelDe}) nicht verfügbar:`, combined);
    return {
      ok: false,
      fromCache: false,
      models: [],
      updates: [],
      modelUsed: '',
      errorMessage: combined,
    };
  };

  const parseAndBuildReport = (
    parsedItems: unknown[],
    parsedRawUpdates: unknown[],
    modelNameUsed: string,
    reportWarnings: string[]
  ): FutureRumorsReport => {
    // Parse & validate concrete diffs against existing future models in the Sheet
    const updates: FutureRumorDiffUpdate[] = [];
    const seenUpdateRows = new Set<number>();
    for (let i = 0; i < parsedRawUpdates.length; i++) {
      const raw = parsedRawUpdates[i] as Record<string, unknown>;
      const rowNum = Number(raw?.sheetRowNumber);
      if (!Number.isFinite(rowNum)) continue;
      const existing = existingFutureByRow.get(Math.round(rowNum));
      if (!existing || seenUpdateRows.has(existing.sheetRowNumber)) continue;

      const proposedModelName =
        String(raw?.proposedModelName || existing.modelName)
          .replace(/^🔮\s*/, '')
          .trim()
          .slice(0, 80) || existing.modelName;
      if (
        EXCLUDED_FUTURE_SERIES_REGEX.test(existing.modelName) ||
        EXCLUDED_FUTURE_SERIES_REGEX.test(proposedModelName)
      ) {
        continue;
      }
      const rawProposedComp = String(raw?.proposedCompanyName || existing.companyName).trim().slice(0, 60);
      const proposedCompanyName = extractCanonicalRumorCompany(rawProposedComp) || existing.companyName;
      const rawPropDate = String(raw?.proposedReleaseDate || '').trim();
      const proposedReleaseDate = /^\d{4}-\d{2}-\d{2}$/.test(rawPropDate)
        ? rawPropDate
        : existing.estimatedReleaseDate;
      const rawPropStory = String(raw?.proposedStoryline || existing.storyline)
        .replace(/^🔮\s*/, '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220);
      const existingStoryClean = existing.storyline
        .replace(/^🔮\s*/, '')
        .replace(/\s*https?:\/\/\S+\s*$/i, '')
        .replace(/\s+/g, ' ')
        .trim();

      const changedFields: FutureRumorDiffField[] = [];
      if (normalizeModelKey(proposedModelName) !== normalizeModelKey(existing.modelName)) {
        changedFields.push('modelName');
      }
      if (
        proposedCompanyName &&
        normalizeModelKey(proposedCompanyName) !== normalizeModelKey(existing.companyName)
      ) {
        changedFields.push('companyName');
      }
      if (proposedReleaseDate && proposedReleaseDate !== existing.estimatedReleaseDate) {
        changedFields.push('estimatedReleaseDate');
      }
      const isPlaceholderPrice = (s: string): boolean =>
        !s || /^([-–—\s/|]+|n\/a|none|null|unknown|tbd|free|gratis|kostenlos|open[- ]?weights?)$/i.test(s);
      const rawPropDePrice = String(raw?.proposedDePrice ?? '').trim().slice(0, 32);
      const rawPropUsPrice = String(raw?.proposedUsPrice ?? '').trim().slice(0, 32);
      const cleanPropDePrice = isPlaceholderPrice(rawPropDePrice) ? '' : rawPropDePrice;
      const cleanPropUsPrice = isPlaceholderPrice(rawPropUsPrice) ? '' : rawPropUsPrice;
      const existingDePrice = (existing.dePrice || '').trim();
      const existingUsPrice = (existing.usPrice || '').trim();
      const proposedDePrice = cleanPropDePrice || existingDePrice;
      const proposedUsPrice = cleanPropUsPrice || existingUsPrice;

      const rawPropChatUrl = String(raw?.proposedChatUrl ?? '').trim();
      const rawPropApiUrl = String(raw?.proposedApiUrl ?? '').trim();
      const cleanPropChatUrl = /^https?:\/\//i.test(rawPropChatUrl) ? rawPropChatUrl.slice(0, 240) : '';
      const cleanPropApiUrl = /^https?:\/\//i.test(rawPropApiUrl)
        ? upgradeToDirectApiKeyUrl(rawPropApiUrl.slice(0, 240))
        : '';
      const existingChatUrl = (existing.chatUrl || '').trim();
      const existingApiUrl = (existing.apiUrl || '').trim();
      const proposedChatUrl = cleanPropChatUrl || existingChatUrl;
      const proposedApiUrl = cleanPropApiUrl || existingApiUrl;

      if (
        rawPropStory &&
        rawPropStory.toLowerCase() !== existingStoryClean.toLowerCase() &&
        rawPropStory.toLowerCase() !== existing.storyline.toLowerCase()
      ) {
        changedFields.push('storyline');
      }
      if (proposedDePrice && proposedDePrice !== existingDePrice) {
        changedFields.push('dePrice');
      }
      if (proposedUsPrice && proposedUsPrice !== existingUsPrice) {
        changedFields.push('usPrice');
      }
      if (proposedChatUrl && proposedChatUrl !== existingChatUrl) {
        changedFields.push('chatUrl');
      }
      if (proposedApiUrl && proposedApiUrl !== existingApiUrl) {
        changedFields.push('apiUrl');
      }

      if (changedFields.length === 0) continue;

      seenUpdateRows.add(existing.sheetRowNumber);
      const sourceName = String(raw?.sourceName || 'LLM Rumor Tracker').trim().slice(0, 60);
      const fallbackUrl =
        groundingSources[i % Math.max(1, groundingSources.length)]?.url ||
        'https://www.testingcatalog.com/';
      const sourceUrl = sanitizeHttpUrl(raw?.sourceUrl, fallbackUrl);
      const changeSummary = String(raw?.changeSummary || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140);

      updates.push({
        id: `diff-row-${existing.sheetRowNumber}`,
        sheetRowNumber: existing.sheetRowNumber,
        existingModelName: existing.modelName,
        existingCompanyName: existing.companyName,
        existingReleaseDate: existing.estimatedReleaseDate,
        existingStoryline: existingStoryClean || existing.storyline,
        existingDePrice: existingDePrice || undefined,
        existingUsPrice: existingUsPrice || undefined,
        existingChatUrl: existingChatUrl || undefined,
        existingApiUrl: existingApiUrl || undefined,
        proposedModelName,
        proposedCompanyName,
        proposedReleaseDate,
        proposedStoryline: rawPropStory || existingStoryClean || existing.storyline,
        proposedDePrice: proposedDePrice || undefined,
        proposedUsPrice: proposedUsPrice || undefined,
        proposedChatUrl: proposedChatUrl || undefined,
        proposedApiUrl: proposedApiUrl || undefined,
        changeSummary: changeSummary || `Updated: ${changedFields.join(', ')}`,
        changedFields,
        sourceName,
        sourceUrl,
        confidence: sanitizeConfidence(raw?.confidence),
      });
    }

    const seenCanonKeys = new Set<string>();
    const models: FutureRumorModel[] = [];

    // Sort more specific names first (e.g. "GPT-6.3 Astra" before bare "GPT-6.3") so bare prefixes are deduplicated cleanly
    const sortedParsedItems = [...parsedItems].sort((a, b) => {
      const na = normalizeGeminiOutputModelName(
        String((a as Record<string, unknown>)?.modelName || (a as Record<string, unknown>)?.name || '')
      );
      const nb = normalizeGeminiOutputModelName(
        String((b as Record<string, unknown>)?.modelName || (b as Record<string, unknown>)?.name || '')
      );
      const wordDiff = nb.split(/\s+/).filter(Boolean).length - na.split(/\s+/).filter(Boolean).length;
      if (wordDiff !== 0) return wordDiff;
      return nb.length - na.length;
    });

    for (let i = 0; i < sortedParsedItems.length; i++) {
      const raw = sortedParsedItems[i] as Record<string, unknown>;
      const rawModelName = String(raw?.modelName || raw?.name || '').trim();
      const modelName = normalizeGeminiOutputModelName(rawModelName);
      const rawCompanyName = String(raw?.companyName || raw?.company || raw?.creator || '')
        .trim()
        .slice(0, 60);
      const companyName = extractCanonicalRumorCompany(rawCompanyName);
      const rawStoryline = String(raw?.storyline || raw?.summary || '').trim();

      if (!modelName || !companyName) continue;
      if (EXCLUDED_FUTURE_SERIES_REGEX.test(rawModelName) || EXCLUDED_FUTURE_SERIES_REGEX.test(modelName)) continue;
      if (ROUTER_OR_GENERIC_ID_REGEX.test(rawModelName) || ROUTER_OR_GENERIC_ID_REGEX.test(modelName)) continue;
      if (!isPlausibleLlmModelName(modelName)) continue;
      if (isExcludedNonLlmText(modelName, rawStoryline)) continue;
      if (isKnownOrReleasedModel(modelName, knownLookup)) continue;

      const norm = normalizeModelKey(modelName);
      if (!norm || seenCanonKeys.has(norm)) continue;

      // Suppress bare numeric prefixes when a more specific variant is already in models
      const coveredByMoreSpecific = models.some((existing) => {
        const exNorm = normalizeModelKey(existing.modelName);
        return exNorm !== norm && norm.length >= 6 && exNorm.startsWith(`${norm} `);
      });
      if (coveredByMoreSpecific) continue;

      const canonKeys = buildCanonicalModelComparisonKeys(modelName).filter(
        (k) => !k.startsWith('codename:')
      );
      if (canonKeys.some((k) => seenCanonKeys.has(k))) continue;

      // Enforce tiered corroboration rule on BOTH Gemini Pass 1 and Pass 2 outputs:
      // - 1 source allowed ONLY for server-verified active live stealth endpoints or active Polymarket release markets
      // - >= 2 independent recent sources (last 14 days) required for plain rumor/community mentions
      const candidateChatUrl = String(raw?.chatUrl || '').trim();
      const candidateApiUrl = String(raw?.apiUrl || '').trim();
      const verifiedStealthByUrl =
        Boolean(raw?.isLiveStealth) &&
        stealthSnippets.some(
          (s) =>
            (candidateChatUrl && s.url === candidateChatUrl) ||
            (candidateApiUrl && s.url === candidateApiUrl)
        );
      const corroboration = evaluateModelCorroboration({
        modelName,
        isLiveStealthFlag: verifiedStealthByUrl,
        stealthSnippets,
        allSnippets: dedupedSnippets,
        todayIso,
        maxAgeDays: 14,
      });
      if (!corroboration.hasHardPrimary && corroboration.distinctRecentSourceCount < 2) {
        continue;
      }

      seenCanonKeys.add(norm);
      for (const k of canonKeys) seenCanonKeys.add(k);

      const sourceName = String(raw?.sourceName || 'LLM Rumor Tracker').trim().slice(0, 60);
      const matchingCurated = TOP_LLM_RUMOR_SOURCES.find((s) =>
        sourceName.toLowerCase().includes(s.name.toLowerCase().split(' ')[0])
      );
      const fallbackUrl =
        groundingSources[i % Math.max(1, groundingSources.length)]?.url ||
        matchingCurated?.url ||
        'https://www.testingcatalog.com/';

      const sourceUrl = sanitizeHttpUrl(raw?.sourceUrl, fallbackUrl);
      const expectedWindow = String(raw?.expectedWindow || raw?.timeframe || 'Next 4 Months')
        .trim()
        .slice(0, 32);
      const isStealthCandidateEarly =
        Boolean(raw?.isLiveStealth) ||
        /\bstealth\b/i.test(`${companyName} ${rawStoryline} ${sourceName}`);
      const estimatedReleaseDate = inferEstimatedFutureDate(
        raw?.estimatedReleaseDate,
        expectedWindow,
        todayIso,
        i,
        isStealthCandidateEarly
      );
      const storyline = rawStoryline
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 220);
      const forecastBasis = String(raw?.forecastBasis || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 120);

      const signals = Array.isArray(raw?.signals)
        ? raw.signals
            .map((s) => String(s || '').trim())
            .filter(Boolean)
            .slice(0, 3)
        : [];

      const rawScoresObj =
        raw?.estimatedScores && typeof raw.estimatedScores === 'object'
          ? (raw.estimatedScores as Record<string, unknown>)
          : {};
      const labEntry = findLabFallbackBaseline(companyName);
      const labBase = labEntry?.scores;
      const bump = (base: number | null | undefined, delta: number, min: number, max: number, dec = 1) =>
        typeof base === 'number' && Number.isFinite(base)
          ? clampNumber(base + delta, min, max, dec)
          : null;

      const rawIntegVal = clampNumber(rawScoresObj.integrity, -300, 100, 1);
      const normIntegVal =
        rawIntegVal !== null
          ? rawIntegVal < 0
            ? clampNumber((rawIntegVal + 300) / 4, 0, 100, 1)
            : clampNumber(rawIntegVal, 0, 100, 1)
          : bump(labBase?.integrity, 1.5, 0, 100, 1);

      const estimatedScores = {
        iq: clampNumber(rawScoresObj.iq, 0, 100, 1) ?? bump(labBase?.iq, 2.0, 0, 100, 1),
        nonHallucination:
          clampNumber(rawScoresObj.nonHallucination, 0, 100, 1) ??
          bump(labBase?.nonHallucination, 1.5, 0, 100, 1),
        scienceKnowledge:
          clampNumber(rawScoresObj.scienceKnowledge, 0, 100, 1) ??
          bump(labBase?.scienceKnowledge, 2.0, 0, 100, 1),
        integrity: normIntegVal,
        diagnostics:
          clampNumber(rawScoresObj.diagnostics, 0, 100, 1) ??
          bump(labBase?.diagnostics, 2.0, 0, 100, 1),
        excelAnalyst:
          clampNumber(rawScoresObj.excelAnalyst, 0, 100, 1) ??
          bump(labBase?.excelAnalyst, 2.0, 0, 100, 1),
        gdpx:
          clampNumber(rawScoresObj.gdpx, 0, 100, 1) ??
          bump(labBase?.gdpx, 1.5, 0, 100, 1),
        vals:
          clampNumber(rawScoresObj.vals, 0, 100, 2) ??
          bump(labBase?.vals, 1.5, 0, 100, 2),
        trickQuestions:
          clampNumber(rawScoresObj.trickQuestions, 0, 100, 1) ??
          bump(labBase?.trickQuestions, 1.5, 0, 100, 1),
        plotReading:
          clampNumber(rawScoresObj.plotReading, 0, 100, 1) ??
          bump(labBase?.plotReading, 1.0, 0, 100, 1),
      };

      const estimatedNewScore = computeProjectedNewScore(estimatedScores);
      const isStealthCompany = /stealth|unknown/i.test(companyName);
      const cleanOptStr = (v: unknown, maxLen: number) => {
        const s = String(v ?? '').trim();
        if (!s || /^(-|n\/a|none|null|unknown)$/i.test(s)) return '';
        return s.slice(0, maxLen);
      };

      const aaModelName = cleanOptStr(raw?.aaModelName, 90) || modelName;
      const defaultSlug = modelName
        .toLowerCase()
        .replace(/[^a-z0-9.+-]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const apiModelName = cleanOptStr(raw?.apiModelName, 90) || defaultSlug;
      const apiProviderSource =
        cleanOptStr(raw?.apiProviderSource, 60) ||
        (isStealthCompany ? 'Stealth Endpoint' : labEntry?.apiProviderSource || 'Official API');
      const rawEndpoint = cleanOptStr(raw?.apiEndpointUrl, 160);
      const apiEndpointUrl =
        (rawEndpoint && /^https?:\/\//i.test(rawEndpoint) ? rawEndpoint : '') ||
        (!isStealthCompany ? labEntry?.apiEndpointUrl || '' : '');
      const tierPriceBaseline = !isStealthCompany
        ? findTierMatchedPriceBaseline(companyName, modelName)
        : undefined;
      const isExplicitlyFreeOrOpen =
        /\b(open|free|oss|weights|\d+b\b)/i.test(modelName) &&
        !/\b(openai|anthropic|google|gemini|claude|gpt|grok)\b/i.test(`${companyName} ${modelName}`);
      const cleanModelPrice = (val: unknown): string => {
        const s = cleanOptStr(val, 32);
        return /^([-–—\s/|]+|n\/a|none|null|unknown|tbd|free|gratis|kostenlos|open[- ]?weights?)$/i.test(s)
          ? ''
          : s;
      };
      let dePrice =
        cleanModelPrice(raw?.dePrice) ||
        (!isStealthCompany && !isExplicitlyFreeOrOpen ? tierPriceBaseline?.dePrice || '' : '');
      let usPrice =
        cleanModelPrice(raw?.usPrice) ||
        (!isStealthCompany && !isExplicitlyFreeOrOpen ? tierPriceBaseline?.usPrice || '' : '');

      if (
        !isStealthCompany &&
        !isExplicitlyFreeOrOpen &&
        matchMonitoredLabKey(`${companyName} ${modelName}`) === 'Mistral' &&
        tierPriceBaseline?.dePrice &&
        tierPriceBaseline?.usPrice
      ) {
        const deHi = parsePriceUpper(dePrice);
        const usHi = parsePriceUpper(usPrice);
        if (deHi > 0 && (deHi < 13 || deHi > 80)) dePrice = tierPriceBaseline.dePrice;
        if (usHi > 0 && (usHi < 13 || usHi > 80)) usPrice = tierPriceBaseline.usPrice;
      }

      const rawChatUrl = cleanOptStr(raw?.chatUrl, 240);
      const rawApiUrl = cleanOptStr(raw?.apiUrl, 240);
      const isLiveStealth =
        Boolean(raw?.isLiveStealth) ||
        (isStealthCompany && (/^https?:\/\//i.test(rawChatUrl) || /^https?:\/\//i.test(rawApiUrl)));
      const chatUrl = isLiveStealth && /^https?:\/\//i.test(rawChatUrl) ? rawChatUrl : '';
      const apiUrl =
        isLiveStealth && /^https?:\/\//i.test(rawApiUrl) ? upgradeToDirectApiKeyUrl(rawApiUrl) : '';

      const rawAnchorKeys: Array<keyof FutureEstimatedScores> = [
        'iq',
        'nonHallucination',
        'scienceKnowledge',
        ...(estimatedScores.plotReading === 0 ? (['plotReading'] as const) : []),
      ];

      models.push({
        id: `rumor-${norm.replace(/\s+/g, '-')}-${i + 1}`,
        modelName,
        companyName,
        flag: inferFlag(companyName, typeof raw?.flag === 'string' ? raw.flag : undefined),
        expectedWindow,
        estimatedReleaseDate,
        confidence: sanitizeConfidence(raw?.confidence),
        storyline: storyline || `Rumored upcoming multimodal LLM from ${companyName} (${expectedWindow})`,
        sourceUrl,
        sourceName,
        signals,
        estimatedScores,
        rawAnchorKeys,
        estimatedNewScore,
        forecastBasis: forecastBasis || undefined,
        dePrice: dePrice || undefined,
        usPrice: usPrice || undefined,
        aaModelName: aaModelName || undefined,
        apiModelName: apiModelName || undefined,
        apiProviderSource: apiProviderSource || undefined,
        apiEndpointUrl: apiEndpointUrl || undefined,
        isLiveStealth: isLiveStealth || undefined,
        chatUrl: chatUrl || undefined,
        apiUrl: apiUrl || undefined,
      });

      if (models.length >= targetCount) break;
    }

    models.sort((a, b) => a.estimatedReleaseDate.localeCompare(b.estimatedReleaseDate));

    return {
      generatedAt: new Date().toISOString(),
      modelUsed: modelNameUsed,
      sources: enrichedSources,
      models,
      updates,
      groundingSources: groundingSources.slice(0, 20),
      warnings: reportWarnings.length > 0 ? reportWarnings : undefined,
    };
  };

  const pass1 = await runCompactPass({
    passId: 'primary',
    labelDe: 'Primärquellen',
    snippets: primarySnippets,
    maxNewModels: Math.min(targetCount, 8),
    alreadyFoundNames: [],
  });

  if (onProgress) {
    if (pass1.ok) {
      const cleanedPartial1 = parseAndBuildReport(
        pass1.models,
        pass1.updates,
        `${pass1.modelUsed} · Pass 1/2 fertig`,
        warnings
      );
      onProgress({
        phase: 'pass2_community',
        progressMessage: `Pass 1/2 geprüft (${cleanedPartial1.models.length} bereinigte Kandidaten, ${cleanedPartial1.updates.length} Diffs) — starte Gemini Pass 2/2 (Presse & Community)…`,
      });
    } else {
      const p1Diag = formatGeminiAttemptSummary(pass1.errorMessage || '');
      onProgress({
        phase: 'pass2_community',
        progressMessage: `Pass 1/2 übersprungen (${p1Diag}) — starte Gemini Pass 2/2 (Presse & Community)…`,
      });
    }
  }

  const pass1FoundNames = pass1.models
    .map((m) => String((m as Record<string, unknown>)?.modelName || '').trim())
    .filter(Boolean)
    .slice(0, 12);

  const pass2 = await runCompactPass({
    passId: 'community',
    labelDe: 'Presse & Community',
    snippets: communitySnippets,
    maxNewModels: Math.min(targetCount, 7),
    alreadyFoundNames: pass1FoundNames,
  });

  if (!pass1.ok && !pass2.ok) {
    const diagSummary = formatGeminiAttemptSummary(
      `${pass1.errorMessage || ''} | ${pass2.errorMessage || ''}`
    );

    if (fallbackPreviewModels.length > 0 || dedupedSnippets.length > 0) {
      const cooldownInfo = getGeminiCooldownSummary(RESEARCH_GEMINI_MODELS);
      const reasonText = cooldownInfo.allCoolingDown ? cooldownInfo.labelDe : diagSummary;
      const fallbackWarnings = [
        ...warnings,
        `Gemini-Synthese derzeit nicht erreichbar (${reasonText}). Zeige stattdessen die Live-Vorschau ohne KI (Stealth/Polymarket/Regex).`,
      ];
      return {
        generatedAt: new Date().toISOString(),
        modelUsed: cooldownInfo.allCoolingDown && cooldownInfo.isDaily
          ? 'Ohne-KI-Live-Vorschau (Free-Tier Tageslimit erreicht)'
          : 'Ohne-KI-Live-Vorschau (Gemini nicht erreichbar)',
        sources: enrichedSources,
        models: fallbackPreviewModels,
        updates: [],
        groundingSources: groundingSources.slice(0, 20),
        warnings: fallbackWarnings,
      };
    }

    throw new Error(
      `Gemini-Synthese fehlgeschlagen (${diagSummary}) und keine Live-Signale verfügbar. Bitte in 1–2 Minuten erneut versuchen.`
    );
  }

  const cachedPassCount = (pass1.fromCache ? 1 : 0) + (pass2.fromCache ? 1 : 0);
  if (pass1.ok && !pass2.ok) {
    const p2Diag = formatGeminiAttemptSummary(pass2.errorMessage || '');
    warnings.push(
      `Teil-Lauf „Presse & Community“ fehlgeschlagen (${p2Diag}). Ergebnisse der Primärquellen sind zwischengespeichert — beim nächsten Prüfen wird nur der fehlende Teil nachgeholt.`
    );
  } else if (!pass1.ok && pass2.ok) {
    const p1Diag = formatGeminiAttemptSummary(pass1.errorMessage || '');
    warnings.push(
      `Teil-Lauf „Primärquellen“ fehlgeschlagen (${p1Diag}). Ergebnisse aus Presse & Community sind zwischengespeichert — beim nächsten Prüfen wird nur der fehlende Teil nachgeholt.`
    );
  }

  const passModelsSummary =
    pass1.ok && pass2.ok
      ? `${pass1.modelUsed || pass2.modelUsed} · 2 Pässe${cachedPassCount > 0 ? ` (${cachedPassCount} Cached)` : ''}`
      : pass1.ok
      ? `${pass1.modelUsed} · Teil-Lauf: Primärquellen${pass1.fromCache ? ' (Cached)' : ''}`
      : `${pass2.modelUsed} · Teil-Lauf: Presse & Community${pass2.fromCache ? ' (Cached)' : ''}`;

  return parseAndBuildReport(
    [...pass1.models, ...pass2.models],
    [...pass1.updates, ...pass2.updates],
    passModelsSummary,
    warnings
  );
}
