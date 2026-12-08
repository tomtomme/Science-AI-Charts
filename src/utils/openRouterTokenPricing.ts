import type { ApiTokenLabGroup, ApiTokenPriceItem, ApiTokenTier } from '../types/pricingMonitor';

export const OPENROUTER_MODELS_API_URL = 'https://openrouter.ai/api/v1/models';

export interface OpenRouterRawModel {
  id: string;
  name?: string;
  created?: number;
  context_length?: number;
  pricing?: {
    prompt?: string | number;
    completion?: string | number;
  };
}

interface LabTokenConfig {
  lab: string;
  labDisplay: string;
  group: ApiTokenLabGroup;
  prefixes: string[];
  consoleUrl: string;
  maxModels: number;
  maxAgeDays: number;
}

export const API_TOKEN_LAB_CONFIGS: LabTokenConfig[] = [
  {
    lab: 'OpenAI',
    labDisplay: 'OpenAI',
    group: 'core6',
    prefixes: ['openai/'],
    consoleUrl: 'https://platform.openai.com/docs/pricing',
    maxModels: 3,
    maxAgeDays: 180,
  },
  {
    lab: 'Anthropic',
    labDisplay: 'Anthropic (Claude)',
    group: 'core6',
    prefixes: ['anthropic/'],
    consoleUrl: 'https://platform.claude.com/docs/en/about-claude/pricing',
    maxModels: 3,
    maxAgeDays: 180,
  },
  {
    lab: 'Google',
    labDisplay: 'Google (Gemini)',
    group: 'core6',
    prefixes: ['google/'],
    consoleUrl: 'https://ai.google.dev/gemini-api/docs/pricing',
    maxModels: 3,
    maxAgeDays: 180,
  },
  {
    lab: 'Meta',
    labDisplay: 'Meta (Muse / Llama)',
    group: 'core6',
    prefixes: ['meta/', 'meta-llama/'],
    consoleUrl: 'https://dev.meta.ai/',
    maxModels: 3,
    maxAgeDays: 210,
  },
  {
    lab: 'SpaceXSI',
    labDisplay: 'SpaceXSI (Grok)',
    group: 'core6',
    prefixes: ['x-ai/'],
    consoleUrl: 'https://docs.x.ai/docs/models',
    maxModels: 2,
    maxAgeDays: 240,
  },
  {
    lab: 'Moonshot',
    labDisplay: 'Moonshot (Kimi)',
    group: 'core6',
    prefixes: ['moonshotai/'],
    consoleUrl: 'https://platform.moonshot.ai/docs/pricing/chat',
    maxModels: 2,
    maxAgeDays: 240,
  },
  {
    lab: 'Alibaba',
    labDisplay: 'Alibaba (Qwen)',
    group: 'extended',
    prefixes: ['qwen/'],
    consoleUrl: 'https://www.alibabacloud.com/help/en/model-studio/models',
    maxModels: 2,
    maxAgeDays: 210,
  },
  {
    lab: 'DeepSeek',
    labDisplay: 'DeepSeek',
    group: 'extended',
    prefixes: ['deepseek/'],
    consoleUrl: 'https://api-docs.deepseek.com/quick_start/pricing',
    maxModels: 2,
    maxAgeDays: 240,
  },
  {
    lab: 'Z.ai',
    labDisplay: 'Z.ai (GLM)',
    group: 'extended',
    prefixes: ['z-ai/'],
    consoleUrl: 'https://docs.z.ai/guides/overview/pricing',
    maxModels: 2,
    maxAgeDays: 210,
  },
  {
    lab: 'MiniMax',
    labDisplay: 'MiniMax',
    group: 'extended',
    prefixes: ['minimax/'],
    consoleUrl: 'https://www.minimax.io/platform',
    maxModels: 2,
    maxAgeDays: 210,
  },
  {
    lab: 'Mistral',
    labDisplay: 'Mistral AI',
    group: 'extended',
    prefixes: ['mistralai/'],
    consoleUrl: 'https://mistral.ai/pricing#api-pricing',
    maxModels: 2,
    maxAgeDays: 320,
  },
  {
    lab: 'Xiaomi',
    labDisplay: 'Xiaomi (MiMo)',
    group: 'extended',
    prefixes: ['xiaomi/'],
    consoleUrl: 'https://openrouter.ai/xiaomi',
    maxModels: 2,
    maxAgeDays: 210,
  },
];

