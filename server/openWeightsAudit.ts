import {
  areAllGeminiModelsCoolingDown,
  createInteractionWithThinkingFallback,
  extractJsonObject,
  getOptionalGeminiClient,
  isGeminiModelCoolingDown,
  RESEARCH_GEMINI_MODELS,
  RESEARCH_THINKING_LEVELS,
  RESEARCH_THINKING_TIMEOUTS_MS,
} from './utils/geminiPolicy.ts';
import {
  fetchLiveAaLeaderboard,
  getAaMonitorStatus,
  selectHighestReasoningVariantPerRelease,
} from './aaMonitor.ts';
import { getGdpxMonitorStatus } from './gdpxMonitor.ts';
import { createDiskMapCache } from './utils/diskMapCache.ts';
import {
  buildBaseFamilyKey,
  buildLookupKeys,
  buildSameCreatorBatches,
  ensureHfEvidenceCachesLoaded,
  getSharedExternalCatalogs,
  type ModelsDevOpenVote,
  normalizeForKey,
  registerDiscoveredHfRepo,
  searchHfRepoIdCached,
  stripEmojiAndFlags,
} from './utils/modelEvidence.ts';
import type {
  OpenWeightsAuditInputRow,
  OpenWeightsAuditItem,
  OpenWeightsAuditResponse,
  OpenWeightsSource,
  OpenWeightsValue,
} from '../src/types/openWeightsAudit.ts';

const GEMINI_BATCH_SIZE = 14;
const AUDIT_GEMINI_MODELS = RESEARCH_GEMINI_MODELS;
const OPEN_WEIGHTS_AUDIT_DEADLINE_MS = 48_000;
const MIN_REMAINING_FOR_BATCH_MS = 6_000;
const OPEN_WEIGHTS_AI_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

interface OpenWeightsAiDecision {
  status: OpenWeightsValue;
  confidence: 'high' | 'medium' | 'low';
  reasonDe: string;
  reasonEn: string;
}

const openWeightsAiCache = createDiskMapCache<OpenWeightsAiDecision>({
  filename: 'science-iq-open-weights-ai-cache-v1.json',
  ttlMs: OPEN_WEIGHTS_AI_CACHE_TTL_MS,
  maxEntries: 2000,
});

function resolveSheetSignal(
  row: OpenWeightsAuditInputRow
): { isOpen: boolean; reasonDe: string; reasonEn: string; evidence: string } | null {
  const urls = `${row.chatLink || ''} ${row.apiLink || ''} ${row.storyline || ''}`;
  const hfMatch = urls.match(/https?:\/\/huggingface\.co\/([^\s,)\]]+)/i);
  if (hfMatch && !/huggingface\.co\/chat\b/i.test(hfMatch[0])) {
    return {
      isOpen: true,
      reasonDe: `HuggingFace-Link in Tabelle (${hfMatch[1].slice(0, 42)})`,
      reasonEn: `HuggingFace link in sheet (${hfMatch[1].slice(0, 42)})`,
      evidence: hfMatch[0],
    };
  }

  const story = (row.storyline || '').trim();
  if (story) {
    if (
      /\b(open[\s-]?weights?|open[\s-]?source|apache\s*2\.0|mit[\s-]?licen[cs]e|mit-lizenz)\b/i.test(
        story
      ) &&
      !/\b(not|no|kein\w*|nicht)\s+(?:an?\s+)?open[\s-]?(?:weights?|source)\b/i.test(story)
    ) {
      return {
        isOpen: true,
        reasonDe: 'Open-Weights-/Lizenz-Hinweis in Storyline',
        reasonEn: 'Open-weights/license mention in storyline',
        evidence: story.slice(0, 70),
      };
    }
    if (/\b(closed[\s-]?weights?|proprietary\s+weights?)\b/i.test(story)) {
      return {
        isOpen: false,
        reasonDe: 'Closed-Weights-Hinweis in Storyline',
        reasonEn: 'Closed-weights mention in storyline',
        evidence: story.slice(0, 70),
      };
    }
  }

  return null;
}

