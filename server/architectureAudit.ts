import {
  areAllGeminiModelsCoolingDown,
  createInteractionWithThinkingFallback,
  extractJsonObject,
  getOptionalGeminiClient,
  isGeminiModelCoolingDown,
  RESEARCH_GEMINI_MODELS,
  type GeminiThinkingLevel,
} from './utils/geminiPolicy.ts';
import { createDiskMapCache } from './utils/diskMapCache.ts';
import { fetchTextWithTimeout } from './utils/monitorBase.ts';
import {
  buildBaseFamilyKey,
  buildLookupKeys,
  buildSameCreatorBatches,
  DEFAULT_RESEARCH_BATCH_SIZE,
  ensureHfEvidenceCachesLoaded,
  fetchHfReadmeExcerptCached,
  getDiscoveredHfRepo,
  getSharedExternalCatalogs,
  normalizeCompanyKey,
  normalizeForKey,
  registerDiscoveredHfRepo,
  searchHfRepoIdCached,
  simpleTextHash,
} from './utils/modelEvidence.ts';
import type {
  ArchitectureAttention,
  ArchitectureAuditInputRow,
  ArchitectureAuditItem,
  ArchitectureAuditResponse,
  ArchitectureAuditSource,
  ArchitectureDecoding,
  ArchitectureDepth,
  ArchitectureRouting,
} from '../src/types/architectureAudit.ts';
import {
  ARCHITECTURE_ERA_CUTOFFS,
  isKnownUndisclosedClosedRow,
  isLegacyNonLlmName,
} from '../src/utils/architectureAuditUtils.ts';

const HF_CONFIG_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const HF_FETCH_CONCURRENCY = 12;
const HF_FETCH_TIMEOUT_MS = 5_000;
const HF_STAGE_BUDGET_MS = 14_000;
const TOTAL_AUDIT_BUDGET_MS = 78_000;
const GEMINI_BATCH_SIZE = DEFAULT_RESEARCH_BATCH_SIZE;
const GEMINI_CONCURRENCY = 2;
const AUDIT_GEMINI_MODELS = RESEARCH_GEMINI_MODELS;
const GEMINI_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

function getArchThinkingConfigForModel(modelName: string): {
  thinkingLevels: GeminiThinkingLevel[];
  timeoutsMs: Partial<Record<GeminiThinkingLevel, number>>;
} {
  if (/gemini-helium/i.test(modelName)) {
    return { thinkingLevels: ['low', 'minimal'], timeoutsMs: { low: 14_000, minimal: 10_000 } };
  }
  // gemini-4-hydrogen does NOT support `minimal` (see server/utils/geminiPolicy.ts)
  return { thinkingLevels: ['low'], timeoutsMs: { low: 28_000 } };
}

interface HfConfigResult {
  routing: ArchitectureRouting;
  depth: ArchitectureDepth;
  decoding: ArchitectureDecoding;
  attention: ArchitectureAttention;
  reasonDe: string;
  reasonEn: string;
  evidence: string;
}

interface HfConfigCacheValue {
  result: HfConfigResult | null;
  partialSummary?: string;
}

interface RowEvidence {
  hfId?: string;
  openRouterDescription?: string;
  hfModelCardExcerpt?: string;
  hfPartialConfig?: string;
  modelsDevHint?: string;
}

interface GeminiRowDecision {
  routing: '' | ArchitectureRouting;
  depth: '' | ArchitectureDepth;
  decoding: '' | ArchitectureDecoding;
  attention: '' | ArchitectureAttention;
  confidence: 'high' | 'medium' | 'low';
  reasonDe: string;
  reasonEn: string;
}

const hfConfigCache = createDiskMapCache<HfConfigCacheValue>({
  filename: 'science-iq-arch-hf-config-cache-v1.json',
  ttlMs: 7 * HF_CONFIG_CACHE_TTL_MS,
  maxEntries: 1500,
});
const geminiArchDecisionCache = createDiskMapCache<GeminiRowDecision>({
  filename: 'science-iq-arch-ai-cache-v1.json',
  ttlMs: 7 * GEMINI_CACHE_TTL_MS,
  maxEntries: 2000,
});



function splitRoutingAndLegacyDepth(raw: string | undefined): {
  routing: '' | ArchitectureRouting;
  impliedDepth: '' | ArchitectureDepth;
} {
  const s = (raw || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!s) return { routing: '', impliedDepth: '' };
  if (s === 'dense') return { routing: 'Dense', impliedDepth: '' };
  if (s === 'dense?' || s === 'dense-?') return { routing: 'Dense?', impliedDepth: '' };
  if (s === 'dense-looped' || s === 'looped-dense') return { routing: 'Dense', impliedDepth: 'Looped' };
  if (s === 'moe' || s === 'mixture-of-experts' || s === 'sparse-moe') return { routing: 'MoE', impliedDepth: '' };
  if (s === 'moe?' || s === 'moe-?' || s === 'sparse-moe?') return { routing: 'MoE?', impliedDepth: '' };
  if (s === 'moe-looped' || s === 'looped-moe' || s === 'sparse-moe-looped') {
    return { routing: 'MoE', impliedDepth: 'Looped' };
  }
  return { routing: '', impliedDepth: '' };
}

function normalizeDepthValue(raw: string | undefined): '' | ArchitectureDepth {
  const s = (raw || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!s) return '';
  if (s === 'looped' || s === 'recurrent' || s === 'recurrent-depth') return 'Looped';
  if (s === 'looped?') return 'Looped?';
  if (s === 'standard' || s === 'non-looped' || s === 'nonlooped' || s === 'not-looped' || s === 'flat') {
    return 'Standard';
  }
  if (s === 'standard?' || s === 'non-looped?' || s === 'nonlooped?') return 'Standard?';
  return '';
}

function normalizeDecodingValue(raw: string | undefined): '' | ArchitectureDecoding {
  const s = (raw || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!s) return '';
  if (s === 'ar' || s === 'autoregressive' || s === 'auto-regressive') return 'AR';
  if (s === 'ar?' || s === 'autoregressive?') return 'AR?';
  if (s === 'diffusion' || s === 'dllm' || s === 'masked-diffusion' || s === 'discrete-diffusion') {
    return 'Diffusion';
  }
  if (s === 'diffusion?' || s === 'dllm?') return 'Diffusion?';
  if (
    s === 'hybrid' ||
    s === 'block-diff' ||
    s === 'block-diffusion' ||
    s === 'blockdiffusion' ||
    s === 'semi-ar' ||
    s === 'semi-autoregressive' ||
    s === 'bd3-lm' ||
    s === 'bd3lm' ||
    s === 'ar-diffusion'
  ) {
    return 'Hybrid';
  }
  if (
    s === 'hybrid?' ||
    s === 'block-diff?' ||
    s === 'block-diffusion?' ||
    s === 'semi-ar?'
  ) {
    return 'Hybrid?';
  }
  return '';
}

function normalizeAttentionValue(raw: string | undefined): '' | ArchitectureAttention {
  const s = (raw || '').trim().toLowerCase().replace(/[_\s]+/g, '');
  if (!s) return '';
  if (s === 'full' || s === 'standard' || s === 'softmax' || s === 'gqa' || s === 'mha' || s === 'mqa') return 'Full';
  if (s === 'full?' || s === 'standard?') return 'Full?';
  if (s === 'mla' || s === 'latent' || s === 'multiheadlatent') return 'MLA';
  if (s === 'mla?') return 'MLA?';
  if (s === 'sparse' || s === 'sliding' || s === 'slidingwindow' || s === 'swa' || s === 'nsa' || s === 'irope') {
    return 'Sparse';
  }
  if (s === 'sparse?' || s === 'sliding?' || s === 'swa?') return 'Sparse?';
  if (
    s === 'linear/hybrid' ||
    s === 'linear' ||
    s === 'hybrid' ||
    s === 'ssm' ||
    s === 'mamba' ||
    s === 'deltanet' ||
    s === 'lightning'
  ) {
    return 'Linear/Hybrid';
  }
  if (s === 'linear/hybrid?' || s === 'linear?' || s === 'hybrid?' || s === 'ssm?') {
    return 'Linear/Hybrid?';
  }
  return '';
}

function asEstimated<T extends string>(val: T | ''): T | '' {
  if (!val) return '';
  return (val.endsWith('?') ? val : `${val}?`) as T;
}

function extractDirectHfRepoId(row: ArchitectureAuditInputRow): string | null {
  const urls = `${row.chatLink || ''} ${row.apiLink || ''} ${row.storyline || ''}`;
  const m = urls.match(/https?:\/\/huggingface\.co\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)/i);
  if (m && m[1] && !/^(spaces|datasets|docs|chat)\//i.test(m[1])) {
    return m[1].replace(/\.git$/i, '');
  }
  return null;
}

async function searchHfRepoIdFallback(row: ArchitectureAuditInputRow): Promise<string | null> {
  const cachedShared = getDiscoveredHfRepo([row.displayName, row.aaModelName, row.apiModelName]);
  if (cachedShared) return cachedShared;
  const hit = await searchHfRepoIdCached(row.aaModelName || row.displayName, 300);
  if (hit?.repoId) {
    registerDiscoveredHfRepo(
      [row.displayName, row.aaModelName, row.apiModelName],
      hit.repoId,
      hit.downloads
    );
    return hit.repoId;
  }
  return null;
}

/**
 * Classifies a parsed Hugging Face `config.json` object into all 4 orthogonal axes:
 * Routing (Dense / MoE), Depth (Standard / Looped), Decoding (AR / Diffusion), Attention (Full / MLA / Sparse / Linear/Hybrid).
 */