const EXCLUDED_ID_PATTERN =
  /(?:guard|embed|audio|whisper|tts|image|vision-exp|cyber|legal|ultraspeed|mopd|contributor|codex|online|deep-research|search|realtime|sora|veo|lyria|gemma-2|pixtral|mythos|ocr|transcrib|moderat|rerank)/i;

const FAST_TIER_PATTERN =
  /\b(?:flash|mini|nano|haiku|small|lite|hydrogen|ember|terra|luna|fast|35b|30b|8b|7b|air)\b/i;

function roundTokenPrice(val: number): number {
  if (!Number.isFinite(val) || val <= 0) return 0;
  if (val >= 10) return Math.round(val * 100) / 100;
  if (val >= 1) return Math.round(val * 100) / 100;
  return Math.round(val * 1000) / 1000;
}

function cleanDisplayName(rawName: string | undefined, fallbackId: string): string {
  const base = (rawName || fallbackId.split('/').pop() || fallbackId)
    .replace(/^[^:]+:\s*/, '')
    .replace(/\s+\d{4}$/, '')
    .replace(/\s*\([^)]*(?:free|beta|preview|extended)[^)]*\)/gi, '')
    .trim();
  return base || fallbackId;
}

function familyBucketKey(id: string, displayName: string): string {
  const slug = id.split('/').pop()?.toLowerCase() || displayName.toLowerCase();
  const stripped = slug
    .replace(/-\d{4,}$/, '')
    .replace(/-(?:pro|max|preview|latest|instruct|chat)$/, '');
  if (FAST_TIER_PATTERN.test(slug)) {
    return `fast:${stripped}`;
  }
  return `main:${stripped}`;
}

/**
 * Dynamically extracts current per-1M-token API pricing for all 12 top AI labs
 * from OpenRouter's public `/api/v1/models` catalog.
 */
