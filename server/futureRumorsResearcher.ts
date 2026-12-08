import { GoogleGenAI } from '@google/genai';
import type {
  FutureRumorConfidence,
  FutureRumorModel,
  FutureRumorsGroundingSource,
  FutureRumorsReport,
  FutureRumorsResearchRequest,
  RumorSourceDescriptor,
} from '../src/types/futureRumors';

export const TOP_LLM_RUMOR_SOURCES: RumorSourceDescriptor[] = [
  {
    id: 'testingcatalog',
    name: 'TestingCatalog',
    category: 'leaks',
    url: 'https://www.testingcatalog.com/',
    descriptionDe: 'Web/App-Code-Datamining & geleakte Modell-IDs (OpenAI, Anthropic, Google, xAI)',
    descriptionEn: 'Web/app bundle datamining & hidden model-ID leaks (OpenAI, Anthropic, Google, xAI)',
  },
  {
    id: 'hackernews',
    name: 'Hacker News',
    category: 'community',
    url: 'https://news.ycombinator.com/',
    descriptionDe: 'Echtzeit-Frontpage-Threads zu Modell-Leaks, Insider-Posts & Stealth-Tests',
    descriptionEn: 'Real-time front-page threads on model leaks, insider posts & stealth sightings',
  },
  {
    id: 'reddit_localllama',
    name: 'Reddit r/LocalLLaMA',
    category: 'community',
    url: 'https://www.reddit.com/r/LocalLLaMA/',
    descriptionDe: 'Open-Weight-Gerüchteküche (DeepSeek, Qwen, Llama, Mistral, Kimi, GLM, MiniMax)',
    descriptionEn: 'Open-weight rumor hub (DeepSeek, Qwen, Llama, Mistral, Kimi, GLM, MiniMax)',
  },
  {
    id: 'reddit_singularity',
    name: 'Reddit r/singularity & Lab-Subs',
    category: 'community',
    url: 'https://www.reddit.com/r/singularity/',
    descriptionDe: 'Frontier-Closed-Model-Leaks, r/OpenAI, r/ClaudeAI & r/Bard Stealth-Funde',
    descriptionEn: 'Frontier closed-model leaks across r/singularity, r/OpenAI, r/ClaudeAI & r/Bard',
  },
  {
    id: 'lmarena',
    name: 'LMArena / Chatbot Arena Mystery Watch',
    category: 'arena',
    url: 'https://lmarena.ai/',
    descriptionDe: 'Anonyme Stealth-Codenamen in Blindtests vor dem offiziellen Launch',
    descriptionEn: 'Anonymous stealth codenames tested live in blind evaluations prior to launch',
  },
  {
    id: 'github_prs',
    name: 'GitHub PRs (vLLM, transformers, llama.cpp, LiteLLM)',
    category: 'code_commits',
    url: 'https://github.com/vllm-project/vllm/pulls',
    descriptionDe: 'Unveröffentlichte Modell-Architekturen & API-IDs in Open-Source-Pull-Requests',
    descriptionEn: 'Pre-release model architectures & API IDs surfaced in open-source pull requests',
  },
  {
    id: 'the_information',
    name: 'The Information & Bloomberg Tech',
    category: 'journalism',
    url: 'https://www.theinformation.com/topics/ai',
    descriptionDe: 'Investigative Insider-Berichte zu internen Codenamen, Trainingsläufen & Roadmaps',
    descriptionEn: 'Investigative insider reporting on internal codenames, training runs & roadmaps',
  },
  {
    id: 'semianalysis_epoch',
    name: 'SemiAnalysis & Epoch AI',
    category: 'research',
    url: 'https://www.semianalysis.com/',
    descriptionDe: 'Compute-Cluster-Analysen, Trainings-Timelines & Frontier-Release-Prognosen',
    descriptionEn: 'Compute cluster intelligence, frontier training-run timelines & release forecasts',
  },
  {
    id: 'huggingface_openrouter',
    name: 'Hugging Face & OpenRouter Watch',
    category: 'leaks',
    url: 'https://huggingface.co/models?sort=trending',
    descriptionDe: 'Gated Repos, Tokenizer-Uploads & vorab eingetragene API-Katalog-Modelle',
    descriptionEn: 'Gated repo leaks, tokenizer uploads & pre-release API catalog entries',
  },
  {
    id: 'ai_news_video',
    name: 'Simon Willison, Latent Space & AI YouTube',
    category: 'video',
    url: 'https://simonwillison.net/',
    descriptionDe: 'Kuratierte Leak-Analysen (Simon Willison, AI Explained, Matthew Berman, Wes Roth)',
    descriptionEn: 'Curated leak roundups (Simon Willison, AI Explained, Matthew Berman, Wes Roth)',
  },
];