export function classifyHfConfigArchitecture(
  config: Record<string, unknown>,
  hfId: string
): HfConfigResult | null {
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

  const getRaw = (key: string): unknown => {
    if (config[key] !== undefined) return config[key];
    return textCfg ? textCfg[key] : undefined;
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
  const combinedType = `${archStr} ${modelType} ${hfId}`;

  // Depth: looped / recurrent-depth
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
  const depth: ArchitectureDepth = isLooped ? 'Looped' : 'Standard';

  // Decoding: AR vs Hybrid (block/semi-AR diffusion) vs Diffusion
  const isHybridDecoding = /bd3[-_]?lm|sdar|block[-_]?diffus|semi[-_]?ar[-_]?diffus/i.test(
    combinedType
  );
  const isDiffusion =
    /llada|dream\b|mdlm|sedd|diffusion_?lm|diffullm|mercury/i.test(combinedType) ||
    (getNum('mask_token_id') !== null && /diffus|llada|dream/i.test(combinedType));
  const decoding: ArchitectureDecoding = isHybridDecoding
    ? 'Hybrid'
    : isDiffusion
    ? 'Diffusion'
    : 'AR';

  // Attention / Sequence Mixer
  const layerTypesRaw = getRaw('layer_types');
  const layerTypesStr = Array.isArray(layerTypesRaw) ? layerTypesRaw.join(' ').toLowerCase() : '';
  const hasMla =
    (getNum('kv_lora_rank') ?? 0) > 0 ||
    (getNum('q_lora_rank') ?? 0) > 0 ||
    /deepseek_?v[234]|deepseekv[234]/i.test(`${archStr} ${modelType}`);
  const hasLinearHybrid =
    /linear_attention|mamba|ssm|delta_?net|recurrent|rwkv/i.test(layerTypesStr) ||
    Boolean(getRaw('hybrid_override_pattern')) ||
    (getNum('mamba_d_state') ?? 0) > 0 ||
    (getNum('linear_conv_kernel_dim') ?? 0) > 0 ||
    /jamba|zamba|bamba|nemotron_?h|minimax_?01|qwen3_?next|qwen3_?5|recurrent_?gemma|rwkv/i.test(
      `${archStr} ${modelType}`
    );
  const maxPos = getNum('max_position_embeddings') ?? getNum('max_seq_len') ?? 0;
  const slidingWindow = getNum('sliding_window');
  const useSlidingWindow = getRaw('use_sliding_window');
  const hasSparse =
    (useSlidingWindow === true && slidingWindow !== null && slidingWindow > 0 && (maxPos === 0 || slidingWindow < maxPos)) ||
    (getNum('attention_chunk_size') ?? 0) > 0 ||
    (getNum('num_sparse_layers') ?? 0) > 0 ||
    getBool('use_nsa') ||
    /gemma2|gemma3|llama4/i.test(`${archStr} ${modelType}`) ||
    /sliding_attention/i.test(layerTypesStr);

  const attention: ArchitectureAttention = hasMla
    ? 'MLA'
    : hasLinearHybrid
    ? 'Linear/Hybrid'
    : hasSparse
    ? 'Sparse'
    : 'Full';

  // Routing: MoE vs Dense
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
    const expertInfo =
      expertCount && expertCount > 1
        ? `${expertCount} Experts${expertsPerTok ? ` (top-${expertsPerTok})` : ''}`
        : modelType || archStr || 'MoE';
    return {
      routing: 'MoE',
      depth,
      decoding,
      attention,
      reasonDe: `HF config: ${expertInfo} · ${attention}`,
      reasonEn: `HF config: ${expertInfo} · ${attention}`,
      evidence: `huggingface.co/${hfId}`,
    };
  }

  const knownDenseType =
    /^(llama|mistral|mistral3|gemma|gemma2|gemma3|gemma3_text|qwen|qwen2|qwen2_vl|qwen2_5_vl|qwen3|qwen3_vl|phi|phi3|phi4|cohere|cohere2|command|olmo|olmo2|internlm|internlm2|yi|granite|nemotron|exaone|baichuan|chatglm|glm|glm4|gpt2|gpt_neox|falcon|mpt|starcoder2|smollm|smollm3|mllama|pixtral|llada|dream)$/i.test(
      modelType
    );
  const hasStandardTransformerDims =
    (getNum('num_hidden_layers') ?? 0) > 0 && (getNum('hidden_size') ?? 0) > 0;

  if (knownDenseType || hasStandardTransformerDims) {
    const typeLabel = modelType || archStr || 'Transformer';
    return {
      routing: 'Dense',
      depth,
      decoding,
      attention,
      reasonDe: `HF config: ${typeLabel} · ${attention}`,
      reasonEn: `HF config: ${typeLabel} · ${attention}`,
      evidence: `huggingface.co/${hfId}`,
    };
  }

  return null;
}

function summarizePartialHfConfig(config: Record<string, unknown>, hfId: string): string {
  const parts: string[] = [`repo=${hfId}`];
  const arch = Array.isArray(config.architectures) ? config.architectures.slice(0, 2).join(',') : '';
  if (arch) parts.push(`arch=${arch}`);
  if (typeof config.model_type === 'string' && config.model_type.trim()) {
    parts.push(`model_type=${config.model_type.trim()}`);
  }
  if (typeof config.num_hidden_layers === 'number') parts.push(`layers=${config.num_hidden_layers}`);
  if (typeof config.hidden_size === 'number') parts.push(`hidden=${config.hidden_size}`);
  return parts.join('; ');
}

const ARCH_README_REGEX =
  /\b(moe|mixture[\s-]+of[\s-]+experts|dense|active\s+param|total\s+param|loop(?:ed)?|recurrent|diffusion|block[-\s]?diffus|semi[-\s]?ar|mla|latent\s+attention|sliding[\s-]+window|sparse\s+attention|linear\s+attention|mamba|ssm|deltanet|gated\s+delta|hybrid|architecture|backbone|routed\s+expert|transformer)\b/i;

async function fetchAndClassifyHfConfig(hfId: string): Promise<HfConfigCacheValue['result']> {
  await hfConfigCache.ensureLoaded();
  const cached = hfConfigCache.get(hfId);
  if (cached !== undefined) {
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
      hfConfigCache.set(hfId, { result: null });
      return null;
    }
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const classified = classifyHfConfigArchitecture(parsed, hfId);
    const partialSummary = summarizePartialHfConfig(parsed, hfId);
    hfConfigCache.set(hfId, { result: classified, partialSummary });
    return classified;
  } catch {
    hfConfigCache.set(hfId, { result: null });
    return null;
  }
}

function isKnownResearchMoeException(row: ArchitectureAuditInputRow): boolean {
  const nameLow = `${row.displayName || ''} ${row.aaModelName || ''}`.toLowerCase();
  return /\b(glam|switch|st[-\s]?moe|ernie\s*3\.0)\b/.test(nameLow);
}

/**
 * Only preserve an existing Sheet `Looped` flag when it is not an undisclosed closed model
 * and does not violate the commercial Looped era cutoff (2025-01-01).
 */
function shouldPreserveExistingLooped(
  row: ArchitectureAuditInputRow,
  impliedDepth: '' | ArchitectureDepth,
  currentDepth: '' | ArchitectureDepth
): boolean {
  const hasLooped = impliedDepth === 'Looped' || currentDepth === 'Looped' || currentDepth === 'Looped?';
  if (!hasLooped) return false;
  if (row.openWeights === false && !/\bloop(?:ed)?\b/i.test(row.displayName || '')) return false;
  if (isKnownUndisclosedClosedRow(row)) return false;
  const rel = (row.releaseDate || '').trim();
  if (rel && rel < ARCHITECTURE_ERA_CUTOFFS.looped) return false;
  return true;
}

/**
 * Clamps unverified/LLM-inferred architecture values so they never violate
 * earliest commercial LLM adoption dates.
 */
function applyEraCutoffs(
  row: ArchitectureAuditInputRow,
  vals: {
    routing: '' | ArchitectureRouting;
    depth: '' | ArchitectureDepth;
    decoding: '' | ArchitectureDecoding;
    attention: '' | ArchitectureAttention;
  }
): {
  routing: '' | ArchitectureRouting;
  depth: '' | ArchitectureDepth;
  decoding: '' | ArchitectureDecoding;
  attention: '' | ArchitectureAttention;
} {
  const rel = (row.releaseDate || '').trim();
  if (!rel) return vals;
  const nameLow = `${row.displayName || ''} ${row.aaModelName || ''}`.toLowerCase();

  let { routing, depth, decoding, attention } = vals;

  if (
    (routing === 'MoE' || routing === 'MoE?') &&
    !isKnownResearchMoeException(row)
  ) {
    if (rel < ARCHITECTURE_ERA_CUTOFFS.moeClosedEstimate) {
      routing = 'Dense?';
    } else if (routing === 'MoE' && rel < ARCHITECTURE_ERA_CUTOFFS.moeCommercial) {
      routing = 'MoE?';
    }
  }

  if ((depth === 'Looped' || depth === 'Looped?') && rel < ARCHITECTURE_ERA_CUTOFFS.looped) {
    depth = 'Standard';
  }

  if (
    (decoding === 'Diffusion' ||
      decoding === 'Diffusion?' ||
      decoding === 'Hybrid' ||
      decoding === 'Hybrid?') &&
    rel < ARCHITECTURE_ERA_CUTOFFS.diffusion
  ) {
    decoding = 'AR';
  }

  if ((attention === 'MLA' || attention === 'MLA?') && rel < ARCHITECTURE_ERA_CUTOFFS.mla) {
    attention = '';
  }

  if (
    (attention === 'Linear/Hybrid' || attention === 'Linear/Hybrid?') &&
    rel < ARCHITECTURE_ERA_CUTOFFS.linearHybrid &&
    !/\brwkv\b/.test(nameLow)
  ) {
    attention = '';
  }

  if (
    (attention === 'Sparse' || attention === 'Sparse?') &&
    rel < ARCHITECTURE_ERA_CUTOFFS.sparse
  ) {
    attention = '';
  }

  return { routing, depth, decoding, attention };
}