function resolveDeterministicLabPolicy(
  row: OpenWeightsAuditInputRow
): { isOpen: boolean; confidence: 'high' | 'medium'; reasonDe: string; reasonEn: string } | null {
  const companyLow = (row.companyName || '').toLowerCase();
  const nameLow = `${row.displayName || ''} ${row.aaModelName || ''} ${row.apiModelName || ''}`.toLowerCase();

  // Explicit Open-Weight model families
  if (/\bgpt[-\s]?oss\b/i.test(nameLow)) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'OpenAI gpt-oss Familie (Open Weights)',
      reasonEn: 'OpenAI gpt-oss family (Open Weights)',
    };
  }
  if (/\bgemma\b/i.test(nameLow)) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'Google Gemma Familie (Open Weights)',
      reasonEn: 'Google Gemma family (Open Weights)',
    };
  }
  if (/\bllama\b/i.test(nameLow)) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'Meta Llama Familie (Open Weights)',
      reasonEn: 'Meta Llama family (Open Weights)',
    };
  }
  if (/\bmuse\s+spark\s+open\b/i.test(nameLow)) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'Meta Muse Spark Open (Open Weights)',
      reasonEn: 'Meta Muse Spark Open (Open Weights)',
    };
  }
  if (/\b(olmo|molmo|tulu)\b/i.test(nameLow) || companyLow.includes('allen institute')) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'AllenAI (Ai2) Open-Weights-Modell',
      reasonEn: 'AllenAI (Ai2) open-weights model',
    };
  }
  if (/\bsmollm\b/i.test(nameLow) || companyLow.includes('hugging face')) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'Hugging Face Open-Weights-Modell',
      reasonEn: 'Hugging Face open-weights model',
    };
  }
  if (/\bphi[-\s]?[1-5]\b/i.test(nameLow)) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'Microsoft Phi Familie (Open Weights)',
      reasonEn: 'Microsoft Phi family (Open Weights)',
    };
  }
  if (/\bnemotron\b/i.test(nameLow) && companyLow.includes('nvidia')) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'NVIDIA Nemotron Familie (Open Weights)',
      reasonEn: 'NVIDIA Nemotron family (Open Weights)',
    };
  }
  if (/\bgrok[-\s]?(1|2\.5)\b/i.test(nameLow)) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'xAI Grok 1 / 2.5 (veröffentlichte Open Weights)',
      reasonEn: 'xAI Grok 1 / 2.5 (released open weights)',
    };
  }
  if (
    (companyLow.includes('deepseek') || /\bdeepseek\b/i.test(nameLow)) &&
    /\b(r1|v2|v3|v4|coder|prover|math|distill)\b/i.test(nameLow)
  ) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'DeepSeek Open-Weights-Serie (MIT/DeepSeek-Lizenz)',
      reasonEn: 'DeepSeek open-weights series (MIT/DeepSeek license)',
    };
  }
  if (/\bqwq\b/i.test(nameLow) || (/\bqwen\b/i.test(nameLow) && /\b\d+(?:\.\d+)?b\b/i.test(nameLow))) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'Alibaba Qwen / QwQ Parameter-Release (Open Weights)',
      reasonEn: 'Alibaba Qwen / QwQ parameter-sized release (Open Weights)',
    };
  }

  // Strictly Closed-Weight model families
  if (companyLow.includes('anthropic') || /\bclaude\b/i.test(nameLow)) {
    return {
      isOpen: false,
      confidence: 'high',
      reasonDe: 'Anthropic Claude (Closed Weights)',
      reasonEn: 'Anthropic Claude (Closed Weights)',
    };
  }
  if (
    companyLow.includes('openai') ||
    /\b(gpt[-\s]?[3-9]|o[134][-\s]?(mini|pro|preview)?|chatgpt)\b/i.test(nameLow)
  ) {
    return {
      isOpen: false,
      confidence: 'high',
      reasonDe: 'OpenAI GPT / o-Serie (Closed Weights)',
      reasonEn: 'OpenAI GPT / o-series (Closed Weights)',
    };
  }
  if (
    (companyLow.includes('google') || /\b(gemini|palm|bard)\b/i.test(nameLow)) &&
    !/\bgemma\b/i.test(nameLow)
  ) {
    return {
      isOpen: false,
      confidence: 'high',
      reasonDe: 'Google Gemini (Closed Weights)',
      reasonEn: 'Google Gemini (Closed Weights)',
    };
  }
  if (/\bmuse\b/i.test(nameLow) && !/\bopen\b/i.test(nameLow)) {
    return {
      isOpen: false,
      confidence: 'high',
      reasonDe: 'Meta Muse proprietäre Serie (Closed Weights)',
      reasonEn: 'Meta Muse proprietary series (Closed Weights)',
    };
  }
  if (
    (companyLow.includes('xai') || companyLow.includes('spacex') || /\bgrok\b/i.test(nameLow)) &&
    !/\bgrok[-\s]?(1|2\.5)\b/i.test(nameLow)
  ) {
    return {
      isOpen: false,
      confidence: 'high',
      reasonDe: 'xAI / SpaceXSI Grok (Closed Weights)',
      reasonEn: 'xAI / SpaceXSI Grok (Closed Weights)',
    };
  }
  if (companyLow.includes('amazon') || /\bnova\s+(micro|lite|pro|premier|2)\b/i.test(nameLow)) {
    return {
      isOpen: false,
      confidence: 'high',
      reasonDe: 'Amazon Nova (Closed Weights)',
      reasonEn: 'Amazon Nova (Closed Weights)',
    };
  }
  if (companyLow.includes('perplexity') || /\bsonar\b/i.test(nameLow)) {
    return {
      isOpen: false,
      confidence: 'high',
      reasonDe: 'Perplexity Sonar (Closed Weights)',
      reasonEn: 'Perplexity Sonar (Closed Weights)',
    };
  }
  if (
    /\bqwen[\s\d.]*(max|plus|turbo|flash)\b/i.test(nameLow) &&
    !/\b\d+(?:\.\d+)?b\b/i.test(nameLow)
  ) {
    return {
      isOpen: false,
      confidence: 'high',
      reasonDe: 'Alibaba Qwen Max/Plus/Turbo/Flash API-Modell (Closed Weights)',
      reasonEn: 'Alibaba Qwen Max/Plus/Turbo/Flash API model (Closed Weights)',
    };
  }
  if (companyLow.includes('inception') || /\bmercury\b/i.test(nameLow)) {
    return {
      isOpen: false,
      confidence: 'medium',
      reasonDe: 'Inception Mercury (Closed Weights)',
      reasonEn: 'Inception Mercury (Closed Weights)',
    };
  }
  if (/\bernie[-\s]?4\.5\b/i.test(nameLow) && /\b\d+(?:\.\d+)?b\b/i.test(nameLow)) {
    return {
      isOpen: true,
      confidence: 'high',
      reasonDe: 'Baidu ERNIE 4.5 Open-Weights-Release (Apache 2.0)',
      reasonEn: 'Baidu ERNIE 4.5 Open Weights release (Apache 2.0)',
    };
  }
  if (companyLow.includes('reka') || companyLow.includes('inflection')) {
    return {
      isOpen: false,
      confidence: 'medium',
      reasonDe: 'Proprietäres Modell (Closed Weights)',
      reasonEn: 'Proprietary model (Closed Weights)',
    };
  }

  return null;
}

