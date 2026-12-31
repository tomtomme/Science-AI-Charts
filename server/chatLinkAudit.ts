import type {
  ChatLinkAuditConfidence,
  ChatLinkAuditInputRow,
  ChatLinkAuditItem,
  ChatLinkAuditResponse,
  ChatLinkAuditVerdict,
} from '../src/types/chatLinkAudit.ts';
import {
  isNonFreeChatLinkOrText,
  isPaidApiConsoleChatLink,
} from '../src/utils/priceFormat.ts';
import {
  areAllGeminiModelsCoolingDown,
  createInteractionWithThinkingFallback,
  extractJsonObject,
  getOptionalGeminiClient,
  isGeminiModelCoolingDown,
  RESEARCH_GEMINI_MODELS,
  RESEARCH_THINKING_TIMEOUTS_MS,
  sanitizeHttpUrl,
} from './utils/geminiPolicy.ts';
import { createDiskMapCache } from './utils/diskMapCache.ts';
import {
  buildSameCreatorBatches,
  DEFAULT_RESEARCH_BATCH_SIZE,
  getRawModelsDevJson,
  getRawOpenRouterJson,
} from './utils/modelEvidence.ts';

/**
 * Free-tier Gemini research models for Stage 2 ambiguous-row research via `ai.interactions.create`.
 * Strictly NO Google Search Grounding and NO flash-lite fallback (project policy).
 */
const AUDIT_GEMINI_MODELS = RESEARCH_GEMINI_MODELS;
const GEMINI_BATCH_SIZE = DEFAULT_RESEARCH_BATCH_SIZE;
const CHAT_LINK_AUDIT_DEADLINE_MS = 56_000;
const CHAT_LINK_THINKING_TIMEOUTS_MS = {
  ...RESEARCH_THINKING_TIMEOUTS_MS,
  low: 26_000,
  minimal: 16_000,
} as const;
const MIN_REMAINING_FOR_BATCH_MS = 8_000;
const CHAT_LINK_AI_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

const chatLinkAiCache = createDiskMapCache<RuleMatch>({
  filename: 'science-iq-chat-link-ai-cache-v1.json',
  ttlMs: CHAT_LINK_AI_CACHE_TTL_MS,
  maxEntries: 2000,
});

function buildChatLinkAiCacheKey(r: ChatLinkAuditInputRow): string {
  return [
    (r.companyName || '').toLowerCase().trim(),
    (r.displayName || '').toLowerCase().trim(),
    (r.releaseDate || '').trim(),
    (r.currentChatLink || '').toLowerCase().trim(),
  ].join('|');
}

interface RuleMatch {
  verdict: ChatLinkAuditVerdict;
  proposedChatUrl?: string;
  confidence: ChatLinkAuditConfidence;
  reasonDe: string;
  reasonEn: string;
}

interface OpenRouterCatalogEntry {
  id: string;
  name: string;
  description: string;
  promptPrice?: string;
}

interface ModelsDevContextEntry {
  provider: string;
  id: string;
  name: string;
  openWeights?: boolean;
  inputCost?: number;
  outputCost?: number;
}

let cachedOpenRouterCatalog: { fetchedAt: number; entries: OpenRouterCatalogEntry[] } | null = null;
let cachedModelsDevCatalog: { fetchedAt: number; byNorm: Map<string, ModelsDevContextEntry> } | null = null;
const OPENROUTER_CACHE_TTL_MS = 10 * 60_000;
const MODELS_DEV_CACHE_TTL_MS = 60 * 60_000;

async function fetchModelsDevCatalog(): Promise<Map<string, ModelsDevContextEntry>> {
  if (
    cachedModelsDevCatalog &&
    Date.now() - cachedModelsDevCatalog.fetchedAt < MODELS_DEV_CACHE_TTL_MS
  ) {
    return cachedModelsDevCatalog.byNorm;
  }
  const byNorm = new Map<string, ModelsDevContextEntry>();
  const json = await getRawModelsDevJson<
    Record<
      string,
      {
        models?: Record<
          string,
          {
            id?: string;
            name?: string;
            open_weights?: boolean;
            cost?: { input?: number; output?: number };
          }
        >;
      }
    >
  >(MODELS_DEV_CACHE_TTL_MS, 10_000);
  if (!json || typeof json !== 'object') return cachedModelsDevCatalog?.byNorm ?? byNorm;
  for (const [provider, provObj] of Object.entries(json)) {
    if (!provObj?.models || typeof provObj.models !== 'object') continue;
    for (const [modelKey, model] of Object.entries(provObj.models)) {
      const name = String(model?.name || model?.id || modelKey).trim();
      const norm = name.toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (norm.length < 3 || byNorm.has(norm)) continue;
      byNorm.set(norm, {
        provider,
        id: String(model?.id || modelKey),
        name,
        openWeights: typeof model?.open_weights === 'boolean' ? model.open_weights : undefined,
        inputCost: typeof model?.cost?.input === 'number' ? model.cost.input : undefined,
        outputCost: typeof model?.cost?.output === 'number' ? model.cost.output : undefined,
      });
    }
  }
  cachedModelsDevCatalog = { fetchedAt: Date.now(), byNorm };
  return byNorm;
}