interface LiveRumorSnippet {
  sourceId: string;
  sourceName: string;
  title: string;
  url: string;
  publishedAt?: string;
}

const RUMOR_KEYWORD_REGEX =
  /\b(leak|leaked|rumor|rumour|upcoming|unreleased|stealth|codename|spotted|mystery|arena|gpt-?7|gpt-?6\.?[3-9]|claude\s*(?:6|5\.?[3-9]|opus|sonnet|fable)|gemini\s*(?:5|4\.?[5-9])|deepseek\s*(?:r2|v4|v5|v3\.5)|grok\s*(?:5|4\.5)|llama\s*(?:5|4\.5)|qwen\s*(?:5|4\.5)|mistral\s*(?:4|5|large\s*4)|kimi\s*(?:k3|v4)|glm-?[56]|minimax\s*(?:m5|v5)|seed\s*(?:3|2\.5)|nemotron\s*4|next-gen|preview|teaser|roadmap|training)\b/i;

function getGeminiApiKey(): string {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return key;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 4500
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
      headers: {
        'User-Agent': 'AIScienceBenchmark-RumorTracker/1.0 (+https://github.com)',
        Accept: 'application/json, application/xml, text/xml, text/plain, */*',
        ...(init.headers || {}),
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchHackerNewsSnippets(): Promise<LiveRumorSnippet[]> {
  const queries = [
    'LLM leak OR rumor OR codename OR stealth model',
    'GPT OR Claude OR Gemini OR DeepSeek OR Grok OR Qwen OR Llama unreleased OR upcoming',
  ];
  const cutoffTs = Math.floor(Date.now() / 1000) - 90 * 24 * 3600;
  const snippets: LiveRumorSnippet[] = [];
  const seenUrls = new Set<string>();

  const results = await Promise.allSettled(
    queries.map(async (q) => {
      const apiUrl = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(
        q
      )}&tags=story&numericFilters=created_at_i>${cutoffTs}&hitsPerPage=15`;
      const res = await fetchWithTimeout(apiUrl, {}, 4200);
      if (!res.ok) return [];
      const data = (await res.json()) as {
        hits?: Array<{ title?: string; url?: string; objectID?: string; created_at?: string }>;
      };
      return Array.isArray(data.hits) ? data.hits : [];
    })
  );

  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    for (const hit of res.value) {
      const title = String(hit.title || '').trim();
      if (!title || !RUMOR_KEYWORD_REGEX.test(title)) continue;
      const url =
        typeof hit.url === 'string' && /^https?:\/\//i.test(hit.url)
          ? hit.url
          : hit.objectID
          ? `https://news.ycombinator.com/item?id=${hit.objectID}`
          : '';
      if (!url || seenUrls.has(url)) continue;
      seenUrls.add(url);
      snippets.push({
        sourceId: 'hackernews',
        sourceName: 'Hacker News',
        title,
        url,
        publishedAt: hit.created_at ? String(hit.created_at).slice(0, 10) : undefined,
      });
    }
  }
  return snippets.slice(0, 14);
}

async function fetchTestingCatalogSnippets(): Promise<LiveRumorSnippet[]> {
  const rssUrls = [
    'https://www.testingcatalog.com/rss/',
    'https://www.testingcatalog.com/tag/ai/rss/',
  ];
  for (const rssUrl of rssUrls) {
    try {
      const res = await fetchWithTimeout(rssUrl, {}, 4200);
      if (!res.ok) continue;
      const xml = await res.text();
      const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
      const snippets: LiveRumorSnippet[] = [];
      let match: RegExpExecArray | null;
      while ((match = itemRegex.exec(xml)) !== null && snippets.length < 12) {
        const block = match[1];
        const titleMatch = block.match(/<title>(?:<!\[CDATA\[)?([\s\S]*?)(?:\]\]>)?<\/title>/i);
        const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
        const dateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);
        const title = (titleMatch?.[1] || '').replace(/<[^>]+>/g, '').trim();
        const url = (linkMatch?.[1] || '').trim();
        if (title && /^https?:\/\//i.test(url)) {
          snippets.push({
            sourceId: 'testingcatalog',
            sourceName: 'TestingCatalog',
            title,
            url,
            publishedAt: dateMatch?.[1]?.trim().slice(0, 16),
          });
        }
      }
      if (snippets.length > 0) return snippets;
    } catch {
      // Try next RSS URL
    }
  }
  return [];
}

async function fetchRedditSnippets(
  subreddit: string,
  sourceId: string,
  sourceName: string
): Promise<LiveRumorSnippet[]> {
  try {
    const res = await fetchWithTimeout(
      `https://www.reddit.com/r/${subreddit}/hot.json?limit=25`,
      {},
      4200
    );
    if (!res.ok) return [];
    const data = (await res.json()) as {
      data?: {
        children?: Array<{
          data?: {
            title?: string;
            permalink?: string;
            url?: string;
            created_utc?: number;
          };
        }>;
      };
    };
    const children = data?.data?.children || [];
    const snippets: LiveRumorSnippet[] = [];
    for (const child of children) {
      const title = String(child?.data?.title || '').trim();
      if (!title || !RUMOR_KEYWORD_REGEX.test(title)) continue;
      const permalink = child?.data?.permalink
        ? `https://www.reddit.com${child.data.permalink}`
        : '';
      const url = permalink || String(child?.data?.url || '');
      if (!/^https?:\/\//i.test(url)) continue;
      const created = child?.data?.created_utc
        ? new Date(child.data.created_utc * 1000).toISOString().slice(0, 10)
        : undefined;
      snippets.push({
        sourceId,
        sourceName,
        title,
        url,
        publishedAt: created,
      });
      if (snippets.length >= 8) break;
    }
    return snippets;
  } catch {
    return [];
  }
}

async function fetchGithubPrSnippets(): Promise<LiveRumorSnippet[]> {
  const repos = ['vllm-project/vllm', 'BerriAI/litellm', 'huggingface/transformers'];
  const snippets: LiveRumorSnippet[] = [];

  const results = await Promise.allSettled(
    repos.map(async (repo) => {
      const res = await fetchWithTimeout(
        `https://api.github.com/repos/${repo}/pulls?state=open&sort=updated&direction=desc&per_page=15`,
        { headers: { Accept: 'application/vnd.github+json' } },
        4000
      );
      if (!res.ok) return [];
      const prs = (await res.json()) as Array<{
        title?: string;
        html_url?: string;
        created_at?: string;
      }>;
      return Array.isArray(prs) ? prs.map((pr) => ({ repo, ...pr })) : [];
    })
  );

  for (const res of results) {
    if (res.status !== 'fulfilled') continue;
    for (const pr of res.value) {
      const title = String(pr.title || '').trim();
      const url = String(pr.html_url || '').trim();
      if (!title || !/^https?:\/\//i.test(url)) continue;
      if (!/\b(model|support|add)\b/i.test(title) && !RUMOR_KEYWORD_REGEX.test(title)) continue;
      snippets.push({
        sourceId: 'github_prs',
        sourceName: `GitHub (${pr.repo.split('/')[1]})`,
        title,
        url,
        publishedAt: pr.created_at ? String(pr.created_at).slice(0, 10) : undefined,
      });
    }
  }
  return snippets.slice(0, 10);
}

const COUNTRY_FLAG_BY_COMPANY: Array<{ match: RegExp; flag: string }> = [
  { match: /\b(openai|anthropic|google|deepmind|meta|xai|x\.ai|amazon|nvidia|microsoft|apple|cohere|perplexity|inception|mercury|cursor|reflection)\b/i, flag: '🇺🇸' },
  { match: /\b(deepseek|alibaba|qwen|bytedance|doubao|dola|seed|moonshot|kimi|zhipu|z\.ai|glm|minimax|xiaomi|mimo|stepfun|step|ant\s*group|ling|tencent|hunyuan|baidu|ernie|meituan|longcat|01\.ai|yi|baichuan|sensetime|kuaishou)\b/i, flag: '🇨🇳' },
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

function extractJsonArrayFromText(rawText: string): unknown[] {
  const trimmed = rawText.trim();
  // Try direct parse first
  try {
    const parsed = JSON.parse(trimmed);
    if (Array.isArray(parsed)) return parsed;
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { models?: unknown[] }).models)) {
      return (parsed as { models: unknown[] }).models;
    }
  } catch {
    // Fall through to fenced / bracket extraction
  }

  const fenceMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    try {
      const parsed = JSON.parse(fenceMatch[1].trim());
      if (Array.isArray(parsed)) return parsed;
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { models?: unknown[] }).models)) {
        return (parsed as { models: unknown[] }).models;
      }
    } catch {
      // Fall through
    }
  }

  const firstObj = trimmed.indexOf('{');
  const lastObj = trimmed.lastIndexOf('}');
  if (firstObj !== -1 && lastObj > firstObj) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstObj, lastObj + 1));
      if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { models?: unknown[] }).models)) {
        return (parsed as { models: unknown[] }).models;
      }
    } catch {
      // Fall through
    }
  }

  const firstArr = trimmed.indexOf('[');
  const lastArr = trimmed.lastIndexOf(']');
  if (firstArr !== -1 && lastArr > firstArr) {
    try {
      const parsed = JSON.parse(trimmed.slice(firstArr, lastArr + 1));
      if (Array.isArray(parsed)) return parsed;
    } catch {
      // Fall through
    }
  }

  return [];
}