interface PartialDeterministicResult {
  routing?: ArchitectureRouting;
  depth?: ArchitectureDepth;
  decoding?: ArchitectureDecoding;
  attention?: ArchitectureAttention;
  source: 'name_signal' | 'known_family';
  confidence: 'high' | 'medium';
  reasonDe: string;
  reasonEn: string;
}

/**
 * Resolves officially documented signals across all 4 orthogonal axes without guessing.
 */
export function resolveDeterministicArchitecture(
  row: ArchitectureAuditInputRow
): PartialDeterministicResult | null {
  const combinedName = `${row.displayName || ''} ${row.aaModelName || ''} ${row.apiModelName || ''}`.trim();
  const nameLow = combinedName.toLowerCase();
  const storyLow = (row.storyline || '').toLowerCase();
  const companyLow = (row.companyName || '').toLowerCase();

  // Diffusion LLM families (Inception Mercury, LLaDA, Dream, Gemini Diffusion)
  if (/\bmercury\b/i.test(nameLow) && (companyLow.includes('inception') || !companyLow)) {
    return {
      decoding: 'Diffusion',
      depth: 'Standard',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Inception Mercury (Diffusions-LLM; Routing nicht offengelegt)',
      reasonEn: 'Inception Mercury (diffusion LLM; routing undisclosed)',
    };
  }
  if (/\b(llada|dream[-\s]?\d|diffullm)\b/i.test(nameLow)) {
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'Diffusion',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Offizielles Open-Weights-Diffusions-LLM',
      reasonEn: 'Official open-weights diffusion LLM',
    };
  }
  if (/\bgemini\s+diffusion\b/i.test(nameLow)) {
    return {
      decoding: 'Diffusion',
      depth: 'Standard',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Google Gemini Diffusion (Diffusions-LLM)',
      reasonEn: 'Google Gemini Diffusion (diffusion LLM)',
    };
  }

  // Confirmed Looped / Recurrent-Depth families
  if (/\binkling\s*2\s*mini\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Looped',
      decoding: 'AR',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Thinking Machines Inkling 2 Mini (offiziell Looped MoE)',
      reasonEn: 'Thinking Machines Inkling 2 Mini (official Looped MoE)',
    };
  }
  if (/\b(ouro|dory|huginn)[-\s]?\d/i.test(nameLow)) {
    return {
      routing: 'Dense',
      depth: 'Looped',
      decoding: 'AR',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Offiziell bestätigtes Looped-Dense-Modell',
      reasonEn: 'Officially confirmed Looped Dense model',
    };
  }

  // Explicit Subquadratic / SSM / Linear-Hybrid vendor signal
  if (/\bsubq\b/i.test(nameLow) || companyLow.includes('subquadratic')) {
    return {
      attention: 'Linear/Hybrid',
      decoding: 'AR',
      source: 'known_family',
      confidence: 'medium',
      reasonDe: 'Subquadratic-Architektur (subquadratische/lineare Attention)',
      reasonEn: 'Subquadratic architecture (linear/subquadratic attention)',
    };
  }

  // Explicit name patterns for MoE (orthogonal to Diffusion & Looped flags)
  const isDiffusionSignal = /diffusion|\bdllm\b|\bllada\b|\bdream[-\s]?\d|diffullm/i.test(
    `${nameLow} ${storyLow}`
  );
  const activeParamMatch = combinedName.match(/\b(\d+(?:\.\d+)?b)[-\s]+(a\d+(?:\.\d+)?b)\b/i);
  if (activeParamMatch) {
    const isLooped = /\bloop(?:ed)?\b/i.test(`${nameLow} ${storyLow}`);
    return {
      routing: 'MoE',
      depth: isLooped ? 'Looped' : 'Standard',
      decoding: isDiffusionSignal ? 'Diffusion' : 'AR',
      source: 'name_signal',
      confidence: 'high',
      reasonDe: `Aktive-Parameter-Schema (${activeParamMatch[0]})${isDiffusionSignal ? ' · Diffusion' : ''}`,
      reasonEn: `Active-parameter pattern (${activeParamMatch[0]})${isDiffusionSignal ? ' · Diffusion' : ''}`,
    };
  }
  const expertMulMatch = combinedName.match(/\b(\d+x\d+(?:\.\d+)?b)\b/i);
  if (expertMulMatch) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: isDiffusionSignal ? 'Diffusion' : 'AR',
      source: 'name_signal',
      confidence: 'high',
      reasonDe: `Experten-Schema (${expertMulMatch[1]})`,
      reasonEn: `Expert-count pattern (${expertMulMatch[1]})`,
    };
  }
  if (/\bmoe\b/i.test(nameLow) || /\bmixture[\s-]+of[\s-]+experts\b/i.test(storyLow)) {
    const isLooped = /\bloop(?:ed)?\b/i.test(`${nameLow} ${storyLow}`);
    return {
      routing: 'MoE',
      depth: isLooped ? 'Looped' : 'Standard',
      decoding: isDiffusionSignal ? 'Diffusion' : 'AR',
      source: 'name_signal',
      confidence: 'high',
      reasonDe: 'Expliziter MoE-Hinweis',
      reasonEn: 'Explicit MoE signal',
    };
  }

  // Verified MoE families
  if (/\bmixtral\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Mistral Mixtral (Sparse MoE)',
      reasonEn: 'Mistral Mixtral (Sparse MoE)',
    };
  }
  if (/\bdeepseek\b/i.test(nameLow)) {
    if (/\bdistill\b/i.test(nameLow)) {
      return {
        routing: 'Dense',
        depth: 'Standard',
        decoding: 'AR',
        attention: 'Full',
        source: 'known_family',
        confidence: 'high',
        reasonDe: 'DeepSeek-R1-Distill (Dense Llama/Qwen)',
        reasonEn: 'DeepSeek-R1-Distill (Dense Llama/Qwen)',
      };
    }
    if (/\b(v2|v2\.5|v3|v3\.1|v3\.2|v4|v4\.1|r1)\b/i.test(nameLow)) {
      return {
        routing: 'MoE',
        depth: 'Standard',
        decoding: 'AR',
        attention: 'MLA',
        source: 'known_family',
        confidence: 'high',
        reasonDe: 'DeepSeek V2/V3/R1/V4 (DeepSeekMoE + MLA)',
        reasonEn: 'DeepSeek V2/V3/R1/V4 (DeepSeekMoE + MLA)',
      };
    }
  }
  if (/\bllama\s*4\b/i.test(nameLow) || /\bllama[-\s]?4[-\s]?(scout|maverick|behemoth)\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Sparse',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Meta Llama 4 (Sparse MoE, iRoPE/Chunked)',
      reasonEn: 'Meta Llama 4 (Sparse MoE, iRoPE/chunked)',
    };
  }
  if (/\bgpt[-\s]?oss\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Sparse',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'OpenAI gpt-oss (Sparse MoE)',
      reasonEn: 'OpenAI gpt-oss (Sparse MoE)',
    };
  }
  if (/\bkimi\s*k2(?:\.\d+)?\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'MLA',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Moonshot Kimi K2 (Sparse MoE + MLA)',
      reasonEn: 'Moonshot Kimi K2 (Sparse MoE + MLA)',
    };
  }
  if (/\bglm[-\s]?(4\.5|4\.6|4\.7|5(?:\.\d+)?)\b/i.test(nameLow)) {
    const isGlm5 = /\bglm[-\s]?5\b/i.test(nameLow);
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      ...(isGlm5 ? { attention: 'MLA' as const } : {}),
      source: 'known_family',
      confidence: 'high',
      reasonDe: isGlm5 ? 'Z.ai GLM-5 Serie (MoE + MLA)' : 'Z.ai GLM-4.5–4.7 Serie (MoE)',
      reasonEn: isGlm5 ? 'Z.ai GLM-5 series (MoE + MLA)' : 'Z.ai GLM-4.5–4.7 series (MoE)',
    };
  }
  if (/\bminimax[-\s]?(01|text[-\s]?01|m1|m2(?:\.\d+)?)\b/i.test(nameLow)) {
    const isHybrid = /\b(01|text[-\s]?01|m1)\b/i.test(nameLow);
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      ...(isHybrid ? { attention: 'Linear/Hybrid' as const } : {}),
      source: 'known_family',
      confidence: 'high',
      reasonDe: isHybrid
        ? 'MiniMax 01/M1 (MoE + Lightning Attention Hybrid)'
        : 'MiniMax M2 Serie (MoE)',
      reasonEn: isHybrid
        ? 'MiniMax 01/M1 (MoE + Lightning Attention hybrid)'
        : 'MiniMax M2 series (MoE)',
    };
  }
  if (/\bqwen\s*3\b/i.test(nameLow) && /\b(235b|30b|480b|next|max|coder\s*480b)\b/i.test(nameLow)) {
    const isHybrid = /\bnext\b/i.test(nameLow);
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: isHybrid ? 'Linear/Hybrid' : 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: isHybrid ? 'Alibaba Qwen3-Next (MoE + DeltaNet Hybrid)' : 'Alibaba Qwen3 MoE',
      reasonEn: isHybrid ? 'Alibaba Qwen3-Next (MoE + DeltaNet hybrid)' : 'Alibaba Qwen3 MoE',
    };
  }
  if (/\bqwen\s*3\.5\b/i.test(nameLow) && /\b(397b|122b|35b|plus|flash|max)\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Linear/Hybrid',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen3.5 MoE (Gated DeltaNet Hybrid)',
      reasonEn: 'Alibaba Qwen3.5 MoE (Gated DeltaNet hybrid)',
    };
  }
  if (/\bqwen\s*2\.5\s*max\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen2.5-Max (Large-Scale MoE)',
      reasonEn: 'Alibaba Qwen2.5-Max (large-scale MoE)',
    };
  }
  if (/\bmistral\s+large\s*3\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'MLA',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Mistral Large 3 (Sparse MoE + MLA)',
      reasonEn: 'Mistral Large 3 (Sparse MoE + MLA)',
    };
  }
  if (/\bgrok[-\s]?1\b/i.test(nameLow) && !/\bgrok[-\s]?1\.5\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'xAI Grok-1 (314B MoE)',
      reasonEn: 'xAI Grok-1 (314B MoE)',
    };
  }
  if (/\bjamba\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Linear/Hybrid',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'AI21 Jamba (MoE + Mamba/Attention Hybrid)',
      reasonEn: 'AI21 Jamba (MoE + Mamba/Attention hybrid)',
    };
  }
  if (/\bdbrx\b/i.test(nameLow) || /\barctic\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Offiziell dokumentierte MoE-Architektur',
      reasonEn: 'Officially documented MoE architecture',
    };
  }
  if (/\bmimo[-\s]?v2[-\s]?flash\b/i.test(nameLow) || /\bstep[-\s]?3(?:\.5)?\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Offiziell veröffentlichte MoE-Architektur',
      reasonEn: 'Officially published MoE architecture',
    };
  }
  if (/\bgemini\s*1\.5\s*(pro|flash)\b/i.test(nameLow) && !/\b8b\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Google Gemini 1.5 Technical Report (Sparse MoE)',
      reasonEn: 'Google Gemini 1.5 Technical Report (Sparse MoE)',
    };
  }

  // Verified Dense families
  if (/\bllama\s*(2|3(?:\.[123])?)\b/i.test(nameLow)) {
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Meta Llama 2 / 3.x (Dense, Full Attention)',
      reasonEn: 'Meta Llama 2 / 3.x (Dense, Full Attention)',
    };
  }
  if (/\bgemma\s*(?:2|3)?\b/i.test(nameLow) && !/\bgemma\s*4\b/i.test(nameLow)) {
    const isGemma23 = /\bgemma\s*[23]\b/i.test(nameLow);
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: isGemma23 ? 'Sparse' : 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: isGemma23
        ? 'Google Gemma 2/3 (Dense, Sliding-Window/Global)'
        : 'Google Gemma 1 (Dense)',
      reasonEn: isGemma23
        ? 'Google Gemma 2/3 (Dense, sliding-window/global)'
        : 'Google Gemma 1 (Dense)',
    };
  }
  if (/\bqwq[-\s]?32b\b/i.test(nameLow) || (/\bqwq\b/i.test(nameLow) && !/\bmoe\b/i.test(nameLow))) {
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba QwQ-32B (Dense)',
      reasonEn: 'Alibaba QwQ-32B (Dense)',
    };
  }
  if (/\bqwen\s*2(?:\.5)?\b/i.test(nameLow) && !/\b(max|plus|turbo|moe)\b/i.test(nameLow)) {
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen 2 / 2.5 (Dense)',
      reasonEn: 'Alibaba Qwen 2 / 2.5 (Dense)',
    };
  }
  if (
    /\bqwen\s*3\b/i.test(nameLow) &&
    /\b(0\.6b|1\.7b|4b|8b|14b|32b)\b/i.test(nameLow) &&
    !/\ba\d+b\b/i.test(nameLow)
  ) {
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen3 Dense',
      reasonEn: 'Alibaba Qwen3 Dense',
    };
  }
  if (
    /\bqwen\s*3\.5\b/i.test(nameLow) &&
    /\b(0\.8b|2b|4b|9b|27b)\b/i.test(nameLow) &&
    !/\ba\d+b\b/i.test(nameLow)
  ) {
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Linear/Hybrid',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Alibaba Qwen3.5 Dense (Gated DeltaNet Hybrid)',
      reasonEn: 'Alibaba Qwen3.5 Dense (Gated DeltaNet hybrid)',
    };
  }
  if (/\bphi[-\s]?(2|3|3\.5|4)\b/i.test(nameLow) && !/\bmoe\b/i.test(nameLow)) {
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Microsoft Phi Serie (Dense)',
      reasonEn: 'Microsoft Phi series (Dense)',
    };
  }
  if (
    /\b(mistral\s+7b|mistral\s+nemo|mistral\s+large\s*2\b|mistral\s+large\s*24(07|11)|mistral\s+small\s*(2409|3(\.1|\.2)?)|devstral\s+small|magistral\s+small|codestral\s*22b)\b/i.test(
      nameLow
    )
  ) {
    const isOldMistral7b = /\bmistral\s+7b\b/i.test(nameLow) && !/v0\.[23]/i.test(nameLow);
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: isOldMistral7b ? 'Sparse' : 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Mistral Dense-Modell',
      reasonEn: 'Mistral Dense model',
    };
  }
  if (/\b(command\s*r(\+|plus)?|command\s*a|aya\s*expanse)\b/i.test(nameLow)) {
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Cohere Command R/A (Dense)',
      reasonEn: 'Cohere Command R/A (Dense)',
    };
  }
  if (
    /\b(olmo\s*2?|tulu\s*3|smollm\s*[23]?|exaone\s*(3(\.5)?|deep)|yi[-\s]?(1\.5|34b|6b)|glm[-\s]?4[-\s]?(9b|32b)|glm[-\s]?z1[-\s]?(9b|32b))\b/i.test(
      nameLow
    )
  ) {
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Dokumentiertes Dense-Modell',
      reasonEn: 'Documented Dense model',
    };
  }
  if (
    /\bgpt[-\s]?[123](\.5)?\b/i.test(nameLow) ||
    /\bpalm\s*2\b/i.test(nameLow) ||
    (companyLow.includes('nvidia') && /\bnemotron[-\s]?(4|3\.1|3\.3)\b/i.test(nameLow))
  ) {
    return {
      routing: 'Dense',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Full',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'Dokumentierte Dense-Architektur',
      reasonEn: 'Documented Dense architecture',
    };
  }
  if (companyLow.includes('nvidia') && /\bnemotron[-\s]?(h|3\s+nano|nano\s*3)\b/i.test(nameLow)) {
    return {
      routing: 'MoE',
      depth: 'Standard',
      decoding: 'AR',
      attention: 'Linear/Hybrid',
      source: 'known_family',
      confidence: 'high',
      reasonDe: 'NVIDIA Nemotron-H/3 (Mamba-2 Hybrid)',
      reasonEn: 'NVIDIA Nemotron-H/3 (Mamba-2 hybrid)',
    };
  }

  return null;
}