export function extractApiTokenPricesFromOpenRouter(
  rawModels: OpenRouterRawModel[]
): ApiTokenPriceItem[] {
  const output: ApiTokenPriceItem[] = [];

  for (const cfg of API_TOKEN_LAB_CONFIGS) {
    const candidates = rawModels
      .filter((m) => {
        const id = (m.id || '').toLowerCase();
        if (!cfg.prefixes.some((p) => id.startsWith(p))) return false;
        if (id.includes(':')) return false;
        if (EXCLUDED_ID_PATTERN.test(id)) return false;
        const promptPerToken = Number(m.pricing?.prompt);
        const compPerToken = Number(m.pricing?.completion);
        return (
          Number.isFinite(promptPerToken) &&
          promptPerToken > 0 &&
          Number.isFinite(compPerToken) &&
          compPerToken > 0
        );
      })
      .map((m) => {
        const inputPer1M = roundTokenPrice(Number(m.pricing!.prompt) * 1_000_000);
        const outputPer1M = roundTokenPrice(Number(m.pricing!.completion) * 1_000_000);
        const blendedPer1M = roundTokenPrice((3 * inputPer1M + outputPer1M) / 4);
        const modelName = cleanDisplayName(m.name, m.id);
        const isFast = FAST_TIER_PATTERN.test(m.id) || FAST_TIER_PATTERN.test(modelName);
        return {
          id: m.id,
          modelName,
          inputPer1M,
          outputPer1M,
          blendedPer1M,
          contextLength:
            typeof m.context_length === 'number' && m.context_length > 0
              ? m.context_length
              : null,
          created: typeof m.created === 'number' ? m.created : 0,
          isFast,
        };
      })
      .sort((a, b) => b.created - a.created);

    if (candidates.length === 0) continue;

    const latestCreated = candidates[0].created;
    const cutoff = latestCreated - cfg.maxAgeDays * 86_400;
    const recentPool = candidates.filter((c) => c.created >= cutoff);
    const pool = recentPool.length > 0 ? recentPool : candidates.slice(0, 8);

    // Filter out redundant "-pro" wrappers priced identically to the base model
    const dedupedPool = pool.filter((c) => {
      if (/-pro$/i.test(c.id)) {
        const baseId = c.id.replace(/-pro$/i, '');
        if (
          pool.some(
            (o) =>
              o.id === baseId &&
              o.inputPer1M === c.inputPer1M &&
              o.outputPer1M === c.outputPer1M
          )
        ) {
          return false;
        }
      }
      return true;
    });

    const picked: typeof dedupedPool = [];
    const seenFamily = new Set<string>();
    const seenPrice = new Set<string>();

    const tryPick = (item: (typeof dedupedPool)[number] | undefined): boolean => {
      if (!item) return false;
      const famKey = familyBucketKey(item.id, item.modelName);
      const priceKey = `${item.inputPer1M}|${item.outputPer1M}`;
      if (seenFamily.has(famKey) || seenPrice.has(priceKey)) return false;
      seenFamily.add(famKey);
      seenPrice.add(priceKey);
      picked.push(item);
      return true;
    };

    // 1. Pick newest non-fast flagship model (or highest-tier recent model)
    const mainCandidates = dedupedPool.filter((c) => !c.isFast);
    const fastCandidates = dedupedPool.filter((c) => c.isFast);

    if (mainCandidates.length > 0) {
      tryPick(mainCandidates[0]);
    } else {
      tryPick(dedupedPool[0]);
    }

    // 2. Pick newest fast/budget model if available (ensures Flagship + Fast contrast)
    if (cfg.maxModels >= 2 && fastCandidates.length > 0) {
      // Prefer the newest fast model if it is genuinely affordable (<= $1/1M blended);
      // otherwise pick the cheapest among the 3 newest fast models.
      const newestFast = fastCandidates[0];
      if (newestFast.blendedPer1M <= 1.0) {
        tryPick(newestFast);
      } else {
        const topFast = [...fastCandidates.slice(0, 3)].sort(
          (a, b) => a.blendedPer1M - b.blendedPer1M
        );
        tryPick(topFast[0]);
      }
    }

    // 3. Fill remaining slots (e.g. balanced mid-tier for Big 4 labs) from newest distinct tiers
    for (const c of dedupedPool) {
      if (picked.length >= cfg.maxModels) break;
      tryPick(c);
    }

    // Sort highest tier (flagship) -> mid -> fast
    picked.sort((a, b) => b.blendedPer1M - a.blendedPer1M || b.outputPer1M - a.outputPer1M);

    picked.forEach((item, idx) => {
      let tier: ApiTokenTier = 'balanced';
      if (idx === 0 && !item.isFast) {
        tier = 'flagship';
      } else if (item.isFast || (idx === picked.length - 1 && item.blendedPer1M <= 1.0)) {
        tier = picked.length === 1 ? 'flagship' : 'fast';
      }

      output.push({
        id: `${cfg.lab.toLowerCase()}:${item.id}`,
        openRouterId: item.id,
        lab: cfg.lab,
        labDisplay: cfg.labDisplay,
        group: cfg.group,
        modelName: item.modelName,
        tier,
        inputPer1M: item.inputPer1M,
        outputPer1M: item.outputPer1M,
        blendedPer1M: item.blendedPer1M,
        contextLength: item.contextLength,
        consoleUrl: cfg.consoleUrl,
        releasedAt: item.created
          ? new Date(item.created * 1000).toISOString().slice(0, 10)
          : undefined,
      });
    });
  }

  return output;
}

export async function fetchLiveApiTokenPricesFromOpenRouter(
  timeoutMs = 8000
): Promise<{ items: ApiTokenPriceItem[]; checkedAt: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(OPENROUTER_MODELS_API_URL, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      throw new Error(`OpenRouter API returned HTTP ${res.status}`);
    }
    const json = (await res.json()) as { data?: OpenRouterRawModel[] };
    const rawList = Array.isArray(json?.data) ? json.data : [];
    const items = extractApiTokenPricesFromOpenRouter(rawList);
    if (items.length === 0) {
      throw new Error('OpenRouter API returned no matching models.');
    }
    return {
      items,
      checkedAt: new Date().toISOString(),
    };
  } finally {
    clearTimeout(timer);
  }
}