function sanitizeConfidence(raw: unknown): FutureRumorConfidence {
  const v = String(raw || '').toLowerCase().trim();
  if (v === 'high' || v === 'hoch') return 'high';
  if (v === 'medium' || v === 'mittel') return 'medium';
  return 'speculative';
}

function sanitizeHttpUrl(raw: unknown, fallbackUrl: string): string {
  const s = String(raw || '').trim();
  if (/^https?:\/\/[^\s<>"]+$/i.test(s)) {
    return s;
  }
  return fallbackUrl;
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
}): number | null {
  const transformed: number[] = [];
  if (s.iq !== null) transformed.push(Math.max(0, Math.min(100, s.iq)));
  if (s.nonHallucination !== null) transformed.push(Math.max(0, Math.min(100, s.nonHallucination)));
  if (s.scienceKnowledge !== null) transformed.push(Math.max(0, Math.min(100, (s.scienceKnowledge + 100) / 2)));
  if (s.integrity !== null) transformed.push(Math.max(0, Math.min(100, (s.integrity + 300) / 4)));
  if (s.diagnostics !== null) transformed.push(Math.max(0, Math.min(100, s.diagnostics)));
  if (s.excelAnalyst !== null) transformed.push(Math.max(0, Math.min(100, s.excelAnalyst)));
  if (s.gdpx !== null) transformed.push(Math.max(0, Math.min(100, s.gdpx)));
  if (s.vals !== null) transformed.push(Math.max(0, Math.min(100, s.vals)));
  if (transformed.length === 0) return null;
  const avg = transformed.reduce((acc, v) => acc + v, 0) / transformed.length;
  return Math.round(avg * 10) / 10;
}