function findModelsDevContext(
  row: ChatLinkAuditInputRow,
  byNorm: Map<string, ModelsDevContextEntry>
): string {
  if (byNorm.size === 0) return '';
  const normName = row.displayName.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (normName.length < 3) return '';
  const exact = byNorm.get(normName);
  if (exact) {
    const ow = exact.openWeights === true ? 'open_weights' : exact.openWeights === false ? 'closed_weights' : '';
    const cost =
      typeof exact.inputCost === 'number' ? `in=${exact.inputCost}/out=${exact.outputCost ?? '?'}` : '';
    return `models.dev (${exact.provider}/${exact.id}${ow ? `, ${ow}` : ''}${cost ? `, ${cost}` : ''})`;
  }
  return '';
}

async function fetchOpenRouterCatalog(): Promise<OpenRouterCatalogEntry[]> {
  if (
    cachedOpenRouterCatalog &&
    Date.now() - cachedOpenRouterCatalog.fetchedAt < OPENROUTER_CACHE_TTL_MS
  ) {
    return cachedOpenRouterCatalog.entries;
  }

  const json = await getRawOpenRouterJson<{ data?: Array<Record<string, unknown>> }>(
    OPENROUTER_CACHE_TTL_MS,
    10_000
  );
  if (!json || !Array.isArray(json.data)) return cachedOpenRouterCatalog?.entries ?? [];
  const entries: OpenRouterCatalogEntry[] = json.data
    .map((item) => ({
      id: String(item.id || '').trim(),
      name: String(item.name || '').trim(),
      description: String(item.description || '')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 320),
      promptPrice:
        item.pricing && typeof item.pricing === 'object'
          ? String((item.pricing as Record<string, unknown>).prompt || '')
          : undefined,
    }))
    .filter((e) => Boolean(e.id));

  cachedOpenRouterCatalog = { fetchedAt: Date.now(), entries };
  return entries;
}

function extractOpenRouterSlug(urlStr: string): string {
  try {
    const parsed = new URL(urlStr);
    if (parsed.hostname.replace(/^www\./i, '').toLowerCase() !== 'openrouter.ai') return '';
    const modelsParam = parsed.searchParams.get('models');
    if (modelsParam) return modelsParam.split(',')[0].trim().toLowerCase();
    const pathMatch = parsed.pathname.match(/^\/([a-z0-9._-]+\/[a-z0-9._:-]+)/i);
    return pathMatch ? pathMatch[1].toLowerCase() : '';
  } catch {
    return '';
  }
}

function findOpenRouterContext(
  row: ChatLinkAuditInputRow,
  catalog: OpenRouterCatalogEntry[]
): string {
  if (catalog.length === 0) return '';
  const slug = extractOpenRouterSlug(row.currentChatLink);
  if (slug) {
    const exact = catalog.find((e) => e.id.toLowerCase() === slug);
    if (exact && exact.description) {
      return `OpenRouter (${exact.id}): ${exact.description}`;
    }
  }
  const normName = row.displayName.toLowerCase().replace(/[^a-z0-9]+/g, '');
  if (normName.length >= 4) {
    const fuzzy = catalog.find((e) => {
      const nId = e.id.toLowerCase().replace(/[^a-z0-9]+/g, '');
      const nName = e.name.toLowerCase().replace(/[^a-z0-9]+/g, '');
      return nId.includes(normName) || nName.includes(normName);
    });
    if (fuzzy && fuzzy.description) {
      return `OpenRouter (${fuzzy.id}): ${fuzzy.description}`;
    }
  }
  return '';
}

function isValidFreeConsumerChatUrl(urlStr: string): boolean {
  const clean = sanitizeHttpUrl(urlStr, '');
  if (!clean) return false;
  if (isPaidApiConsoleChatLink(clean, clean)) return false;
  if (isNonFreeChatLinkOrText(clean, clean)) return false;
  return true;
}

/**
 * Stage 1: Deterministic verified rules for well-established historical free-tier vs. paid-only models.
 * Returns null for genuinely ambiguous / newer models so Stage 2 Gemini can evaluate them carefully.
 */
