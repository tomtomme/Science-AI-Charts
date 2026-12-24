import {
  extractJsonObject,
  getOptionalGeminiClient,
  isGeminiModelCoolingDown,
  isGeminiRateLimitError,
  markGeminiModelRateLimited,
} from './utils/geminiPolicy.ts';
import { applyKnownModelAliases } from './utils/modelAliases.ts';
import { fetchTextWithTimeout } from './utils/monitorBase.ts';
import type {
  ArchitectureAuditInputRow,
  ArchitectureAuditItem,
  ArchitectureAuditResponse,
  ArchitectureAuditSource,
  ModelArchitecture,
} from '../src/types/architectureAudit.ts';

const OPENROUTER_MODELS_URL = 'https://openrouter.ai/api/v1/models';
const CATALOG_CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const HF_CONFIG_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const HF_FETCH_CONCURRENCY = 12;
const HF_FETCH_TIMEOUT_MS = 4_500;
const HF_STAGE_BUDGET_MS = 35_000;
const TOTAL_AUDIT_BUDGET_MS = 95_000;
const GEMINI_BATCH_SIZE = 20;
const GEMINI_CONCURRENCY = 3;
const GEMINI_CALL_TIMEOUT_MS = 35_000;
const AUDIT_GEMINI_MODELS = ['gemini-helium', 'gemini-4-hydrogen', 'gemini-3.5-flash-lite'] as const;

interface OrCatalogCache {
  fetchedAt: number;
  hfIdByKey: Map<string, string>;
}

interface HfConfigCacheEntry {
  fetchedAt: number;
  result: {
    architecture: ModelArchitecture;
    reasonDe: string;
    reasonEn: string;
    evidence: string;
  } | null;
}

let orCatalogCache: OrCatalogCache | null = null;
let orCatalogPromise: Promise<OrCatalogCache> | null = null;
const hfConfigCache = new Map<string, HfConfigCacheEntry>();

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

function cleanCatalogIdTail(id: string): string {
  const tail = (id || '').split('/').pop() || id;
  return tail
    .replace(/:free$/i, '')
    .replace(/:0$/i, '')
    .replace(/-v\d+$/i, '')
    .replace(/^(?:us|eu|global|apac)\./i, '')
    .replace(/^(?:amazon|anthropic|deepseek|minimax|mistral|meta|cohere)\./i, '');
}

function buildLookupKeys(names: Array<string | undefined>): string[] {
  const keys = new Set<string>();
  for (const raw of names) {
    if (!raw || !raw.trim()) continue;
    const cleaned = stripEmojiAndFlags(raw).trim();
    const tail = cleaned.includes('/') ? cleaned.split('/').pop() || cleaned : cleaned;
    for (const candidate of [cleaned, tail]) {
      const base = normalizeForKey(candidate);
      if (base.length >= 2) keys.add(base);

      const withoutPreview = candidate
        .replace(/\b(?:preview|prev|exp|experimental|instruct|chat|it)\b/gi, ' ')
        .trim();
      const kNoPrev = normalizeForKey(withoutPreview);
      if (kNoPrev.length >= 3) keys.add(kNoPrev);

      const withoutCtx = withoutPreview.replace(/\b\d+k\b/gi, ' ').trim();
      const kNoCtx = normalizeForKey(withoutCtx);
      if (kNoCtx.length >= 4) keys.add(kNoCtx);
    }
  }
  return Array.from(keys);
}

function normalizeArchitectureValue(raw: string | undefined): '' | ModelArchitecture {
  const s = (raw || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!s) return '';
  if (s === 'dense') return 'Dense';
  if (s === 'dense-looped' || s === 'looped-dense') return 'Dense-Looped';
  if (s === 'moe' || s === 'mixture-of-experts' || s === 'sparse-moe') return 'MoE';
  if (s === 'moe-looped' || s === 'looped-moe' || s === 'sparse-moe-looped') return 'MoE-Looped';
  return '';
}

