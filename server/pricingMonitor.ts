import os from 'node:os';
import path from 'node:path';
import { ThinkingLevel } from '@google/genai';
import {
  extractJsonObject as extractJsonObjectShared,
  getOptionalGeminiClient,
} from './utils/geminiPolicy.ts';
import {
  isTimestampDue,
  readJsonCacheFile,
  writeJsonCacheFile,
} from './utils/monitorBase.ts';
import type {
  LabPlanInfo,
  ModelPricingSnapshot,
  MonitoredLab,
  PriceDiffStatus,
  PricingCheckReport,
  PricingDiffItem,
  PricingMonitorStatusResponse,
} from '../src/types/pricingMonitor.ts';
import {
  DEFAULT_API_TOKEN_PRICES,
  DEFAULT_API_TOKEN_SNAPSHOT_DATE,
  DEFAULT_LAB_PLANS,
} from '../src/data/pricingPlansFallback.ts';
import {
  fetchLiveApiTokenPricesFromOpenRouter,
} from '../src/utils/openRouterTokenPricing.ts';
import {
  roundCurrencyString,
  roundCurrencyTokensInText,
} from '../src/utils/priceFormat.ts';
import {
  computeStarterPlanRange,
  isStarterSubscriptionFreeModel,
} from '../src/utils/starterPlanPricing.ts';
import { enrichApiPricesWithEmpiricalTaskCost } from '../src/utils/apiTaskCostEnrichment.ts';
import { getAaMonitorStatus } from './aaMonitor.ts';

const CACHE_FILE_PATH = path.join(os.tmpdir(), 'science-iq-pricing-monitor-cache-v17.json');
const CHECK_INTERVAL_MS = 24 * 60 * 60 * 1000;
const GEMINI_OVERLOAD_COOLDOWN_MS = 30 * 60 * 1000; // 30 min on 503
const GEMINI_QUOTA_COOLDOWN_MS = 6 * 60 * 60 * 1000; // 6 h on 429 / free-tier search restriction

interface PersistedMonitorCache {
  report: PricingCheckReport | null;
  lastError: string | null;
  cooldownUntil: string | null;
  searchGroundingCooldownUntil?: string | null;
  htmlLlmCooldownUntil?: string | null;
}

interface OfficialPageFetchResult {
  key: string;
  lab: MonitoredLab;
  title: string;
  url: string;
  text: string;
}

interface GeminiFallbackResult {
  plansByLab: Map<MonitoredLab, LabPlanInfo[]>;
  searchVerifiedLabs: Set<MonitoredLab>;
  htmlLlmVerifiedLabs: Set<MonitoredLab>;
  sources: Array<{ title: string; uri: string }>;
  nextSearchCooldownUntil: string | null;
  nextHtmlLlmCooldownUntil: string | null;
}

let inMemoryCache: PersistedMonitorCache | null = null;
let inFlightCheck: Promise<PricingCheckReport> | null = null;

async function readCache(): Promise<PersistedMonitorCache> {
  if (inMemoryCache) {
    return inMemoryCache;
  }

  const parsed = await readJsonCacheFile<PersistedMonitorCache>(CACHE_FILE_PATH);
  if (parsed) {
    inMemoryCache = {
      report: parsed.report ?? null,
      lastError: parsed.lastError ?? null,
      cooldownUntil: parsed.cooldownUntil ?? null,
      searchGroundingCooldownUntil: parsed.searchGroundingCooldownUntil ?? null,
      htmlLlmCooldownUntil: parsed.htmlLlmCooldownUntil ?? null,
    };
    return inMemoryCache;
  }

  inMemoryCache = {
    report: null,
    lastError: null,
    cooldownUntil: null,
    searchGroundingCooldownUntil: null,
    htmlLlmCooldownUntil: null,
  };
  return inMemoryCache;
}

async function writeCache(cache: PersistedMonitorCache): Promise<void> {
  inMemoryCache = cache;
  await writeJsonCacheFile(CACHE_FILE_PATH, cache, 'pricing monitor cache');
}

export function isCooldownActive(cooldownUntil?: string | null): boolean {
  if (!cooldownUntil) return false;
  const untilMs = new Date(cooldownUntil).getTime();
  return Number.isFinite(untilMs) && untilMs > Date.now();
}

export function isReportDue(
  report: PricingCheckReport | null,
  cooldownUntil?: string | null
): boolean {
  if (isCooldownActive(cooldownUntil)) return false;
  return isTimestampDue(report?.checkedAt);
}

export async function getPricingMonitorStatus(): Promise<PricingMonitorStatusResponse> {
  const cache = await readCache();

  return {
    report: cache.report,
    isDue: isReportDue(cache.report, cache.cooldownUntil),
    isRunning: inFlightCheck !== null,
    checkIntervalHours: 24,
    // Primary HTML parser works without an API key; Gemini Search is only an optional non-blocking fallback
    hasGeminiKey: true,
    lastError: cache.lastError,
    cooldownUntil: cache.cooldownUntil,
  };
}

function normalizeLab(raw: string): MonitoredLab | null {
  const low = raw.toLowerCase();
  if (low.includes('openai')) return 'OpenAI';
  if (low.includes('anthropic')) return 'Anthropic';
  if (low.includes('google')) return 'Google';
  if (low.includes('meta')) return 'Meta';
  if (low.includes('xai') || low.includes('spacex') || low.includes('grok')) return 'SpaceXSI';
  if (low.includes('moonshot') || low.includes('kimi')) return 'Moonshot';
  if (low.includes('mistral')) return 'Mistral';
  if (low.includes('perplexity')) return 'Perplexity';
  if (low === 'poe' || low.includes('quora') || /\bpoe\b/.test(low)) return 'Poe';
  return null;
}

function normalizePriceForComparison(val: string | undefined | null): string {
  if (!val) return '';
  return roundCurrencyString(val)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/\/mo(nth)?|\/monat/g, '')
    .replace(/–|—/g, '-')
    .replace(/^eur/, '€')
    .replace(/^usd/, '$');
}

function hasCustomPricingComment(val: string | undefined | null): boolean {
  if (!val) return false;
  const stripped = val
    .toLowerCase()
    .replace(/\bus\s*only\b/g, ' ')
    .replace(
      /\b(usd|eur|dollars?|dolars?|bucks?|euros?|free|gratis|n\/a|none|per\s+month|pro\s+monat|mo|month|monat)\b/g,
      ' '
    )
    .replace(/[$€0-9.,/~≈<>+\-–—():;]+/g, ' ')
    .trim();
  return /[a-zäöüß]{2,}/i.test(stripped);
}

function isZeroOnlyPrice(val: string): boolean {
  const nums = val.match(/\d+(?:[.,]\d+)?/g);
  if (!nums || nums.length === 0) return false;
  return Math.max(...nums.map((n) => parseFloat(n.replace(',', '.')) || 0)) <= 0;
}

function parseRangeBounds(val: string | undefined | null): { low: number; high: number } | null {
  if (!val) return null;
  const m = val.trim().match(/^(?:[$€]\s*)?(\d+)\s*[-–—]\s*(\d+)\s*(?:[$€])?$/);
  if (!m) return null;
  const low = Number(m[1]);
  const high = Number(m[2]);
  if (!Number.isFinite(low) || !Number.isFinite(high) || low >= high) return null;
  return { low, high };
}

function parseSingleNumber(val: string | undefined | null): number | null {
  if (!val) return null;
  const m = val.trim().match(/^(?:~|ca\.?)?\s*(?:[$€]\s*)?(\d+)\s*(?:[$€])?$/i);
  if (!m) return null;
  const num = Number(m[1]);
  return Number.isFinite(num) ? num : null;
}

function determineCellStatus(
  currentVal: string,
  liveVal: string,
  expectPrice: boolean
): PriceDiffStatus {
  const curNorm = normalizePriceForComparison(currentVal);
  const liveNorm = normalizePriceForComparison(liveVal);

  if (
    !liveNorm ||
    liveNorm === 'free' ||
    liveNorm === 'n/a' ||
    liveNorm === 'none' ||
    isZeroOnlyPrice(liveNorm)
  ) {
    return 'unchanged';
  }
  if (!curNorm) {
    return expectPrice ? 'missing' : 'unchanged';
  }
  if (curNorm === liveNorm) {
    return 'unchanged';
  }
  return 'changed';
}

function roundWholePrice(num: number): number {
  const rounded = Math.round(num);
  if (rounded >= 9 && rounded % 10 === 9) {
    return rounded + 1;
  }
  return rounded;
}

function parseLocalizedNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.replace(/\s+/g, '').replace(',', '.');
  const num = parseFloat(cleaned);
  return Number.isFinite(num) ? num : null;
}

function extractFirstNumber(text: string, regexes: RegExp[]): number | null {
  for (const re of regexes) {
    const m = text.match(re);
    if (m && m[1]) {
      const val = parseLocalizedNumber(m[1]);
      if (val !== null && val > 0) {
        return roundWholePrice(val);
      }
    }
  }
  return null;
}

function scaleEurFromUsd(
  liveUsd: number,
  baselineUsd: number,
  baselineEur: number
): number {
  if (liveUsd === baselineUsd) return baselineEur;
  return roundWholePrice((liveUsd / baselineUsd) * baselineEur);
}

function stripHtml(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&euro;/gi, '€')
    .replace(/&#x27;/gi, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function extractJsonObject(text: string): Record<string, unknown> {
  const parsed = extractJsonObjectShared(text);
  if (!parsed) {
    throw new Error('Could not parse structured JSON from Gemini fallback response.');
  }
  return parsed;
}