function evaluateDeterministicRule(row: ChatLinkAuditInputRow): RuleMatch | null {
  const lab = (row.companyName || '').trim().toLowerCase();
  const name = (row.displayName || '').trim();
  const nameLow = name.toLowerCase();
  const date = (row.releaseDate || '').trim();

  // 1. DeepSeek — all DeepSeek chat / R1 / V2 / V3 / V4 models had free web chat on chat.deepseek.com
  if (lab.includes('deepseek') || /\bdeepseek\b/i.test(nameLow)) {
    return {
      verdict: 'switch_to_free_chat',
      proposedChatUrl: 'https://chat.deepseek.com',
      confidence: 'high',
      reasonDe: 'DeepSeek bietet alle Chat- & Reasoning-Modelle (V2–V4, R1) dauerhaft im kostenlosen Web-Chat auf chat.deepseek.com an.',
      reasonEn: 'DeepSeek offered all V2–V4 and R1 chat/reasoning models for free on chat.deepseek.com.',
    };
  }

  // 2. Z AI / Zhipu (GLM series) — GLM 4.5–5.x all offered free tier on chat.z.ai
  if (
    lab === 'z ai' ||
    lab.includes('z.ai') ||
    lab.includes('zhipu') ||
    /\bglm[\s\-0-9]/i.test(nameLow)
  ) {
    return {
      verdict: 'switch_to_free_chat',
      proposedChatUrl: 'https://chat.z.ai',
      confidence: 'high',
      reasonDe: 'Z.ai (Zhipu) stellt die GLM-4.5- bis GLM-5.x-Modelle im kostenlosen Web-Chat auf chat.z.ai bereit.',
      reasonEn: 'Z.ai (Zhipu) offered the GLM-4.5 through GLM-5.x series for free on chat.z.ai.',
    };
  }

  // 3. Alibaba / Qwen — Qwen 2.5 / Qwen 3 / 3.5 / 3.6 / 3.7 / 3.8 series on chat.qwen.ai
  if (lab.includes('alibaba') || lab.includes('qwen') || /\bqwen/i.test(nameLow)) {
    return {
      verdict: 'switch_to_free_chat',
      proposedChatUrl: 'https://chat.qwen.ai',
      confidence: 'high',
      reasonDe: 'Alibaba bietet die Qwen-Modelle (Qwen 3 bis 3.8, Plus & Max) kostenlos im offiziellen Web-Chat auf chat.qwen.ai an.',
      reasonEn: 'Alibaba offered Qwen models (Qwen 3–3.8, Plus & Max) for free on chat.qwen.ai.',
    };
  }

  // 4. Moonshot AI / Kimi — standard Kimi K2/K3 chat models free on kimi.com; Code variant goes to Stage 2
  if (lab.includes('moonshot') || /\bkimi\b/i.test(nameLow)) {
    if (/\bcode(?:r|x)?\b/i.test(nameLow)) {
      return null; // Let Stage 2 verify Kimi Code tier
    }
    return {
      verdict: 'switch_to_free_chat',
      proposedChatUrl: 'https://www.kimi.com',
      confidence: 'high',
      reasonDe: 'Moonshot AI stellt die regulären Kimi-Modelle (K2, K2.5, K2.6, K3) mit kostenlosem Kontingent auf kimi.com bereit.',
      reasonEn: 'Moonshot AI offered standard Kimi models (K2–K3) with a free tier on kimi.com.',
    };
  }

  // 5. Xiaomi MiMo — MiMo V2 / V2.6 Flash & Pro free on aistudio.xiaomimimo.com
  if (lab.includes('xiaomi') || /\bmimo\b/i.test(nameLow)) {
    return {
      verdict: 'switch_to_free_chat',
      proposedChatUrl: 'https://aistudio.xiaomimimo.com',
      confidence: 'high',
      reasonDe: 'Xiaomi bietet MiMo-V2/V2.6 Flash & Pro kostenlos im offiziellen Web-Chat auf aistudio.xiaomimimo.com an.',
      reasonEn: 'Xiaomi offered MiMo-V2/V2.6 Flash & Pro in its free web chat at aistudio.xiaomimimo.com.',
    };
  }

  // 6. InclusionAI (Ant Group) — Ling series free on chat.ant-ling.com/chat
  if (lab.includes('inclusion') || /\bling[-\s]?\d/i.test(nameLow)) {
    return {
      verdict: 'switch_to_free_chat',
      proposedChatUrl: 'https://chat.ant-ling.com/chat',
      confidence: 'high',
      reasonDe: 'InclusionAI (Ant Group) stellt die Ling-Modelle kostenlos im Web-Chat auf chat.ant-ling.com/chat bereit.',
      reasonEn: 'InclusionAI (Ant Group) offered Ling models for free on chat.ant-ling.com/chat.',
    };
  }

  // 7. Baidu ERNIE — ERNIE Bot (yiyan.baidu.com) became free for all users in April 2025 (ERNIE 4.5 & 5.x)
  if (lab.includes('baidu') || /\bernie\b/i.test(nameLow)) {
    if (/\bernie\s*(?:4\.5|5(?:\.\d+)?|x1)\b/i.test(nameLow) || (date && date >= '2025-03-01')) {
      return {
        verdict: 'switch_to_free_chat',
        proposedChatUrl: 'https://yiyan.baidu.com',
        confidence: 'high',
        reasonDe: 'Baidu hat ERNIE Bot (yiyan.baidu.com) ab Frühjahr 2025 inkl. ERNIE 4.5 & 5.x komplett kostenlos freigeschaltet.',
        reasonEn: 'Baidu made ERNIE Bot (yiyan.baidu.com) free for all users in early 2025, covering ERNIE 4.5 & 5.x.',
      };
    }
    return null;
  }

  // 8. Anthropic — Opus & Fable are paid-only; Sonnet & Haiku had Claude.ai Free tier
  if (lab.includes('anthropic') || /\bclaude\b/i.test(nameLow)) {
    if (/\b(?:opus|fable)\b/i.test(nameLow)) {
      return {
        verdict: 'keep_paid_console',
        confidence: 'high',
        reasonDe: 'Claude Opus & Fable waren reine Bezahlmodelle (Claude Pro/Max bzw. bezahlte API), nie im kostenlosen Claude-Chat.',
        reasonEn: 'Claude Opus & Fable were paid-only tiers (Pro/Max or paid API), never included in Claude.ai Free.',
      };
    }
    if (/\b(?:sonnet|haiku)\b/i.test(nameLow)) {
      return {
        verdict: 'switch_to_free_chat',
        proposedChatUrl: 'https://claude.ai',
        confidence: 'high',
        reasonDe: 'Claude Sonnet- & Haiku-Modelle waren im kostenlosen Free-Tier auf claude.ai nutzbar.',
        reasonEn: 'Claude Sonnet & Haiku models were offered in the Claude.ai Free tier.',
      };
    }
    return null;
  }

  // 9. Google — Gemini 4 Argon / Neon / Carbon & Ultra are paid tiers; Flash / Hydrogen free
  if (lab.includes('google') || /\bgemini\b/i.test(nameLow)) {
    if (/\b(?:argon|neon|carbon|ultra)\b/i.test(nameLow)) {
      return {
        verdict: 'keep_paid_console',
        confidence: 'high',
        reasonDe: 'Gemini Ultra sowie Gemini 4 Argon/Neon/Carbon sind kostenpflichtige Pro-/Ultra- bzw. API-Stufen (kein Free-Chat).',
        reasonEn: 'Gemini Ultra and Gemini 4 Argon/Neon/Carbon are paid Pro/Ultra or API-only tiers.',
      };
    }
    if (/\bhelium\b/i.test(nameLow)) {
      return {
        verdict: 'switch_to_free_chat',
        proposedChatUrl: 'https://aistudio.google.com',
        confidence: 'high',
        reasonDe: 'Gemini Helium ist ohne Abo kostenlos in Google AI Studio nutzbar.',
        reasonEn: 'Gemini Helium is available for free without a subscription in Google AI Studio.',
      };
    }
    if (/\b(?:flash|hydrogen)\b/i.test(nameLow)) {
      return {
        verdict: 'switch_to_free_chat',
        proposedChatUrl: 'https://gemini.google.com',
        confidence: 'high',
        reasonDe: 'Gemini Flash / Hydrogen waren im kostenlosen Chat auf gemini.google.com verfügbar.',
        reasonEn: 'Gemini Flash / Hydrogen models were available for free on gemini.google.com.',
      };
    }
    return null;
  }

  // 10. OpenAI — clear split between ChatGPT Free vs. Paid-only / API-only / Codex / Astra / Sol / Terra
  if (lab.includes('openai') || /\b(?:gpt-|o1\b|o3\b|o4\b)/i.test(nameLow)) {
    // Definitely paid-only / API-only families
    if (/\b(?:astra|sol|terra|codex)\b/i.test(nameLow)) {
      return {
        verdict: 'keep_paid_console',
        confidence: 'high',
        reasonDe: 'OpenAI Codex sowie die Flaggschiff-/Reasoning-Reihen Astra, Sol & Terra waren reine Bezahl- bzw. API-Modelle.',
        reasonEn: 'OpenAI Codex and the Astra, Sol & Terra tiers were paid subscription or API-only models.',
      };
    }
    if (/\bgpt-4\.5\b/i.test(nameLow)) {
      return {
        verdict: 'keep_paid_console',
        confidence: 'high',
        reasonDe: 'GPT-4.5 (Preview) war ausschließlich für zahlende ChatGPT-Pro-/Plus-Nutzer und die bezahlte API verfügbar.',
        reasonEn: 'GPT-4.5 Preview was restricted to paid ChatGPT Pro/Plus tiers and paid API.',
      };
    }
    if (/\bgpt-4\.1\b/i.test(nameLow) && !/\bmini\b/i.test(nameLow)) {
      return {
        verdict: 'keep_paid_console',
        confidence: 'high',
        reasonDe: 'GPT-4.1 erschien als API-Modell und in ChatGPT nur für bezahlte Abos (Free nutzte GPT-4.1 mini als Fallback).',
        reasonEn: 'GPT-4.1 launched as API-first and paid ChatGPT tiers only (Free tier only fell back to GPT-4.1 mini).',
      };
    }
    if (/\bgpt-4\b/i.test(nameLow) && !/\bgpt-4o\b/i.test(nameLow) && !/\bgpt-4\.1\s*mini\b/i.test(nameLow)) {
      return {
        verdict: 'keep_paid_console',
        confidence: 'high',
        reasonDe: 'Das klassische GPT-4 und GPT-4 Turbo waren exklusiv für ChatGPT Plus (20 USD/Monat) bzw. bezahlte API.',
        reasonEn: 'Original GPT-4 and GPT-4 Turbo were exclusive to paid ChatGPT Plus and paid API.',
      };
    }
    if (/\bo1(?:\b|-pro|-preview)/i.test(nameLow) && !/\bmini\b/i.test(nameLow)) {
      return {
        verdict: 'keep_paid_console',
        confidence: 'high',
        reasonDe: 'OpenAI o1 / o1-preview / o1-pro waren kostenpflichtigen ChatGPT-Plus-/Pro-Abos vorbehalten.',
        reasonEn: 'OpenAI o1 / o1-preview / o1-pro were restricted to paid ChatGPT Plus/Pro tiers.',
      };
    }
    if (/\bo3(?:\b|-pro)/i.test(nameLow) && !/\bmini\b/i.test(nameLow)) {
      return {
        verdict: 'keep_paid_console',
        confidence: 'high',
        reasonDe: 'Das volle OpenAI o3 / o3-pro war nur für bezahlte ChatGPT-Abos (Plus/Pro) und die API freigeschaltet.',
        reasonEn: 'Full OpenAI o3 / o3-pro was available only in paid ChatGPT Plus/Pro plans and API.',
      };
    }
    // Definitely free on chatgpt.com
    if (
      /\bgpt-3\.5\b/i.test(nameLow) ||
      /\bgpt-4o\b/i.test(nameLow) ||
      /\bo[34]-mini\b/i.test(nameLow) ||
      /\bgpt-4\.1\s*mini\b/i.test(nameLow)
    ) {
      return {
        verdict: 'switch_to_free_chat',
        proposedChatUrl: 'https://chatgpt.com',
        confidence: 'high',
        reasonDe: 'Dieses OpenAI-Modell (GPT-3.5 / GPT-4o / mini) war offiziell im kostenlosen ChatGPT-Free-Tier auf chatgpt.com verfügbar.',
        reasonEn: 'This OpenAI model (GPT-3.5 / GPT-4o / mini) was officially available in ChatGPT Free on chatgpt.com.',
      };
    }
    // GPT-5.1, GPT-5.2, GPT-5.4, GPT-5.5 etc. -> verify carefully in Stage 2
    return null;
  }

  // 11. xAI / SpaceXSI — Grok 1 was X Premium+ paid-only; Grok 3 became free on grok.com in Feb 2025
  if (lab.includes('xai') || lab.includes('spacex') || /\bgrok\b/i.test(nameLow)) {
    if (/\bgrok[-\s]?1(?:\.0)?\b/i.test(nameLow) && !/\b1\.5\b/.test(nameLow)) {
      return {
        verdict: 'keep_paid_console',
        confidence: 'high',
        reasonDe: 'Grok 1 (2023) war im Chat ausschließlich für zahlende X-Premium+-Abonnenten zugänglich.',
        reasonEn: 'Grok 1 (2023) was restricted to paid X Premium+ subscribers.',
      };
    }
    if (/\bgrok[-\s]?3\b/i.test(nameLow) && !/\b(?:pro|heavy)\b/i.test(nameLow)) {
      return {
        verdict: 'switch_to_free_chat',
        proposedChatUrl: 'https://grok.com',
        confidence: 'high',
        reasonDe: 'xAI hat Grok 3 ab Februar 2025 für alle Nutzer im kostenlosen Web-Chat auf grok.com freigegeben.',
        reasonEn: 'xAI opened Grok 3 to all users for free on grok.com in February 2025.',
      };
    }
    return null; // Grok 4.20 etc. -> Stage 2
  }

  // 12. Meta — Llama 2 Chat / Llama 3.x / Llama 4 powered free meta.ai; Llama 65B (Feb 2023) was research weights only
  if (lab.includes('meta') || /\b(?:llama|muse)\b/i.test(nameLow)) {
    if (/\bllama[-\s]?65b\b/i.test(nameLow)) {
      return {
        verdict: 'keep_paid_console',
        confidence: 'high',
        reasonDe: 'Llama 65B erschien im Februar 2023 nur als Forschungs-Gewichte – Monate vor dem Start von meta.ai.',
        reasonEn: 'Llama 65B launched in Feb 2023 as research weights only, months before meta.ai existed.',
      };
    }
    if (/\bllama[-\s]?(?:2\b.*chat|3(?:\.\d+)?|4)\b/i.test(nameLow)) {
      return {
        verdict: 'switch_to_free_chat',
        proposedChatUrl: 'https://www.meta.ai',
        confidence: 'high',
        reasonDe: 'Meta betrieb den kostenlosen Consumer-Chat auf meta.ai mit Llama 2 Chat, Llama 3.x und Llama 4.',
        reasonEn: 'Meta powered its free consumer web chat at meta.ai with Llama 2 Chat, Llama 3.x, and Llama 4.',
      };
    }
    return null; // Muse models -> Stage 2
  }

  return null;
}

