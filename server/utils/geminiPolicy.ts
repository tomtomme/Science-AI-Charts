import { GoogleGenAI } from '@google/genai';

/**
 * PERMANENT GEMINI API POLICY FOR SCIENCE-AI-CHARTS
 * =================================================
 *
 * 1. NEVER enable Google Search Grounding (`tools: [{ googleSearch: {} }]`).
 *    The application owner does NOT have a paid Google Search Grounding
 *    subscription and will NOT purchase one. Calling `googleSearch` only
 *    triggers HTTP 429 / 403 quota failures and stalls server endpoints.
 *
 * 2. All live external data (official pricing pages, RSS/Atom feeds, Hacker News,
 *    Reddit, GitHub PRs, OpenRouter catalog, benchmark leaderboards) MUST be
 *    fetched directly via server-side HTTP requests and passed as plain text
 *    context to free-tier Gemini models when LLM extraction/synthesis is needed.
 *
 * 3. Preferred free-tier Gemini model order for research (no paid grounding tools, no flash-lite):
 *    - Primary research / extraction: `gemini-helium`
 *    - Secondary fallback:            `gemini-4-hydrogen`
 */

export const GOOGLE_SEARCH_GROUNDING_ENABLED = false as const;

export const FREE_TIER_GEMINI_MODELS = [
  'gemini-helium',
  'gemini-4-hydrogen',
] as const;

export const RESEARCH_GEMINI_MODELS = FREE_TIER_GEMINI_MODELS;

export const RESEARCH_THINKING_LEVELS = ['medium', 'low'] as const;

export const RESEARCH_THINKING_TIMEOUTS_MS = {
  high: 45_000,
  medium: 24_000,
  low: 16_000,
} as const;

export type FreeTierGeminiModel = (typeof FREE_TIER_GEMINI_MODELS)[number];

/**
 * Returns the configured Gemini API key or throws a descriptive error.
 */
export function getGeminiApiKey(): string {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return key;
}

/**
 * Returns a configured GoogleGenAI client or null when GEMINI_API_KEY is not configured.
 */
export function getOptionalGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

interface ModelCooldownEntry {
  untilMs: number;
  isDaily: boolean;
  /** Original API retry hint (e.g. "11h17m47s") when available. */
  apiRetryHint?: string;
}

const modelCooldownMap = new Map<string, ModelCooldownEntry>();

export function isGeminiRateLimitError(err: unknown): boolean {
  const status = (err as { status?: number; code?: number })?.status ?? (err as { code?: number })?.code;
  if (status === 429) return true;
  const msg = err instanceof Error ? err.message : String(err || '');
  return /\b429\b|rate\s*limit|resource_exhausted|quota/i.test(msg);
}

function parseRetryHintMs(msg: string): { ms: number; hint?: string } {
  const retrySecMatch = msg.match(/"retryDelay"\s*:\s*"(\d+)s"/i);
  if (retrySecMatch) {
    const sec = Number(retrySecMatch[1]);
    if (Number.isFinite(sec) && sec > 0) {
      return { ms: sec * 1000, hint: `${sec}s` };
    }
  }
  const humanMatch = msg.match(
    /retry\s+in\s+(?:(\d+)\s*h)?\s*(?:(\d+)\s*m)?\s*(?:(\d+(?:\.\d+)?)\s*s)?/i
  );
  if (humanMatch && (humanMatch[1] || humanMatch[2] || humanMatch[3])) {
    const h = humanMatch[1] ? Number(humanMatch[1]) : 0;
    const m = humanMatch[2] ? Number(humanMatch[2]) : 0;
    const s = humanMatch[3] ? Math.ceil(Number(humanMatch[3])) : 0;
    const totalMs = (h * 3600 + m * 60 + s) * 1000;
    if (totalMs > 0) {
      const parts = [h ? `${h}h` : '', m ? `${m}m` : '', !h && s ? `${s}s` : ''].filter(Boolean);
      return { ms: totalMs, hint: parts.join(' ') };
    }
  }
  return { ms: 0 };
}

function getActiveCooldownEntry(modelName: string): ModelCooldownEntry | null {
  const entry = modelCooldownMap.get(modelName);
  if (!entry) return null;
  if (Date.now() >= entry.untilMs) {
    modelCooldownMap.delete(modelName);
    return null;
  }
  return entry;
}