async function fetchOfficialPricingPages(): Promise<OfficialPageFetchResult[]> {
  const targets: Array<{ key: string; lab: MonitoredLab; title: string; url: string }> = [
    {
      key: 'openai_go',
      lab: 'OpenAI',
      title: 'OpenAI ChatGPT Go',
      url: 'https://openai.com/index/introducing-chatgpt-go/',
    },
    {
      key: 'openai_plus',
      lab: 'OpenAI',
      title: 'OpenAI Help: ChatGPT Plus',
      url: 'https://help.openai.com/en/articles/6950777-what-is-chatgpt-plus',
    },
    {
      key: 'openai_pro',
      lab: 'OpenAI',
      title: 'OpenAI Help: ChatGPT Pro Tiers',
      url: 'https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers',
    },
    {
      key: 'anthropic_pricing',
      lab: 'Anthropic',
      title: 'Anthropic Claude Pricing',
      url: 'https://claude.com/pricing',
    },
    {
      key: 'anthropic_pro',
      lab: 'Anthropic',
      title: 'Anthropic Support: Claude Pro',
      url: 'https://support.claude.com/en/articles/8325606-what-is-the-pro-plan',
    },
    {
      key: 'anthropic_max',
      lab: 'Anthropic',
      title: 'Anthropic Support: Claude Max',
      url: 'https://support.claude.com/en/articles/11049741-what-is-the-max-plan',
    },
    {
      key: 'google_us',
      lab: 'Google',
      title: 'Google Gemini Subscriptions (US)',
      url: 'https://gemini.google/us/subscriptions/?hl=en',
    },
    {
      key: 'google_de',
      lab: 'Google',
      title: 'Google Gemini Subscriptions (DE)',
      url: 'https://gemini.google/de/subscriptions/?hl=de',
    },
    {
      key: 'meta_one',
      lab: 'Meta',
      title: 'Meta Newsroom: Meta One Consumer Bundles',
      url: 'https://about.fb.com/news/2026/09/introducing-meta-one-subscription-service-more-features-ai/',
    },
    {
      key: 'meta_muse_wiki',
      lab: 'Meta',
      title: 'Meta Muse Browser Agent Pricing',
      url: 'https://en.wikipedia.org/wiki/Meta_Muse',
    },
    {
      key: 'xai_plans',
      lab: 'SpaceXSI',
      title: 'SpaceXSI Grok Plans',
      url: 'https://grok.com/plans',
    },
    {
      key: 'kimi_pricing',
      lab: 'Moonshot',
      title: 'Moonshot Kimi Membership Pricing',
      url: 'https://www.kimi.com/membership/pricing',
    },
    {
      key: 'mistral_pricing',
      lab: 'Mistral',
      title: 'Mistral Vibe Pricing',
      url: 'https://mistral.ai/pricing',
    },
    {
      key: 'perplexity_pricing',
      lab: 'Perplexity',
      title: 'Perplexity Pricing',
      url: 'https://www.perplexity.ai/hub/pricing',
    },
    {
      key: 'poe_subscriptions',
      lab: 'Poe',
      title: 'Poe Subscriptions',
      url: 'https://poe.com/subscriptions',
    },
  ];

  const results = await Promise.all(
    targets.map(async (target) => {
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5500);
        const isWikipedia = target.url.includes('wikipedia.org');
        const res = await fetch(target.url, {
          signal: controller.signal,
          headers: {
            'User-Agent': isWikipedia
              ? 'ScienceIQPricingMonitor/1.0 (https://ai-charts.app)'
              : 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
            Accept: 'text/html,application/xhtml+xml',
            'Accept-Language':
              target.key === 'google_de' ? 'de-DE,de;q=0.9,en;q=0.8' : 'en-US,en;q=0.9,de;q=0.8',
          },
        });
        clearTimeout(timer);
        if (!res.ok) return null;
        const text = stripHtml(await res.text());
        if (
          text.length < 150 ||
          /just a moment|enable javascript and cookies|cf-browser-verification/i.test(text)
        ) {
          return null;
        }
        return {
          key: target.key,
          lab: target.lab,
          title: target.title,
          url: res.url || target.url,
          text,
        };
      } catch {
        return null;
      }
    })
  );

  return results.filter((x): x is OfficialPageFetchResult => x !== null);
}