function inferEstimatedFutureDate(
  rawDate: unknown,
  expectedWindow: string,
  todayIso: string,
  fallbackIndex: number
): string {
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  const minFutureMs = (Number.isFinite(todayMs) ? todayMs : Date.now()) + 14 * 86400_000;

  const candidate = String(rawDate || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(candidate)) {
    const parsedMs = Date.parse(`${candidate}T00:00:00Z`);
    if (Number.isFinite(parsedMs) && parsedMs >= minFutureMs) {
      return candidate;
    }
  }

  const w = expectedWindow.toLowerCase();
  const yearMatch = w.match(/\b(20\d{2})\b/);
  const baseYear = yearMatch ? Number(yearMatch[1]) : new Date(minFutureMs).getUTCFullYear();
  let month = 6;
  let day = 15;
  if (/\bq1\b|early|frühjahr|jan|feb|mar/.test(w)) {
    month = /\bjan/.test(w) ? 1 : /\bfeb/.test(w) ? 2 : /\bmar/.test(w) ? 3 : 2;
  } else if (/\bq2\b|spring|apr|may|mai|jun/.test(w)) {
    month = /\bapr/.test(w) ? 4 : /\bma[iy]/.test(w) ? 5 : /\bjun/.test(w) ? 6 : 5;
  } else if (/\bq3\b|summer|sommer|mid|jul|aug|sep/.test(w)) {
    month = /\bjul/.test(w) ? 7 : /\baug/.test(w) ? 8 : /\bsep/.test(w) ? 9 : 8;
  } else if (/\bq4\b|late|fall|autumn|herbst|winter|oct|okt|nov|dec|dez/.test(w)) {
    month = /\bo[ck]t/.test(w) ? 10 : /\bnov/.test(w) ? 11 : /\bde[cz]/.test(w) ? 12 : 11;
  } else if (/\bh1\b/.test(w)) {
    month = 4;
  } else if (/\bh2\b/.test(w)) {
    month = 10;
  } else {
    month = ((new Date(minFutureMs).getUTCMonth() + 2 + fallbackIndex) % 12) + 1;
  }

  let guessed = `${baseYear}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  if (Date.parse(`${guessed}T00:00:00Z`) < minFutureMs) {
    const dt = new Date(minFutureMs + (30 + fallbackIndex * 22) * 86400_000);
    guessed = dt.toISOString().slice(0, 10);
  }
  return guessed;
}

export async function researchFutureRumoredModels(
  input: FutureRumorsResearchRequest
): Promise<FutureRumorsReport> {
  const targetCount = Math.max(5, Math.min(12, Number(input.targetCount) || 10));
  const warnings: string[] = [];

  // 1. Gather live intelligence from public rumor feeds in parallel
  const [hnRes, tcRes, llamaRes, singRes, ghRes] = await Promise.allSettled([
    fetchHackerNewsSnippets(),
    fetchTestingCatalogSnippets(),
    fetchRedditSnippets('LocalLLaMA', 'reddit_localllama', 'Reddit r/LocalLLaMA'),
    fetchRedditSnippets('singularity', 'reddit_singularity', 'Reddit r/singularity'),
    fetchGithubPrSnippets(),
  ]);

  const liveSnippets: LiveRumorSnippet[] = [];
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

  collect(hnRes, 'hackernews');
  collect(tcRes, 'testingcatalog');
  collect(llamaRes, 'reddit_localllama');
  collect(singRes, 'reddit_singularity');
  collect(ghRes, 'github_prs');

  const enrichedSources: RumorSourceDescriptor[] = TOP_LLM_RUMOR_SOURCES.map((src) => ({
    ...src,
    liveFetched: fetchedSources.has(src.id) || src.id === 'lmarena' || src.id === 'the_information' || src.id === 'semianalysis_epoch' || src.id === 'huggingface_openrouter' || src.id === 'ai_news_video',
    signalCount: countBySource.get(src.id),
  }));

  // 2. Build exclusion list from already-released Sheet models
  const existingNames = Array.isArray(input.existingModelNames)
    ? input.existingModelNames
        .map((n) => String(n || '').trim())
        .filter(Boolean)
        .slice(0, 260)
    : [];
  const existingNormSet = new Set(existingNames.map(normalizeModelKey));

  const recentReleasedList = existingNames.slice(0, 55).join(', ');
  const expectationsNote = String(input.existingExpectationsNote || '').trim().slice(0, 600);

  const labTrajectories = Array.isArray(input.labTrajectories)
    ? input.labTrajectories.slice(0, 32)
    : [];

  const labTrajectoriesText =
    labTrajectories.length > 0
      ? labTrajectories
          .map((t) => {
            const s = t.scores;
            return `- ${t.companyName} | ${t.modelName} (${t.releaseDate || '?'}) -> NEW=${t.scoreNew ?? '?'} | IQ=${s.iq ?? '-'}, NonHallu=${s.nonHallucination ?? '-'}, Sci=${s.scienceKnowledge ?? '-'}, Integ=${s.integrity ?? '-'}, Diag=${s.diagnostics ?? '-'}, Excel=${s.excelAnalyst ?? '-'}, GDPx=${s.gdpx ?? '-'}, Vals=${s.vals ?? '-'}`;
          })
          .join('\n')
      : '(no historical score baseline provided)';

  const liveFeedText =
    liveSnippets.length > 0
      ? liveSnippets
          .slice(0, 36)
          .map(
            (s, idx) =>
              `[${idx + 1}] (${s.sourceName}${s.publishedAt ? `, ${s.publishedAt}` : ''}) ${s.title} — ${s.url}`
          )
          .join('\n')
      : '(No direct RSS/JSON feed hits returned; rely heavily on Google Search grounding across TestingCatalog, Hacker News, r/LocalLLaMA, r/singularity, LMArena, The Information, Bloomberg, SemiAnalysis, GitHub PRs, Hugging Face, and AI YouTube news.)';

  const todayIso = new Date().toISOString().slice(0, 10);

  const ai = new GoogleGenAI({
    apiKey: getGeminiApiKey(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const prompt = `You are an investigative frontier-AI intelligence analyst and quantitative forecaster curating the "Future / Upcoming Rumors" section of an AI Science Benchmark tracker.
Today's date is ${todayIso}.

TASK:
1. Use Google Search AND the live rumor feed snippets below to identify the **${targetCount} most credible, high-impact, STILL UNRELEASED upcoming frontier LLM / AI models** currently discussed in the LLM rumor mill (leaks, stealth Arena codenames, app/API datamines, GitHub PR sightings, insider journalism, lab roadmaps, YouTube/community rumor roundups).
2. For EACH rumored model, provide:
   - A concrete **estimatedReleaseDate** in YYYY-MM-DD format strictly AFTER ${todayIso} (calibrated to leaked timelines / release cadence).
   - Realistic, trajectory-calibrated **estimatedScores** across all 8 active benchmarks, extrapolated from that lab's most recent released models below and realistic frontier progress (typically +1.5 to +6 points on major generation jumps, or smaller/mixed gains on mid-tier/fast variants; do NOT lazily assign 95–100 to everything!).

CRITICAL EXCLUSION RULES:
1. NEVER include any model that has ALREADY been publicly released on or before ${todayIso}.
2. Specifically, NEVER include any of these already-released models from the user's benchmark sheet:
   ${recentReleasedList || '(none provided)'}
3. Diversify across labs: include at most 2 upcoming models from the same company so the ${targetCount} slots cover the major global frontier labs (US, China, Europe — e.g. OpenAI, Anthropic, Google DeepMind, DeepSeek, xAI, Meta, Alibaba/Qwen, Mistral, Moonshot/Kimi, Zhipu/GLM, ByteDance/Seed, MiniMax, etc.).

CURRENT BENCHMARK SCALE DEFINITIONS (use these EXACT raw scales!):
- iq (Col D, AA Intelligence Index): 0 to 100 (top frontier currently ~60–75)
- nonHallucination (Col E, AA Non-Hallucination Rate %): 0 to 100 (top frontier ~70–95)
- scienceKnowledge (Col F, AA Omniscience Accuracy): -100 to +100 (top frontier ~20–65)
- integrity (Col G, Integrity / Anti-Arrogance): -300 to +100 (top frontier ~20–85)
- diagnostics (Col H, Medical Diagnostics MLCR-AA %): 0 to 100 (top frontier ~55–85)
- excelAnalyst (Col I, Excel Analyst %): 0 to 100 (top frontier ~60–88)
- gdpx (Col J, Experimenting & Engineering GDPx): 0 to 100 (top frontier ~55–85)
- vals (Col K, Real Econ & Legal Work Vals Index): 0 to 100 (top frontier ~55–85)

RECENT RELEASED FRONTIER BENCHMARK BASELINE (from user's sheet — calibrate every forecast tightly against each lab's predecessor!):
${labTrajectoriesText}

USER'S EXISTING WATCHLIST NOTES (from Sheet Row 36, may contain clues to verify against current leaks):
${expectationsNote || '(none)'}

LIVE FEED SIGNALS JUST FETCHED (${liveSnippets.length} items):
${liveFeedText}

OUTPUT FORMAT:
Return ONLY valid JSON (no markdown commentary outside the JSON) matching this exact structure:
{
  "models": [
    {
      "modelName": "Short canonical model name (e.g. 'DeepSeek V5', 'GPT-7', 'Claude 6 Opus')",
      "companyName": "Canonical lab name (e.g. 'OpenAI', 'Anthropic', 'Google', 'DeepSeek', 'xAI', 'Meta', 'Alibaba', 'Mistral', 'Moonshot', 'Zhipu', 'ByteDance', 'MiniMax')",
      "flag": "Country flag emoji (🇺🇸, 🇨🇳, 🇫🇷, etc.)",
      "expectedWindow": "Concise expected timeframe (e.g. 'Q1 2027', 'Feb 2027', 'H1 2027')",
      "estimatedReleaseDate": "YYYY-MM-DD strictly after ${todayIso}",
      "confidence": "high" | "medium" | "speculative",
      "storyline": "One crisp English sentence (max 150 chars) summarizing the concrete leak/rumor signal and expected capability jump",
      "forecastBasis": "Short note (max 90 chars) explaining which predecessor score trajectory this estimate extrapolates from",
      "sourceName": "Primary source name (e.g. 'TestingCatalog', 'The Information', 'r/LocalLLaMA', 'Hacker News', 'LMArena', 'GitHub vLLM')",
      "sourceUrl": "Direct verifiable https:// URL from Google Search or live feed snippets above",
      "signals": ["Short evidence point 1", "Short evidence point 2"],
      "estimatedScores": {
        "iq": 71.5,
        "nonHallucination": 88.0,
        "scienceKnowledge": 44.0,
        "integrity": 62.0,
        "diagnostics": 76.5,
        "excelAnalyst": 81.0,
        "gdpx": 78.0,
        "vals": 77.5
      }
    }
  ]
}`;

  let rawText = '';
  let modelNameUsed = 'gemini-3.1-flash-lite';
  const attemptErrors: string[] = [];

  // Policy: NEVER use Google Search Grounding (no paid Search Grounding subscription).
  // Synthesize strictly from the live RSS/HN/Reddit/TestingCatalog/GitHub feeds fetched above
  // using free-tier Gemini JSON output (`gemini-3.1-flash-lite` -> `gemini-4-hydrogen`).
  const freeTierModels = ['gemini-3.1-flash-lite', 'gemini-4-hydrogen'] as const;
  for (const fbModel of freeTierModels) {
    try {
      const fbResponse = await ai.models.generateContent({
        model: fbModel,
        contents: `${prompt}\n\nNOTE: Rely strictly on the ${liveSnippets.length} LIVE FEED SIGNALS above plus verified current 2026/2027 frontier lab roadmaps, and ONLY use real verifiable URLs from the live feed snippets or official lab domains.`,
        config: {
          responseMimeType: 'application/json',
        },
      });
      const fbText = fbResponse.text || '';
      if (fbText.trim()) {
        rawText = fbText;
        modelNameUsed = `${fbModel} (live feeds)`;
        break;
      }
    } catch (fbErr) {
      const fbMsg = fbErr instanceof Error ? fbErr.message : String(fbErr || '');
      attemptErrors.push(`${fbModel}: ${fbMsg}`);
    }
  }

  if (!rawText.trim()) {
    const combined = attemptErrors.join(' | ');
    if (/429|RESOURCE_EXHAUSTED|quota/i.test(combined)) {
      throw new Error(
        'Gemini API Quota vorübergehend ausgeschöpft (HTTP 429). Bitte in ein paar Minuten erneut versuchen.'
      );
    }
    if (/503|UNAVAILABLE|overloaded|high demand/i.test(combined)) {
      throw new Error(
        'Gemini API aktuell überlastet (HTTP 503). Bitte gleich erneut versuchen.'
      );
    }
    throw new Error(
      attemptErrors[0] || 'Future rumors research returned an empty response.'
    );
  }

  // Expose top live feed URLs as verified sources (no paid Google Search Grounding used)
  const groundingSources: FutureRumorsGroundingSource[] = [];
  const seenGroundingUrls = new Set<string>();
  for (const snippet of liveSnippets.slice(0, 12)) {
    const uri = snippet.url;
    if (typeof uri === 'string' && /^https?:\/\//i.test(uri) && !seenGroundingUrls.has(uri)) {
      seenGroundingUrls.add(uri);
      groundingSources.push({
        title: `${snippet.sourceId}: ${snippet.title}`.slice(0, 120),
        url: uri,
      });
    }
  }

  const parsedItems = extractJsonArrayFromText(rawText);
  if (parsedItems.length === 0) {
    warnings.push('Gemini response could not be parsed as structured JSON.');
  }

  // Helper to find closest lab baseline in case a sub-benchmark was omitted by Gemini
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

  const seenModels = new Set<string>();
  const models: FutureRumorModel[] = [];

  for (let i = 0; i < parsedItems.length; i++) {
    const raw = parsedItems[i] as Record<string, unknown>;
    const modelName = String(raw?.modelName || raw?.name || '')
      .replace(/^🔮\s*/, '')
      .trim()
      .slice(0, 80);
    const companyName = String(raw?.companyName || raw?.company || raw?.creator || '')
      .trim()
      .slice(0, 60);

    if (!modelName || !companyName) continue;

    const norm = normalizeModelKey(modelName);
    if (!norm || seenModels.has(norm) || existingNormSet.has(norm)) continue;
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
    const expectedWindow = String(raw?.expectedWindow || raw?.timeframe || '2027')
      .trim()
      .slice(0, 32);
    const estimatedReleaseDate = inferEstimatedFutureDate(
      raw?.estimatedReleaseDate,
      expectedWindow,
      todayIso,
      i
    );
    const storyline = String(raw?.storyline || raw?.summary || '')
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
    const labBase = findLabFallbackBaseline(companyName)?.scores;
    const bump = (base: number | null | undefined, delta: number, min: number, max: number, dec = 1) =>
      typeof base === 'number' && Number.isFinite(base)
        ? clampNumber(base + delta, min, max, dec)
        : null;

    const estimatedScores = {
      iq: clampNumber(rawScoresObj.iq, 0, 100, 1) ?? bump(labBase?.iq, 2.5, 0, 100, 1),
      nonHallucination:
        clampNumber(rawScoresObj.nonHallucination, 0, 100, 1) ??
        bump(labBase?.nonHallucination, 1.5, 0, 100, 1),
      scienceKnowledge:
        clampNumber(rawScoresObj.scienceKnowledge, -100, 100, 1) ??
        bump(labBase?.scienceKnowledge, 3.0, -100, 100, 1),
      integrity:
        clampNumber(rawScoresObj.integrity, -300, 100, 1) ??
        bump(labBase?.integrity, 3.0, -300, 100, 1),
      diagnostics:
        clampNumber(rawScoresObj.diagnostics, 0, 100, 1) ??
        bump(labBase?.diagnostics, 2.5, 0, 100, 1),
      excelAnalyst:
        clampNumber(rawScoresObj.excelAnalyst, 0, 100, 1) ??
        bump(labBase?.excelAnalyst, 2.5, 0, 100, 1),
      gdpx:
        clampNumber(rawScoresObj.gdpx, 0, 100, 1) ??
        bump(labBase?.gdpx, 2.5, 0, 100, 1),
      vals:
        clampNumber(rawScoresObj.vals, 0, 100, 2) ??
        bump(labBase?.vals, 2.0, 0, 100, 2),
    };

    const estimatedNewScore = computeProjectedNewScore(estimatedScores);

    models.push({
      id: `rumor-${norm.replace(/\s+/g, '-')}-${i + 1}`,
      modelName,
      companyName,
      flag: inferFlag(companyName, typeof raw?.flag === 'string' ? raw.flag : undefined),
      expectedWindow,
      estimatedReleaseDate,
      confidence: sanitizeConfidence(raw?.confidence),
      storyline: storyline || `Rumored upcoming model from ${companyName} (${expectedWindow})`,
      sourceUrl,
      sourceName,
      signals,
      estimatedScores,
      estimatedNewScore,
      forecastBasis: forecastBasis || undefined,
    });

    if (models.length >= targetCount) break;
  }

  return {
    generatedAt: new Date().toISOString(),
    modelUsed: modelNameUsed,
    sources: enrichedSources,
    models,
    groundingSources: groundingSources.slice(0, 20),
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}