const STAGE4_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    decisions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          sheetRowNumber: { type: 'integer' },
          status: { type: 'string', enum: ['Open', 'Closed'] },
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          reasonDe: { type: 'string' },
          reasonEn: { type: 'string' },
        },
        required: ['sheetRowNumber', 'status', 'confidence', 'reasonDe', 'reasonEn'],
      },
    },
  },
  required: ['decisions'],
};

async function classifyRemainingWithGemini(
  unresolvedRows: OpenWeightsAuditInputRow[],
  deadlineMs: number
): Promise<Map<number, { status: OpenWeightsValue; confidence: 'high' | 'medium' | 'low'; reasonDe: string; reasonEn: string }>> {
  const results = new Map<
    number,
    { status: OpenWeightsValue; confidence: 'high' | 'medium' | 'low'; reasonDe: string; reasonEn: string }
  >();
  if (unresolvedRows.length === 0) return results;

  await openWeightsAiCache.ensureLoaded();
  const uncachedRows: OpenWeightsAuditInputRow[] = [];
  const cacheKeyByRow = new Map<number, string>();
  for (const r of unresolvedRows) {
    const key = `${normalizeForKey(r.companyName || '')}|${buildBaseFamilyKey(r.companyName, r.displayName)}|${normalizeForKey(r.displayName)}|${r.releaseDate || ''}|${normalizeForKey(r.apiModelName || '')}`;
    cacheKeyByRow.set(r.sheetRowNumber, key);
    const cached = openWeightsAiCache.get(key);
    if (cached) {
      results.set(r.sheetRowNumber, cached);
    } else {
      uncachedRows.push(r);
    }
  }
  if (uncachedRows.length === 0) return results;

  const ai = getOptionalGeminiClient();
  if (!ai) return results;

  if (areAllGeminiModelsCoolingDown(AUDIT_GEMINI_MODELS)) {
    return results;
  }

  const sharedCatalog = await getSharedExternalCatalogs();
  const batches = buildSameCreatorBatches(uncachedRows, GEMINI_BATCH_SIZE);

  for (const batch of batches) {
    if (deadlineMs - Date.now() < MIN_REMAINING_FOR_BATCH_MS) break;
    if (areAllGeminiModelsCoolingDown(AUDIT_GEMINI_MODELS)) break;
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
      const keys = buildLookupKeys([r.displayName, r.aaModelName, r.apiModelName]);
      let openRouterDescription = '';
      let modelsDevHint = '';
      for (const k of keys) {
        if (!openRouterDescription) {
          const d = sharedCatalog.orDescriptionByKey.get(k);
          if (d) openRouterDescription = d;
        }
        if (!modelsDevHint) {
          const md = sharedCatalog.modelsDevByKey.get(k);
          if (md) {
            modelsDevHint = `${md.provider}/${md.id} (open_weights=${md.openWeights ?? 'unknown'})`;
          }
        }
      }
      const entry: Record<string, unknown> = {
        sheetRowNumber: r.sheetRowNumber,
        name: r.displayName,
        familyGroup: buildBaseFamilyKey(r.companyName, r.displayName),
        company: r.companyName,
        releaseDate: r.releaseDate || '',
        apiModelName: r.apiModelName || '',
      };
      if (openRouterDescription) entry.openRouterDescription = openRouterDescription;
      if (modelsDevHint) entry.modelsDevHint = modelsDevHint;
      return entry;
    });

    const prompt = `${creatorIntro}
Classify whether each AI language model below has publicly downloadable OPEN WEIGHTS ("Open" — e.g. Apache 2.0, MIT, Llama license, CC-BY-NC, weights downloadable on HuggingFace/GitHub/ModelScope for local self-hosting) OR CLOSED / PROPRIETARY WEIGHTS ("Closed" — hosted API/chat only, weights NOT downloadable).

Important rules:
- VARIANT CONSISTENCY: Models sharing the exact same "familyGroup" should get consistent Open/Closed status unless evidence explicitly indicates otherwise.
- Models from Mistral: Mistral 7B, Mixtral 8x7B/8x22B, Mistral Nemo, Mistral Small 3/3.1, Devstral, Magistral Small are Open; Mistral Medium 3 / Mistral Large 1 / Codestral / Saba are Closed unless open weights were published.
- Models from Cohere: Command R / Command R+ / Command A / Aya are Open (CC-BY-NC downloadable on HuggingFace); older Command Light/Nightly were Closed.
- Models from Zhipu/Z.ai: GLM-4-9B, GLM-4.5, GLM-4.5 Air, GLM-4.6, GLM-4.7, GLM-5, GLM-5.1 open releases are Open; proprietary variants are Closed unless weights published.
- Models from Moonshot: Kimi K2, Kimi K2.5, Kimi K2 Thinking are Open; older Kimi K1.5 / K3 proprietary if unverified.
- Models from MiniMax: MiniMax-01, MiniMax-M1, MiniMax-M2, MiniMax-M2.5 are Open; abab6.5 Closed.
- Models from ByteDance: Seed-OSS is Open; Doubao / Seed 1.5/1.6/2.0 Pro are Closed.
- Models from Xiaomi: MiMo-7B, MiMo-V2-Flash are Open; MiMo-V2-Pro Closed unless open weights released.
- Models from StepFun: Step-2-16K Closed, Step-3 / Step-3.5 Flash Open.
- Keep reasonDe and reasonEn concise (<= 75 chars).

Models to classify (max ${GEMINI_BATCH_SIZE} per batch):
${JSON.stringify(compactPayload)}

Return strictly JSON matching the schema.`;

    const candidateModels = AUDIT_GEMINI_MODELS.filter((m) => !isGeminiModelCoolingDown(m));

    for (const modelName of candidateModels) {
      if (deadlineMs - Date.now() < MIN_REMAINING_FOR_BATCH_MS) break;
      try {
        const { interaction } = await createInteractionWithThinkingFallback({
          ai,
          model: modelName,
          input: prompt,
          system_instruction:
            'You are an expert AI model registry curator. Accurately distinguish Open Weights (downloadable weights) vs Closed Weights (API/hosted only). Return strictly valid JSON.',
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: STAGE4_RESPONSE_SCHEMA as unknown as Record<string, unknown>,
          },
          deadlineMs,
          thinkingLevels: [...RESEARCH_THINKING_LEVELS],
          timeoutsMs: RESEARCH_THINKING_TIMEOUTS_MS,
          label: `OpenWeightsAudit (${creatorLabel} / ${modelName})`,
        });

        const rawText = interaction.output_text || '';
        const parsed = extractJsonObject(rawText);
        const list = Array.isArray(parsed?.decisions)
          ? (parsed.decisions as Array<{
              sheetRowNumber?: unknown;
              status?: unknown;
              confidence?: unknown;
              reasonDe?: unknown;
              reasonEn?: unknown;
            }>)
          : [];

        if (list.length === 0) continue;

        for (const item of list) {
          const rowNum = Number(item.sheetRowNumber);
          if (!Number.isFinite(rowNum)) continue;
          const status: OpenWeightsValue =
            String(item.status || '').toLowerCase() === 'open' ? 'Open' : 'Closed';
          const confRaw = String(item.confidence || 'medium').toLowerCase();
          const confidence: 'high' | 'medium' | 'low' =
            confRaw === 'high' || confRaw === 'low' ? confRaw : 'medium';
          const decision: OpenWeightsAiDecision = {
            status,
            confidence,
            reasonDe: String(item.reasonDe || '').trim() || `KI-Einschätzung: ${status} Weights`,
            reasonEn: String(item.reasonEn || '').trim() || `AI assessment: ${status} Weights`,
          };
          results.set(rowNum, decision);
          const ck = cacheKeyByRow.get(rowNum);
          if (ck) openWeightsAiCache.set(ck, decision);
        }
        break;
      } catch {
        // Try fallback model
      }
    }
  }

  return results;
}