function buildLiveLabPlansFromPages(pages: OfficialPageFetchResult[]): {
  labs: LabPlanInfo[];
  directVerifiedLabs: Set<MonitoredLab>;
  unresolvedLabs: MonitoredLab[];
} {
  const byKey = new Map(pages.map((p) => [p.key, p]));
  const directVerifiedLabs = new Set<MonitoredLab>();

  // --- 1. OpenAI ---
  const openaiGoText = byKey.get('openai_go')?.text || '';
  const openaiPlusText = byKey.get('openai_plus')?.text || '';
  const openaiProText = byKey.get('openai_pro')?.text || '';

  const goUsd = extractFirstNumber(openaiGoText, [
    /ChatGPT\s+Go\s+at\s+\$(\d+(?:\.\d{1,2})?)/i,
    /Go\s+is\s+available\s+for\s+\$(\d+(?:\.\d{1,2})?)/i,
  ]);
  const plusUsd = extractFirstNumber(`${openaiPlusText} ${openaiGoText}`, [
    /Price:\s*\$(\d+(?:\.\d{1,2})?)\s*\/\s*month/i,
    /ChatGPT\s+Plus\s+at\s+\$(\d+(?:\.\d{1,2})?)/i,
    /web\s+app\s+for\s+\$(\d+(?:\.\d{1,2})?)\s*\/\s*month/i,
  ]);

  // help.openai.com geo-localizes its ChatGPT Pro table by egress IP (USD "$100/$500", EUR "€103/€510", or GBP "£89/£445").
  // Handle all three deterministically so a UK/EU edge IP never pushes OpenAI into the non-deterministic LLM fallback!
  const pro100Usd = extractFirstNumber(openaiProText, [
    /Pro\s+100\s+\$(\d+(?:\.\d{1,2})?)/i,
    /Pro\s+100\s*\(\$(\d+(?:\.\d{1,2})?)\s*\/\s*month\)/i,
  ]);
  const pro500Usd = extractFirstNumber(openaiProText, [
    /Pro\s+500\s+\$(\d+(?:\.\d{1,2})?)/i,
    /Pro\s+500,\s+a\s+new\s+\$(\d+(?:\.\d{1,2})?)\s*\/\s*month/i,
  ]);
  const pro100Eur = extractFirstNumber(openaiProText, [
    /Pro\s+100\s+€\s*(\d+(?:[.,]\d{1,2})?)/i,
    /Pro\s+100\s+(\d+(?:[.,]\d{1,2})?)\s*€/i,
  ]);
  const pro500Eur = extractFirstNumber(openaiProText, [
    /Pro\s+500\s+€\s*(\d+(?:[.,]\d{1,2})?)/i,
    /Pro\s+500\s+(\d+(?:[.,]\d{1,2})?)\s*€/i,
  ]);

  // Extract the USD tier names directly from OpenAI's Compare Pro tiers table (e.g. "Pro 100 £89 ... Pro 200 £200 ... Pro 500 £445")
  const proTableTierNums = Array.from(
    openaiProText.matchAll(/\bPro\s+(\d{2,4})\s+[£€$]\s*\d+(?:[.,]\d{1,2})?/gi)
  )
    .map((m) => Number(m[1]))
    .filter((n) => Number.isFinite(n) && n >= 50 && n <= 2000);
  const proTierMinUsd = proTableTierNums.length > 0 ? Math.min(...proTableTierNums) : null;
  const proTierMaxUsd = proTableTierNums.length > 0 ? Math.max(...proTableTierNums) : null;

  const resolvedProLowUsd = pro100Usd ?? proTierMinUsd;
  const resolvedProHighUsd = pro500Usd ?? proTierMaxUsd;

  // Complete if all core OpenAI tiers parsed from live HTML (even when help.openai.com renders GBP/EUR by server IP)
  if (goUsd && plusUsd && (resolvedProLowUsd || resolvedProHighUsd)) {
    directVerifiedLabs.add('OpenAI');
  }

  const finalGoUsd = goUsd ?? 8;
  const finalGoEur = scaleEurFromUsd(finalGoUsd, 8, 8);
  const finalPlusUsd = plusUsd ?? 20;
  const finalPlusEur = scaleEurFromUsd(finalPlusUsd, 20, 23);
  const finalProLowUsd = resolvedProLowUsd ?? 100;
  const finalProHighUsd = resolvedProHighUsd ?? 500;
  const finalProLowEur = pro100Eur ?? scaleEurFromUsd(finalProLowUsd, 100, 103);
  const finalProHighEur = pro500Eur ?? scaleEurFromUsd(finalProHighUsd, 500, 510);

  // --- 2. Anthropic ---
  const claudePricingText = byKey.get('anthropic_pricing')?.text || '';
  const claudeProText = byKey.get('anthropic_pro')?.text || '';
  const claudeMaxText = byKey.get('anthropic_max')?.text || '';

  const claudeProAnnualUsd = extractFirstNumber(claudePricingText, [
    /Pro\s+For\s+everyday\s+work[^$]{0,40}\$(\d+(?:\.\d{1,2})?)/i,
  ]);
  const claudeProMonthlyUsd = extractFirstNumber(`${claudePricingText} ${claudeProText}`, [
    /\$(\d+(?:\.\d{1,2})?)\s+if\s+billed\s+monthly/i,
    /Pro\s+plan[^$]{0,60}\$(\d+(?:\.\d{1,2})?)/i,
  ]);
  const claudeMaxUsd = extractFirstNumber(`${claudePricingText} ${claudeMaxText}`, [
    /Max\s+For\s+all-day\s+work[^$]{0,40}\$(\d+(?:\.\d{1,2})?)/i,
    /Max\s+plan[^$]{0,60}\$(\d+(?:\.\d{1,2})?)/i,
  ]);
  const claudeUltraUsd = extractFirstNumber(claudePricingText, [
    /Ultra\s+For\s+your\s+longest\s+tasks[^$]{0,40}\$(\d+(?:\.\d{1,2})?)/i,
  ]);

  if ((claudeProAnnualUsd || claudeProMonthlyUsd) && claudeMaxUsd && claudeUltraUsd) {
    directVerifiedLabs.add('Anthropic');
  }

  const finalClaudeProLowUsd = claudeProAnnualUsd ?? 17;
  const finalClaudeProHighUsd = claudeProMonthlyUsd ?? 20;
  // Germany consumer prices incl. 19% VAT (Anthropic shows net 15€/18€ & 90€/180€ before checkout VAT)
  const finalClaudeProLowEur = scaleEurFromUsd(finalClaudeProLowUsd, 17, 18);
  const finalClaudeProHighEur = scaleEurFromUsd(finalClaudeProHighUsd, 20, 21);
  const finalClaudeMaxUsd = claudeMaxUsd ?? 100;
  const finalClaudeUltraUsd = claudeUltraUsd ?? 200;
  const finalClaudeMaxEur = scaleEurFromUsd(finalClaudeMaxUsd, 100, 107);
  const finalClaudeUltraEur = scaleEurFromUsd(finalClaudeUltraUsd, 200, 214);

  // --- 3. Google (Direct US + DE HTML extraction) ---
  const googleUsText = byKey.get('google_us')?.text || '';
  const googleDeText = byKey.get('google_de')?.text || '';

  const googlePlusUs = extractFirstNumber(googleUsText, [
    /\$(\d+(?:\.\d{1,2})?)\s*\/\s*month\s+Get\s+2x\s+higher/i,
  ]);
  const googleProUsMonthly = extractFirstNumber(googleUsText, [
    /\$(\d+(?:\.\d{1,2})?)\s*\/\s*month\s+Get\s+4x\s+higher/i,
  ]);
  const googleUltra5xUs = extractFirstNumber(googleUsText, [
    /\$(\d+(?:\.\d{1,2})?)\s*\/\s*month:\s*5x\s+higher/i,
  ]);
  const googleUltra20xUs = extractFirstNumber(googleUsText, [
    /\$(\d+(?:\.\d{1,2})?)\s*\/\s*month:\s*20x\s+higher/i,
  ]);

  const googlePlusDe = extractFirstNumber(googleDeText, [
    /€\s*(\d+(?:[.,]\d{1,2})?)\s*EUR\s*\/\s*Monat\s+2[-‑]mal\s+höhere/i,
  ]);
  const googleProDeMonthly = extractFirstNumber(googleDeText, [
    /€\s*(\d+(?:[.,]\d{1,2})?)\s*EUR\s*\/\s*Monat\s+4[-‑]mal\s+höhere/i,
  ]);
  const googleUltra5xDe = extractFirstNumber(googleDeText, [
    /€\s*(\d+(?:[.,]\d{1,2})?)\s*EUR\s*\/\s*Monat:\s*5[-‑]mal\s+höhere/i,
  ]);
  const googleUltra20xDe = extractFirstNumber(googleDeText, [
    /€\s*(\d+(?:[.,]\d{1,2})?)\s*EUR\s*\/\s*Monat:\s*20[-‑]mal\s+höhere/i,
  ]);

  if (
    (googlePlusUs || googlePlusDe) &&
    (googleProUsMonthly || googleProDeMonthly) &&
    (googleUltra5xUs || googleUltra5xDe)
  ) {
    directVerifiedLabs.add('Google');
  }

  const finalGooglePlusUs = googlePlusUs ?? 5;
  const finalGooglePlusDe = googlePlusDe ?? 5;
  const finalGoogleProUsHigh = googleProUsMonthly ?? 20;
  const finalGoogleProUsLow =
    finalGoogleProUsHigh === 20 ? 17 : Math.round(finalGoogleProUsHigh * 0.85);
  const finalGoogleProDeHigh = googleProDeMonthly ?? 22;
  const finalGoogleProDeLow =
    finalGoogleProDeHigh === 22 ? 14 : Math.round(finalGoogleProDeHigh * 0.65);
  const finalGoogleUltraLowUs = googleUltra5xUs ?? 100;
  const finalGoogleUltraHighUs = googleUltra20xUs ?? 200;
  const finalGoogleUltraLowDe = googleUltra5xDe ?? 100;
  const finalGoogleUltraHighDe = googleUltra20xDe ?? 220;

  // --- 4. Meta ---
  const metaOneText = byKey.get('meta_one')?.text || '';
  const metaMuseText = byKey.get('meta_muse_wiki')?.text || '';

  const metaOneCoreUsd = extractFirstNumber(metaOneText, [
    /Core\s*\(\$(\d+(?:\.\d{1,2})?)\s*\/\s*mo\)/i,
  ]);
  const metaOnePremUsd = extractFirstNumber(metaOneText, [
    /Premium\s*\(\$(\d+(?:\.\d{1,2})?)\s*\/\s*mo\)/i,
  ]);
  const museMatch = metaMuseText.match(/subscriptions\s+at\s+\$(\d+)\s+and\s+\$(\d+)\s+a\s+month/i);
  const musePowerUsd = museMatch ? roundWholePrice(parseFloat(museMatch[1])) : null;
  const museMaxUsd = museMatch ? roundWholePrice(parseFloat(museMatch[2])) : null;

  if ((metaOneCoreUsd || metaOnePremUsd) && musePowerUsd) {
    directVerifiedLabs.add('Meta');
  }

  const finalMetaOneCoreUsd = metaOneCoreUsd ?? 8;
  const finalMetaOnePremUsd = metaOnePremUsd ?? 20;
  const finalMetaOneCoreEur = scaleEurFromUsd(finalMetaOneCoreUsd, 8, 8);
  const finalMetaOnePremEur = scaleEurFromUsd(finalMetaOnePremUsd, 20, 23);
  const finalMusePowerUsd = musePowerUsd ?? 20;
  const finalMuseMaxUsd = museMaxUsd ?? 100;
  const finalMusePowerEurLow = scaleEurFromUsd(finalMusePowerUsd, 20, 17);
  const finalMusePowerEurHigh = scaleEurFromUsd(finalMusePowerUsd, 20, 21);
  const finalMuseMaxEur = scaleEurFromUsd(finalMuseMaxUsd, 100, 100);

  // --- 5 & 6. SpaceXSI & Moonshot (SPA baseline — always queued for optional Gemini Search verification) ---
  const xaiAndMoonshotDefaults = DEFAULT_LAB_PLANS.filter(
    (p) => p.lab === 'SpaceXSI' || p.lab === 'Moonshot'
  ).map((p) => ({
    ...p,
    usMonthly: roundCurrencyString(p.usMonthly),
    deMonthly: roundCurrencyString(p.deMonthly),
  }));

  const labs: LabPlanInfo[] = [
    {
      lab: 'OpenAI',
      planName: 'ChatGPT Go',
      tierKey: 'standard',
      usMonthly: `$${finalGoUsd}`,
      deMonthly: `${finalGoEur}€`,
      billingNotes: 'Expanded limits, GPT-6 Luna',
      sourceUrl: 'https://openai.com/index/introducing-chatgpt-go/',
    },
    {
      lab: 'OpenAI',
      planName: 'ChatGPT Plus',
      tierKey: 'pro',
      usMonthly: `$${finalPlusUsd}`,
      deMonthly: `${finalPlusEur}€`,
      billingNotes: 'GPT-6.2 Sol, GPT-6.1 Terra, 5-hour limit',
      sourceUrl: 'https://help.openai.com/en/articles/6950777-what-is-chatgpt-plus',
    },
    {
      lab: 'OpenAI',
      planName: 'ChatGPT Pro',
      tierKey: 'ultra',
      usMonthly:
        finalProLowUsd === finalProHighUsd
          ? `$${finalProHighUsd}`
          : `$${finalProLowUsd}-${finalProHighUsd}`,
      deMonthly:
        finalProLowEur === finalProHighEur
          ? `${finalProHighEur}€`
          : `${finalProLowEur}-${finalProHighEur}€`,
      billingNotes: 'GPT-6.2 Astra, Pro 100 / 200 / 500 tiers',
      sourceUrl: 'https://help.openai.com/en/articles/9793128-about-chatgpt-pro-tiers',
    },
    {
      lab: 'Anthropic',
      planName: 'Claude Pro',
      tierKey: 'pro',
      usMonthly:
        finalClaudeProLowUsd === finalClaudeProHighUsd
          ? `$${finalClaudeProHighUsd}`
          : `$${finalClaudeProLowUsd}-${finalClaudeProHighUsd}`,
      deMonthly:
        finalClaudeProLowEur === finalClaudeProHighEur
          ? `${finalClaudeProHighEur}€`
          : `${finalClaudeProLowEur}-${finalClaudeProHighEur}€`,
      billingNotes: 'Opus 5.5, higher Sonnet 5.5 limits',
      sourceUrl: 'https://claude.com/pricing',
    },
    {
      lab: 'Anthropic',
      planName: 'Claude Max',
      tierKey: 'ultra',
      usMonthly: `$${finalClaudeMaxUsd}`,
      deMonthly: `${finalClaudeMaxEur}€`,
      billingNotes: 'Fable 5.2, 5x Pro limits, 100 USD/mo general Claude API credits',
      sourceUrl: 'https://claude.com/pricing',
    },
    {
      lab: 'Anthropic',
      planName: 'Claude Ultra',
      tierKey: 'ultra',
      usMonthly: `$${finalClaudeUltraUsd}`,
      deMonthly: `${finalClaudeUltraEur}€`,
      billingNotes: 'Fable 5.2, 10x Pro limits, 200 USD/mo general Claude API credits',
      sourceUrl: 'https://claude.com/pricing',
    },
    {
      lab: 'Google',
      planName: 'Google AI Plus',
      tierKey: 'standard',
      usMonthly: `$${finalGooglePlusUs}`,
      deMonthly: `${finalGooglePlusDe}€`,
      billingNotes: '2x Gemini 4 Hydrogen limits, 400GB storage',
      sourceUrl: 'https://gemini.google/de/subscriptions/?hl=de',
    },
    {
      lab: 'Google',
      planName: 'Google AI Pro',
      tierKey: 'pro',
      usMonthly: `$${finalGoogleProUsLow}-${finalGoogleProUsHigh}`,
      deMonthly: `${finalGoogleProDeLow}-${finalGoogleProDeHigh}€`,
      billingNotes: 'Gemini 4 Neon/Argon, 4x limits, Deep Research',
      sourceUrl: 'https://gemini.google/de/subscriptions/?hl=de',
    },
    {
      lab: 'Google',
      planName: 'Google AI Ultra',
      tierKey: 'ultra',
      usMonthly: `$${finalGoogleUltraLowUs}-${finalGoogleUltraHighUs}`,
      deMonthly: `${finalGoogleUltraLowDe}-${finalGoogleUltraHighDe}€`,
      billingNotes: 'Gemini 4 Carbon, 5x-20x limits',
      sourceUrl: 'https://gemini.google/de/subscriptions/?hl=de',
    },
    {
      lab: 'Meta',
      planName: 'Meta One Core',
      tierKey: 'standard',
      usMonthly: `$${finalMetaOneCoreUsd}`,
      deMonthly: `${finalMetaOneCoreEur}€`,
      billingNotes: 'App Plus bundle & expanded Meta AI media limits (no Muse Wonder)',
      sourceUrl:
        'https://about.fb.com/news/2026/09/introducing-meta-one-subscription-service-more-features-ai/',
    },
    {
      lab: 'Meta',
      planName: 'Meta One Premium',
      tierKey: 'pro',
      usMonthly: `$${finalMetaOnePremUsd}`,
      deMonthly: `${finalMetaOnePremEur}€`,
      billingNotes: 'Highest consumer Meta AI media & assistant limits (no Muse Wonder)',
      sourceUrl:
        'https://about.fb.com/news/2026/09/introducing-meta-one-subscription-service-more-features-ai/',
    },
    {
      lab: 'Meta',
      planName: 'Muse Power',
      tierKey: 'pro',
      usMonthly: `$${finalMusePowerUsd}`,
      deMonthly:
        finalMusePowerEurLow === finalMusePowerEurHigh
          ? `${finalMusePowerEurHigh}€`
          : `${finalMusePowerEurLow}-${finalMusePowerEurHigh}€`,
      billingNotes: 'muse.ai agent (DE/EU seit 07.12.2026), 500M tok/wk',
      sourceUrl: 'https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/',
    },
    {
      lab: 'Meta',
      planName: 'Muse Maximum',
      tierKey: 'ultra',
      usMonthly: `$${finalMuseMaxUsd}`,
      deMonthly: `${finalMuseMaxEur}€`,
      billingNotes: 'muse.ai highest limits (DE/EU seit 07.12.2026), Muse Wonder Full',
      sourceUrl: 'https://en.wikipedia.org/wiki/Meta_Muse',
    },
    ...xaiAndMoonshotDefaults,
  ];

  // --- 7. Mistral (Vibe / Le Chat) ---
  const mistralText = byKey.get('mistral_pricing')?.text || '';
  const mistralProUsd = extractFirstNumber(mistralText, [
    /\bPro\b[\s\S]{0,160}?\$(\d+(?:\.\d{1,2})?)\s*\/\s*mo/i,
  ]);
  const mistralTeamUsd = extractFirstNumber(mistralText, [
    /\bTeam\b[\s\S]{0,160}?\$(\d+(?:\.\d{1,2})?)\s*\/\s*(?:user\s*\/\s*)?mo/i,
  ]);
  if (mistralProUsd !== null) {
    directVerifiedLabs.add('Mistral');
  }
  const finalMistralPro = mistralProUsd ?? 15;
  const finalMistralTeam = mistralTeamUsd ?? 25;
  labs.push(
    {
      lab: 'Mistral',
      planName: 'Mistral Pro',
      tierKey: 'pro',
      usMonthly: `$${finalMistralPro}`,
      deMonthly: `${finalMistralPro}€`,
      billingNotes: 'Vibe (Le Chat), 6x limits, Vibe CLI/IDE (Student ~6€)',
      sourceUrl: 'https://mistral.ai/pricing',
    },
    {
      lab: 'Mistral',
      planName: 'Mistral Team',
      tierKey: 'ultra',
      usMonthly: `$${finalMistralTeam}`,
      deMonthly: `${finalMistralTeam}€`,
      billingNotes: 'Higher limits, 30GB/user, team workspace',
      sourceUrl: 'https://mistral.ai/pricing',
    }
  );

  // --- 8. Perplexity ---
  const perplexityText = byKey.get('perplexity_pricing')?.text || '';
  const pplxProAnnual = extractFirstNumber(perplexityText, [
    /Popular[\s\S]{0,160}?\$(\d+(?:\.\d{1,2})?)\s*\/\s*month\s+when\s+billed\s+annually/i,
    /\$(\d+(?:\.\d{1,2})?)\s*\/\s*month\s+when\s+billed\s+annually/i,
  ]);
  const pplxMaxAnnual = extractFirstNumber(perplexityText, [
    /No\s+limits[\s\S]{0,160}?\$(\d+(?:\.\d{1,2})?)\s*\/\s*month\s+when\s+billed\s+annually/i,
    /10,000\s+monthly\s+credits[\s\S]{0,120}?\$(\d+(?:\.\d{1,2})?)/i,
  ]);
  if (pplxProAnnual !== null) {
    directVerifiedLabs.add('Perplexity');
  }
  const finalPplxProLow = pplxProAnnual ?? 17;
  const finalPplxProHigh = Math.max(20, finalPplxProLow);
  const finalPplxMaxLow = pplxMaxAnnual ?? 167;
  const finalPplxMaxHigh = Math.max(200, finalPplxMaxLow);
  labs.push(
    {
      lab: 'Perplexity',
      planName: 'Perplexity Pro',
      tierKey: 'pro',
      usMonthly: `$${finalPplxProLow}-${finalPplxProHigh}`,
      deMonthly: `${finalPplxProLow}-${finalPplxProHigh}€`,
      billingNotes: 'Multi-model search & chat, Deep Research, Computer',
      sourceUrl: 'https://www.perplexity.ai/hub/pricing',
    },
    {
      lab: 'Perplexity',
      planName: 'Perplexity Max',
      tierKey: 'ultra',
      usMonthly: `$${finalPplxMaxLow}-${finalPplxMaxHigh}`,
      deMonthly: `${finalPplxMaxLow}-${finalPplxMaxHigh}€`,
      billingNotes: '10k Computer credits/mo, Model Council, max limits',
      sourceUrl: 'https://www.perplexity.ai/hub/pricing',
    }
  );

  // --- 9. Poe (Quora, Multi-Model Chat + API) ---
  labs.push(...DEFAULT_LAB_PLANS.filter((p) => p.lab === 'Poe'));

  // Attach verified includesApiKey metadata from defaults onto all direct-parsed plans
  const defaultByKey = new Map(
    DEFAULT_LAB_PLANS.map((p) => [`${p.lab}|${p.planName.trim().toLowerCase()}`, p])
  );
  const enrichedLabs = labs.map((p) => {
    const meta = defaultByKey.get(`${p.lab}|${p.planName.trim().toLowerCase()}`);
    if (!meta?.includesApiKey) return p;
    return {
      ...p,
      includesApiKey: true,
      apiAccessKind: meta.apiAccessKind,
      apiKeyNoteDe: meta.apiKeyNoteDe,
      apiKeyNoteEn: meta.apiKeyNoteEn,
    };
  });

  const allLabs: MonitoredLab[] = [
    'OpenAI',
    'Anthropic',
    'Google',
    'Meta',
    'SpaceXSI',
    'Moonshot',
    'Mistral',
    'Perplexity',
    'Poe',
  ];
  const unresolvedLabs = allLabs.filter((lab) => !directVerifiedLabs.has(lab));

  return { labs: enrichedLabs, directVerifiedLabs, unresolvedLabs };
}

