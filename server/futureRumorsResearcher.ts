import { GoogleGenAI, ThinkingLevel } from '@google/genai';
import { getGeminiApiKey, sanitizeHttpUrl } from './utils/geminiPolicy.ts';
import { fetchWithTimeout as baseFetchWithTimeout } from '../src/utils/fetchWithTimeout.ts';
import { TOP_LLM_RUMOR_SOURCES } from '../src/data/futureRumorSources.ts';
import {
  DEFAULT_LAB_PLANS,
  matchMonitoredLabKey,
  mergePricingPlansWithDefaults,
} from '../src/data/pricingPlansFallback.ts';
import { getPricingMonitorStatus } from './pricingMonitor.ts';
import { upgradeToDirectApiKeyUrl } from './modelRowResearcher.ts';
import type {
  ExistingFutureRumorSnapshot,
  FutureEstimatedScores,
  FutureRumorConfidence,
  FutureRumorDiffField,
  FutureRumorDiffUpdate,
  FutureRumorModel,
  FutureRumorsGroundingSource,
  FutureRumorsReport,
  FutureRumorsResearchRequest,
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
  /\b(leak|leaked|leaks|rumor|rumour|rumored|upcoming|unreleased|stealth|cloaked|codename|spotted|mystery|arena|delayed|delay|incoming|teaser|roadmap|preview|alpha|beta|weights|checkpoint|silent\s+routing|routing\s+you|next\s+(?:gpt|claude|opus|sonnet|gemini|grok|deepseek|qwen|glm|mistral|kimi|muse|llama|minimax)|released\s+(?:by|on)|gpt-?\d|astra|claude\s*\d|sonnet\s*\d|opus\s*\d|opera\s*\d|fable\s*\d|mythos|gemini\s*\d|deepseek\s*[vr]\d|grok\s*\d|qwen\s*\d|glm-?\d|mistral\s*(?:large|medium|small)?\s*\d|devstral|magistral|kimi\s*k?\d|muse\s*(?:spark|wonder|ember)|llama\s*\d|minimax\s*m\d|hunyuan\s*\d|hy\d|amazon.*ergo|nova\s*\d|nemotron|step\s*\d|ling\s*\d)\b/i;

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

function isExcludedNonLlmText(titleOrName: string, extraContext = ''): boolean {
  const nameClean = titleOrName.trim();
  if (!nameClean) return true;
  if (NON_LLM_MODEL_EXCLUSION_REGEX.test(nameClean)) return true;
  const combined = `${nameClean} ${extraContext}`.trim();
  if (NON_LLM_CATEGORY_EXCLUSION_REGEX.test(combined)) return true;
  return false;
}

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
  /\b(early\s+outputs?|arena|checkpoint|codename|stealth|cloaked|teaser|leak|leaked|rumor|rumored|spotted|routes?\s+some|a\/b\s+testing|prepares\s+to\s+release|preps?\s+(?:gpt|claude|gemini|grok|deepseek|qwen|glm|kimi|mistral)|gpt-?\d|astra|claude\s*(?:opus|sonnet|haiku|mythos|fable|opera)?\s*\d|gemini\s*\d|helium|krypton|gallium|cobalt|grok\s*\d|deepseek\s*[vr]\d|qwen\s*\d|glm-?\d|kimi\s*k?\d|minimax\s*m\d)\b/i;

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
      const res = await fetchWithTimeout('https://models.dev/api.json', {}, 5500);
      if (!res.ok) return;
      const catalog = (await res.json()) as Record<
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
      >;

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
          // Ignore OpenRouter `~...-latest` redirect aliases
          if (/^~|[-/]latest(?::|$)/i.test(id)) continue;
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
      const res = await fetchWithTimeout('https://openrouter.ai/api/v1/models', {}, 5500);
      if (!res.ok) return;
      const data = (await res.json()) as {
        data?: Array<{ id?: string; name?: string; created?: number; description?: string }>;
      };
      const sorted = (Array.isArray(data.data) ? data.data : [])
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

        const isRedirectAlias = /^~|[-/]latest(?::|$)/i.test(id) || /always redirects to the latest/i.test(desc);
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
      // Keep only concrete model-release / next-model timing markets (skip IPO/AGI/hardware/stock markets)
      if (!/\b(released|release|launch|next\s+(?:gpt|claude|opus|sonnet|gemini|grok|deepseek|qwen|glm|mistral|kimi|muse|llama)|gpt\s|claude\s|gemini\s|grok\s|deepseek\s|muse\s|qwen|glm)\b/i.test(title)) {
        continue;
      }
      if (/\b(ipo|agi|acquired|hardware|leave\s+openai|ceo|stock|valuation|best\s+ai\s+model\s+end)\b/i.test(title)) {
        continue;
      }
      const slug = String(ev.slug || '').trim();
      const url = slug ? `https://polymarket.com/event/${slug}` : 'https://polymarket.com/predictions/ai';
      if (seen.has(url)) continue;
      seen.add(url);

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
      if (snippets.length >= 8) break;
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
      return combined.slice(0, 1100);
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
    /\b(?:GPT[-\s]?\d(?:\.\d+)?(?:\s+(?:Astra|Sol|Mini|Nano|Pro|Max|Turbo|Codex|Cyber))?|Claude\s+(?:Opus|Sonnet|Haiku|Opera|Fable|Mythos|Model)?\s*\d(?:\.\d+)?|Gemini\s+\d(?:\.\d+)?(?:\s+(?:Pro|Flash|Flash-Lite|Ultra|Max|Nano|Helium|Neon|Argon|Krypton|Xenon|Gallium|Cobalt|Gluon|Hydrogen|Carbon|Preview))?|DeepSeek[-\s]?[VR]\d(?:\.\d+)?(?:\s+(?:Flash|Lite|Pro|Turbo))?|Grok[-\s]?\d(?:\.\d+)?(?:\s+(?:Mini|Fast|Heavy|Pro))?|Qwen[-\s]?\d(?:\.\d+)?(?:[-\s]+(?:Max|Plus|Turbo|Flash|Air|Mini|Coder|\d+B(?:[-\s]A\d+B)?))?|GLM[-\s]?\d(?:\.\d+)?(?:\s+(?:Air|Flash|Turbo|Pro|Plus|Max))?|Kimi[-\s]?(?:K\d(?:\.\d+)?|\d(?:\.\d+)?)(?:\s+(?:Pro|Flash|Turbo|Mini|Thinking))?|Kimi\s+Flash|Mistral\s+(?:Large|Medium|Small)\s*\d(?:\.\d+)?|MiniMax[-\s]?M\d(?:\.\d+)?(?:\s+(?:Max|Pro|Flash))?|Llama[-\s]?\d(?:\.\d+)?(?:\s+(?:Scout|Maverick|Behemoth|Mini))?|Step[-\s]?\d(?:\.\d+)?(?:\s+(?:Flash|Pro))?|Nemotron[-\s]?\d(?:\.\d+)?(?:\s+(?:Super|Ultra|Mini|Nano|Bolt))?|Amazon\s+Ergo(?:\s+\d+(?:\.\d+)?[TB])?|Muse\s+(?:Spark|Wonder|Ember))\b/gi;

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
  push(s.integrity, 1.0, { isIntegrity: true });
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

export async function researchFutureRumoredModels(
  input: FutureRumorsResearchRequest
): Promise<FutureRumorsReport> {
  const targetCount = Math.max(5, Math.min(18, Number(input.targetCount) || 14));
  const warnings: string[] = [];

  // 1. Gather LIVE intelligence from all 10 verified leak/stealth sources in parallel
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

  const recentReleasedList = existingNames.slice(0, 65).join(', ');
  const expectationsNote = String(input.existingExpectationsNote || '').trim().slice(0, 600);

  const labTrajectories = Array.isArray(input.labTrajectories)
    ? input.labTrajectories.slice(0, 42)
    : [];

  const labTrajectoriesText =
    labTrajectories.length > 0
      ? labTrajectories
          .map((t) => {
            const s = t.scores;
            const priceStr =
              t.dePrice || t.usPrice ? ` | Price(DE/US)=${t.dePrice || '-'} / ${t.usPrice || '-'}` : '';
            const apiStr = t.apiEndpointUrl
              ? ` | API=${t.apiProviderSource || 'Official API'} (${t.apiEndpointUrl})`
              : '';
            return `- ${t.companyName} | ${t.modelName} (${t.releaseDate || '?'}) -> Final=${t.scoreNew ?? '?'} | IQ=${s.iq ?? '-'}, NonHallu=${s.nonHallucination ?? '-'}, Sci=${s.scienceKnowledge ?? '-'}, Integ=${s.integrity ?? '-'}, Diag=${s.diagnostics ?? '-'}, Excel=${s.excelAnalyst ?? '-'}, GDPx=${s.gdpx ?? '-'}, Vals=${s.vals ?? '-'}, Trick=${s.trickQuestions ?? '-'}, Plot=${s.plotReading ?? '-'}${priceStr}${apiStr}`;
          })
          .join('\n')
      : '(no historical score baseline provided)';

  // Prioritize stealth models, Polymarket release markets, and YouTube chapter leaks near the top of the context
  const prioritizedSnippets = [
    ...liveSnippets.filter((s) => s.sourceId === 'polymarket_ai'),
    ...stealthSnippets,
    ...liveSnippets.filter((s) => s.sourceId === 'youtube_leaks'),
    ...liveSnippets.filter((s) => s.sourceId === 'testingcatalog'),
    ...liveSnippets.filter((s) => s.sourceId === 'insider_press_x'),
    ...liveSnippets.filter(
      (s) =>
        s.sourceId !== 'polymarket_ai' &&
        s.sourceId !== 'youtube_leaks' &&
        s.sourceId !== 'testingcatalog' &&
        s.sourceId !== 'insider_press_x' &&
        !s.isStealth
    ),
  ];

  const dedupedSnippets: LiveRumorSnippet[] = [];
  const seenSnippetUrls = new Set<string>();
  for (const s of prioritizedSnippets) {
    const key = `${s.sourceId}:${s.url}:${s.title.slice(0, 50)}`;
    if (seenSnippetUrls.has(key)) continue;
    seenSnippetUrls.add(key);
    dedupedSnippets.push(s);
    if (dedupedSnippets.length >= 100) break;
  }

  const stealthBlockText =
    stealthSnippets.length > 0
      ? stealthSnippets
          .map(
            (s, idx) =>
              `[S${idx + 1}] (${s.sourceName}${s.publishedAt ? `, ${s.publishedAt}` : ''}) ${s.title} — ${s.url}`
          )
          .join('\n')
      : '(no live stealth/cloaked endpoints detected in this scan)';

  const liveFeedText =
    dedupedSnippets.length > 0
      ? dedupedSnippets
          .map(
            (s, idx) =>
              `[${idx + 1}] (${s.sourceName}${s.publishedAt ? `, ${s.publishedAt}` : ''}) ${s.title} — ${s.url}`
          )
          .join('\n')
      : '(No direct live feed hits returned; rely on the Row 36 watchlist and recent lab baselines.)';

  const recentlyShippedText =
    recentlyShippedGa.length > 0
      ? Array.from(new Set(recentlyShippedGa)).slice(0, 18).join('\n')
      : '(none)';

  const candidateMentions = extractCandidateModelMentions(
    dedupedSnippets,
    existingNormSet,
    existingFutureNormSet
  );
  const candidateMentionsText =
    candidateMentions.length > 0
      ? candidateMentions
          .map((c) => `- ${c.label} (${c.count}x in live signals, e.g. ${c.sampleSource})`)
          .join('\n')
      : '(none pre-extracted)';

  const todayIso = new Date().toISOString().slice(0, 10);
  const fourMonthHorizonIso = new Date(Date.now() + 125 * 86400_000).toISOString().slice(0, 10);

  // Pull verified live/default consumer subscription plans (incl. Mistral, OpenAI, Anthropic, Google, Meta, SpaceXSI, Moonshot)
  const cachedPricing = await getPricingMonitorStatus().catch(() => null);
  const activeLabPlans = mergePricingPlansWithDefaults(cachedPricing?.report?.labs ?? DEFAULT_LAB_PLANS);
  const officialLabPlansBlockText = (() => {
    const byLab = new Map<string, string[]>();
    for (const p of activeLabPlans) {
      if (p.lab === 'Poe') continue;
      const arr = byLab.get(p.lab) || [];
      arr.push(`${p.planName}: DE ${p.deMonthly || '-'} / US ${p.usMonthly || '-'}`);
      byLab.set(p.lab, arr);
    }
    return Array.from(byLab.entries())
      .map(([lab, items]) => {
        const extraNote =
          lab === 'Mistral'
            ? ' (Le Chat Free + Pro; NOTE: Mistral discontinued its free API tier on 2026-11-05)'
            : '';
        return `- ${lab}: ${items.join('; ')}${extraNote}`;
      })
      .join('\n');
  })();

  const ai = new GoogleGenAI({
    apiKey: getGeminiApiKey(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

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

  // Evergreen, evidence-first, non-destructive diff-aware prompt
  const prompt = `You are an investigative frontier-AI intelligence analyst curating the "Upcoming Leaks & Rumors (Next 4 Months)" tracker of an AI Science Benchmark app.
Today's date is ${todayIso}.
Target near-term window: **${todayIso} to ${fourMonthHorizonIso} (next ~4 months)**.

TWO STRICTLY SEPARATED TASKS (NON-DESTRUCTIVE ADD-ONLY + DIFF MODE):

TASK A — CHECK EXISTING FUTURE MODELS FOR CONCRETE DIFFS ("updates"):
Below is the list of future/rumored models ALREADY tracked in the user's Google Sheet.
- DO NOT re-research or re-emit any of these existing future models inside "models"!
- Instead, compare each existing future model against the LIVE SIGNALS below ONLY to detect genuine, concrete updates:
  1. A stealth codename was newly attributed to a lab, renamed, or confirmed under an official model name (e.g. codename → confirmed name / company).
  2. The expected release date or window shifted meaningfully (e.g. delayed or narrowed down to a concrete date by >= 10 days), OR an existing live **stealth model** has a placeholder date (e.g. YYYY-MM-01) while models.dev / OpenRouter shows its real stealth sighting \`release_date\` (e.g. 2026-11-18 or 2026-12-04) — emit that real ISO date as \`proposedReleaseDate\`!
  3. Materially new leak, architecture, pricing, or benchmark evidence emerged (or a paid-lab future row currently has empty dePrice="" / usPrice="" and clearly belongs to a known paid subscription tier; NEVER fill placeholders like "-" or "- / -" for free/open-weights labs like DeepSeek, Qwen, GLM, MiniMax).
  4. An existing stealth/codename model is NOW live/publicly testable and gained a direct \`proposedChatUrl\` (Chat/Arena/Playground) and/or \`proposedApiUrl\` (API/OpenRouter/console) that is currently missing.
- If an existing future model has NO concrete new change in the live signals below, OMIT it completely from "updates"! Do NOT invent cosmetic rewrites of existing storylines.

TASK B — FIND ALL ADDITIONAL NEW UPCOMING LLMs NOT YET IN THE SHEET ("models"):
1. Systematically examine EVERY item in the PRE-EXTRACTED CANDIDATE MENTIONS and LIVE INTELLIGENCE SIGNALS below and identify up to **${targetCount}** ADDITIONAL concrete, STILL UNRELEASED frontier & notable mid-tier general-purpose LLMs (text + vision/image input — explicitly INCLUDING Flash / Air / Lite / Mini / open-weight variants like 27B, Helium, Gallium, Cobalt, GLM-5.5, Kimi K3.1 Flash / K4 when backed by concrete leaks!) expected within the **next ~4 months** (${todayIso} to ~${fourMonthHorizonIso}), ordered chronologically from SOONEST to LATEST.
2. **BE THOROUGH — DO NOT STOP EARLY AFTER 2–3 MODELS**: Check every single candidate mention and YouTube chapter / TestingCatalog / Google News / Stealth signal. Include EVERY genuinely unreleased, evidence-backed multimodal LLM within the ~4-month horizon up to ${targetCount} entries. Only return fewer than ${targetCount} if you have exhausted all concrete unreleased candidates in the live signals (never pad with fabricated guesses or already-shipped GA models).
3. **STRICTLY EXCLUDE**:
   - Every model ALREADY listed in EXISTING FUTURE MODELS IN SHEET below (never duplicate them in "models"!).
   - Every model that has ALREADY publicly launched GA on or before ${todayIso}, including everything in:
     a) User's Benchmark Sheet (already released): ${recentReleasedList || '(none)'}
     b) Recently Shipped GA Catalog (non-stealth public launches):
${recentlyShippedText}
4. **SUBSTANCE OVER SPECULATION**: Every new entry in "models" MUST be backed by concrete evidence in the LIVE SIGNALS below — such as:
   - An active **stealth / cloaked / alpha model** live on OpenCode, models.dev, OpenRouter, or LMArena (HIGH PRIORITY!).
   - An active **Polymarket release-timing market** naming an upcoming model & crowd-priced release window.
   - A concrete **leaked model name / codename / delayed release report / silent routing report** from TestingCatalog, YouTube video chapters, Reddit, or Insider Press (Reuters / Bloomberg / The Information / @btibor91 / OrcaRouter).
   - A concrete **pre-release GitHub PR / gated Hugging Face repo** adding a new model architecture or checkpoint.
   - An official teaser, confirmed delay report (e.g. Q1/early Q2), or Row 36 watchlist item with a plausible 4-month window.
5. **NEVER INVENT FAR-FUTURE MAJOR VERSION JUMPS — AND USE "Next" FOR UNCERTAIN VERSION NUMBERS**:
   - Do NOT fabricate hypothetical +1/+2 major generation jumps 9–18 months out unless a concrete live signal below explicitly names that exact model!
   - **UNCERTAIN VERSIONING RULE**: Never output a bare, unversioned family name like \`"Kimi Flash"\` or \`"Muse Spark"\` when the version number is unconfirmed, and NEVER invent/guess a version number (like \`"1.4"\` vs \`"2"\`) unless a live signal explicitly states it. Instead, append \`"Next"\` (e.g. \`"Kimi Flash Next"\`, \`"Muse Spark Next"\`, \`"DeepSeek Flash Next"\`)!
6. **ONLY GENERAL-PURPOSE MULTIMODAL LLMs (+VISION / IMAGE INPUT)**:
   - STRICTLY FORBIDDEN: NO video generators, NO image/diffusion generators, NO audio/speech/music models, NO embedding/OCR-only models, and NO standalone agent apps / IDEs / harnesses / wrappers.
7. **DIVERSIFY ACROSS LABS**: At most 4 new upcoming LLMs per company (so distinct leaked tiers from the same family — e.g., Flash/Air/27B or Helium/Krypton — can all be tracked without crowding out other labs).
8. **TIME-HORIZON-SCALED CORE-ANCHOR FORECAST (DO NOT UNDER-PREDICT!)**:
   - ${frontierPaceSummary || 'Frontier IQ and Science scores have been climbing rapidly (+2 to +4 pts/month across top labs).'}
   - Your **3 PRIMARY CORE ANCHORS** are \`iq\`, \`nonHallucination\`, and \`scienceKnowledge\` (plus \`plotReading = 0\` ONLY if strictly text-only / no vision input). All other dependent benchmarks (\`diagnostics\`, \`excelAnalyst\`, \`gdpx\`, \`vals\`, \`integrity\`, \`plotReading\`) are **automatically imputed live** from these 3 core anchors by the Sheet's empirical regressions — so calibrate \`iq\`, \`nonHallucination\`, and \`scienceKnowledge\` with extreme care!
   - **SCALE BY TIME HORIZON & TIER (avoid overly conservative flat +1..+4 caps!)**:
     * Near-term point-release flagship (+0.5–1.5 months out): \`+2.5 to +6\` IQ & Science over that lab's predecessor. Note: repeated RL point-releases (.1/.2/.3) often gain IQ/Science while holding flat or slightly losing \`nonHallucination\` (-1 to -4 pts) unless fresh pre-training!
     * Mid-to-far frontier or new major pre-training generation (+2–4 months out, e.g. Gemini 5, Claude Model 5/7, GPT-6.3+ / next-gen flagships): extrapolate with the non-linear frontier velocity — \`+6 to +14\` IQ & \`+5 to +13\` Science above that lab's current baseline (and fresh base pre-training typically rebounds \`nonHallucination\` upward!). A flagship arriving 3–4 months after current leaders should clearly surpass today's released frontier peak, NOT sit below it.
     * Fast / Mini / Flash / Air / mid-tier / open-weight models: calibrate against that lab's matching smaller tier (e.g. Hydrogen/Flash/Sonnet/Terra/Luna), scaled forward by release horizon.
9. **LIVE STEALTH LINKS (Col AF & AG)**:
   - ONLY when a stealth / cloaked / codename model is **ALREADY LIVE & USABLE RIGHT NOW** (e.g. testable on OpenRouter, LMArena, OpenCode, or a provider Playground/API), set \`isLiveStealth: true\` and populate \`chatUrl\` (direct Chat/Arena/Playground URL) and/or \`apiUrl\` (direct API key / OpenRouter model / console URL) from the live signals. Leave \`chatUrl\` and \`apiUrl\` as \`""\` for unreleased/rumored-only models!
10. **TIER-MATCHED DE & US PRICE FORECAST**: For EVERY paid-lab model (OpenAI, Anthropic, Google, SpaceXSI/xAI, Meta paid tiers, Mistral, Perplexity, Kimi Pro, etc.), ALWAYS populate realistic tier-matched \`dePrice\` (EUR, e.g. \`0-5€\`, \`0-8€\`, \`14-22€\`, \`15€\`, \`18-21€\`, \`23€\`, \`100-220€\`, \`107-214€\`, \`103-510€\`) and \`usPrice\` (USD, e.g. \`$0-5\`, \`$0-8\`, \`$15\`, \`$17-20\`, \`$20\`, \`$100-200\`, \`$100-500\`) STRICTLY matching that lab's verified plans in the Official Lab Subscription Table and Baseline Table below! NEVER invent arbitrary prices (e.g. NEVER write \`0-8€\` for Mistral when Mistral Pro is \`15€\` / \`$15\`, or \`0-15€\` / \`$0-15\` when also free in Le Chat). Leave \`dePrice\`/\`usPrice\` as \`""\` ONLY for genuinely free-chat / open-weights labs (e.g. Qwen, DeepSeek, GLM, MiniMax, Llama, free stealth endpoints).

CURRENT BENCHMARK SCALE DEFINITIONS (all scores use the 0–100 scale matching the baseline table):
- iq (AA Intelligence Index v5 — CORE ANCHOR): 0–100 (current released peak ~62–72; Q1/Q2 2027 frontier ~70–84)
- nonHallucination (AA Non-Hallucination Rate v1.1 % — CORE ANCHOR): 0–100 (Google ~85–96, Meta ~75–85, Anthropic/OpenAI ~36–68; fresh pre-training higher, late RL point-releases often slightly lower)
- scienceKnowledge (AA Omniscience Accuracy v1.1 % — CORE ANCHOR): 0–100 (current released peak ~65–80; Q1/Q2 2027 frontier ~74–90)
- integrity, diagnostics, excelAnalyst, gdpx, vals, trickQuestions, plotReading: dependent metrics (still emit consistent estimates as fallback; client/Sheet will live-impute them from the 3 core anchors; set \`plotReading: 0\` ONLY if strictly text-only / no vision input).

OFFICIAL LAB SUBSCRIPTION PLANS (VERIFIED DE / US MONTHLY CHAT PRICES — ALWAYS USE THESE FOR PAID-LAB PRICE FORECASTS):
${officialLabPlansBlockText}

EXISTING FUTURE MODELS ALREADY IN USER'S SHEET (CHECK FOR CONCRETE DIFFS ONLY → "updates"; NEVER DUPLICATE IN "models"):
${existingFutureBlockText}

RECENT RELEASED FRONTIER BENCHMARK BASELINE (from user's sheet — calibrate scores, pricing, API endpoints & lab naming against each lab's latest model):
${labTrajectoriesText}

USER'S EXISTING WATCHLIST NOTES (from Sheet Row 36):
${expectationsNote || '(none)'}

PRE-EXTRACTED CANDIDATE MODEL MENTIONS IN LIVE SIGNALS (VERIFY EACH — INCLUDE EVERY GENUINELY UNRELEASED MULTIMODAL LLM EXPECTED WITHIN 4 MONTHS; EXCLUDE ALREADY-SHIPPED GA MODELS):
${candidateMentionsText}

LIVE STEALTH / CLOAKED / PREVIEW MODELS (HIGH-PRIORITY CANDIDATES — DO NOT EXCLUDE UNLISTED ONES!):
${stealthBlockText}

LIVE INTELLIGENCE SIGNALS JUST FETCHED (${dedupedSnippets.length} items across all 10 sources — BASE YOUR OUTPUT ON THESE!):
${liveFeedText}

OUTPUT FORMAT:
Return ONLY valid JSON (no markdown commentary outside the JSON):
{
  "updates": [
    {
      "sheetRowNumber": 36,
      "proposedModelName": "Updated model name/codename (keep existing exact name if unchanged)",
      "proposedCompanyName": "Updated canonical lab name (keep existing if unchanged)",
      "proposedReleaseDate": "YYYY-MM-DD (keep existing if unchanged)",
      "proposedStoryline": "Updated crisp English sentence (max 150 chars) citing the concrete new leak/change (keep existing if unchanged)",
      "proposedDePrice": "Estimated DE monthly chat price if newly known/changed (e.g. '14-22€'), or keep existing exact value",
      "proposedUsPrice": "Estimated US monthly chat price if newly known/changed (e.g. '$17-20'), or keep existing exact value",
      "proposedChatUrl": "Direct https:// Chat/Arena URL ONLY if this stealth model is ALREADY live now and missing a chat URL; else ''",
      "proposedApiUrl": "Direct https:// API/OpenRouter/console URL ONLY if this stealth model is ALREADY live now and missing an API URL; else ''",
      "changeSummary": "Short German or English summary (max 110 chars) of WHAT changed (e.g. 'Release shifted from Dec 2026 to Jan 2027 per Polymarket')",
      "sourceName": "Exact primary source name from the live signals above",
      "sourceUrl": "Exact verifiable https:// URL from the live signals above",
      "confidence": "high" | "medium" | "speculative"
    }
  ],
  "models": [
    {
      "modelName": "Exact NEW leaked/rumored model name or stealth codename NOT already in the Sheet (use '<Family> Next' if version number is unconfirmed!)",
      "aaModelName": "Model Name & expected reasoning tier (e.g. 'GPT-6.3 Sol (Max)', or same as modelName)",
      "companyName": "Canonical lab name (or 'Suspected: <Lab>' / 'Unknown (Stealth)' if unattributed stealth model)",
      "flag": "Country flag emoji (🇺🇸, 🇨🇳, 🇫🇷, 🌐)",
      "expectedWindow": "Concise 4-month window (e.g. 'Late Dec 2026', 'Jan 2027', 'Q1 2027', 'Mar 2027', 'Apr 2027')",
      "estimatedReleaseDate": "YYYY-MM-DD strictly after ${todayIso} and within the near-term ~4-month window",
      "confidence": "high" | "medium" | "speculative",
      "storyline": "One crisp English sentence (max 150 chars) citing the exact leak, stealth sighting, PR, chapter, or Polymarket signal",
      "forecastBasis": "Short note (max 90 chars) explaining which predecessor baseline + horizon pace this extrapolates from",
      "sourceName": "Exact primary source name from the live signals above",
      "sourceUrl": "Exact verifiable https:// URL copied from the matching live signal above",
      "signals": ["Concrete evidence point 1 from live feed", "Concrete evidence point 2"],
      "isLiveStealth": false,
      "chatUrl": "Direct https:// Chat/Arena/Playground URL ONLY if isLiveStealth=true; otherwise ''",
      "apiUrl": "Direct https:// API/OpenRouter/console URL ONLY if isLiveStealth=true; otherwise ''",
      "dePrice": "REQUIRED for paid labs: expected DE monthly chat price matching that lab's tier (e.g. '0-5€', '0-8€', '14-22€', '18-21€', '23€', '100-220€', '107-214€', '103-510€'); '' ONLY if genuinely free chat / open-weights / stealth",
      "usPrice": "REQUIRED for paid labs: expected US monthly chat price matching that lab's tier (e.g. '$0-5', '$0-8', '$17-20', '$20', '$100-200', '$100-500'); '' ONLY if genuinely free chat / open-weights / stealth",
      "apiModelName": "Exact leaked/stealth API slug if known or probable kebab-case slug",
      "apiProviderSource": "Expected API provider ('Official API', 'OpenRouter', 'Hugging Face', 'Stealth Endpoint', etc.)",
      "apiEndpointUrl": "Expected API chat/messages endpoint URL (matching that lab's baseline endpoint or OpenRouter)",
      "estimatedScores": {
        "iq": 74.0,
        "nonHallucination": 86.0,
        "scienceKnowledge": 79.0,
        "integrity": 81.0,
        "diagnostics": 49.0,
        "excelAnalyst": 67.0,
        "gdpx": 25.0,
        "vals": 73.0,
        "trickQuestions": 87.0,
        "plotReading": 90.0
      }
    }
  ]
}`;

  let rawText = '';
  let modelNameUsed = 'gemini-4-hydrogen';
  const attemptErrors: string[] = [];

  // Policy: NEVER use Google Search Grounding (no paid Search Grounding subscription).
  const synthesisAttempts: Array<{
    model: 'gemini-4-hydrogen' | 'gemini-3.1-flash-lite';
    thinkingLevel?: ThinkingLevel;
    timeoutMs: number;
    delayMs: number;
  }> = [
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 28_000, delayMs: 0 },
    { model: 'gemini-3.1-flash-lite', timeoutMs: 22_000, delayMs: 1_500 },
    { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, timeoutMs: 28_000, delayMs: 3_000 },
    { model: 'gemini-3.1-flash-lite', timeoutMs: 22_000, delayMs: 4_500 },
  ];

  const finalPrompt = `${prompt}\n\nFINAL CHECK: Output ONLY concrete, evidence-backed upcoming multimodal LLMs & active stealth models expected within the next ~4 months (${todayIso} to ~${fourMonthHorizonIso}). Cite real URLs from the live signals above. ZERO already-launched GA models, ZERO video/image/audio/agent-wrapper products, ZERO invented far-future version jumps.`;

  for (const attempt of synthesisAttempts) {
    if (attempt.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, attempt.delayMs));
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${attempt.model} timed out after ${attempt.timeoutMs / 1000}s`)),
        attempt.timeoutMs
      );
    });

    try {
      const fbResponse = await Promise.race([
        ai.models.generateContent({
          model: attempt.model,
          contents: finalPrompt,
          config: {
            responseMimeType: 'application/json',
            ...(attempt.thinkingLevel
              ? { thinkingConfig: { thinkingLevel: attempt.thinkingLevel } }
              : {}),
          },
        }),
        timeoutPromise,
      ]);
      const fbText = (fbResponse.text || '').trim();
      if (fbText && extractJsonPayloadFromText(fbText).isValid) {
        rawText = fbText;
        modelNameUsed = `${attempt.model} (10 live feeds)`;
        break;
      }
      attemptErrors.push(`${attempt.model}: returned empty or unparseable JSON`);
    } catch (fbErr) {
      const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr || '');
      attemptErrors.push(`${attempt.model}: ${fbMsg}`);
      if (/GEMINI_API_KEY|API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(fbMsg)) {
        break;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  if (!rawText.trim()) {
    const combined = attemptErrors.join(' | ');
    console.warn('[futureRumorsResearcher] All Gemini attempts failed:', combined);
    if (/429|RESOURCE_EXHAUSTED|quota/i.test(combined)) {
      throw new Error(
        'Gemini API Quota vorübergehend ausgeschöpft (HTTP 429). Bitte in ein paar Minuten erneut versuchen.'
      );
    }
    if (/503|UNAVAILABLE|overloaded|high demand|timed out/i.test(combined)) {
      throw new Error(
        'Gemini API aktuell überlastet (HTTP 503 — auch nach automatischen Wiederholungen). Bitte in 1–2 Minuten erneut versuchen.'
      );
    }
    throw new Error(
      attemptErrors[0] || 'Future rumors research returned an empty response.'
    );
  }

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

  const parsedPayload = extractJsonPayloadFromText(rawText);
  const parsedItems = parsedPayload.models;
  const parsedRawUpdates = parsedPayload.updates;
  if (!parsedPayload.isValid) {
    warnings.push('Gemini response could not be parsed as structured JSON.');
  }

  // Parse & validate concrete diffs against existing future models in the Sheet
  const updates: FutureRumorDiffUpdate[] = [];
  const seenUpdateRows = new Set<number>();
  for (let i = 0; i < parsedRawUpdates.length; i++) {
    const raw = parsedRawUpdates[i] as Record<string, unknown>;
    const rowNum = Number(raw?.sheetRowNumber);
    if (!Number.isFinite(rowNum)) continue;
    const existing = existingFutureByRow.get(Math.round(rowNum));
    if (!existing || seenUpdateRows.has(existing.sheetRowNumber)) continue;

    const proposedModelName = String(raw?.proposedModelName || existing.modelName)
      .replace(/^🔮\s*/, '')
      .trim()
      .slice(0, 80) || existing.modelName;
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
      changeSummary:
        changeSummary ||
        `Updated: ${changedFields.join(', ')}`,
      changedFields,
      sourceName,
      sourceUrl,
      confidence: sanitizeConfidence(raw?.confidence),
    });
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

    // Fallback to verified official consumer subscription plans (e.g. Mistral Pro 15€/$15, Perplexity Pro, etc.)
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

  const seenModels = new Set<string>();
  const models: FutureRumorModel[] = [];

  for (let i = 0; i < parsedItems.length; i++) {
    const raw = parsedItems[i] as Record<string, unknown>;
    const modelName = String(raw?.modelName || raw?.name || '')
      .replace(/^🔮\s*/, '')
      .trim()
      .slice(0, 80);
    const rawCompanyName = String(raw?.companyName || raw?.company || raw?.creator || '')
      .trim()
      .slice(0, 60);
    const companyName = extractCanonicalRumorCompany(rawCompanyName);
    const rawStoryline = String(raw?.storyline || raw?.summary || '').trim();

    if (!modelName || !companyName) continue;
    if (isExcludedNonLlmText(modelName, rawStoryline)) continue;

    const norm = normalizeModelKey(modelName);
    // Strictly exclude both already-released models AND already-tracked future models in the Sheet!
    if (!norm || seenModels.has(norm) || existingNormSet.has(norm) || existingFutureNormSet.has(norm)) {
      continue;
    }
    seenModels.add(norm);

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

    // Guardrail: prevent LLM from guessing unrelated low/high subscription prices for Mistral
    if (
      !isStealthCompany &&
      !isExplicitlyFreeOrOpen &&
      matchMonitoredLabKey(`${companyName} ${modelName}`) === 'Mistral' &&
      tierPriceBaseline?.dePrice &&
      tierPriceBaseline?.usPrice
    ) {
      const deHi = parsePriceUpper(dePrice);
      const usHi = parsePriceUpper(usPrice);
      if (deHi > 0 && (deHi < 13 || deHi > 30)) dePrice = tierPriceBaseline.dePrice;
      if (usHi > 0 && (usHi < 13 || usHi > 30)) usPrice = tierPriceBaseline.usPrice;
    }

    const rawChatUrl = cleanOptStr(raw?.chatUrl, 240);
    const rawApiUrl = cleanOptStr(raw?.apiUrl, 240);
    const isLiveStealth =
      Boolean(raw?.isLiveStealth) ||
      (isStealthCompany && (/^https?:\/\//i.test(rawChatUrl) || /^https?:\/\//i.test(rawApiUrl)));
    const chatUrl = isLiveStealth && /^https?:\/\//i.test(rawChatUrl) ? rawChatUrl : '';
    const apiUrl =
      isLiveStealth && /^https?:\/\//i.test(rawApiUrl) ? upgradeToDirectApiKeyUrl(rawApiUrl) : '';

    // Core anchors by default: IQ, Non-Hallu, Science (+ plotReading = 0 ONLY if text-only/blind)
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
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}