export async function auditOpenWeights(
  inputRows: OpenWeightsAuditInputRow[]
): Promise<OpenWeightsAuditResponse> {
  const deadlineMs = Date.now() + OPEN_WEIGHTS_AUDIT_DEADLINE_MS;
  const sanitizedRows = inputRows
    .filter((r) => typeof r?.sheetRowNumber === 'number' && r.sheetRowNumber >= 3)
    .map((r) => ({
      sheetRowNumber: Math.trunc(r.sheetRowNumber),
      displayName: String(r.displayName || '').trim().slice(0, 140),
      companyName: String(r.companyName || '').trim().slice(0, 100),
      releaseDate: String(r.releaseDate || '').trim().slice(0, 20),
      aaModelName: String(r.aaModelName || '').trim().slice(0, 140),
      apiModelName: String(r.apiModelName || '').trim().slice(0, 140),
      chatLink: String(r.chatLink || '').trim().slice(0, 240),
      apiLink: String(r.apiLink || '').trim().slice(0, 240),
      storyline: String(r.storyline || '').trim().slice(0, 260),
      currentValue: String(r.currentValue || '').trim().slice(0, 32),
    }))
    .filter((r) => Boolean(r.displayName));

  // Fetch all deterministic authoritative catalogs in parallel
  const [aaStatus, gdpxStatus, sharedCatalog] = await Promise.all([
    getAaMonitorStatus().catch(() => null),
    getGdpxMonitorStatus().catch(() => null),
    getSharedExternalCatalogs().catch(() => null),
    ensureHfEvidenceCachesLoaded(),
  ]);

  let aaModels = aaStatus?.report?.models ?? [];
  if (aaModels.length === 0) {
    try {
      const liveAa = await fetchLiveAaLeaderboard([]);
      aaModels = liveAa.models;
    } catch {
      aaModels = [];
    }
  }

  // Build AA lookup map (deduplicated per release + exact raw AA names)
  const aaByKey = new Map<string, { isOpenWeights: boolean; name: string }>();
  const { topVariants: aaBest } = selectHighestReasoningVariantPerRelease(aaModels);
  for (const m of [...aaBest, ...aaModels]) {
    if (typeof m.isOpenWeights !== 'boolean') continue;
    const keys = buildLookupKeys([m.name, m.shortName, m.releaseSlug]);
    for (const k of keys) {
      if (!aaByKey.has(k)) {
        aaByKey.set(k, { isOpenWeights: m.isOpenWeights, name: m.name });
      }
    }
  }

  // Build GDPx lookup map
  const gdpxByKey = new Map<string, { isOpenWeights: boolean; name: string }>();
  for (const g of gdpxStatus?.report?.models ?? []) {
    if (typeof g.openWeights !== 'boolean') continue;
    const keys = buildLookupKeys([g.name]);
    for (const k of keys) {
      if (!gdpxByKey.has(k)) {
        gdpxByKey.set(k, { isOpenWeights: g.openWeights, name: g.name });
      }
    }
  }

  const itemsByRow = new Map<number, OpenWeightsAuditItem>();
  const unresolved: OpenWeightsAuditInputRow[] = [];

  const record = (
    row: OpenWeightsAuditInputRow,
    isOpen: boolean,
    confidence: 'high' | 'medium' | 'low',
    source: OpenWeightsSource,
    reasonDe: string,
    reasonEn: string,
    evidence?: string
  ) => {
    itemsByRow.set(row.sheetRowNumber, {
      sheetRowNumber: row.sheetRowNumber,
      displayName: row.displayName,
      companyName: row.companyName,
      releaseDate: row.releaseDate,
      currentValue: row.currentValue || '',
      proposedValue: isOpen ? 'Open' : 'Closed',
      confidence,
      source,
      reasonDe,
      reasonEn,
      evidence,
    });
  };

  for (const row of sanitizedRows) {
    const keys = buildLookupKeys([row.aaModelName, row.displayName, row.apiModelName]);

    // Stage 1: Artificial Analysis Leaderboard
    let aaHit: { isOpenWeights: boolean; name: string } | undefined;
    for (const k of keys) {
      aaHit = aaByKey.get(k);
      if (aaHit) break;
    }
    if (aaHit) {
      record(
        row,
        aaHit.isOpenWeights,
        'high',
        'aa_leaderboard',
        `AA Leaderboard (${aaHit.name}): ${aaHit.isOpenWeights ? 'Open Weights' : 'Closed Weights'}`,
        `AA Leaderboard (${aaHit.name}): ${aaHit.isOpenWeights ? 'Open Weights' : 'Closed Weights'}`,
        aaHit.name
      );
      continue;
    }

    // Stage 2a: GDPx Monitor
    let gdpxHit: { isOpenWeights: boolean; name: string } | undefined;
    for (const k of keys) {
      gdpxHit = gdpxByKey.get(k);
      if (gdpxHit) break;
    }
    if (gdpxHit) {
      record(
        row,
        gdpxHit.isOpenWeights,
        'high',
        'gdpx',
        `GDPx (${gdpxHit.name}): ${gdpxHit.isOpenWeights ? 'Open Weights' : 'Closed Weights'}`,
        `GDPx (${gdpxHit.name}): ${gdpxHit.isOpenWeights ? 'Open Weights' : 'Closed Weights'}`,
        gdpxHit.name
      );
      continue;
    }

    // Stage 2b: OpenRouter explicit HuggingFace model repository ID
    let orHfHit: { hfId: string; modelId: string } | undefined;
    if (sharedCatalog) {
      for (const k of keys) {
        orHfHit = sharedCatalog.openRouterHfByKey.get(k);
        if (orHfHit) break;
      }
    }
    if (orHfHit) {
      registerDiscoveredHfRepo([row.displayName, row.aaModelName, row.apiModelName], orHfHit.hfId);
      record(
        row,
        true,
        'high',
        'openrouter_hf',
        `OpenRouter / HuggingFace (${orHfHit.hfId})`,
        `OpenRouter / HuggingFace (${orHfHit.hfId})`,
        orHfHit.hfId
      );
      continue;
    }

    // Stage 2c: models.dev catalog (10,000+ models with explicit open_weights boolean)
    let mdHit: ModelsDevOpenVote | undefined;
    if (sharedCatalog) {
      for (const k of keys) {
        mdHit = sharedCatalog.modelsDevOpenVotesByKey.get(k);
        if (mdHit) break;
      }
    }
    if (mdHit && (mdHit.openWeight >= mdHit.closedWeight * 2 || mdHit.closedWeight >= mdHit.openWeight * 2)) {
      const isOpen = mdHit.openWeight > mdHit.closedWeight;
      record(
        row,
        isOpen,
        'high',
        'models_dev',
        `models.dev (${mdHit.sampleId}): ${isOpen ? 'Open Weights' : 'Closed Weights'}`,
        `models.dev (${mdHit.sampleId}): ${isOpen ? 'Open Weights' : 'Closed Weights'}`,
        mdHit.sampleId
      );
      continue;
    }

    // Stage 2d: Direct Sheet signals (HuggingFace URL or explicit license/open-weights note)
    const sheetSig = resolveSheetSignal(row);
    if (sheetSig) {
      if (sheetSig.evidence && /huggingface\.co\//i.test(sheetSig.evidence)) {
        registerDiscoveredHfRepo(
          [row.displayName, row.aaModelName, row.apiModelName],
          sheetSig.evidence
        );
      }
      record(
        row,
        sheetSig.isOpen,
        'high',
        'sheet_signal',
        sheetSig.reasonDe,
        sheetSig.reasonEn,
        sheetSig.evidence
      );
      continue;
    }

    // Stage 3: Unambiguous Lab / Model-Family Policy
    const policy = resolveDeterministicLabPolicy(row);
    if (policy) {
      record(row, policy.isOpen, policy.confidence, 'lab_policy', policy.reasonDe, policy.reasonEn);
      continue;
    }

    unresolved.push(row);
  }

  // Stage 3.5: Direct Hugging Face Hub API check strictly for unresolved models
  const stillUnresolved: OpenWeightsAuditInputRow[] = [];
  if (unresolved.length > 0) {
    const hfTargets = unresolved.slice(0, 30);
    const hfSkipped = unresolved.slice(30);
    const hfSearchDeadlineMs = Math.min(Date.now() + 12_000, deadlineMs - 24_000);
    let cursor = 0;
    const hfResults = new Map<number, { repoId: string; downloads: number }>();
    const workers = Array.from({ length: Math.min(6, hfTargets.length) }, async () => {
      while (cursor < hfTargets.length) {
        if (Date.now() >= hfSearchDeadlineMs) break;
        const row = hfTargets[cursor++];
        const cleanQuery = stripEmojiAndFlags(row.displayName).trim();
        if (normalizeForKey(cleanQuery).length < 4) continue;
        const hit = await searchHfRepoIdCached(cleanQuery, 500);
        if (hit) {
          hfResults.set(row.sheetRowNumber, hit);
        }
      }
    });
    await Promise.all(workers);

    for (const row of hfTargets) {
      const hit = hfResults.get(row.sheetRowNumber);
      if (hit) {
        registerDiscoveredHfRepo(
          [row.displayName, row.aaModelName, row.apiModelName],
          hit.repoId,
          hit.downloads
        );
        record(
          row,
          true,
          'medium',
          'hf_hub',
          `Hugging Face Hub (${hit.repoId}, ${hit.downloads.toLocaleString('en-US')} Downloads)`,
          `Hugging Face Hub (${hit.repoId}, ${hit.downloads.toLocaleString('en-US')} downloads)`,
          `https://huggingface.co/${hit.repoId}`
        );
      } else {
        stillUnresolved.push(row);
      }
    }
    stillUnresolved.push(...hfSkipped);
  }

  // Stage 4: Free-Tier Gemini classification strictly for remaining ambiguous models
  let usedGeminiCount = 0;
  if (stillUnresolved.length > 0) {
    const geminiDecisions = await classifyRemainingWithGemini(stillUnresolved, deadlineMs);
    for (const row of stillUnresolved) {
      const hit = geminiDecisions.get(row.sheetRowNumber);
      if (hit) {
        usedGeminiCount++;
        record(
          row,
          hit.status === 'Open',
          hit.confidence,
          'gemini_llm',
          hit.reasonDe,
          hit.reasonEn
        );
      } else {
        // Conservative fallback if Gemini is unavailable or rate-limited
        record(
          row,
          false,
          'low',
          'lab_policy',
          'Kein Open-Weights-Nachweis gefunden (bitte prüfen)',
          'No open-weights record found (please verify)'
        );
      }
    }
  }

  const items = sanitizedRows
    .map((r) => itemsByRow.get(r.sheetRowNumber))
    .filter((x): x is OpenWeightsAuditItem => Boolean(x));

  const sourceBreakdown: Record<OpenWeightsSource, number> = {
    aa_leaderboard: 0,
    gdpx: 0,
    models_dev: 0,
    openrouter_hf: 0,
    hf_hub: 0,
    sheet_signal: 0,
    lab_policy: 0,
    gemini_llm: 0,
  };

  let openCount = 0;
  let closedCount = 0;
  let changedOrMissingCount = 0;

  for (const item of items) {
    sourceBreakdown[item.source]++;
    if (item.proposedValue === 'Open') openCount++;
    else closedCount++;
    if (item.currentValue.trim().toLowerCase() !== item.proposedValue.toLowerCase()) {
      changedOrMissingCount++;
    }
  }

  return {
    checkedAt: new Date().toISOString(),
    totalAudited: items.length,
    openCount,
    closedCount,
    changedOrMissingCount,
    sourceBreakdown,
    usedGeminiCount,
    items,
  };
}