function parseValidatedPlansFromGeminiJson(
  rawText: string,
  allowedLabs: Set<MonitoredLab>
): Map<MonitoredLab, LabPlanInfo[]> {
  const parsed = extractJsonObject(rawText);
  const rawLabs = Array.isArray(parsed.labs) ? parsed.labs : [];
  const plansByLab = new Map<MonitoredLab, LabPlanInfo[]>();

  for (const item of rawLabs) {
    const rec = item as Record<string, unknown>;
    const lab = normalizeLab(String(rec.lab || ''));
    if (!lab || !allowedLabs.has(lab)) continue;

    const planName = String(rec.planName || '').trim();
    if (!planName) continue;
    if (/\bmuse\s*code\b/i.test(planName)) continue; // Exclude CLI coding tool

    const tierRaw = String(rec.tierKey || 'standard').toLowerCase();
    const tierKey: LabPlanInfo['tierKey'] =
      tierRaw === 'pro' || tierRaw === 'ultra' || tierRaw === 'free' ? tierRaw : 'standard';

    let usMonthly = roundCurrencyString(String(rec.usMonthly || '').trim());
    let deMonthly = roundCurrencyString(String(rec.deMonthly || '').trim());
    if (!usMonthly && !deMonthly) continue;

    if (lab === 'Google' && /(?:google\s*)?ai\s*pro\b/i.test(planName)) {
      if (parseSingleNumber(usMonthly) === 20) usMonthly = '$17-20';
      if (parseSingleNumber(deMonthly) === 22) deMonthly = '14-22€';
    }
    if (lab === 'Google' && /(?:google\s*)?ai\s*plus\b/i.test(planName)) {
      const plusDeRange = parseRangeBounds(deMonthly);
      if (plusDeRange && plusDeRange.low === 5 && plusDeRange.high === 10) {
        deMonthly = '5€';
      }
    }

    const plan: LabPlanInfo = {
      lab,
      planName,
      tierKey,
      usMonthly,
      deMonthly,
      billingNotes: roundCurrencyTokensInText(String(rec.billingNotes || '').trim()),
      sourceUrl:
        typeof rec.sourceUrl === 'string' && rec.sourceUrl.startsWith('http')
          ? rec.sourceUrl
          : undefined,
    };

    const list = plansByLab.get(lab) || [];
    list.push(plan);
    plansByLab.set(lab, list);
  }

  return plansByLab;
}