export function isGeminiModelCoolingDown(modelName: string): boolean {
  return getActiveCooldownEntry(modelName) !== null;
}

export function areAllGeminiModelsCoolingDown(models: readonly string[]): boolean {
  return models.length === 0 || models.every((m) => isGeminiModelCoolingDown(m));
}

export function formatRemainingDurationDe(ms: number): string {
  const totalSec = Math.max(1, Math.ceil(ms / 1000));
  if (totalSec < 60) return `${totalSec}s`;
  const totalMin = Math.ceil(totalSec / 60);
  if (totalMin < 60) return `${totalMin} Min.`;
  const hours = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
}

export function getGeminiCooldownSummary(models: readonly string[]): {
  allCoolingDown: boolean;
  isDaily: boolean;
  remainingMs: number;
  labelDe: string;
} {
  const active = models
    .map((m) => getActiveCooldownEntry(m))
    .filter((e): e is ModelCooldownEntry => e !== null);
  const allCoolingDown = models.length === 0 || active.length === models.length;
  if (active.length === 0) {
    return { allCoolingDown: false, isDaily: false, remainingMs: 0, labelDe: '' };
  }
  const now = Date.now();
  const isDaily = active.some((e) => e.isDaily);
  const shortestRemainingMs = Math.max(
    1000,
    Math.min(...active.map((e) => Math.max(1000, e.untilMs - now)))
  );
  const hintEntry = active.find((e) => e.isDaily && e.apiRetryHint);
  const waitText = hintEntry?.apiRetryHint
    ? `Reset laut API in ca. ${hintEntry.apiRetryHint}`
    : `nächster Versuch in ca. ${formatRemainingDurationDe(shortestRemainingMs)}`;
  return {
    allCoolingDown,
    isDaily,
    remainingMs: shortestRemainingMs,
    labelDe: isDaily
      ? `HTTP 429 Tageslimit erreicht (${waitText})`
      : `HTTP 429 Rate-Limit-Pause (${waitText})`,
  };
}

export function markGeminiModelRateLimited(modelName: string, err?: unknown): void {
  const msg = err instanceof Error ? err.message : String(err || '');
  const { ms: retryMs, hint: apiRetryHint } = parseRetryHintMs(msg);
  const isDaily =
    /per\s+day|requests\s+per\s+day|retry\s+in\s+\d+\s*h|GenerateRequestsPerDay/i.test(msg) ||
    retryMs >= 30 * 60 * 1000;
  // Cap local in-memory pause at 60 min (in case the owner upgrades their key),
  // while preserving the original API retry hint (e.g. "11h 17m") for honest UI display.
  const ttlMs = isDaily
    ? Math.min(Math.max(15 * 60 * 1000, retryMs), 60 * 60 * 1000)
    : Math.max(60 * 1000, Math.min(retryMs, 5 * 60 * 1000));
  modelCooldownMap.set(modelName, {
    untilMs: Date.now() + ttlMs,
    isDaily,
    apiRetryHint,
  });
}

export type GeminiThinkingLevel = 'high' | 'medium' | 'low' | 'minimal';

const DEFAULT_THINKING_TIMEOUTS_MS: Record<GeminiThinkingLevel, number> = {
  high: 45_000,
  medium: 22_000,
  low: 16_000,
  minimal: 12_000,
};

/**
 * Returns the ordered thinking-level downgrade ladder supported by a Gemini model.
 * `gemini-4-hydrogen` / `gemini-4-neon` / `gemini-4-argon` / `gemini-4-carbon` do not support `minimal`.
 */
export function getThinkingFallbackLadder(modelName: string): GeminiThinkingLevel[] {
  if (/^gemini-4-(?:hydrogen|neon|argon|carbon)/i.test(modelName)) {
    return ['medium', 'low'];
  }
  return ['medium', 'low', 'minimal'];
}