/**
 * Estimates '?'-marked values strictly for undisclosed closed-weights LLMs based on era & tier.
 * Never returns bare confirmed values and never guesses for legacy non-LLM systems.
 */
function estimateUndisclosedClosedModel(row: ArchitectureAuditInputRow): {
  routing: '' | ArchitectureRouting;
  depth: '' | ArchitectureDepth;
  decoding: '' | ArchitectureDecoding;
  attention: '' | ArchitectureAttention;
  reasonDe: string;
  reasonEn: string;
} {
  if (isLegacyNonLlmName(row.displayName)) {
    return {
      routing: '',
      depth: '',
      decoding: '',
      attention: '',
      reasonDe: 'Kein klassisches LLM (offen lassen)',
      reasonEn: 'Non-LLM legacy system (leave empty)',
    };
  }

  const nameLow = `${row.displayName || ''} ${row.aaModelName || ''} ${row.apiModelName || ''}`.toLowerCase();
  const rel = (row.releaseDate || '').trim();
  const isPreMoeEra = Boolean(rel && rel < ARCHITECTURE_ERA_CUTOFFS.moeClosedEstimate);
  const isPreLoopedDiffusionEra = Boolean(rel && rel < ARCHITECTURE_ERA_CUTOFFS.looped);
  const isSmallTier = /\b(mini|nano|micro|lite|haiku|flash[-\s]?8b|flash[-\s]?lite|small|instant|turbo)\b/i.test(
    nameLow
  );
  const isExplicitDenseNote = /\bdense\b/i.test((row.storyline || '').toLowerCase());

  const routing: ArchitectureRouting = isExplicitDenseNote
    ? 'Dense?'
    : isPreMoeEra
    ? 'Dense?'
    : isSmallTier
    ? 'Dense?'
    : 'MoE?';

  const depth: ArchitectureDepth = isPreLoopedDiffusionEra ? 'Standard' : 'Standard?';
  const decoding: ArchitectureDecoding = isPreLoopedDiffusionEra ? 'AR' : 'AR?';

  const reasonDe = isPreMoeEra
    ? 'Vermutung: vor MoE-Ära (03/2023) · vor 2025 Standard/AR'
    : isSmallTier
    ? 'Vermutung: Kleines/Mini-Modell (nicht offengelegt)'
    : isPreLoopedDiffusionEra
    ? 'Vermutung: Frontier-Ära (nicht offengelegt) · vor 2025 Standard/AR'
    : 'Vermutung: Frontier-Ära (nicht offengelegt)';
  const reasonEn = isPreMoeEra
    ? 'Estimate: pre-MoE era (03/2023) · pre-2025 Standard/AR'
    : isSmallTier
    ? 'Estimate: small/mini tier (undisclosed)'
    : isPreLoopedDiffusionEra
    ? 'Estimate: frontier era (undisclosed) · pre-2025 Standard/AR'
    : 'Estimate: frontier era (undisclosed)';

  return { routing, depth, decoding, attention: '', reasonDe, reasonEn };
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
          routing: {
            type: 'string',
            enum: ['Dense', 'Dense?', 'MoE', 'MoE?', 'Unknown'],
          },
          depth: {
            type: 'string',
            enum: ['Standard', 'Standard?', 'Looped', 'Looped?', 'Unknown'],
          },
          decoding: {
            type: 'string',
            enum: ['AR', 'AR?', 'Diffusion', 'Diffusion?', 'Hybrid', 'Hybrid?', 'Unknown'],
          },
          attention: {
            type: 'string',
            enum: ['Full', 'Full?', 'MLA', 'MLA?', 'Sparse', 'Sparse?', 'Linear/Hybrid', 'Linear/Hybrid?', 'Unknown'],
          },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          reasonDe: { type: 'string' },
          reasonEn: { type: 'string' },
        },
        required: ['sheetRowNumber', 'routing', 'depth', 'decoding', 'attention', 'confidence', 'reasonDe', 'reasonEn'],
      },
    },
  },
  required: ['decisions'],
};