function buildFallbackPrompt(params: {
  targetLabs: MonitoredLab[];
  fetchedPages: OfficialPageFetchResult[];
  currentPlans: LabPlanInfo[];
}): string {
  const { targetLabs, fetchedPages, currentPlans } = params;
  const todayIso = new Date().toISOString().slice(0, 10);
  const relevantExcerpts = fetchedPages
    .filter((p) => targetLabs.includes(p.lab))
    .map((p) => `--- ${p.lab} · ${p.title} (${p.url}) ---\n${p.text.slice(0, 3500)}`)
    .join('\n\n');

  const baselineSubset = currentPlans
    .filter((p) => targetLabs.includes(p.lab))
    .map((p) => ({
      lab: p.lab,
      planName: p.planName,
      tierKey: p.tierKey,
      usMonthly: p.usMonthly,
      deMonthly: p.deMonthly,
    }));

  return `Today's date is ${todayIso}.
Extract CURRENT consumer browser-chat subscription prices STRICTLY from the live fetched official page excerpts below (no web search available) for these AI labs: ${targetLabs.join(', ')}. If a regional currency (DE vs US) is not explicitly printed in the excerpt, keep the corresponding baseline value unless the other currency's price changed.
Audience: non-coder browser-chat users (exclude developer CLI tools like Muse Code and exclude Business/Enterprise seats).

Formatting rules:
- Whole integers only, round psychological -1 endings up (e.g. $19 -> $20, $99 -> $100, $199 -> $200, 219€ -> 220€).
- Annual-to-monthly ranges or multi-step capacity tiers as compact hyphenated ranges (e.g. "$7-8", "7-8€", "$15-20", "18-22€", "$17-20", "14-22€", "$100-500", "103-510€").
- NEVER convert GBP (£) or other third-country currencies into USD ($) or EUR (€) via exchange-rate guesses! If a fetched page renders GBP (£) due to server geolocation, keep the verified USD/EUR baseline unless explicit USD ($) or EUR (€) prices are printed on the page.
- For Google AI Plus in DE: keep base tier "5€" (4.99€/mo), do NOT inflate to 10€ for 2 TB storage add-ons.
- For Google AI Pro: keep annual-to-monthly range "$17-20" / "14-22€" unless monthly price changed.
- Keep "billingNotes" <= 50 chars.

Current reference plan names to verify/update:
${JSON.stringify(baselineSubset)}
${relevantExcerpts ? `\nLive fetched official page text:\n${relevantExcerpts}` : ''}

Return ONLY valid JSON (no markdown fences or commentary):
{
  "labs": [
    {
      "lab": "OpenAI",
      "planName": "ChatGPT Plus",
      "tierKey": "standard" | "pro" | "ultra" | "free",
      "usMonthly": "$20",
      "deMonthly": "23€",
      "billingNotes": "GPT-6.2 Sol, GPT-6.1 Terra",
      "sourceUrl": "https://..."
    }
  ]
}`;
}

/**
 * Non-blocking free-tier Gemini HTML parser for redesigned official pricing pages.
 * Policy: NEVER uses Google Search Grounding (no paid Search Grounding subscription).
 * Uses `gemini-3.1-flash-lite` -> `gemini-4-hydrogen` with JSON output strictly over
 * live fetched HTML text. Never throws or blocks on 503/429/missing key.
 */
async function fetchUnresolvedLabsViaGeminiFallback(
  unresolvedLabs: MonitoredLab[],
  fetchedPages: OfficialPageFetchResult[],
  currentPlans: LabPlanInfo[],
  _prevSearchCooldownUntil: string | null,
  prevHtmlLlmCooldownUntil: string | null
): Promise<GeminiFallbackResult> {
  const result: GeminiFallbackResult = {
    plansByLab: new Map(),
    searchVerifiedLabs: new Set(),
    htmlLlmVerifiedLabs: new Set(),
    sources: [],
    nextSearchCooldownUntil: null,
    nextHtmlLlmCooldownUntil: prevHtmlLlmCooldownUntil,
  };

  if (unresolvedLabs.length === 0) return result;
  const ai = getOptionalGeminiClient();
  if (!ai) return result;

  const summarizeGeminiFailure = (raw: string): string => {
    if (/timed out/i.test(raw)) return 'timeout';
    if (/503|UNAVAILABLE|high demand|overloaded/i.test(raw)) return '503 high demand';
    if (/429|RESOURCE_EXHAUSTED|quota/i.test(raw)) return '429 quota limit';
    if (/403|400|billing|permission/i.test(raw)) return 'unavailable on current tier';
    return 'request unsuccessful';
  };

  const remainingLabs = new Set<MonitoredLab>(unresolvedLabs);

  // Free-Tier HTML-LLM Fallback WITHOUT Search Grounding (parses live fetched HTML of redesigned pages)
  // Only run on labs where we actually fetched live official HTML text (never guess SPA prices from training data).
  const htmlFallbackLabs = Array.from(remainingLabs).filter((lab) =>
    fetchedPages.some((p) => p.lab === lab && p.text.length >= 200)
  );

  if (htmlFallbackLabs.length > 0 && !isCooldownActive(result.nextHtmlLlmCooldownUntil)) {
    const htmlPrompt = buildFallbackPrompt({
      targetLabs: htmlFallbackLabs,
      fetchedPages,
      currentPlans,
    });
    const htmlLabSet = new Set<MonitoredLab>(htmlFallbackLabs);

    const freeTierAttempts: Array<{
      model: string;
      thinkingLevel?: ThinkingLevel;
      timeoutMs: number;
      delayBeforeMs?: number;
    }> = [
      { model: 'gemini-3.1-flash-lite', timeoutMs: 15000 },
      {
        model: 'gemini-4-hydrogen',
        thinkingLevel: ThinkingLevel.LOW,
        timeoutMs: 18000,
        delayBeforeMs: 800,
      },
    ];

    let htmlSucceeded = false;
    let lastHtmlErr = '';
    const attemptSummaries: string[] = [];

    for (let idx = 0; idx < freeTierAttempts.length; idx++) {
      const attempt = freeTierAttempts[idx];
      if (idx > 0 && attempt.delayBeforeMs) {
        await new Promise((resolve) => setTimeout(resolve, attempt.delayBeforeMs));
      }

      let attemptTimer: ReturnType<typeof setTimeout> | undefined;
      const timeoutPromise = new Promise<never>((_, reject) => {
        attemptTimer = setTimeout(
          () =>
            reject(
              new Error(
                `${attempt.model} HTML fallback timed out (${Math.round(attempt.timeoutMs / 1000)}s).`
              )
            ),
          attempt.timeoutMs
        );
      });
      try {
        const response = await Promise.race([
          ai.models.generateContent({
            model: attempt.model,
            contents: htmlPrompt,
            config: {
              responseMimeType: 'application/json',
              ...(attempt.thinkingLevel
                ? { thinkingConfig: { thinkingLevel: attempt.thinkingLevel } }
                : {}),
            },
          }),
          timeoutPromise,
        ]);

        const rawText = response.text ?? '';
        if (!rawText.trim()) continue;

        const parsedMap = parseValidatedPlansFromGeminiJson(rawText, htmlLabSet);
        for (const [lab, plans] of parsedMap.entries()) {
          if (plans.length > 0) {
            result.plansByLab.set(lab, plans);
            result.htmlLlmVerifiedLabs.add(lab);
            remainingLabs.delete(lab);
          }
        }
        result.nextHtmlLlmCooldownUntil = null;
        htmlSucceeded = true;
        break;
      } catch (err) {
        lastHtmlErr = err instanceof Error ? err.message : String(err || '');
        attemptSummaries.push(`${attempt.model}: ${summarizeGeminiFailure(lastHtmlErr)}`);
      } finally {
        if (attemptTimer) clearTimeout(attemptTimer);
      }
    }

    if (!htmlSucceeded && lastHtmlErr) {
      const isQuota =
        lastHtmlErr.includes('429') ||
        lastHtmlErr.includes('RESOURCE_EXHAUSTED') ||
        lastHtmlErr.toLowerCase().includes('quota');
      console.info(
        `[PricingMonitor] HTML-LLM fallback deferred to cooldown (${attemptSummaries.join(', ')}).`
      );
      const cooldownMs = isQuota ? GEMINI_QUOTA_COOLDOWN_MS : GEMINI_OVERLOAD_COOLDOWN_MS;
      result.nextHtmlLlmCooldownUntil = new Date(Date.now() + cooldownMs).toISOString();
    }
  }

  return result;
}