const STAGE2_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sheetRowNumber: { type: 'integer' },
          verdict: {
            type: 'string',
            enum: ['switch_to_free_chat', 'keep_paid_console'],
          },
          proposedChatUrl: { type: 'string' },
          confidence: {
            type: 'string',
            enum: ['high', 'medium', 'low'],
          },
          reasonDe: { type: 'string' },
          reasonEn: { type: 'string' },
        },
        required: [
          'sheetRowNumber',
          'verdict',
          'proposedChatUrl',
          'confidence',
          'reasonDe',
          'reasonEn',
        ],
      },
    },
  },
  required: ['decisions'],
} as const;

interface RawGeminiDecision {
  sheetRowNumber?: number;
  verdict?: string;
  proposedChatUrl?: string;
  confidence?: string;
  reasonDe?: string;
  reasonEn?: string;
}

async function runStage2GeminiResearch(
  ambiguousRows: ChatLinkAuditInputRow[],
  openRouterCatalog: OpenRouterCatalogEntry[],
  modelsDevCatalog: Map<string, ModelsDevContextEntry>,
  deadlineMs: number
): Promise<{
  decisions: Map<number, RuleMatch>;
  modelUsed?: string;
  warnings: string[];
}> {
  const decisions = new Map<number, RuleMatch>();
  const warnings: string[] = [];

  if (ambiguousRows.length === 0) {
    return { decisions, warnings };
  }

  await chatLinkAiCache.ensureLoaded();
  const uncachedRows: ChatLinkAuditInputRow[] = [];
  const cacheKeyByRow = new Map<number, string>();
  for (const r of ambiguousRows) {
    const ck = buildChatLinkAiCacheKey(r);
    cacheKeyByRow.set(r.sheetRowNumber, ck);
    const cached = chatLinkAiCache.get(ck);
    if (cached) {
      decisions.set(r.sheetRowNumber, cached);
    } else {
      uncachedRows.push(r);
    }
  }
  if (uncachedRows.length === 0) {
    return { decisions, warnings };
  }

  const ai = getOptionalGeminiClient();
  if (!ai) {
    warnings.push(
      'GEMINI_API_KEY ist auf dem Server nicht gesetzt — mehrdeutige Modelle wurden konservativ als Konsole belassen.'
    );
    return { decisions, warnings };
  }

  if (areAllGeminiModelsCoolingDown(AUDIT_GEMINI_MODELS)) {
    warnings.push(
      `Gemini-Kontingent pausiert (Rate-Limit) — ${uncachedRows.length} mehrdeutige Modelle wurden übersprungen und konservativ auf „Konsole behalten“ belassen.`
    );
    return { decisions, warnings };
  }

  const batches = buildSameCreatorBatches(uncachedRows, GEMINI_BATCH_SIZE);
  let lastModelUsed: string | undefined;
  let failedRowCount = 0;
  let timedOutRowCount = 0;
  let cooldownSkippedCount = 0;
  let lastErr: string | null = null;

  for (let bIdx = 0; bIdx < batches.length; bIdx++) {
    const batch = batches[bIdx];
    if (deadlineMs - Date.now() < MIN_REMAINING_FOR_BATCH_MS) {
      for (let rest = bIdx; rest < batches.length; rest++) {
        timedOutRowCount += batches[rest].length;
      }
      break;
    }
    if (areAllGeminiModelsCoolingDown(AUDIT_GEMINI_MODELS)) {
      for (let rest = bIdx; rest < batches.length; rest++) {
        cooldownSkippedCount += batches[rest].length;
      }
      break;
    }

    const rowBlocks = batch.map((r) => {
      const orContext = findOpenRouterContext(r, openRouterCatalog).slice(0, 180);
      const mdContext = findModelsDevContext(r, modelsDevCatalog);
      return {
        sheetRowNumber: r.sheetRowNumber,
        displayName: r.displayName,
        companyName: r.companyName,
        releaseDate: r.releaseDate,
        currentChatLink: r.currentChatLink,
        storyline: (r.storyline || '').slice(0, 160),
        openRouterInfo: orContext || undefined,
        modelsDevInfo: mdContext || undefined,
      };
    });

    const prompt = [
      'You are auditing historical AI models in a benchmark spreadsheet whose Chat-Link column currently points to a developer API console or paid OpenRouter link.',
      'Because a console link causes the app to classify a historical model as "Paid-Only", we want to switch ONLY those models that actually had an official FREE consumer web chat tier (even with daily/hourly rate limits) to their official free web chat URL.',
      '',
      'CRITICAL RULES:',
      '1. Switch to `switch_to_free_chat` ONLY when you are reasonably confident the model was officially accessible in a FREE consumer web chat tier (with or without rate limits).',
      '2. Keep `keep_paid_console` (with `proposedChatUrl: ""`) when:',
      '   - the model was ONLY accessible via paid subscription (e.g. SuperGrok-only, Pro-only, Plus-only), OR',
      '   - the model was API-only / enterprise-only / Bedrock-only / research weights only without an official consumer free web chat (e.g. coding-subscription-only models).',
      '3. When in doubt between free and paid-only, prefer `keep_paid_console` with `confidence: "low"` and explain why, rather than guessing a free tier that never existed!',
      '4. NEVER invent fake URLs and NEVER return an API console, OpenRouter paid URL, or docs URL as `proposedChatUrl`. Use ONLY real official consumer web chat URLs from this verified list (or another genuinely verified official free consumer chat URL):',
      '   - OpenAI: https://chatgpt.com',
      '   - Anthropic: https://claude.ai',
      '   - Google: https://gemini.google.com',
      '   - xAI: https://grok.com',
      '   - Meta: https://www.meta.ai',
      '   - Amazon Nova consumer chat: https://nova.amazon.com',
      '   - DeepSeek: https://chat.deepseek.com',
      '   - Alibaba Qwen: https://chat.qwen.ai',
      '   - Z.ai / GLM: https://chat.z.ai',
      '   - Moonshot Kimi: https://www.kimi.com',
      '   - Baidu ERNIE: https://yiyan.baidu.com',
      '   - Xiaomi MiMo: https://aistudio.xiaomimimo.com',
      '   - InclusionAI Ling: https://chat.ant-ling.com/chat',
      '   - Mistral: https://chat.mistral.ai',
      '   - MiniMax: https://chat.minimax.io',
      '5. Key factual guidance to consider carefully:',
      '   - OpenAI GPT-5 / GPT-5.1 / GPT-5.2 / GPT-5.4 / GPT-5.5: Check whether the standard flagship model was rolled out to ChatGPT Free (often as Auto/Instant with message caps on chatgpt.com) vs. Plus/Pro-only.',
      '   - Amazon Nova: https://nova.amazon.com launched as a free consumer web chat for Nova Micro, Nova Lite, Nova Pro, Nova 2.0 Lite, and Nova 2.0 Omni; Nova Premier / Nova 2.0 Pro Preview were AWS Bedrock / enterprise-oriented — check carefully per model.',
      '   - Meta Muse series (Muse Spark / Ember / Glimmer): Check whether they had a free consumer web chat on meta.ai or were paid-only / open-weights-only.',
      '   - Keep `reasonDe` (German, max 160 chars) and `reasonEn` (English, max 160 chars) crisp and factual.',
      '',
      `MODELS TO AUDIT (batch ${bIdx + 1}/${batches.length}, max ${GEMINI_BATCH_SIZE}, JSON):`,
      JSON.stringify(rowBlocks, null, 2),
    ].join('\n');

    const candidateModels = AUDIT_GEMINI_MODELS.filter((m) => !isGeminiModelCoolingDown(m));
    let batchSucceeded = false;

    for (const modelName of candidateModels) {
      if (deadlineMs - Date.now() < MIN_REMAINING_FOR_BATCH_MS) {
        timedOutRowCount += batch.length;
        batchSucceeded = true;
        break;
      }
      const chatThinkingLevels = ['low'] as const;
      try {
        const { interaction } = await createInteractionWithThinkingFallback({
          ai,
          model: modelName,
          input: prompt,
          system_instruction:
            'You are a meticulous AI product historian. Return strictly valid JSON matching the requested schema. Be conservative: never falsely claim a paid-only or API-only model had a free consumer chat.',
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: STAGE2_RESPONSE_SCHEMA as unknown as Record<string, unknown>,
          },
          deadlineMs,
          thinkingLevels: [...chatThinkingLevels],
          timeoutsMs: CHAT_LINK_THINKING_TIMEOUTS_MS,
          label: `ChatLinkAudit (${modelName} · batch ${bIdx + 1}/${batches.length})`,
        });

        const rawText = interaction.output_text || '';
        const parsed = extractJsonObject(rawText);
        const list = Array.isArray(parsed?.decisions)
          ? (parsed.decisions as RawGeminiDecision[])
          : [];

        if (list.length === 0) {
          lastErr = `${modelName} returned empty decisions array`;
          continue;
        }

        for (const item of list) {
          const rowNum = Number(item.sheetRowNumber);
          if (!Number.isInteger(rowNum) || rowNum < 2) continue;

          const rawVerdict =
            item.verdict === 'switch_to_free_chat'
              ? 'switch_to_free_chat'
              : 'keep_paid_console';
          const rawConfidence: ChatLinkAuditConfidence =
            item.confidence === 'high' || item.confidence === 'medium' || item.confidence === 'low'
              ? item.confidence
              : 'low';
          const reasonDe = String(item.reasonDe || '').trim().slice(0, 240);
          const reasonEn = String(item.reasonEn || '').trim().slice(0, 240);

          let decision: RuleMatch;
          if (rawVerdict === 'switch_to_free_chat') {
            const cleanUrl = sanitizeHttpUrl(item.proposedChatUrl, '');
            if (isValidFreeConsumerChatUrl(cleanUrl)) {
              decision = {
                verdict: 'switch_to_free_chat',
                proposedChatUrl: cleanUrl,
                confidence: rawConfidence,
                reasonDe:
                  reasonDe ||
                  'Laut KI-Recherche war dieses Modell im kostenlosen Web-Chat nutzbar.',
                reasonEn:
                  reasonEn ||
                  'According to AI research, this model was available in a free consumer web chat.',
              };
            } else {
              decision = {
                verdict: 'keep_paid_console',
                proposedChatUrl: '',
                confidence: 'low',
                reasonDe:
                  'Kein gültiger kostenloser Consumer-Chat-Link verifizierbar — Konsolen-Link bleibt sicherheitshalber erhalten.',
                reasonEn:
                  'No valid free consumer chat URL could be verified — keeping console link conservatively.',
              };
            }
          } else {
            decision = {
              verdict: 'keep_paid_console',
              proposedChatUrl: '',
              confidence: rawConfidence,
              reasonDe:
                reasonDe ||
                'War nach Recherche nur kostenpflichtig oder per API/Konsole verfügbar.',
              reasonEn:
                reasonEn ||
                'Researched as paid-only or API/console-only without a free consumer web chat.',
            };
          }
          decisions.set(rowNum, decision);
          const ck = cacheKeyByRow.get(rowNum);
          if (ck) chatLinkAiCache.set(ck, decision);
        }

        lastModelUsed = modelName;
        batchSucceeded = true;
        break;
      } catch (err) {
        lastErr = err instanceof Error ? err.message : String(err);
      }
    }

    if (!batchSucceeded) {
      failedRowCount += batch.length;
    }
  }

  if (timedOutRowCount > 0) {
    warnings.push(
      `Zeitbudget (${Math.round(CHAT_LINK_AUDIT_DEADLINE_MS / 1000)} s) erreicht — ${timedOutRowCount} weitere mehrdeutige Modelle wurden übersprungen und konservativ belassen.`
    );
  }
  if (cooldownSkippedCount > 0) {
    warnings.push(
      `Gemini-Kontingent pausiert (Rate-Limit) — ${cooldownSkippedCount} weitere mehrdeutige Modelle wurden übersprungen und konservativ belassen.`
    );
  }
  if (failedRowCount > 0 && lastErr) {
    warnings.push(
      `KI-Prüfung für ${failedRowCount} mehrdeutige Modelle fehlgeschlagen (${lastErr.slice(0, 140)}). Diese wurden konservativ auf „Konsole behalten“ belassen.`
    );
  }

  return { decisions, modelUsed: lastModelUsed, warnings };
}