export interface CreateInteractionWithThinkingFallbackOptions {
  ai: GoogleGenAI;
  model: string;
  input: string;
  system_instruction?: string;
  response_format?: {
    type: 'text';
    mime_type: 'application/json';
    schema?: Record<string, unknown>;
  };
  /** Optional absolute epoch deadline (ms) to cap per-attempt timeouts. */
  deadlineMs?: number;
  /** Optional overrides for per-level timeouts in ms. */
  timeoutsMs?: Partial<Record<GeminiThinkingLevel, number>>;
  /** Optional explicit ordered thinking-level ladder (e.g. ['high', 'medium', 'low']). */
  thinkingLevels?: GeminiThinkingLevel[];
  /** Descriptive label used in timeout errors. */
  label?: string;
}

export type NonStreamingGeminiInteraction = Exclude<
  Awaited<ReturnType<GoogleGenAI['interactions']['create']>>,
  AsyncIterable<unknown>
>;

/**
 * Calls `ai.interactions.create` starting at `thinking_level: "medium"` (or caller-provided `thinkingLevels`)
 * and automatically stepping down ONLY when a level times out or is unsupported.
 * Passes `maxRetries: 0` and fails fast on HTTP 429 (recording the shared model cooldown) so the caller
 * immediately moves to the next fallback model instead of stalling inside SDK retry backoffs.
 */
export async function createInteractionWithThinkingFallback(
  options: CreateInteractionWithThinkingFallbackOptions
): Promise<{
  interaction: NonStreamingGeminiInteraction;
  thinkingLevel: GeminiThinkingLevel;
}> {
  const {
    ai,
    model,
    input,
    system_instruction,
    response_format,
    deadlineMs,
    timeoutsMs,
    thinkingLevels,
    label = model,
  } = options;

  const ladder =
    Array.isArray(thinkingLevels) && thinkingLevels.length > 0
      ? thinkingLevels
      : getThinkingFallbackLadder(model);
  let lastError: unknown = null;

  for (let i = 0; i < ladder.length; i++) {
    const level = ladder[i];
    const baseTimeout = timeoutsMs?.[level] ?? DEFAULT_THINKING_TIMEOUTS_MS[level];
    const remainingMs = typeof deadlineMs === 'number' ? deadlineMs - Date.now() : baseTimeout;
    if (remainingMs < 3_000) {
      throw lastError instanceof Error
        ? lastError
        : new Error(`${label} skipped: deadline exceeded`);
    }
    const callTimeoutMs = Math.min(baseTimeout, remainingMs);

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${label} (${level}) timed out after ${callTimeoutMs}ms`)),
        callTimeoutMs
      );
    });

    try {
      const interaction = (await Promise.race([
        ai.interactions.create(
          {
            model,
            input,
            ...(system_instruction ? { system_instruction } : {}),
            generation_config: { thinking_level: level },
            ...(response_format ? { response_format } : {}),
            stream: false,
            store: false,
          },
          { maxRetries: 0 }
        ),
        timeoutPromise,
      ])) as NonStreamingGeminiInteraction;
      return { interaction, thinkingLevel: level };
    } catch (err) {
      lastError = err;
      if (isGeminiRateLimitError(err)) {
        markGeminiModelRateLimited(model, err);
        throw err;
      }
      const msg = err instanceof Error ? err.message : String(err || '');
      const isTimeout = /timed out|timeout|aborted/i.test(msg);
      const isUnsupportedLevel = /thinking_level|thinking level/i.test(msg);
      if ((isTimeout || isUnsupportedLevel) && i < ladder.length - 1) {
        continue;
      }
      throw err;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  throw lastError instanceof Error ? lastError : new Error(`${label} failed`);
}

/**
 * Extracts and parses a JSON object from raw LLM text (with or without markdown fences).
 * Returns null if no valid JSON object can be extracted.
 */
export function extractJsonObject(raw: string): Record<string, unknown> | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  try {
    const direct = JSON.parse(candidate);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) {
      return direct as Record<string, unknown>;
    }
  } catch {
    // Fall through to brace slicing
  }
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) return null;
  try {
    const parsed = JSON.parse(candidate.slice(start, end + 1));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * Validates that a candidate URL uses http(s) and contains no whitespace or angle-bracket injection.
 */
export function sanitizeHttpUrl(raw: unknown, fallbackUrl = ''): string {
  const s = String(raw || '').trim();
  if (/^https?:\/\/[^\s<>"]+$/i.test(s)) {
    return s;
  }
  return fallbackUrl;
}