function matchPaidModelToPlan(
  m: ModelPricingSnapshot,
  lab: MonitoredLab,
  labs: LabPlanInfo[]
): {
  planName: string;
  liveDe: string;
  liveUs: string;
  reason: string;
  sourceUrl?: string;
} {
  const nameLow = m.displayName.toLowerCase();
  const findPlan = (targetLab: MonitoredLab, regex: RegExp) =>
    labs.find((p) => p.lab === targetLab && regex.test(p.planName));

  if (lab === 'OpenAI') {
    if (/\bastra\b|\bpro\b/i.test(nameLow)) {
      const plan = findPlan('OpenAI', /\bpro\b/i);
      return {
        planName: plan?.planName || 'ChatGPT Pro',
        liveDe: plan?.deMonthly || '103-510€',
        liveUs: plan?.usMonthly || '$100-500',
        reason: 'ChatGPT Pro 100-500 (live geprüft)',
        sourceUrl: plan?.sourceUrl,
      };
    }
    const plan = findPlan('OpenAI', /\bplus\b/i);
    return {
      planName: plan?.planName || 'ChatGPT Plus',
      liveDe: plan?.deMonthly || '23€',
      liveUs: plan?.usMonthly || '$20',
      reason: 'ChatGPT Plus (live geprüft)',
      sourceUrl: plan?.sourceUrl,
    };
  }

  if (lab === 'Anthropic') {
    if (/\bfable\b/i.test(nameLow)) {
      const maxPlan = findPlan('Anthropic', /\bmax\b/i);
      const ultraPlan = findPlan('Anthropic', /\bultra\b/i);
      const maxDeNum = parseSingleNumber(maxPlan?.deMonthly);
      const ultraDeNum = parseSingleNumber(ultraPlan?.deMonthly);
      const maxUsNum = parseSingleNumber(maxPlan?.usMonthly);
      const ultraUsNum = parseSingleNumber(ultraPlan?.usMonthly);
      return {
        planName: 'Claude Max / Ultra',
        liveDe:
          maxDeNum && ultraDeNum && ultraDeNum > maxDeNum
            ? `${maxDeNum}-${ultraDeNum}€`
            : maxPlan?.deMonthly || '107-214€',
        liveUs:
          maxUsNum && ultraUsNum && ultraUsNum > maxUsNum
            ? `$${maxUsNum}-${ultraUsNum}`
            : maxPlan?.usMonthly || '$100-200',
        reason: 'Claude Max / Ultra (live geprüft, DE inkl. 19% MwSt.)',
        sourceUrl: maxPlan?.sourceUrl || ultraPlan?.sourceUrl,
      };
    }
    const plan = findPlan('Anthropic', /\bpro\b/i);
    return {
      planName: plan?.planName || 'Claude Pro',
      liveDe: plan?.deMonthly || '18-21€',
      liveUs: plan?.usMonthly || '$17-20',
      reason: 'Claude Pro (live geprüft, DE inkl. 19% MwSt.)',
      sourceUrl: plan?.sourceUrl,
    };
  }

  if (lab === 'Google') {
    if (/\bcarbon\b|\bultra\b/i.test(nameLow)) {
      const plan = findPlan('Google', /\bultra\b/i);
      return {
        planName: plan?.planName || 'Google AI Ultra',
        liveDe: plan?.deMonthly || '100-220€',
        liveUs: plan?.usMonthly || '$100-200',
        reason: 'Google AI Ultra (live DE/US geprüft)',
        sourceUrl: plan?.sourceUrl,
      };
    }
    const plan = findPlan('Google', /\bpro\b/i);
    return {
      planName: plan?.planName || 'Google AI Pro',
      liveDe: plan?.deMonthly || '14-22€',
      liveUs: plan?.usMonthly || '$17-20',
      reason: 'Google AI Pro (live DE/US geprüft)',
      sourceUrl: plan?.sourceUrl,
    };
  }

  if (lab === 'Meta') {
    if (/\bwonder\s+full\b/i.test(nameLow)) {
      const currentDe = (m.priceDeMonthly || '').trim();
      const currentUs = (m.priceUsMonthly || '').trim();
      return {
        planName: 'Muse Code Power (CLI only)',
        liveDe: hasCustomPricingComment(currentDe) ? currentDe : '50€',
        liveUs: hasCustomPricingComment(currentUs) ? currentUs : '$50',
        reason: 'CLI-only $50 / 50€ (kein Browser-Chat)',
        sourceUrl: 'https://dev.meta.ai/models/muse-wonder',
      };
    }
    const plan = findPlan('Meta', /muse\s+power/i);
    return {
      planName: plan?.planName || 'Muse Power',
      liveDe: plan?.deMonthly || '17-21€',
      liveUs: plan?.usMonthly || '$20',
      reason: 'Muse Power (DE/EU seit 07.12.2026 verfügbar)',
      sourceUrl: plan?.sourceUrl,
    };
  }

  if (lab === 'SpaceXSI') {
    const plan =
      /\bultra\b/i.test(nameLow)
        ? findPlan('SpaceXSI', /\bultra\b/i)
        : /\bsuper\b/i.test(nameLow)
        ? findPlan('SpaceXSI', /\bsuper\b/i)
        : findPlan('SpaceXSI', /\bpremium\b/i);
    return {
      planName: plan?.planName || 'Grok Premium',
      liveDe: plan?.deMonthly || '25-30€',
      liveUs: plan?.usMonthly || '$25-30',
      reason: `${plan?.planName || 'Grok Premium'} (grok.com/plans)`,
      sourceUrl: plan?.sourceUrl,
    };
  }

  if (lab === 'Mistral') {
    const plan = findPlan('Mistral', /\bpro\b/i);
    return {
      planName: plan?.planName || 'Mistral Pro',
      liveDe: plan?.deMonthly || '15€',
      liveUs: plan?.usMonthly || '$15',
      reason: `${plan?.planName || 'Mistral Pro'} (mistral.ai/pricing)`,
      sourceUrl: plan?.sourceUrl,
    };
  }

  if (lab === 'Perplexity') {
    const plan = /\bmax\b/i.test(nameLow)
      ? findPlan('Perplexity', /\bmax\b/i)
      : findPlan('Perplexity', /\bpro\b/i);
    return {
      planName: plan?.planName || 'Perplexity Pro',
      liveDe: plan?.deMonthly || '17-20€',
      liveUs: plan?.usMonthly || '$17-20',
      reason: `${plan?.planName || 'Perplexity Pro'} (perplexity.ai/hub/pricing)`,
      sourceUrl: plan?.sourceUrl,
    };
  }

  if (lab === 'Poe') {
    const plan = findPlan('Poe', /\bpremium\b/i);
    return {
      planName: plan?.planName || 'Poe Premium',
      liveDe: plan?.deMonthly || '20€',
      liveUs: plan?.usMonthly || '$20',
      reason: `${plan?.planName || 'Poe Premium'} (poe.com/subscriptions)`,
      sourceUrl: plan?.sourceUrl,
    };
  }

  // Moonshot (Kimi)
  const plan =
    /\bultra\b/i.test(nameLow)
      ? findPlan('Moonshot', /\bultra\b/i)
      : /\bmax\b/i.test(nameLow)
      ? findPlan('Moonshot', /\bmax\b/i)
      : findPlan('Moonshot', /\bplus\b/i);
  return {
    planName: plan?.planName || 'Kimi Plus',
    liveDe: plan?.deMonthly || '18-22€',
    liveUs: plan?.usMonthly || '$15-20',
    reason: `${plan?.planName || 'Kimi Plus'} (kimi.com/membership/pricing)`,
    sourceUrl: plan?.sourceUrl,
  };
}

type PricingLineKind = 'paid' | 'starter';

interface ModelPricingLine {
  lineKey: string;
  kind: PricingLineKind;
}

/**
 * Classifies a monitored-lab model into its consumer subscription family line so we can
 * detect when a newer release replaces an older model in the same subscription tier
 * (e.g. Gemini 4 Neon replacing Gemini 4 Argon, GPT-6.2 Sol replacing GPT-6.1 Sol,
 * Muse Spark 1.3 replacing Muse Spark 1.2, Claude Fable 5.2 replacing Fable 5.1).
 * Note: Muse Wonder and Muse Spark are distinct parallel model lines (Wonder does NOT
 * supersede Spark 1.3; Spark 1.3 remains active until Spark 1.4+ releases).
 * Returns null for free/open-weight lines that do not carry a consumer subscription price.
 */