function extractDirectHfRepoId(row: ArchitectureAuditInputRow): string | null {
  const urls = `${row.chatLink || ''} ${row.apiLink || ''} ${row.storyline || ''}`;
  const m = urls.match(/https?:\/\/huggingface\.co\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
  if (m && m[1] && !/^(spaces|datasets|docs|chat)\//i.test(m[1])) {
    return m[1].replace(/\.git$/i, '');
  }
  return null;
}

async function getOpenRouterHfCatalog(): Promise<OrCatalogCache> {
  if (orCatalogCache && Date.now() - orCatalogCache.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return orCatalogCache;
  }
  if (orCatalogPromise) return orCatalogPromise;

  orCatalogPromise = (async () => {
    const hfIdByKey = new Map<string, string>();
    try {
      const raw = await fetchTextWithTimeout(
        OPENROUTER_MODELS_URL,
        'ScienceAICharts/1.0',
        'application/json',
        10_000
      );
      if (raw) {
        const parsed = JSON.parse(raw) as {
          data?: Array<{ id?: string; name?: string; hugging_face_id?: string | null }>;
        };
        for (const item of parsed?.data || []) {
          const hfId =
            typeof item.hugging_face_id === 'string' ? item.hugging_face_id.trim() : '';
          if (!hfId || !hfId.includes('/')) continue;
          const modelId = String(item.id || '').trim();
          const cleanName = String(item.name || '').replace(/^[^:]+:\s*/, '').trim();
          const keys = buildLookupKeys([
            cleanName,
            cleanCatalogIdTail(modelId),
            cleanCatalogIdTail(hfId),
          ]);
          for (const k of keys) {
            if (!hfIdByKey.has(k)) {
              hfIdByKey.set(k, hfId);
            }
          }
        }
      }
    } catch {
      // Non-fatal; deterministic rules + direct HF links still work
    }

    const next: OrCatalogCache = { fetchedAt: Date.now(), hfIdByKey };
    orCatalogCache = next;
    return next;
  })().finally(() => {
    orCatalogPromise = null;
  });

  return orCatalogPromise;
}

/**
 * Classifies a parsed Hugging Face `config.json` object into Dense / Dense-Looped / MoE / MoE-Looped.
 * Inspects both top-level keys and nested `text_config` (used by multimodal VLM checkpoints).
 */
export function classifyHfConfigArchitecture(
  config: Record<string, unknown>,
  hfId: string
): {
  architecture: ModelArchitecture;
  reasonDe: string;
  reasonEn: string;
  evidence: string;
} | null {
  if (!config || typeof config !== 'object') return null;
  const textCfg =
    config.text_config && typeof config.text_config === 'object'
      ? (config.text_config as Record<string, unknown>)
      : null;

  const getNum = (key: string): number | null => {
    const v1 = config[key];
    if (typeof v1 === 'number' && Number.isFinite(v1)) return v1;
    if (textCfg) {
      const v2 = textCfg[key];
      if (typeof v2 === 'number' && Number.isFinite(v2)) return v2;
    }
    return null;
  };

  const getBool = (key: string): boolean => {
    if (config[key] === true) return true;
    if (textCfg && textCfg[key] === true) return true;
    return false;
  };

  const archList: string[] = [];
  if (Array.isArray(config.architectures)) {
    for (const a of config.architectures) {
      if (typeof a === 'string') archList.push(a);
    }
  }
  if (textCfg && Array.isArray(textCfg.architectures)) {
    for (const a of textCfg.architectures) {
      if (typeof a === 'string') archList.push(a);
    }
  }
  const archStr = archList.join(', ');
  const modelType = String(textCfg?.model_type ?? config.model_type ?? '').trim();

  // Detect explicit looped / recurrent-depth fields in config.json
  const loopCount =
    getNum('num_loops') ??
    getNum('n_loops') ??
    getNum('loop_count') ??
    getNum('recurrent_depth') ??
    getNum('num_recurrent_steps') ??
    getNum('default_num_loops');
  const isLooped =
    (loopCount !== null && loopCount > 1) ||
    getBool('use_looped_layers') ||
    /loop|recurrent_?depth/i.test(`${archStr} ${modelType}`);

  // Detect Mixture-of-Experts fields
  const expertCount =
    getNum('num_local_experts') ??
    getNum('n_routed_experts') ??
    getNum('num_experts') ??
    getNum('moe_num_experts') ??
    getNum('num_moe_experts');
  const expertsPerTok =
    getNum('num_experts_per_tok') ??
    getNum('top_k') ??
    getNum('moe_k') ??
    getNum('experts_per_token');
  const hasMoeArchName =
    /moe|mixtral|deepseek_?v[234]|deepseekv[234]|switch_?transformers|dbrx|arctic|jamba|glm4_?moe|glm_?moe|qwen\d*_?moe|llama4|gpt_?oss|minimax_?m|ernie\d*_?5_?moe|bailing_?moe|step3|olmoe|granitemoe|phimoe|solar_?moe|nemotron_?h/i.test(
      `${archStr} ${modelType}`
    );
  const isMoe =
    (expertCount !== null && expertCount > 1) ||
    (expertsPerTok !== null && expertsPerTok > 0 && getNum('n_routed_experts') !== 0 && hasMoeArchName) ||
    (getNum('num_moe_layers') !== null && (getNum('num_moe_layers') as number) > 0) ||
    hasMoeArchName;

  if (isMoe) {
    const architecture: ModelArchitecture = isLooped ? 'MoE-Looped' : 'MoE';
    const expertInfo =
      expertCount && expertCount > 1
        ? `${expertCount} Experts${expertsPerTok ? ` (top-${expertsPerTok})` : ''}`
        : modelType || archStr || 'MoE';
    const loopSuffixDe = isLooped && loopCount ? `, ${loopCount}× Looped` : isLooped ? ', Looped' : '';
    const loopSuffixEn = isLooped && loopCount ? `, ${loopCount}x looped` : isLooped ? ', looped' : '';
    return {
      architecture,
      reasonDe: `HF config.json: ${expertInfo}${loopSuffixDe}`,
      reasonEn: `HF config.json: ${expertInfo}${loopSuffixEn}`,
      evidence: `huggingface.co/${hfId}`,
    };
  }

  // Detect standard dense transformer configs (must have positive hidden_size/num_hidden_layers or known dense model_type)
  const knownDenseType =
    /^(llama|mistral|mistral3|gemma|gemma2|gemma3|gemma3_text|qwen|qwen2|qwen2_vl|qwen2_5_vl|qwen3|qwen3_vl|phi|phi3|phi4|cohere|cohere2|command|olmo|olmo2|internlm|internlm2|yi|granite|nemotron|exaone|baichuan|chatglm|glm|glm4|gpt2|gpt_neox|falcon|mpt|starcoder2|smollm|smollm3|mllama|pixtral)$/i.test(
      modelType
    );
  const hasStandardTransformerDims =
    (getNum('num_hidden_layers') ?? 0) > 0 && (getNum('hidden_size') ?? 0) > 0;

  if (knownDenseType || hasStandardTransformerDims) {
    const architecture: ModelArchitecture = isLooped ? 'Dense-Looped' : 'Dense';
    const typeLabel = modelType || archStr || 'Transformer';
    const loopSuffixDe = isLooped && loopCount ? `, ${loopCount}× Looped` : isLooped ? ', Looped' : '';
    const loopSuffixEn = isLooped && loopCount ? `, ${loopCount}x looped` : isLooped ? ', looped' : '';
    return {
      architecture,
      reasonDe: `HF config.json: ${typeLabel} (Dense${loopSuffixDe})`,
      reasonEn: `HF config.json: ${typeLabel} (Dense${loopSuffixEn})`,
      evidence: `huggingface.co/${hfId}`,
    };
  }

  return null;
}

async function fetchAndClassifyHfConfig(hfId: string): Promise<HfConfigCacheEntry['result']> {
  const cached = hfConfigCache.get(hfId);
  if (cached && Date.now() - cached.fetchedAt < HF_CONFIG_CACHE_TTL_MS) {
    return cached.result;
  }
  try {
    const url = `https://huggingface.co/${encodeURI(hfId)}/raw/main/config.json`;
    const raw = await fetchTextWithTimeout(
      url,
      'ScienceAICharts/1.0',
      'application/json',
      HF_FETCH_TIMEOUT_MS
    );
    if (!raw) {
      hfConfigCache.set(hfId, { fetchedAt: Date.now(), result: null });
      return null;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const classified = classifyHfConfigArchitecture(parsed, hfId);
    hfConfigCache.set(hfId, { fetchedAt: Date.now(), result: classified });
    return classified;
  } catch {
    hfConfigCache.set(hfId, { fetchedAt: Date.now(), result: null });
    return null;
  }
}

/**
 * Resolves explicit MoE/Dense/Looped signals from model name, API name, storyline, or verified model families.
 * Strictly avoids guessing for undisclosed closed-weights frontier models (returns null instead).
 */
export function resolveDeterministicArchitecture(row: ArchitectureAuditInputRow): {
  architecture: ModelArchitecture;
  source: 'name_signal' | 'known_family';
  confidence: 'high' | 'medium';
  reasonDe: string;
  reasonEn: string;
} | null {
  const combinedName = `${row.displayName || ''} ${row.aaModelName || ''} ${row.apiModelName || ''}`.trim();
  const nameLow = combinedName.toLowerCase();
  const storyLow = (row.storyline || '').toLowerCase();
  const companyLow = (row.companyName || '').toLowerCase();

  // 1. Explicit Looped-Transformer verified releases
  if (/\binkling\s*2\s*mini\b/i.test(nameLow)) {
    return {
      architecture: 'MoE-Looped',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Thinking Machines Inkling 2 Mini (offiziell Looped MoE)',
      reasonEn: 'Thinking Machines Inkling 2 Mini (official Looped MoE)',
    };
  }
  if (/\b(ouro|dory)[-\s]?\d/i.test(nameLow)) {
    return {
      architecture: 'Dense-Looped',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Offiziell bestätigtes Looped-Dense-Modell',
      reasonEn: 'Officially confirmed Looped Dense model',
    };
  }

  // 2. Explicit naming patterns that unambiguously encode MoE (e.g. "235B-A22B", "30B A3B", "8x7B", "16x17B", "MoE")
  const activeParamMatch = combinedName.match(/\b(\d+(?:\.\d+)?b)[-\s]+(a\d+(?:\.\d+)?b)\b/i);
  if (activeParamMatch) {
    const isLooped = /\bloop(?:ed)?\b/i.test(`${nameLow} ${storyLow}`);
    return {
      architecture: isLooped ? 'MoE-Looped' : 'MoE',
      source: 'name_signal',
      confidence: 'high',
      reasonDe: `Aktive-Parameter-Schema im Namen (${activeParamMatch[0]})`,
      reasonEn: `Active-parameter naming pattern (${activeParamMatch[0]})`,
    };
  }
  const expertMulMatch = combinedName.match(/\b(\d+x\d+(?:\.\d+)?b)\b/i);
  if (expertMulMatch) {
    return {
      architecture: 'MoE',
      source: 'name_signal',
      confidence: 'high',
      reasonDe: `Experten-Schema im Namen (${expertMulMatch[1]})`,
      reasonEn: `Expert-count naming pattern (${expertMulMatch[1]})`,
    };
  }
  if (/\bmoe\b/i.test(nameLow) || /\bmixture[\s-]+of[\s-]+experts\b/i.test(storyLow)) {
    const isLooped = /\bloop(?:ed)?\b/i.test(`${nameLow} ${storyLow}`);
    return {
      architecture: isLooped ? 'MoE-Looped' : 'MoE',
      source: 'name_signal',
      confidence: 'high',
      reasonDe: 'Expliziter MoE-Hinweis in Modellname/Storyline',
      reasonEn: 'Explicit MoE indicator in model name/storyline',
    };
  }

  // 3. Verified MoE families (officially documented)
  if (/\bmixtral\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Mistral Mixtral Serie (Sparse MoE)',
      reasonEn: 'Mistral Mixtral series (Sparse MoE)',
    };
  }
  if (/\bdeepseek\b/i.test(nameLow)) {
    if (/\bdistill\b/i.test(nameLow)) {
      return {
        architecture: 'Dense',
        source: 'known_family',
        confidence: 'high',
        reasonDe: 'DeepSeek-R1-Distill (Dense Llama/Qwen-Basis)',
        reasonEn: 'DeepSeek-R1-Distill (Dense Llama/Qwen base)',
      };
    }
    if (/\b(v2|v2\.5|v3|v3\.1|v3\.2|v4|v4\.1|r1)\b/i.test(nameLow)) {
      return {
        architecture: 'MoE',
        source: 'known_family',
        confidence: 'high',
        reasonDe: 'DeepSeek V2/V3/R1/V4 Serie (DeepSeekMoE)',
        reasonEn: 'DeepSeek V2/V3/R1/V4 series (DeepSeekMoE)',
      };
    }
  }
  if (/\bllama\s*4\b/i.test(nameLow) || /\bllama[-\s]?4[-\s]?(scout|maverick|behemoth)\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Meta Llama 4 Serie (Sparse MoE)',
      reasonEn: 'Meta Llama 4 series (Sparse MoE)',
    };
  }
  if (/\bgpt[-\s]?oss\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'OpenAI gpt-oss (offiziell Sparse MoE)',
      reasonEn: 'OpenAI gpt-oss (official Sparse MoE)',
    };
  }
  if (/\bkimi\s*k2(?:\.\d+)?\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Moonshot Kimi K2 Serie (1T Sparse MoE)',
      reasonEn: 'Moonshot Kimi K2 series (1T Sparse MoE)',
    };
  }
  if (/\bglm[-\s]?(4\.5|4\.6|4\.7|5(?:\.\d+)?)\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Z.ai GLM-4.5/4.6/4.7/5 Serie (MoE)',
      reasonEn: 'Z.ai GLM-4.5/4.6/4.7/5 series (MoE)',
    };
  }
  if (/\bminimax[-\s]?(01|text[-\s]?01|m1|m2(?:\.\d+)?)\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'MiniMax 01/M1/M2 Serie (MoE)',
      reasonEn: 'MiniMax 01/M1/M2 series (MoE)',
    };
  }
  if (/\bqwen\s*3\b/i.test(nameLow) && /\b(235b|30b|480b|next|max|coder\s*480b)\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen3 MoE-Variante',
      reasonEn: 'Alibaba Qwen3 MoE variant',
    };
  }
  if (/\bqwen\s*3\.5\b/i.test(nameLow) && /\b(397b|122b|35b|plus|flash|max)\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen3.5 MoE-Variante',
      reasonEn: 'Alibaba Qwen3.5 MoE variant',
    };
  }
  if (/\bqwen\s*2\.5\s*max\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen2.5-Max (offiziell Large-Scale MoE)',
      reasonEn: 'Alibaba Qwen2.5-Max (official large-scale MoE)',
    };
  }
  if (/\bmistral\s+large\s*3\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Mistral Large 3 (675B/41B Sparse MoE)',
      reasonEn: 'Mistral Large 3 (675B/41B Sparse MoE)',
    };
  }
  if (/\bgrok[-\s]?1\b/i.test(nameLow) && !/\bgrok[-\s]?1\.5\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'xAI Grok-1 (314B Open-Weights MoE)',
      reasonEn: 'xAI Grok-1 (314B open-weights MoE)',
    };
  }
  if (/\bjamba\b/i.test(nameLow) || /\bdbrx\b/i.test(nameLow) || /\barctic\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Offiziell dokumentierte MoE-Architektur',
      reasonEn: 'Officially documented MoE architecture',
    };
  }
  if (/\bmimo[-\s]?v2[-\s]?flash\b/i.test(nameLow) || /\bstep[-\s]?3(?:\.5)?\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Offiziell veröffentlichte MoE-Architektur',
      reasonEn: 'Officially published MoE architecture',
    };
  }
  if (/\bgemini\s*1\.5\s*(pro|flash)\b/i.test(nameLow)) {
    return {
      architecture: 'MoE',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Google Gemini 1.5 Technical Report (Sparse MoE)',
      reasonEn: 'Google Gemini 1.5 Technical Report (Sparse MoE)',
    };
  }

  // 4. Verified Dense families (officially documented)
  if (/\bllama\s*(2|3(?:\.[123])?)\b/i.test(nameLow)) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Meta Llama 2 / 3.x Serie (Dense Transformer)',
      reasonEn: 'Meta Llama 2 / 3.x series (Dense Transformer)',
    };
  }
  if (/\bgemma\s*(?:2|3)?\b/i.test(nameLow) && !/\bgemma\s*4\b/i.test(nameLow)) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Google Gemma 1/2/3 Serie (Dense Transformer)',
      reasonEn: 'Google Gemma 1/2/3 series (Dense Transformer)',
    };
  }
  if (/\bqwq[-\s]?32b\b/i.test(nameLow) || (/\bqwq\b/i.test(nameLow) && !/\bmoe\b/i.test(nameLow))) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba QwQ-32B (Dense Transformer)',
      reasonEn: 'Alibaba QwQ-32B (Dense Transformer)',
    };
  }
  if (/\bqwen\s*2(?:\.5)?\b/i.test(nameLow) && !/\b(max|plus|turbo|moe)\b/i.test(nameLow)) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen 2 / 2.5 Serie (Dense Transformer)',
      reasonEn: 'Alibaba Qwen 2 / 2.5 series (Dense Transformer)',
    };
  }
  if (
    /\bqwen\s*3\b/i.test(nameLow) &&
    /\b(0\.6b|1\.7b|4b|8b|14b|32b)\b/i.test(nameLow) &&
    !/\ba\d+b\b/i.test(nameLow)
  ) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen3 Dense-Variante',
      reasonEn: 'Alibaba Qwen3 Dense variant',
    };
  }
  if (
    /\bqwen\s*3\.5\b/i.test(nameLow) &&
    /\b(0\.8b|2b|4b|9b|27b)\b/i.test(nameLow) &&
    !/\ba\d+b\b/i.test(nameLow)
  ) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen3.5 Dense-Variante',
      reasonEn: 'Alibaba Qwen3.5 Dense variant',
    };
  }
  if (
    /\bphi[-\s]?(2|3|3\.5|4)\b/i.test(nameLow) &&
    !/\bmoe\b/i.test(nameLow)
  ) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Microsoft Phi Serie (Dense Transformer)',
      reasonEn: 'Microsoft Phi series (Dense Transformer)',
    };
  }
  if (
    /\b(mistral\s+7b|mistral\s+nemo|mistral\s+large\s*2\b|mistral\s+large\s*24(07|11)|mistral\s+small\s*(2409|3(\.1|\.2)?)|devstral\s+small|magistral\s+small|codestral\s*22b)\b/i.test(
      nameLow
    )
  ) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Mistral Dense-Modell (offiziell dokumentiert)',
      reasonEn: 'Mistral Dense model (officially documented)',
    };
  }
  if (/\b(command\s*r(\+|plus)?|command\s*a|aya\s*expanse)\b/i.test(nameLow)) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Cohere Command R/A Serie (Dense Transformer)',
      reasonEn: 'Cohere Command R/A series (Dense Transformer)',
    };
  }
  if (
    /\b(olmo\s*2?|tulu\s*3|smollm\s*[23]?|exaone\s*(3(\.5)?|deep)|yi[-\s]?(1\.5|34b|6b)|glm[-\s]?4[-\s]?(9b|32b)|glm[-\s]?z1[-\s]?(9b|32b))\b/i.test(
      nameLow
    )
  ) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Offiziell dokumentiertes Dense-Modell',
      reasonEn: 'Officially documented Dense model',
    };
  }
  if (
    /\bgpt[-\s]?3(\.5)?\b/i.test(nameLow) ||
    /\bpalm\s*2\b/i.test(nameLow) ||
    (companyLow.includes('nvidia') && /\bnemotron[-\s]?(4|3\.1|3\.3)\b/i.test(nameLow))
  ) {
    return {
      architecture: 'Dense',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Dokumentierte Dense-Transformer-Architektur',
      reasonEn: 'Documented Dense Transformer architecture',
    };
  }

  return null;
}