export async function auditHistoricalChatLinks(
  rawRows: ChatLinkAuditInputRow[]
): Promise<ChatLinkAuditResponse> {
  const sanitizedRows: ChatLinkAuditInputRow[] = [];
  const seenRowNums = new Set<number>();

  for (const r of rawRows) {
    const rowNum = Number(r?.sheetRowNumber);
    if (!Number.isInteger(rowNum) || rowNum < 3 || seenRowNums.has(rowNum)) continue;
    const displayName = String(r?.displayName || '').trim().slice(0, 160);
    const currentChatLink = String(r?.currentChatLink || '').trim().slice(0, 400);
    if (!displayName || !currentChatLink) continue;
    seenRowNums.add(rowNum);
    sanitizedRows.push({
      sheetRowNumber: rowNum,
      displayName,
      companyName: String(r?.companyName || '').trim().slice(0, 100),
      releaseDate: String(r?.releaseDate || '').trim().slice(0, 20),
      currentChatLink,
      apiLink: String(r?.apiLink || '').trim().slice(0, 320),
      storyline: String(r?.storyline || '').trim().slice(0, 300),
      era: String(r?.era || '').trim().slice(0, 40),
    });
  }

  const ruleResolved = new Map<number, RuleMatch>();
  const ambiguousRows: ChatLinkAuditInputRow[] = [];

  for (const row of sanitizedRows) {
    const match = evaluateDeterministicRule(row);
    if (match) {
      ruleResolved.set(row.sheetRowNumber, match);
    } else {
      ambiguousRows.push(row);
    }
  }

  let stage2ModelUsed: string | undefined;
  let warnings: string[] = [];
  const stage2Decisions = new Map<number, RuleMatch>();

  if (ambiguousRows.length > 0) {
    const [catalog, modelsDevCatalog] = await Promise.all([
      fetchOpenRouterCatalog(),
      fetchModelsDevCatalog(),
    ]);
    const deadlineMs = Date.now() + CHAT_LINK_AUDIT_DEADLINE_MS;
    const res = await runStage2GeminiResearch(
      ambiguousRows,
      catalog,
      modelsDevCatalog,
      deadlineMs
    );
    stage2ModelUsed = res.modelUsed;
    warnings = res.warnings;
    for (const [k, v] of res.decisions.entries()) {
      stage2Decisions.set(k, v);
    }
  }

  const items: ChatLinkAuditItem[] = sanitizedRows.map((row) => {
    const det = ruleResolved.get(row.sheetRowNumber);
    if (det) {
      return {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        currentChatLink: row.currentChatLink,
        verdict: det.verdict,
        proposedChatUrl: det.verdict === 'switch_to_free_chat' ? det.proposedChatUrl || '' : '',
        confidence: det.confidence,
        source: 'verified_rule',
        reasonDe: det.reasonDe,
        reasonEn: det.reasonEn,
      };
    }

    const aiDec = stage2Decisions.get(row.sheetRowNumber);
    if (aiDec) {
      return {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        currentChatLink: row.currentChatLink,
        verdict: aiDec.verdict,
        proposedChatUrl:
          aiDec.verdict === 'switch_to_free_chat' ? aiDec.proposedChatUrl || '' : '',
        confidence: aiDec.confidence,
        source: 'gemini_research',
        reasonDe: aiDec.reasonDe,
        reasonEn: aiDec.reasonEn,
      };
    }

    return {
      sheetRowNumber: row.sheetRowNumber,
      displayName: row.displayName,
      companyName: row.companyName,
      releaseDate: row.releaseDate,
      currentChatLink: row.currentChatLink,
      verdict: 'keep_paid_console',
      proposedChatUrl: '',
      confidence: 'low',
      source: 'gemini_research',
      reasonDe:
        'Keine sichere Free-Tier-Zuordnung möglich — Konsolen-Link bleibt konservativ erhalten.',
      reasonEn:
        'Could not confirm a free consumer chat tier — keeping console link conservatively.',
    };
  });

  // Sort: switch_to_free_chat first (grouped by lab, newest first), then keep_paid_console
  items.sort((a, b) => {
    if (a.verdict !== b.verdict) {
      return a.verdict === 'switch_to_free_chat' ? -1 : 1;
    }
    const labCmp = a.companyName.localeCompare(b.companyName, 'en', { sensitivity: 'base' });
    if (labCmp !== 0) return labCmp;
    return b.releaseDate.localeCompare(a.releaseDate);
  });

  const switchCount = items.filter((i) => i.verdict === 'switch_to_free_chat').length;
  const keepCount = items.length - switchCount;

  return {
    auditedAt: new Date().toISOString(),
    items,
    switchCount,
    keepCount,
    modelUsed: stage2ModelUsed,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}