function classifyModelPricingLine(
  m: ModelPricingSnapshot,
  lab: MonitoredLab
): ModelPricingLine | null {
  const nameLow = (m.displayName || '').toLowerCase();

  if (lab === 'OpenAI') {
    if (/\bgpt[-\s]?oss\b|\bmini\b|\bnano\b|\bspark\b/i.test(nameLow)) return null;
    if (/\bastra\b|\bpro\b/i.test(nameLow)) return { lineKey: 'OpenAI:Pro', kind: 'paid' };
    if (/\bsol\b/i.test(nameLow)) return { lineKey: 'OpenAI:Sol', kind: 'paid' };
    if (/\bterra\b/i.test(nameLow)) return { lineKey: 'OpenAI:Terra', kind: 'paid' };
    if (/\bluna\b/i.test(nameLow)) return { lineKey: 'OpenAI:Luna', kind: 'starter' };
    return null;
  }

  if (lab === 'Anthropic') {
    if (/\bhaiku\b/i.test(nameLow)) return null;
    if (/\bfable\b/i.test(nameLow)) return { lineKey: 'Anthropic:Fable', kind: 'paid' };
    if (/\bopus\b/i.test(nameLow)) return { lineKey: 'Anthropic:Opus', kind: 'paid' };
    if (/\bsonnet\b/i.test(nameLow)) return { lineKey: 'Anthropic:Sonnet', kind: 'starter' };
    return null;
  }

  if (lab === 'Google') {
    if (/\bgemma\b|\bflash[-\s]?lite\b/i.test(nameLow)) return null;
    if (/\bcarbon\b|\bultra\b/i.test(nameLow)) return { lineKey: 'Google:Ultra', kind: 'paid' };
    if (/\bneon\b|\bargon\b|\bkrypton\b|\bxenon\b|\bpro\b/i.test(nameLow)) {
      return { lineKey: 'Google:Pro', kind: 'paid' };
    }
    if (/\bhydrogen\b|\bhelium\b/i.test(nameLow)) {
      return { lineKey: 'Google:Hydrogen', kind: 'starter' };
    }
    return null;
  }

  if (lab === 'Meta') {
    if (/\bllama\b|\bember\b|\bopen\b/i.test(nameLow)) return null;
    if (/\bwonder\s+full\b/i.test(nameLow)) {
      return { lineKey: 'Meta:MuseCodePower', kind: 'paid' };
    }
    if (/\bmuse\s+wonder\b/i.test(nameLow)) {
      return { lineKey: 'Meta:MuseWonder', kind: 'paid' };
    }
    if (/\bmuse\s+spark\b/i.test(nameLow)) {
      return { lineKey: 'Meta:MuseSpark', kind: 'paid' };
    }
    return null;
  }

  if (lab === 'SpaceXSI') {
    if (/\bmini\b|\bfast\b|\bopen\b/i.test(nameLow)) return null;
    if (/\bgrok\b.*\bultra\b/i.test(nameLow)) return { lineKey: 'SpaceXSI:Ultra', kind: 'paid' };
    if (/\bgrok\b.*\bsuper\b/i.test(nameLow)) return { lineKey: 'SpaceXSI:Super', kind: 'paid' };
    if (/\bgrok\s*[456](\.\d+)?\b/i.test(nameLow)) {
      return { lineKey: 'SpaceXSI:GrokStarter', kind: 'starter' };
    }
    return null;
  }

  // Moonshot (Kimi)
  if (/\bkimi\b.*\bultra\b/i.test(nameLow)) return { lineKey: 'Moonshot:Ultra', kind: 'paid' };
  if (/\bkimi\b.*\bmax\b/i.test(nameLow)) return { lineKey: 'Moonshot:Max', kind: 'paid' };
  if (/\bkimi\s*k[345](\.\d+)?\b/i.test(nameLow)) {
    return { lineKey: 'Moonshot:KimiStarter', kind: 'starter' };
  }
  return null;
}

function compareSuccessionPriority(a: ModelPricingSnapshot, b: ModelPricingSnapshot): number {
  // 1. Concrete ISO releaseDate descending (newest model wins)
  const dateA = /^\d{4}-\d{2}-\d{2}$/.test(a.releaseDate || '') ? (a.releaseDate as string) : '';
  const dateB = /^\d{4}-\d{2}-\d{2}$/.test(b.releaseDate || '') ? (b.releaseDate as string) : '';
  if (dateA !== dateB) return dateB.localeCompare(dateA);

  // 2. Currently available beats superseded/historical
  if (a.isAvailable !== b.isAvailable) return a.isAvailable ? -1 : 1;

  // 3. Higher reasoning variant beats lower variant on same release date (e.g. "(max)" over "(med)")
  const isReducedA = /\((?:med|medium|low|fast|lite)\)/i.test(a.displayName);
  const isReducedB = /\((?:med|medium|low|fast|lite)\)/i.test(b.displayName);
  if (isReducedA !== isReducedB) return isReducedA ? 1 : -1;

  // 4. Lower sheetRowNumber wins (newest rows sit near the top of History)
  return a.sheetRowNumber - b.sheetRowNumber;
}