const GEMINI_ARCH_SCHEMA = {
  type: 'object',
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sheetRowNumber: { type: 'integer' },
          architecture: {
            type: 'string',
            enum: ['Dense', 'Dense-Looped', 'MoE', 'MoE-Looped', 'Unknown'],
          },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          reasonDe: { type: 'string' },
          reasonEn: { type: 'string' },
        },
        required: ['sheetRowNumber', 'architecture', 'confidence', 'reasonDe', 'reasonEn'],
      },
    },
  },
  required: ['decisions'],
};

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function isKnownUndisclosedClosedModel(row: ArchitectureAuditInputRow): boolean {
  if (row.openWeights === true) return false;
  const nameLow = `${row.displayName || ''} ${row.aaModelName || ''} ${row.apiModelName || ''}`.toLowerCase();
  if (/\bgpt[-\s]?oss\b/.test(nameLow)) return false;
  if (/\bgemini\s*1\.5\b/.test(nameLow)) return false;
  if (/\b(moe|looped|dense)\b/.test(nameLow)) return false;
  return (
    /\bclaude\b/.test(nameLow) ||
    /\bgpt[-\s]?(?:4|4o|4\.1|4\.5|[5-7](?:\.\d+)?|ada|marigold|saffron)\b/.test(nameLow) ||
    /\bo[134](?:[-\s]?(?:mini|pro|preview|high|low|medium))?\b/.test(nameLow) ||
    /\bgemini\s*(?:1\.0|[2-5](?:\.\d+)?)\b/.test(nameLow) ||
    /\bgrok[-\s]?(?:1\.5|[2-5](?:\.\d+)?)\b/.test(nameLow) ||
    /\bmuse\s+(?:spark|wonder)\b/.test(nameLow) ||
    /\bamazon\s+nova\b|\bnova\s+(?:2(?:\.\d+)?|micro|lite|pro|premier|omni)\b/.test(nameLow) ||
    /\bperplexity\s+sonar\b|\bsonar[-\s]?(?:pro|reasoning|deep)\b/.test(nameLow) ||
    /^(?:bard|deepl|linguee|translate|babel\s*fish|deep\s*blue|eliza|siri|alexa|cortana|watson|assistant\s*&\s*alphago|bert\s*&\s*alphafold)\b/.test(
      (row.displayName || '').trim().toLowerCase()
    )
  );
}