function isKnownUndisclosedClosedModel(row: ArchitectureAuditInputRow): boolean {
  return isKnownUndisclosedClosedRow(row);
}

interface GeminiClassifyResult {
  decisions: Map<number, GeminiRowDecision>;
  cachedRowNumbers: Set<number>;
  failedRowNumbers: Set<number>;
  rateLimited: boolean;
}



async function classifyRemainingWithGemini(
  unresolvedRows: ArchitectureAuditInputRow[],
  evidenceByRow: Map<number, RowEvidence>,
  deadlineMs: number
): Promise<GeminiClassifyResult> {
  const decisions = new Map<number, GeminiRowDecision>();
  const cachedRowNumbers = new Set<number>();
  const failedRowNumbers = new Set<number>();
  if (unresolvedRows.length === 0) {
    return { decisions, cachedRowNumbers, failedRowNumbers, rateLimited: false };
  }

  // First check stable 24h cache keyed by identity + evidence hash
  const uncachedRows: ArchitectureAuditInputRow[] = [];
  const cacheKeyByRow = new Map<number, string>();
  for (const r of unresolvedRows) {
    const ev = evidenceByRow.get(r.sheetRowNumber);
    const evStr = JSON.stringify({
      d: ev?.openRouterDescription || '',
      c: ev?.hfModelCardExcerpt || '',
      p: ev?.hfPartialConfig || '',
      m: ev?.modelsDevHint || '',
      h: ev?.hfId || '',
    });
    const cacheKey = `${normalizeCompanyKey(r.companyName)}|${buildBaseFamilyKey(
      r.companyName,
      r.displayName
    )}|${normalizeForKey(r.displayName)}|${r.openWeights === true ? 'open' : r.openWeights === false ? 'closed' : 'unk'}|${simpleTextHash(evStr)}`;
    cacheKeyByRow.set(r.sheetRowNumber, cacheKey);

    const cached = geminiArchDecisionCache.get(cacheKey);
    if (cached !== undefined) {
      decisions.set(r.sheetRowNumber, cached);
      cachedRowNumbers.add(r.sheetRowNumber);
    } else {
      uncachedRows.push(r);
    }
  }

  if (uncachedRows.length === 0) {
    return { decisions, cachedRowNumbers, failedRowNumbers, rateLimited: false };
  }

  const ai = getOptionalGeminiClient();
  if (!ai) {
    for (const r of uncachedRows) failedRowNumbers.add(r.sheetRowNumber);
    return { decisions, cachedRowNumbers, failedRowNumbers, rateLimited: false };
  }

  if (areAllGeminiModelsCoolingDown(AUDIT_GEMINI_MODELS)) {
    for (const r of uncachedRows) failedRowNumbers.add(r.sheetRowNumber);
    console.info(
      `[architectureAudit] Gemini models paused due to quota/rate limit — skipping ${uncachedRows.length} uncached row(s).`
    );
    return { decisions, cachedRowNumbers, failedRowNumbers, rateLimited: true };
  }

  const batches = buildSameCreatorBatches(uncachedRows, GEMINI_BATCH_SIZE);

  let cursor = 0;
  let cooldownLogged = false;
  let sawRateLimitCooldown = false;
  const workers = Array.from(
    { length: Math.min(GEMINI_CONCURRENCY, batches.length) },
    async () => {
      while (cursor < batches.length) {
        if (Date.now() >= deadlineMs - 4_000) {
          const remainingBatch = batches[cursor++];
          for (const r of remainingBatch) failedRowNumbers.add(r.sheetRowNumber);
          continue;
        }
        if (areAllGeminiModelsCoolingDown(AUDIT_GEMINI_MODELS)) {
          sawRateLimitCooldown = true;
          if (!cooldownLogged) {
            cooldownLogged = true;
            console.info(
              '[architectureAudit] Gemini models entered quota/rate-limit cooldown — stopping remaining AI batches.'
            );
          }
          const remainingBatch = batches[cursor++];
          for (const r of remainingBatch) failedRowNumbers.add(r.sheetRowNumber);
          continue;
        }
        const batch = batches[cursor++];
        const distinctCreators = Array.from(
          new Set(batch.map((r) => (r.companyName || '').trim() || 'Unknown'))
        );
        const creatorLabel =
          distinctCreators.length === 1 ? distinctCreators[0] : distinctCreators.join(', ');
        const creatorIntro =
          distinctCreators.length === 1
            ? `All models in this batch come from the same creator: "${distinctCreators[0]}".`
            : `Models in this batch are grouped by creator (${creatorLabel}); keep models with identical "company" and "familyGroup" consistent.`;

        const compactPayload = batch.map((r) => {
          const ev = evidenceByRow.get(r.sheetRowNumber);
          const item: Record<string, unknown> = {
            sheetRowNumber: r.sheetRowNumber,
            name: r.displayName,
            familyGroup: buildBaseFamilyKey(r.companyName, r.displayName),
            company: r.companyName,
            releaseDate: r.releaseDate || '',
            openWeights: r.openWeights,
            apiModelName: r.apiModelName || '',
          };
          // Strictly NO storyline context — only real technical/catalog evidence
          if (ev?.openRouterDescription) item.openRouterDescription = ev.openRouterDescription;
          if (ev?.hfPartialConfig) item.hfPartialConfig = ev.hfPartialConfig;
          if (ev?.hfModelCardExcerpt) item.hfModelCardExcerpt = ev.hfModelCardExcerpt;
          if (ev?.modelsDevHint) item.modelsDevHint = ev.modelsDevHint;
          return item;
        });

        const prompt = `${creatorIntro}
Classify each model across 4 orthogonal architecture axes using the provided external evidence (OpenRouter descriptions, Hugging Face model cards, config metadata, models.dev):
1. routing: "Dense" | "MoE" | "Dense?" | "MoE?" | "Unknown"
2. depth: "Standard" | "Looped" | "Standard?" | "Looped?" | "Unknown"
3. decoding: "AR" (autoregressive) | "Diffusion" (full discrete/masked diffusion LLM) | "Hybrid" (block-/semi-AR diffusion LLM, e.g. BD3-LM, SDAR) | "AR?" | "Diffusion?" | "Hybrid?" | "Unknown"
4. attention: "Full" | "MLA" | "Sparse" | "Linear/Hybrid" | "Full?" | "MLA?" | "Sparse?" | "Linear/Hybrid?" | "Unknown"

CRITICAL RULES:
- VARIANT CONSISTENCY: Models sharing the exact same "familyGroup" (e.g. "Step 5 Preview" and "Step 5") MUST receive IDENTICAL architecture values across all 4 axes unless the evidence explicitly documents an architectural change.
- Base confirmed (non-"?") values ONLY on official disclosures or the provided evidence. Never fabricate technical claims.
- For undisclosed closed-weights models, use "?" suffix (e.g. "MoE?", "Dense?", "Standard?", "AR?") or "Unknown" when no solid inference exists.
- COMMERCIAL ERA CUTOFFS (do NOT violate unless officially verified):
  - MoE: before 2023-03 -> Dense/Dense?; 2023-03..2023-11 -> only "MoE?" if unconfirmed.
  - Looped depth: before 2025-01 -> Standard (not Looped).
  - Diffusion / Hybrid decoding: before 2025-01 -> AR (not Diffusion/Hybrid).
  - MLA attention: before 2024-05 -> Unknown.
  - Linear/Hybrid attention: before 2023-12 -> Unknown (except RWKV).
- Keep reasonDe and reasonEn concise (<= 75 chars) and cite evidence when used.

Models (max ${GEMINI_BATCH_SIZE} per batch):
${JSON.stringify(compactPayload)}

Return strictly JSON matching the schema.`;

        const batchErrors: string[] = [];
        let batchSucceeded = false;

        // Strictly Helium -> Hydrogen (no flash-lite fallback)
        const candidateModels = AUDIT_GEMINI_MODELS.filter((m) => !isGeminiModelCoolingDown(m));
        const batchDeadlineMs = Math.min(deadlineMs, Date.now() + 56_000);
        for (const modelName of candidateModels) {
          if (batchDeadlineMs - Date.now() < 4_000) break;
          try {
            const modelThinking = getArchThinkingConfigForModel(modelName);
            const { interaction } = await createInteractionWithThinkingFallback({
              ai,
              model: modelName,
              input: prompt,
              system_instruction:
                'You are a rigorous AI architecture curator. Use the supplied technical evidence carefully, keep same-family variants strictly consistent, never guess undisclosed facts without a "?" marker, and return valid JSON only.',
              response_format: {
                type: 'text',
                mime_type: 'application/json',
                schema: GEMINI_ARCH_SCHEMA as unknown as Record<string, unknown>,
              },
              deadlineMs: batchDeadlineMs,
              thinkingLevels: modelThinking.thinkingLevels,
              timeoutsMs: modelThinking.timeoutsMs,
              label: `Gemini architecture batch (${creatorLabel} / ${modelName})`,
            });

            const rawText = interaction.output_text || '';
            const parsed = extractJsonObject(rawText);
            const list = Array.isArray(parsed?.decisions)
              ? (parsed.decisions as Array<Record<string, unknown>>)
              : [];

            if (list.length === 0) {
              batchErrors.push(`${modelName}: empty decisions list`);
              continue;
            }

            const returnedRows = new Set<number>();
            for (const item of list) {
              const rowNum = Number(item.sheetRowNumber);
              if (!Number.isFinite(rowNum)) continue;
              const confRaw = String(item.confidence || 'low').toLowerCase();
              const confidence: 'high' | 'medium' | 'low' =
                confRaw === 'high' || confRaw === 'medium' ? confRaw : 'low';
              const decision: GeminiRowDecision = {
                routing: splitRoutingAndLegacyDepth(String(item.routing || '')).routing,
                depth: normalizeDepthValue(String(item.depth || '')),
                decoding: normalizeDecodingValue(String(item.decoding || '')),
                attention: normalizeAttentionValue(String(item.attention || '')),
                confidence,
                reasonDe: String(item.reasonDe || '').trim() || `KI-Check (${modelName})`,
                reasonEn: String(item.reasonEn || '').trim() || `AI check (${modelName})`,
              };
              decisions.set(rowNum, decision);
              returnedRows.add(rowNum);
              const cacheKey = cacheKeyByRow.get(rowNum);
              if (cacheKey) {
                geminiArchDecisionCache.set(cacheKey, decision);
              }
            }
            for (const r of batch) {
              if (!returnedRows.has(r.sheetRowNumber)) {
                failedRowNumbers.add(r.sheetRowNumber);
              }
            }
            batchSucceeded = true;
            break;
          } catch (err) {
            batchErrors.push(
              `${modelName}: ${err instanceof Error ? err.message : String(err)}`
            );
          }
        }

        if (!batchSucceeded) {
          for (const r of batch) failedRowNumbers.add(r.sheetRowNumber);
          const nowCoolingDown = areAllGeminiModelsCoolingDown(AUDIT_GEMINI_MODELS);
          if (nowCoolingDown || candidateModels.length === 0) {
            sawRateLimitCooldown = true;
            if (!cooldownLogged) {
              cooldownLogged = true;
              console.info(
                '[architectureAudit] Gemini quota/rate-limit reached — pausing remaining AI batches.'
              );
            }
          } else if (batchErrors.length > 0) {
            console.info(
              `[architectureAudit] Helium/Hydrogen nicht verfügbar für „${creatorLabel}“ (${batch.length} Zeilen): ${batchErrors.join(' | ')}`
            );
          }
        }
      }
    }
  );
  await Promise.all(workers);

  return { decisions, cachedRowNumbers, failedRowNumbers, rateLimited: sawRateLimitCooldown };
}