export async function runPricingCheck(options?: {
  models?: ModelPricingSnapshot[];
  trigger?: 'manual' | 'daily_auto';
}): Promise<PricingCheckReport> {
  if (inFlightCheck) {
    return inFlightCheck;
  }

  const trigger = options?.trigger ?? 'manual';

  const task = (async (): Promise<PricingCheckReport> => {
    try {
      const rawModels = Array.isArray(options?.models) ? options.models : [];
      if (rawModels.length === 0) {
        throw new Error(
          'Google Sheets connection required: live Sheet models are missing. Sign in with Google Sheets first.'
        );
      }

      const todayIso = new Date().toISOString().slice(0, 10);
      const isFutureSnapshot = (m: ModelPricingSnapshot): boolean => {
        if (m.isFuture) return true;
        if ((m.displayName || '').includes('🔮')) return true;
        const rel = (m.releaseDate || '').trim();
        return /^\d{4}-\d{2}-\d{2}$/.test(rel) && rel > todayIso;
      };

      const candidateModels = rawModels
        .filter((m) => m.sheetRowNumber >= 2 && normalizeLab(m.companyName) !== null)
        .filter((m) => !isFutureSnapshot(m))
        .filter((m) => !/\bgpt[-\s]?4[-\s]?turbo\b/i.test(m.displayName));

      // Group models by (lab, subscription family line) to identify active winners & superseded predecessors
      const lineBuckets = new Map<
        string,
        { kind: PricingLineKind; models: ModelPricingSnapshot[] }
      >();
      const modelLineMap = new Map<string, ModelPricingLine>();

      for (const m of candidateModels) {
        const lab = normalizeLab(m.companyName) as MonitoredLab;
        const line = classifyModelPricingLine(m, lab);
        if (!line) continue;
        modelLineMap.set(m.id, line);
        const bucket = lineBuckets.get(line.lineKey);
        if (bucket) {
          bucket.models.push(m);
        } else {
          lineBuckets.set(line.lineKey, { kind: line.kind, models: [m] });
        }
      }

      const winnerByLine = new Map<string, ModelPricingSnapshot>();
      const supersededByMap = new Map<string, ModelPricingSnapshot>();
      const replacesPricedPredecessorMap = new Map<string, ModelPricingSnapshot>();

      for (const [lineKey, bucket] of lineBuckets.entries()) {
        if (bucket.models.length === 0) continue;
        const sorted = [...bucket.models].sort(compareSuccessionPriority);
        const winner = sorted[0];
        winnerByLine.set(lineKey, winner);

        for (let i = 1; i < sorted.length; i++) {
          const older = sorted[i];
          supersededByMap.set(older.id, winner);
          const olderHasPrice = Boolean(
            (older.priceDeMonthly || '').trim() || (older.priceUsMonthly || '').trim()
          );
          if (olderHasPrice && !replacesPricedPredecessorMap.has(winner.id)) {
            replacesPricedPredecessorMap.set(winner.id, older);
          }
        }
      }

      // Include:
      // 1. Any active winner of a known paid/starter subscription line (even if Col T/U is still empty -> price transfer!)
      // 2. Any superseded older model that STILL carries a price in Col T/U (-> clear old price!)
      // 3. Any other available model that already carries a price in Col T/U (so its live price stays checked)
      const monitoredModels = candidateModels.filter((m) => {
        const hasSheetPrice = Boolean(
          (m.priceDeMonthly || '').trim() || (m.priceUsMonthly || '').trim()
        );
        const line = modelLineMap.get(m.id);
        if (line) {
          const winner = winnerByLine.get(line.lineKey);
          if (winner?.id === m.id) {
            return m.isAvailable || hasSheetPrice;
          }
          // Older superseded model: only include if it still has a lingering price cell to clear
          return hasSheetPrice;
        }
        return m.isAvailable && (m.isPaid || hasSheetPrice);
      });

      const cacheBefore = await readCache();

      // Stage 1: Direct HTTP scrape & deterministic extraction + live Top-12 API token pricing (instant, free, zero LLM)
      const [directFetchedPages, liveTokenPricing] = await Promise.all([
        fetchOfficialPricingPages(),
        fetchLiveApiTokenPricesFromOpenRouter(7500).catch(() => null),
      ]);
      const {
        labs: directLabs,
        directVerifiedLabs,
        unresolvedLabs,
      } = buildLiveLabPlansFromPages(directFetchedPages);

      // Stage 2: Optional non-blocking Gemini fallback ONLY for unresolved labs
      // - Tier 2a: Google Search Grounding (SPAs like xAI/Moonshot + redesigned pages)
      // - Tier 2b: Free-Tier Gemini WITHOUT Search Grounding (parses live fetched HTML if a pricing page was redesigned)
      let finalLabs = directLabs;
      let searchVerifiedLabs = new Set<MonitoredLab>();
      let htmlLlmVerifiedLabs = new Set<MonitoredLab>();
      let fallbackSources: Array<{ title: string; uri: string }> = [];
      let nextSearchCooldownUntil = cacheBefore.searchGroundingCooldownUntil ?? null;
      let nextHtmlLlmCooldownUntil = cacheBefore.htmlLlmCooldownUntil ?? null;

      if (unresolvedLabs.length > 0) {
        const fb = await fetchUnresolvedLabsViaGeminiFallback(
          unresolvedLabs,
          directFetchedPages,
          directLabs,
          nextSearchCooldownUntil,
          nextHtmlLlmCooldownUntil
        );
        fallbackSources = fb.sources;
        nextSearchCooldownUntil = fb.nextSearchCooldownUntil;
        nextHtmlLlmCooldownUntil = fb.nextHtmlLlmCooldownUntil;
        searchVerifiedLabs = fb.searchVerifiedLabs;
        htmlLlmVerifiedLabs = fb.htmlLlmVerifiedLabs;

        if (fb.plansByLab.size > 0) {
          const rebuilt: LabPlanInfo[] = [];
          const allOrder: MonitoredLab[] = [
            'OpenAI',
            'Anthropic',
            'Google',
            'Meta',
            'SpaceXSI',
            'Moonshot',
            'Mistral',
            'Perplexity',
            'Poe',
          ];
          for (const lab of allOrder) {
            const llmPlans = fb.plansByLab.get(lab);
            if (llmPlans && llmPlans.length > 0) {
              rebuilt.push(...llmPlans);
            } else {
              rebuilt.push(...directLabs.filter((p) => p.lab === lab));
            }
          }
          finalLabs = rebuilt;
        }
      }

      // Stage 3: Deterministic model-to-plan & succession-transfer diff calculation
      const diffs: PricingDiffItem[] = monitoredModels.map((m) => {
        const lab = normalizeLab(m.companyName) as MonitoredLab;
        const currentDe = roundCurrencyString((m.priceDeMonthly || '').trim());
        const currentUs = roundCurrencyString((m.priceUsMonthly || '').trim());
        const line = modelLineMap.get(m.id);
        const successor = supersededByMap.get(m.id);

        // Case A: Superseded older model that still carries a price in Col T/U -> clear price ("")
        if (successor) {
          return {
            modelId: m.id,
            displayName: m.displayName,
            lab,
            sheetRowNumber: m.sheetRowNumber,
            isAvailable: m.isAvailable,
            matchedPlanName: 'Abgelöst',
            currentDe,
            liveDe: '',
            deStatus: currentDe ? 'changed' : 'unchanged',
            currentUs,
            liveUs: '',
            usStatus: currentUs ? 'changed' : 'unchanged',
            reason: `Abgelöst durch ${successor.displayName} → Preis entfernen`,
            supersededBy: successor.displayName,
          };
        }

        // Case B: Active model (latest in its subscription line or standalone priced model)
        const starterRange =
          line?.kind === 'starter'
            ? computeStarterPlanRange(m.companyName, m.displayName, false, finalLabs)
            : computeStarterPlanRange(m.companyName, m.displayName, m.isPaid, finalLabs);

        let matchedPlanName = '';
        let liveDe = currentDe;
        let liveUs = currentUs;
        let reason = '';
        let sourceUrl: string | undefined;

        if (starterRange) {
          matchedPlanName = starterRange.planName;
          liveDe = starterRange.deRange || currentDe;
          liveUs = starterRange.usRange || currentUs;
          reason = `Gratis + ${starterRange.planName} (${starterRange.deRange} / ${starterRange.usRange})`;
          sourceUrl = starterRange.sourceUrl;
        } else {
          const matched = matchPaidModelToPlan(m, lab, finalLabs);
          matchedPlanName = matched.planName;
          liveDe = roundCurrencyString(matched.liveDe);
          liveUs = roundCurrencyString(matched.liveUs);
          reason = matched.reason;
          sourceUrl = matched.sourceUrl;
        }

        const replacedPredecessor = replacesPricedPredecessorMap.get(m.id);
        const missingAnyPrice = !currentDe || !currentUs;
        if (replacedPredecessor && missingAnyPrice) {
          reason = `Nachfolger von ${replacedPredecessor.displayName} → Preis übernehmen (${matchedPlanName})`;
        }

        const expectPrice = Boolean(line) || m.isPaid || Boolean(starterRange);
        const deStatus = determineCellStatus(currentDe, liveDe, expectPrice);
        const usStatus = determineCellStatus(currentUs, liveUs, expectPrice);

        return {
          modelId: m.id,
          displayName: m.displayName,
          lab,
          sheetRowNumber: m.sheetRowNumber,
          isAvailable: m.isAvailable,
          matchedPlanName,
          currentDe,
          liveDe,
          deStatus,
          currentUs,
          liveUs,
          usStatus,
          reason: roundCurrencyTokensInText(reason),
          sourceUrl,
          ...(replacedPredecessor && missingAnyPrice
            ? { replacesModel: replacedPredecessor.displayName }
            : {}),
        };
      });

      const changedCount = diffs.filter(
        (d) => d.deStatus === 'changed' || d.usStatus === 'changed'
      ).length;
      const missingCount = diffs.filter(
        (d) =>
          (d.deStatus === 'missing' || d.usStatus === 'missing') &&
          d.deStatus !== 'changed' &&
          d.usStatus !== 'changed'
      ).length;
      const unchangedCount = diffs.length - changedCount - missingCount;

      const seenSourceUris = new Set<string>();
      const combinedSources: Array<{ title: string; uri: string }> = [];
      for (const page of directFetchedPages) {
        if (page.url && !seenSourceUris.has(page.url)) {
          seenSourceUris.add(page.url);
          combinedSources.push({ title: `${page.lab}: ${page.title}`, uri: page.url });
        }
      }
      for (const s of fallbackSources) {
        if (s.uri && !seenSourceUris.has(s.uri)) {
          seenSourceUris.add(s.uri);
          combinedSources.push(s);
        }
      }
      if (liveTokenPricing && !seenSourceUris.has('https://openrouter.ai/models')) {
        seenSourceUris.add('https://openrouter.ai/models');
        combinedSources.push({
          title: 'OpenRouter: Live API Token Pricing Catalog',
          uri: 'https://openrouter.ai/models',
        });
      }

      const directCount = directVerifiedLabs.size;
      const searchCount = searchVerifiedLabs.size;
      const htmlLlmCount = htmlLlmVerifiedLabs.size;
      const extraPartsDe: string[] = [];
      const extraPartsEn: string[] = [];
      if (searchCount > 0) {
        extraPartsDe.push(`${searchCount} per Search`);
        extraPartsEn.push(`${searchCount} via Search`);
      }
      if (htmlLlmCount > 0) {
        extraPartsDe.push(`${htmlLlmCount} per HTML-LLM`);
        extraPartsEn.push(`${htmlLlmCount} via HTML-LLM`);
      }
      const sourceNoteDe =
        extraPartsDe.length > 0
          ? `${directCount} direkt + ${extraPartsDe.join(' + ')} geprüft`
          : `${directCount} direkt geprüft`;
      const sourceNoteEn =
        extraPartsEn.length > 0
          ? `${directCount} direct + ${extraPartsEn.join(' + ')}`
          : `${directCount} verified direct`;

      const summaryDe =
        changedCount > 0 && missingCount > 0
          ? `${changedCount} Änderung(en), ${missingCount} fehlend (${sourceNoteDe}).`
          : missingCount > 0
          ? `${missingCount} fehlende(r) Tarif(e) (z. B. 0-5€) für Spalte T/U gefunden (${sourceNoteDe}).`
          : changedCount > 0
          ? `${changedCount} Preisänderung(en) erkannt (${sourceNoteDe}).`
          : `Alle Preise aktuell (${sourceNoteDe}).`;

      const summaryEn =
        changedCount > 0 && missingCount > 0
          ? `${changedCount} change(s), ${missingCount} missing (${sourceNoteEn}).`
          : missingCount > 0
          ? `Found ${missingCount} missing plan(s) (e.g. $0-5) for Columns T/U (${sourceNoteEn}).`
          : changedCount > 0
          ? `Detected ${changedCount} pricing change(s) (${sourceNoteEn}).`
          : `All prices up to date (${sourceNoteEn}).`;

      const now = new Date();
      const rawApiTokenPrices =
        liveTokenPricing?.items && liveTokenPricing.items.length > 0
          ? liveTokenPricing.items
          : cacheBefore.report?.apiTokenPrices && cacheBefore.report.apiTokenPrices.length > 0
          ? cacheBefore.report.apiTokenPrices
          : DEFAULT_API_TOKEN_PRICES;
      let cachedAaModels: import('../src/types/aaMonitor.ts').AaLeaderboardModel[] | undefined;
      try {
        const aaStatus = await getAaMonitorStatus();
        cachedAaModels = aaStatus.report?.models;
      } catch {
        // Non-fatal: fallback snapshot empirical task costs will be used
      }
      const apiTokenPrices = enrichApiPricesWithEmpiricalTaskCost(
        rawApiTokenPrices,
        cachedAaModels,
        DEFAULT_API_TOKEN_PRICES
      );
      const apiTokenPricesCheckedAt =
        liveTokenPricing?.checkedAt ||
        cacheBefore.report?.apiTokenPricesCheckedAt ||
        DEFAULT_API_TOKEN_SNAPSHOT_DATE;

      const report: PricingCheckReport = {
        checkedAt: now.toISOString(),
        nextCheckDueAt: new Date(now.getTime() + CHECK_INTERVAL_MS).toISOString(),
        trigger,
        labs: finalLabs,
        diffs,
        changedCount,
        missingCount,
        unchangedCount,
        summaryDe,
        summaryEn,
        sources: combinedSources,
        apiTokenPrices,
        apiTokenPricesCheckedAt,
      };

      await writeCache({
        report,
        lastError: null,
        cooldownUntil: null,
        searchGroundingCooldownUntil: nextSearchCooldownUntil,
        htmlLlmCooldownUntil: nextHtmlLlmCooldownUntil,
      });
      return report;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : String(err || 'Unknown error checking live pricing.');
      const existing = await readCache();
      await writeCache({
        report: existing.report,
        lastError: message,
        cooldownUntil: null,
        searchGroundingCooldownUntil: existing.searchGroundingCooldownUntil ?? null,
        htmlLlmCooldownUntil: existing.htmlLlmCooldownUntil ?? null,
      });
      throw new Error(message);
    } finally {
      inFlightCheck = null;
    }
  })();

  inFlightCheck = task;
  return task;
}