async function classifyRemainingWithGemini(
  unresolvedRows: ArchitectureAuditInputRow[],
  deadlineMs: number
): Promise<
  Map<
    number,
    {
      architecture: '' | ModelArchitecture;
      confidence: 'high' | 'medium' | 'low';
      reasonDe: string;
      reasonEn: string;
    }
  >
> {
  const results = new Map<
    number,
    {
      architecture: '' | ModelArchitecture;
      confidence: 'high' | 'medium' | 'low';
      reasonDe: string;
      reasonEn: string;
    }
  >();
  if (unresolvedRows.length === 0 || Date.now() >= deadlineMs) return results;

  const ai = getOptionalGeminiClient();
  if (!ai) return results;

  const batches: ArchitectureAuditInputRow[][] = [];
  for (let start = 0; start < unresolvedRows.length; start += GEMINI_BATCH_SIZE) {
    batches.push(unresolvedRows.slice(start, start + GEMINI_BATCH_SIZE));
  }

  let cursor = 0;
  const workers = Array.from(
    { length: Math.min(GEMINI_CONCURRENCY, batches.length) },
    async () => {
      while (cursor < batches.length) {
        if (Date.now() >= deadlineMs) return;
        const batch = batches[cursor++];
        const compactPayload = batch.map((r) => ({
          sheetRowNumber: r.sheetRowNumber,
          name: r.displayName,
          company: r.companyName,
          releaseDate: r.releaseDate || '',
          openWeights: r.openWeights,
          apiModelName: r.apiModelName || '',
          storyline: (r.storyline || '').slice(0, 120),
        }));

        const prompt = `Classify the neural network architecture of each AI language model below into one of:
- "Dense": Officially confirmed Dense Transformer (all parameters active per token)
- "Dense-Looped": Officially confirmed Looped / Recurrent-Depth Dense Transformer
- "MoE": Officially confirmed Mixture-of-Experts (Sparse MoE)
- "MoE-Looped": Officially confirmed Looped / Recurrent-Depth MoE (e.g., Inkling 2 Mini)
- "Unknown": Architecture was NOT officially disclosed by the lab, or you are not sure.

CRITICAL RULES:
- NEVER guess or rely on unconfirmed rumors for closed-weights frontier models!
- For closed-weights models whose architecture has NOT been officially published (e.g., Claude 3/3.5/3.7/4/5, GPT-4/4o/4.5/5, o1/o3/o4, Grok 2/3/4, Gemini 2/2.5/3, Amazon Nova, Perplexity Sonar, Muse proprietary), ALWAYS return "Unknown" with confidence "low".
- Only return "Dense" / "MoE" / "Dense-Looped" / "MoE-Looped" when officially documented (open-weights checkpoints, technical reports, or official announcements).
- Keep reasonDe and reasonEn concise (<= 75 chars).

Models to classify:
${JSON.stringify(compactPayload)}

Return strictly JSON matching the schema.`;

        const batchErrors: string[] = [];
        let batchSucceeded = false;

        // Skip models currently cooling down after a 429 quota error (unless all models are cooling down,
        // in which case try the last fallback once).
        const candidateModels = AUDIT_GEMINI_MODELS.filter((m) => !isGeminiModelCoolingDown(m));
        const modelsToTry =
          candidateModels.length > 0
            ? candidateModels
            : [AUDIT_GEMINI_MODELS[AUDIT_GEMINI_MODELS.length - 1]];

        for (const modelName of modelsToTry) {
          const remainingMs = deadlineMs - Date.now();
          if (remainingMs < 3_000) return;
          const callTimeoutMs = Math.min(GEMINI_CALL_TIMEOUT_MS, remainingMs);
          // 'minimal' is supported on gemini-helium and gemini-3.5-flash-lite for lowest latency;
          // gemini-4-hydrogen requires at least 'low'.
          const thinkingLevel = modelName === 'gemini-4-hydrogen' ? 'low' : 'minimal';
          try {
            // Pass maxRetries: 0 so a 429 daily-quota error fails in ~120ms and immediately falls back
            // to the next model instead of blocking ~32s inside the SDK's default retry backoff.
            const interaction = await withTimeout(
              ai.interactions.create(
                {
                  model: modelName,
                  input: prompt,
                  system_instruction:
                    'You are a rigorous AI architecture registry curator. Only assign Dense, Dense-Looped, MoE, or MoE-Looped when officially confirmed; otherwise strictly return Unknown. Return valid JSON only.',
                  generation_config: { thinking_level: thinkingLevel },
                  response_format: {
                    type: 'text',
                    mime_type: 'application/json',
                    schema: GEMINI_ARCH_SCHEMA as unknown as Record<string, unknown>,
                  },
                  store: false,
                },
                { maxRetries: 0 }
              ),
              callTimeoutMs,
              `Gemini architecture batch (${modelName})`
            );

            const rawText = interaction.output_text || '';
            const parsed = extractJsonObject(rawText);
            const list = Array.isArray(parsed?.decisions)
              ? (parsed.decisions as Array<{
                  sheetRowNumber?: unknown;
                  architecture?: unknown;
                  confidence?: unknown;
                  reasonDe?: unknown;
                  reasonEn?: unknown;
                }>)
              : [];

            if (list.length === 0) {
              batchErrors.push(`${modelName}: empty decisions list`);
              continue;
            }

            for (const item of list) {
              const rowNum = Number(item.sheetRowNumber);
              if (!Number.isFinite(rowNum)) continue;
              const archRaw = String(item.architecture || '').trim();
              const normalized = normalizeArchitectureValue(archRaw);
              const confRaw = String(item.confidence || 'low').toLowerCase();
              const confidence: 'high' | 'medium' | 'low' =
                confRaw === 'high' || confRaw === 'medium' ? confRaw : 'low';
              // Discard low-confidence Gemini guesses so undisclosed closed models stay cleanly Unknown
              const finalArch: '' | ModelArchitecture =
                normalized && confidence !== 'low' ? normalized : '';
              results.set(rowNum, {
                architecture: finalArch,
                confidence: finalArch ? confidence : 'low',
                reasonDe:
                  String(item.reasonDe || '').trim() ||
                  (finalArch
                    ? `KI-Einschätzung: ${finalArch}`
                    : 'Architektur nicht öffentlich dokumentiert'),
                reasonEn:
                  String(item.reasonEn || '').trim() ||
                  (finalArch
                    ? `AI assessment: ${finalArch}`
                    : 'Architecture not publicly disclosed'),
              });
            }
            batchSucceeded = true;
            break;
          } catch (err) {
            if (isGeminiRateLimitError(err)) {
              markGeminiModelRateLimited(modelName, err);
            }
            batchErrors.push(
              `${modelName}: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }

        if (!batchSucceeded && batchErrors.length > 0) {
          console.warn(
            `[architectureAudit] All Gemini models failed for batch (${batch.length} rows): ${batchErrors.join(' | ')}`
          );
        }
      }
    }
  );
  await Promise.all(workers);

  return results;
}

export async function auditModelArchitectures(
  rows: ArchitectureAuditInputRow[]
): Promise<ArchitectureAuditResponse> {
  const startedAt = Date.now();
  const totalDeadlineMs = startedAt + TOTAL_AUDIT_BUDGET_MS;
  const orCatalog = await getOpenRouterHfCatalog();

  const itemsByRow = new Map<number, ArchitectureAuditItem>();
  const hfCandidates: Array<{ row: ArchitectureAuditInputRow; hfId: string }> = [];
  const unresolvedForGemini: ArchitectureAuditInputRow[] = [];
  const skippedClosedRows: ArchitectureAuditInputRow[] = [];

  for (const row of rows) {
    const currentNorm = normalizeArchitectureValue(row.currentValue);

    // Preserve user-entered Looped tags so an audit never downgrades Dense-Looped -> Dense or MoE-Looped -> MoE
    if (currentNorm === 'Dense-Looped' || currentNorm === 'MoE-Looped') {
      itemsByRow.set(row.sheetRowNumber, {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        openWeights: row.openWeights,
        currentValue: currentNorm,
        proposedValue: currentNorm,
        confidence: 'high',
        source: 'existing_looped',
        reasonDe: 'Bestehender Looped-Eintrag im Sheet (wird beibehalten)',
        reasonEn: 'Existing Looped entry in sheet (preserved)',
      });
      continue;
    }

    // Fast path: check unambiguous deterministic rules first so we don't spend network calls on known families
    const det = resolveDeterministicArchitecture(row);
    if (det) {
      itemsByRow.set(row.sheetRowNumber, {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        openWeights: row.openWeights,
        currentValue: currentNorm,
        proposedValue: det.architecture,
        confidence: det.confidence,
        source: det.source,
        reasonDe: det.reasonDe,
        reasonEn: det.reasonEn,
      });
      continue;
    }

    // Look up HF repo ID (direct link in Sheet OR OpenRouter catalog match)
    let hfId = extractDirectHfRepoId(row);
    if (!hfId) {
      const keys = buildLookupKeys([row.displayName, row.aaModelName, row.apiModelName]);
      for (const k of keys) {
        const hit = orCatalog.hfIdByKey.get(k);
        if (hit) {
          hfId = hit;
          break;
        }
      }
    }

    if (hfId) {
      hfCandidates.push({ row, hfId });
    } else if (isKnownUndisclosedClosedModel(row)) {
      skippedClosedRows.push(row);
    } else {
      unresolvedForGemini.push(row);
    }
  }

  // Stage 2: Fetch Hugging Face config.json in bounded parallel batches under strict time budget
  if (hfCandidates.length > 0) {
    const hfDeadlineMs = Math.min(Date.now() + HF_STAGE_BUDGET_MS, totalDeadlineMs - 20_000);
    let cursor = 0;
    const workers = Array.from(
      { length: Math.min(HF_FETCH_CONCURRENCY, hfCandidates.length) },
      async () => {
        while (cursor < hfCandidates.length) {
          const idx = cursor++;
          const { row, hfId } = hfCandidates[idx];
          if (Date.now() >= hfDeadlineMs) {
            if (isKnownUndisclosedClosedModel(row)) skippedClosedRows.push(row);
            else unresolvedForGemini.push(row);
            continue;
          }
          const currentNorm = normalizeArchitectureValue(row.currentValue);
          const hfHit = await fetchAndClassifyHfConfig(hfId);
          if (hfHit) {
            itemsByRow.set(row.sheetRowNumber, {
              sheetRowNumber: row.sheetRowNumber,
              displayName: row.displayName,
              companyName: row.companyName,
              releaseDate: row.releaseDate,
              openWeights: row.openWeights,
              currentValue: currentNorm,
              proposedValue: hfHit.architecture,
              confidence: 'high',
              source: 'hf_config',
              reasonDe: hfHit.reasonDe,
              reasonEn: hfHit.reasonEn,
              evidence: hfHit.evidence,
            });
          } else if (isKnownUndisclosedClosedModel(row)) {
            skippedClosedRows.push(row);
          } else {
            unresolvedForGemini.push(row);
          }
        }
      }
    );
    await Promise.all(workers);
  }

  // Stage 3: Free-tier Gemini check only for remaining ambiguous rows under strict deadline
  let usedGeminiCount = 0;
  const geminiMap = await classifyRemainingWithGemini(unresolvedForGemini, totalDeadlineMs);
  for (const row of unresolvedForGemini) {
    const currentNorm = normalizeArchitectureValue(row.currentValue);
    const g = geminiMap.get(row.sheetRowNumber);
    if (g && g.architecture) {
      usedGeminiCount++;
      itemsByRow.set(row.sheetRowNumber, {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        openWeights: row.openWeights,
        currentValue: currentNorm,
        proposedValue: g.architecture,
        confidence: g.confidence,
        source: 'gemini_llm',
        reasonDe: g.reasonDe,
        reasonEn: g.reasonEn,
      });
    } else {
      itemsByRow.set(row.sheetRowNumber, {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        openWeights: row.openWeights,
        currentValue: currentNorm,
        proposedValue: currentNorm || '',
        confidence: 'low',
        source: 'unknown',
        reasonDe:
          row.openWeights === false
            ? 'Closed Weights · Architektur nicht öffentlich bestätigt (manuell wählbar)'
            : 'Nicht eindeutig über HF/Regeln ermittelbar (manuell wählbar)',
        reasonEn:
          row.openWeights === false
            ? 'Closed weights · architecture not publicly disclosed (set manually)'
            : 'Could not verify via HF/rules (set manually)',
      });
    }
  }

  for (const row of skippedClosedRows) {
    const currentNorm = normalizeArchitectureValue(row.currentValue);
    itemsByRow.set(row.sheetRowNumber, {
      sheetRowNumber: row.sheetRowNumber,
      displayName: row.displayName,
      companyName: row.companyName,
      releaseDate: row.releaseDate,
      openWeights: row.openWeights,
      currentValue: currentNorm,
      proposedValue: currentNorm || '',
      confidence: 'low',
      source: 'unknown',
      reasonDe: 'Closed Weights · Architektur nicht öffentlich bestätigt (manuell wählbar)',
      reasonEn: 'Closed weights · architecture not publicly disclosed (set manually)',
    });
  }

  const items = rows
    .map((r) => itemsByRow.get(r.sheetRowNumber)!)
    .filter(Boolean)
    .sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);

  const sourceBreakdown: Record<ArchitectureAuditSource, number> = {
    hf_config: 0,
    name_signal: 0,
    known_family: 0,
    gemini_llm: 0,
    existing_looped: 0,
    unknown: 0,
  };

  let denseCount = 0;
  let denseLoopedCount = 0;
  let moeCount = 0;
  let moeLoopedCount = 0;
  let unknownCount = 0;
  let changedOrMissingCount = 0;

  for (const item of items) {
    sourceBreakdown[item.source]++;
    if (item.proposedValue === 'Dense') denseCount++;
    else if (item.proposedValue === 'Dense-Looped') denseLoopedCount++;
    else if (item.proposedValue === 'MoE') moeCount++;
    else if (item.proposedValue === 'MoE-Looped') moeLoopedCount++;
    else unknownCount++;

    if (item.proposedValue && item.currentValue.toLowerCase() !== item.proposedValue.toLowerCase()) {
      changedOrMissingCount++;
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    totalAudited: items.length,
    denseCount,
    denseLoopedCount,
    moeCount,
    moeLoopedCount,
    unknownCount,
    changedOrMissingCount,
    sourceBreakdown,
    usedGeminiCount,
    items,
  };
}