export async function auditModelArchitectures(
  rows: ArchitectureAuditInputRow[]
): Promise<ArchitectureAuditResponse> {
  const startedAt = Date.now();
  const totalDeadlineMs = startedAt + TOTAL_AUDIT_BUDGET_MS;
  const [orCatalog] = await Promise.all([
    getSharedExternalCatalogs(),
    ensureHfEvidenceCachesLoaded(),
    hfConfigCache.ensureLoaded(),
    geminiArchDecisionCache.ensureLoaded(),
  ]);

  const itemsByRow = new Map<number, ArchitectureAuditItem>();
  const hfCandidates: Array<{ row: ArchitectureAuditInputRow; hfId: string }> = [];
  const unresolvedForGemini: ArchitectureAuditInputRow[] = [];
  const skippedClosedRows: ArchitectureAuditInputRow[] = [];

  const hfIdByRow = new Map<number, string>();
  const rowByNum = new Map<number, ArchitectureAuditInputRow>();
  const familyOpenSignal = new Set<string>();
  for (const r of rows) {
    rowByNum.set(r.sheetRowNumber, r);
    const fKey = buildBaseFamilyKey(r.companyName, r.displayName);
    if (r.openWeights === true) familyOpenSignal.add(fKey);
    const keys = buildLookupKeys([r.displayName, r.aaModelName, r.apiModelName]);
    if (keys.some((k) => orCatalog.modelsDevOpenByKey.get(k) === true)) {
      familyOpenSignal.add(fKey);
    }
  }

  for (const row of rows) {
    const legacy = splitRoutingAndLegacyDepth(row.currentValue);
    const currentDepth = normalizeDepthValue(row.currentDepth) || legacy.impliedDepth;
    const currentDecoding = normalizeDecodingValue(row.currentDecoding);
    const currentAttention = normalizeAttentionValue(row.currentAttention);
    const existingIsLooped = shouldPreserveExistingLooped(row, legacy.impliedDepth, currentDepth);

    const det = resolveDeterministicArchitecture(row);
    const hasFullDet = Boolean(det && det.routing && det.depth && det.decoding && det.attention);

    if (hasFullDet && det) {
      const preservedDepth: ArchitectureDepth = existingIsLooped ? 'Looped' : det.depth!;
      itemsByRow.set(row.sheetRowNumber, {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        openWeights: row.openWeights,
        currentValue: (row.currentValue || '').trim(),
        proposedValue: det.routing!,
        currentDepth,
        proposedDepth: preservedDepth,
        currentDecoding,
        proposedDecoding: det.decoding!,
        currentAttention,
        proposedAttention: det.attention!,
        confidence: det.confidence,
        source: det.source,
        depthSource: existingIsLooped ? 'existing_looped' : det.source,
        decodingSource: det.source,
        attentionSource: det.source,
        reasonDe: det.reasonDe,
        reasonEn: det.reasonEn,
      });
      continue;
    }

    let hfId = extractDirectHfRepoId(row);
    if (hfId) {
      registerDiscoveredHfRepo([row.displayName, row.aaModelName, row.apiModelName], hfId);
    }
    if (!hfId) {
      hfId = getDiscoveredHfRepo([row.displayName, row.aaModelName, row.apiModelName]);
    }
    if (!hfId) {
      const keys = buildLookupKeys([row.displayName, row.aaModelName, row.apiModelName]);
      for (const k of keys) {
        const hit = orCatalog.hfIdByKey.get(k);
        if (hit) {
          hfId = hit;
          registerDiscoveredHfRepo([row.displayName, row.aaModelName, row.apiModelName], hit);
          break;
        }
      }
    }

    if (hfId) {
      hfIdByRow.set(row.sheetRowNumber, hfId);
      hfCandidates.push({ row, hfId });
    } else if (det) {
      const isClosed = row.openWeights === false || isKnownUndisclosedClosedModel(row);
      const est = isClosed ? estimateUndisclosedClosedModel(row) : null;
      const skipRoutingGuess =
        (det.decoding === 'Diffusion' || det.decoding === 'Hybrid') && !det.routing;
      const proposedRouting = det.routing ?? (skipRoutingGuess ? '' : est?.routing || '');
      const proposedDepth: '' | ArchitectureDepth = existingIsLooped
        ? 'Looped'
        : det.depth ?? (est?.depth || '');
      const proposedDecoding = det.decoding ?? (est?.decoding || '');
      const proposedAttention = det.attention ?? '';
      itemsByRow.set(row.sheetRowNumber, {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        openWeights: row.openWeights,
        currentValue: (row.currentValue || '').trim(),
        proposedValue: proposedRouting,
        currentDepth,
        proposedDepth,
        currentDecoding,
        proposedDecoding,
        currentAttention,
        proposedAttention,
        confidence: det.routing ? det.confidence : 'medium',
        source: det.routing ? det.source : proposedRouting ? 'estimated' : det.source,
        depthSource: existingIsLooped ? 'existing_looped' : det.depth ? det.source : proposedDepth ? 'estimated' : 'unknown',
        decodingSource: det.decoding ? det.source : proposedDecoding ? 'estimated' : 'unknown',
        attentionSource: det.attention ? det.source : 'unknown',
        reasonDe: det.reasonDe,
        reasonEn: det.reasonEn,
      });
    } else if (
      isKnownUndisclosedClosedModel(row) &&
      !familyOpenSignal.has(buildBaseFamilyKey(row.companyName, row.displayName))
    ) {
      skippedClosedRows.push(row);
    } else {
      unresolvedForGemini.push(row);
    }
  }

  // Stage 1.5: Direct HF Hub search fallback for ALL eligible open-weights / open-family models (no slice(0,20) cap!)
  const openUnresolvedForHfSearch = unresolvedForGemini.filter((r) => {
    if (r.openWeights === true) return true;
    const fKey = buildBaseFamilyKey(r.companyName, r.displayName);
    if (familyOpenSignal.has(fKey)) return true;
    const keys = buildLookupKeys([r.displayName, r.aaModelName, r.apiModelName]);
    return keys.some((k) => orCatalog.modelsDevOpenByKey.get(k) === true);
  });
  if (openUnresolvedForHfSearch.length > 0 && Date.now() < totalDeadlineMs - 28_000) {
    const searchDeadlineMs = Math.min(Date.now() + 8_000, totalDeadlineMs - 26_000);
    const matchedSearchRows = new Set<number>();
    let sc = 0;
    const sWorkers = Array.from(
      { length: Math.min(6, openUnresolvedForHfSearch.length) },
      async () => {
        while (sc < openUnresolvedForHfSearch.length) {
          if (Date.now() >= searchDeadlineMs) break;
          const r = openUnresolvedForHfSearch[sc++];
          const foundId = await searchHfRepoIdFallback(r);
          if (foundId) {
            matchedSearchRows.add(r.sheetRowNumber);
            hfIdByRow.set(r.sheetRowNumber, foundId);
            hfCandidates.push({ row: r, hfId: foundId });
          }
        }
      }
    );
    await Promise.all(sWorkers);
    if (matchedSearchRows.size > 0) {
      const remaining = unresolvedForGemini.filter((r) => !matchedSearchRows.has(r.sheetRowNumber));
      unresolvedForGemini.length = 0;
      unresolvedForGemini.push(...remaining);
    }
  }

  // Stage 2: HF config.json
  if (hfCandidates.length > 0) {
    const hfDeadlineMs = Math.min(Date.now() + HF_STAGE_BUDGET_MS, totalDeadlineMs - 18_000);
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
          const legacy = splitRoutingAndLegacyDepth(row.currentValue);
          const currentDepth = normalizeDepthValue(row.currentDepth) || legacy.impliedDepth;
          const existingIsLooped = shouldPreserveExistingLooped(row, legacy.impliedDepth, currentDepth);
          const hfHit = await fetchAndClassifyHfConfig(hfId);
          if (hfHit) {
            itemsByRow.set(row.sheetRowNumber, {
              sheetRowNumber: row.sheetRowNumber,
              displayName: row.displayName,
              companyName: row.companyName,
              releaseDate: row.releaseDate,
              openWeights: row.openWeights,
              currentValue: (row.currentValue || '').trim(),
              proposedValue: hfHit.routing,
              currentDepth,
              proposedDepth: existingIsLooped ? 'Looped' : hfHit.depth,
              currentDecoding: normalizeDecodingValue(row.currentDecoding),
              proposedDecoding: hfHit.decoding,
              currentAttention: normalizeAttentionValue(row.currentAttention),
              proposedAttention: hfHit.attention,
              confidence: 'high',
              source: 'hf_config',
              depthSource: existingIsLooped ? 'existing_looped' : 'hf_config',
              decodingSource: 'hf_config',
              attentionSource: 'hf_config',
              reasonDe: hfHit.reasonDe,
              reasonEn: hfHit.reasonEn,
              evidence: hfHit.evidence,
            });
          } else if (
            isKnownUndisclosedClosedModel(row) &&
            !familyOpenSignal.has(buildBaseFamilyKey(row.companyName, row.displayName))
          ) {
            skippedClosedRows.push(row);
          } else {
            unresolvedForGemini.push(row);
          }
        }
      }
    );
    await Promise.all(workers);
  }

  // Stage 2.5: Pre-Gemini Variant Inheritance — if any sibling in the same baseFamilyKey
  // already has a verified hf_config / known_family / name_signal match, inherit it right away!
  // This resolves cases like "Step 5" (marked Closed) inheriting verified "Step 5 Preview" (HF config).
  const verifiedByFamily = new Map<string, ArchitectureAuditItem>();
  for (const item of itemsByRow.values()) {
    if (
      item.source === 'hf_config' ||
      (item.source === 'known_family' && item.proposedValue && item.proposedDepth && item.proposedDecoding) ||
      (item.source === 'name_signal' && item.proposedValue)
    ) {
      const fKey = buildBaseFamilyKey(item.companyName, item.displayName);
      const existing = verifiedByFamily.get(fKey);
      if (!existing || (existing.source !== 'hf_config' && item.source === 'hf_config')) {
        verifiedByFamily.set(fKey, item);
      }
    }
  }

  if (verifiedByFamily.size > 0) {
    const inheritFromPool = (pool: ArchitectureAuditInputRow[]): ArchitectureAuditInputRow[] => {
      const remaining: ArchitectureAuditInputRow[] = [];
      for (const row of pool) {
        const fKey = buildBaseFamilyKey(row.companyName, row.displayName);
        const donor = verifiedByFamily.get(fKey);
        if (donor && donor.sheetRowNumber !== row.sheetRowNumber && donor.proposedValue) {
          const legacy = splitRoutingAndLegacyDepth(row.currentValue);
          const currentDepth = normalizeDepthValue(row.currentDepth) || legacy.impliedDepth;
          const existingIsLooped = shouldPreserveExistingLooped(row, legacy.impliedDepth, currentDepth);
          itemsByRow.set(row.sheetRowNumber, {
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            companyName: row.companyName,
            releaseDate: row.releaseDate,
            openWeights: row.openWeights,
            currentValue: (row.currentValue || '').trim(),
            proposedValue: donor.proposedValue,
            currentDepth,
            proposedDepth: existingIsLooped ? 'Looped' : donor.proposedDepth,
            currentDecoding: normalizeDecodingValue(row.currentDecoding),
            proposedDecoding: donor.proposedDecoding,
            currentAttention: normalizeAttentionValue(row.currentAttention),
            proposedAttention: donor.proposedAttention,
            confidence: donor.confidence,
            source: donor.source,
            depthSource: existingIsLooped ? 'existing_looped' : donor.depthSource ?? donor.source,
            decodingSource: donor.decodingSource ?? donor.source,
            attentionSource: donor.attentionSource ?? donor.source,
            reasonDe: `Von Variante „${donor.displayName}“ übernommen (${donor.reasonDe})`,
            reasonEn: `Inherited from variant "${donor.displayName}" (${donor.reasonEn})`,
            evidence: donor.evidence,
          });
        } else {
          remaining.push(row);
        }
      }
      return remaining;
    };
    const nextUnresolved = inheritFromPool(unresolvedForGemini);
    unresolvedForGemini.length = 0;
    unresolvedForGemini.push(...nextUnresolved);
    const nextSkipped = inheritFromPool(skippedClosedRows);
    skippedClosedRows.length = 0;
    skippedClosedRows.push(...nextSkipped);
  }

  // Stage 2.8: Gather real external evidence (OpenRouter descriptions, models.dev, HF README, partial config.json)
  // for every row heading to Gemini — strictly NO storyline context!
  const evidenceByRow = new Map<number, RowEvidence>();
  const familyHfId = new Map<string, string>();
  for (const [rowNum, hId] of hfIdByRow.entries()) {
    const r = rowByNum.get(rowNum);
    if (r) {
      const fKey = buildBaseFamilyKey(r.companyName, r.displayName);
      if (!familyHfId.has(fKey)) familyHfId.set(fKey, hId);
    }
  }

  const readmeNeeded: Array<{ rowNum: number; hfId: string }> = [];
  for (const row of unresolvedForGemini) {
    const keys = buildLookupKeys([row.displayName, row.aaModelName, row.apiModelName]);
    const fKey = buildBaseFamilyKey(row.companyName, row.displayName);
    let openRouterDescription = '';
    let modelsDevHint = '';
    for (const k of keys) {
      if (!openRouterDescription) {
        const d = orCatalog.orDescriptionByKey.get(k);
        if (d) openRouterDescription = d;
      }
      if (!modelsDevHint) {
        const md = orCatalog.modelsDevByKey.get(k);
        if (md) {
          modelsDevHint = `${md.provider}/${md.id} (open_weights=${md.openWeights ?? 'unknown'}${md.releaseDate ? `, release=${md.releaseDate}` : ''})`;
        }
      }
    }
    const hfId = hfIdByRow.get(row.sheetRowNumber) || familyHfId.get(fKey);
    const hfPartialConfig = hfId ? hfConfigCache.get(hfId)?.partialSummary : undefined;
    evidenceByRow.set(row.sheetRowNumber, {
      ...(hfId ? { hfId } : {}),
      ...(openRouterDescription ? { openRouterDescription } : {}),
      ...(hfPartialConfig ? { hfPartialConfig } : {}),
      ...(modelsDevHint ? { modelsDevHint } : {}),
    });
    if (hfId) {
      readmeNeeded.push({ rowNum: row.sheetRowNumber, hfId });
    }
  }

  if (readmeNeeded.length > 0 && Date.now() < totalDeadlineMs - 20_000) {
    const readmeDeadlineMs = Math.min(Date.now() + 6_000, totalDeadlineMs - 18_000);
    let rc = 0;
    const rWorkers = Array.from({ length: Math.min(8, readmeNeeded.length) }, async () => {
      while (rc < readmeNeeded.length) {
        if (Date.now() >= readmeDeadlineMs) break;
        const { rowNum, hfId } = readmeNeeded[rc++];
        const excerpt = await fetchHfReadmeExcerptCached(hfId, ARCH_README_REGEX);
        if (excerpt) {
          const ev = evidenceByRow.get(rowNum) || {};
          ev.hfModelCardExcerpt = excerpt;
          evidenceByRow.set(rowNum, ev);
        }
      }
    });
    await Promise.all(rWorkers);
  }

  // Stage 3: Gemini (Helium -> Hydrogen, starting at thinking_level 'medium', max 7 same-creator per batch)
  let usedGeminiCount = 0;
  const geminiResult = await classifyRemainingWithGemini(
    unresolvedForGemini,
    evidenceByRow,
    totalDeadlineMs
  );
  const geminiMap = geminiResult.decisions;
  const cachedGeminiCount = geminiResult.cachedRowNumbers.size;
  const failedGeminiCount = geminiResult.failedRowNumbers.size;

  for (const row of unresolvedForGemini) {
    const legacy = splitRoutingAndLegacyDepth(row.currentValue);
    const currentDepth = normalizeDepthValue(row.currentDepth) || legacy.impliedDepth;
    const currentDecoding = normalizeDecodingValue(row.currentDecoding);
    const currentAttention = normalizeAttentionValue(row.currentAttention);
    const existingIsLooped = shouldPreserveExistingLooped(row, legacy.impliedDepth, currentDepth);
    const isClosed = row.openWeights === false;
    const est = isClosed ? estimateUndisclosedClosedModel(row) : null;
    const g = geminiMap.get(row.sheetRowNumber);
    const wasFailed = geminiResult.failedRowNumbers.has(row.sheetRowNumber);

    if (g && (g.routing || g.depth || g.decoding || g.attention)) {
      usedGeminiCount++;
      const rawClamped = applyEraCutoffs(row, {
        routing: isClosed
          ? asEstimated(g.routing || (est?.routing || ''))
          : g.routing || legacy.routing || '',
        depth: existingIsLooped
          ? 'Looped'
          : isClosed
          ? g.depth === 'Standard' && est?.depth === 'Standard'
            ? 'Standard'
            : asEstimated(g.depth || (est?.depth || ''))
          : g.depth || currentDepth || '',
        decoding: isClosed
          ? g.decoding === 'AR' && est?.decoding === 'AR'
            ? 'AR'
            : asEstimated(g.decoding || (est?.decoding || ''))
          : g.decoding || currentDecoding || '',
        attention: isClosed
          ? asEstimated(g.attention)
          : g.attention || currentAttention || '',
      });
      itemsByRow.set(row.sheetRowNumber, {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        openWeights: row.openWeights,
        currentValue: (row.currentValue || '').trim(),
        proposedValue: rawClamped.routing,
        currentDepth,
        proposedDepth: rawClamped.depth,
        currentDecoding,
        proposedDecoding: rawClamped.decoding,
        currentAttention,
        proposedAttention: rawClamped.attention,
        confidence: isClosed ? 'low' : g.confidence,
        source: isClosed ? 'estimated' : 'gemini_llm',
        depthSource: existingIsLooped ? 'existing_looped' : isClosed ? 'estimated' : 'gemini_llm',
        decodingSource: isClosed ? 'estimated' : 'gemini_llm',
        attentionSource: rawClamped.attention ? (isClosed ? 'estimated' : 'gemini_llm') : 'unknown',
        reasonDe: g.reasonDe,
        reasonEn: g.reasonEn,
        evidence: evidenceByRow.get(row.sheetRowNumber)?.hfId
          ? `huggingface.co/${evidenceByRow.get(row.sheetRowNumber)!.hfId}`
          : undefined,
      });
    } else if (wasFailed) {
      // Do NOT silently fall back to guesswork when Helium/Hydrogen failed or timed out
      itemsByRow.set(row.sheetRowNumber, {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        openWeights: row.openWeights,
        currentValue: (row.currentValue || '').trim(),
        proposedValue: '',
        currentDepth,
        proposedDepth: existingIsLooped ? 'Looped' : '',
        currentDecoding,
        proposedDecoding: '',
        currentAttention,
        proposedAttention: '',
        confidence: 'low',
        source: 'unknown',
        reasonDe: geminiResult.rateLimited
          ? 'Gemini-Kontingent pausiert (Rate-Limit) – bitte später erneut prüfen'
          : 'KI-Abfrage fehlgeschlagen / Timeout – bitte erneut prüfen',
        reasonEn: geminiResult.rateLimited
          ? 'Gemini quota paused (rate limit) – please retry later'
          : 'AI request failed / timed out – please retry',
      });
    } else if (est) {
      itemsByRow.set(row.sheetRowNumber, {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        openWeights: row.openWeights,
        currentValue: (row.currentValue || '').trim(),
        proposedValue: est.routing,
        currentDepth,
        proposedDepth: existingIsLooped ? 'Looped' : est.depth,
        currentDecoding,
        proposedDecoding: est.decoding,
        currentAttention,
        proposedAttention: est.attention,
        confidence: 'low',
        source: est.routing ? 'estimated' : 'unknown',
        depthSource: existingIsLooped ? 'existing_looped' : est.depth ? 'estimated' : 'unknown',
        decodingSource: est.decoding ? 'estimated' : 'unknown',
        attentionSource: 'unknown',
        reasonDe: est.reasonDe,
        reasonEn: est.reasonEn,
      });
    } else {
      itemsByRow.set(row.sheetRowNumber, {
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        companyName: row.companyName,
        releaseDate: row.releaseDate,
        openWeights: row.openWeights,
        currentValue: (row.currentValue || '').trim(),
        proposedValue: legacy.routing || '',
        currentDepth,
        proposedDepth: existingIsLooped ? 'Looped' : currentDepth || '',
        currentDecoding,
        proposedDecoding: currentDecoding || '',
        currentAttention,
        proposedAttention: currentAttention || '',
        confidence: 'low',
        source: 'unknown',
        reasonDe: 'Nicht eindeutig ermittelbar',
        reasonEn: 'Not reliably determined',
      });
    }
  }

  // Stage 4: Closed undisclosed models (with no open sibling in their family) -> '?' estimates
  for (const row of skippedClosedRows) {
    const legacy = splitRoutingAndLegacyDepth(row.currentValue);
    const currentDepth = normalizeDepthValue(row.currentDepth) || legacy.impliedDepth;
    const currentDecoding = normalizeDecodingValue(row.currentDecoding);
    const currentAttention = normalizeAttentionValue(row.currentAttention);
    const existingIsLooped = shouldPreserveExistingLooped(row, legacy.impliedDepth, currentDepth);
    const est = estimateUndisclosedClosedModel(row);

    itemsByRow.set(row.sheetRowNumber, {
      sheetRowNumber: row.sheetRowNumber,
      displayName: row.displayName,
      companyName: row.companyName,
      releaseDate: row.releaseDate,
      openWeights: row.openWeights,
      currentValue: (row.currentValue || '').trim(),
      proposedValue: est.routing,
      currentDepth,
      proposedDepth: existingIsLooped ? 'Looped' : est.depth,
      currentDecoding,
      proposedDecoding: est.decoding,
      currentAttention,
      proposedAttention: est.attention,
      confidence: 'low',
      source: est.routing ? 'estimated' : 'unknown',
      depthSource: existingIsLooped ? 'existing_looped' : est.depth ? 'estimated' : 'unknown',
      decodingSource: est.decoding ? 'estimated' : 'unknown',
      attentionSource: 'unknown',
      reasonDe: est.reasonDe,
      reasonEn: est.reasonEn,
    });
  }

  // Stage 5: Post-Gemini Family Consistency Pass — guarantee identical values across siblings
  // sharing the same baseFamilyKey (e.g. Step 5 Preview & Step 5) unless both are hf_config-verified.
  const sourceRank = (src: ArchitectureAuditSource): number => {
    switch (src) {
      case 'hf_config':
        return 6;
      case 'known_family':
        return 5;
      case 'name_signal':
        return 4;
      case 'gemini_llm':
        return 3;
      case 'estimated':
        return 2;
      case 'existing_looped':
        return 1;
      case 'unknown':
      default:
        return 0;
    }
  };
  const confRank = (c: 'high' | 'medium' | 'low'): number =>
    c === 'high' ? 3 : c === 'medium' ? 2 : 1;

  const clusters = new Map<string, ArchitectureAuditItem[]>();
  for (const item of itemsByRow.values()) {
    const fKey = buildBaseFamilyKey(item.companyName, item.displayName);
    const list = clusters.get(fKey) || [];
    list.push(item);
    clusters.set(fKey, list);
  }
  for (const members of clusters.values()) {
    if (members.length < 2) continue;
    const validMembers = members.filter((m) => m.proposedValue || m.proposedDecoding);
    if (validMembers.length === 0) continue;
    validMembers.sort((a, b) => {
      const sr = sourceRank(b.source) - sourceRank(a.source);
      if (sr !== 0) return sr;
      const aCertain = a.proposedValue && !a.proposedValue.endsWith('?') ? 1 : 0;
      const bCertain = b.proposedValue && !b.proposedValue.endsWith('?') ? 1 : 0;
      if (bCertain !== aCertain) return bCertain - aCertain;
      const cr = confRank(b.confidence) - confRank(a.confidence);
      if (cr !== 0) return cr;
      return a.sheetRowNumber - b.sheetRowNumber;
    });
    const winner = validMembers[0];
    if (winner.source === 'unknown') continue;
    for (const m of members) {
      if (m.sheetRowNumber === winner.sheetRowNumber) continue;
      if (m.source === 'hf_config') continue;
      const differs =
        m.proposedValue !== winner.proposedValue ||
        m.proposedDepth !== winner.proposedDepth ||
        m.proposedDecoding !== winner.proposedDecoding ||
        m.proposedAttention !== winner.proposedAttention;
      if (!differs) continue;
      m.proposedValue = winner.proposedValue;
      m.proposedDepth = winner.proposedDepth;
      m.proposedDecoding = winner.proposedDecoding;
      m.proposedAttention = winner.proposedAttention;
      m.source = winner.source;
      m.depthSource = winner.depthSource ?? winner.source;
      m.decodingSource = winner.decodingSource ?? winner.source;
      m.attentionSource = winner.attentionSource ?? winner.source;
      m.confidence = winner.confidence;
      if (!m.reasonDe.includes('Variante')) {
        m.reasonDe = `Konsistent mit Variante „${winner.displayName}“ (${winner.reasonDe})`;
        m.reasonEn = `Aligned with variant "${winner.displayName}" (${winner.reasonEn})`;
      }
      if (!m.evidence && winner.evidence) m.evidence = winner.evidence;
    }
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
    estimated: 0,
    unknown: 0,
  };

  let denseCount = 0;
  let denseLoopedCount = 0;
  let moeCount = 0;
  let moeLoopedCount = 0;
  let estimatedCount = 0;
  let loopedCount = 0;
  let diffusionCount = 0;
  let unknownCount = 0;
  let changedOrMissingCount = 0;

  for (const item of items) {
    sourceBreakdown[item.source]++;
    const isDense = item.proposedValue === 'Dense' || item.proposedValue === 'Dense?';
    const isMoe = item.proposedValue === 'MoE' || item.proposedValue === 'MoE?';
    const isLooped = item.proposedDepth === 'Looped' || item.proposedDepth === 'Looped?';
    if (isDense) denseCount++;
    else if (isMoe) moeCount++;
    else unknownCount++;
    if (item.proposedValue.endsWith('?')) estimatedCount++;
    if (isLooped) {
      loopedCount++;
      if (isDense) denseLoopedCount++;
      else if (isMoe) moeLoopedCount++;
    }
    if (
      item.proposedDecoding === 'Diffusion' ||
      item.proposedDecoding === 'Diffusion?' ||
      item.proposedDecoding === 'Hybrid' ||
      item.proposedDecoding === 'Hybrid?'
    ) {
      diffusionCount++;
    }

    const rowChanged =
      item.currentValue.toLowerCase() !== item.proposedValue.toLowerCase() ||
      item.currentDepth.toLowerCase() !== item.proposedDepth.toLowerCase() ||
      item.currentDecoding.toLowerCase() !== item.proposedDecoding.toLowerCase() ||
      item.currentAttention.toLowerCase() !== item.proposedAttention.toLowerCase();
    if (rowChanged) changedOrMissingCount++;
  }

  return {
    checkedAt: new Date().toISOString(),
    totalAudited: items.length,
    denseCount,
    denseLoopedCount,
    moeCount,
    moeLoopedCount,
    estimatedCount,
    loopedCount,
    diffusionCount,
    unknownCount,
    changedOrMissingCount,
    sourceBreakdown,
    usedGeminiCount,
    cachedGeminiCount,
    failedGeminiCount,
    items,
  };
}
