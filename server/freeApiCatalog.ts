import type { FreeApiCatalogEntry } from '../src/types/freeApiMonitor.ts';

export const NVIDIA_FREE_CATALOG_PAGE_URL =
  'https://build.nvidia.com/models?filters=nimType%3Anim_type_preview';
export const NVIDIA_CHAT_ENDPOINT_URL =
  'https://integrate.api.nvidia.com/v1/chat/completions';
export const OPENROUTER_FREE_CATALOG_PAGE_URL =
  'https://openrouter.ai/models?max_output_price=0&max_price=0';
export const OPENROUTER_CHAT_ENDPOINT_URL =
  'https://openrouter.ai/api/v1/chat/completions';

const CATALOG_CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes
const MAX_NVIDIA_PAGES = 5;

const NON_CHAT_MODEL_RE =
  /(?:^|[-_/])(image|tts|audio|embed|embedding|live|video|transcribe|realtime|whisper|rerank|guard|safety|parse|clip|asr|ocr|proteina|pose|tabular|relational|detector|speaker|streampetr|bnr|sparsedrive|bevformer|studiovoice|paligemma|gliner|lyria|translate|cosmos3-nano(?!.*chat)|vision-only)(?:$|[-_/])/i;

interface NvidiaRscLabel {
  key?: string;
  values?: string[];
  unresolvedValues?: string[];
}

interface NvidiaRscEndpoint {
  resourceType?: string;
  name?: string;
  displayName?: string;
  description?: string;
  dateCreated?: string;
  dateModified?: string;
  labels?: NvidiaRscLabel[];
}

export interface OpenRouterCatalogRawModel {
  id: string;
  canonical_slug?: string;
  name?: string;
  created?: number;
  description?: string;
  context_length?: number;
  hugging_face_id?: string | null;
  architecture?: {
    modality?: string;
    input_modalities?: string[];
    output_modalities?: string[];
  };
  pricing?: {
    prompt?: string;
    completion?: string;
  };
}

export interface ModelsDevEndpointAuditRecord {
  providerId: string;
  providerName: string;
  apiModelId: string;
  displayName: string;
  apiBaseUrl: string;
  docUrl: string;
  isFree: boolean;
  isDeprecated: boolean;
  isStealthProvider: boolean;
}

export interface LiveFreeApiCatalogSnapshot {
  fetchedAt: string;
  nvidiaAllPreview: FreeApiCatalogEntry[];
  nvidiaChatFree: FreeApiCatalogEntry[];
  openRouterFreeChat: FreeApiCatalogEntry[];
  /** Combined chat-capable free endpoints prioritized: NVIDIA NIM first (by recency), then OpenRouter Free (by recency) */
  allChatFree: FreeApiCatalogEntry[];
  /** Live models.dev records used to audit Stealth/OpenCode free endpoints for deprecation or paid GA replacements */
  modelsDevRecords?: ModelsDevEndpointAuditRecord[];
}

let cachedSnapshot: { fetchedAtMs: number; data: LiveFreeApiCatalogSnapshot } | null = null;

function normalizeSlugKey(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/\.0\b/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function stripOpenRouterVendorAndFree(rawName: string): string {
  let clean = (rawName || '').trim();
  const colonIdx = clean.indexOf(':');
  if (colonIdx !== -1 && colonIdx < 28) {
    clean = clean.slice(colonIdx + 1).trim();
  }
  return clean.replace(/\s*\(\s*free\s*\)\s*$/i, '').trim();
}

function isSafeHttpsUrl(raw: string, allowedHosts: string[]): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && allowedHosts.includes(u.hostname.toLowerCase());
  } catch {
    return false;
  }
}

function extractNvidiaRscEndpointsFromHtml(html: string): {
  endpoints: NvidiaRscEndpoint[];
  reportedTotal: number | null;
} {
  const endpoints: NvidiaRscEndpoint[] = [];
  let reportedTotal: number | null = null;

  // Read total count shown next to "Free Endpoint" filter checkbox if present
  const totalMatch = html.match(
    /value="nim_type_preview"[\s\S]{0,400}?Free Endpoint[\s\S]{0,200}?>(\d+)<\/span>/i
  );
  if (totalMatch && totalMatch[1]) {
    const parsed = Number(totalMatch[1]);
    if (Number.isFinite(parsed) && parsed > 0) {
      reportedTotal = parsed;
    }
  }

  const chunkRe = /self\.__next_f\.push\(\[1,"([\s\S]*?)"\]\)/g;
  let chunkMatch: RegExpExecArray | null;
  while ((chunkMatch = chunkRe.exec(html)) !== null) {
    let decoded: string;
    try {
      decoded = JSON.parse(`"${chunkMatch[1]}"`) as string;
    } catch {
      continue;
    }
    if (!decoded.includes('"resourceType":"ENDPOINT"')) continue;

    let pos = 0;
    while (pos < decoded.length) {
      const start = decoded.indexOf('{"resourceType":"ENDPOINT"', pos);
      if (start === -1) break;

      let depth = 0;
      let inStr = false;
      let esc = false;
      let end = -1;
      for (let i = start; i < decoded.length; i++) {
        const c = decoded[i];
        if (esc) {
          esc = false;
          continue;
        }
        if (c === '\\') {
          esc = true;
          continue;
        }
        if (c === '"') {
          inStr = !inStr;
          continue;
        }
        if (!inStr) {
          if (c === '{') depth++;
          else if (c === '}') {
            depth--;
            if (depth === 0) {
              end = i + 1;
              break;
            }
          }
        }
      }
      if (end === -1) break;
      pos = end;

      try {
        const obj = JSON.parse(decoded.slice(start, end)) as NvidiaRscEndpoint;
        if (obj && obj.resourceType === 'ENDPOINT' && obj.name) {
          endpoints.push(obj);
        }
      } catch {
        // Skip malformed chunk
      }
    }
  }

  return { endpoints, reportedTotal };
}

async function fetchLiveNvidiaIntegrateIds(): Promise<Map<string, string>> {
  const byNormalizedKey = new Map<string, string>();
  try {
    const res = await fetch('https://integrate.api.nvidia.com/v1/models', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return byNormalizedKey;
    const json = (await res.json()) as { data?: Array<{ id?: string }> };
    const items = Array.isArray(json?.data) ? json.data : [];
    for (const item of items) {
      const id = String(item?.id || '').trim();
      if (!id) continue;
      const slug = id.includes('/') ? id.split('/').slice(1).join('/') : id;
      byNormalizedKey.set(normalizeSlugKey(id), id);
      if (!byNormalizedKey.has(normalizeSlugKey(slug))) {
        byNormalizedKey.set(normalizeSlugKey(slug), id);
      }
    }
  } catch {
    // Non-fatal; fallback constructs publisher/name ID
  }
  return byNormalizedKey;
}

async function fetchNvidiaFreePreviewEndpoints(): Promise<FreeApiCatalogEntry[]> {
  const liveIdLookupPromise = fetchLiveNvidiaIntegrateIds();

  const dedupedBySlugKey = new Map<string, NvidiaRscEndpoint>();
  let reportedTotal: number | null = null;

  for (let page = 1; page <= MAX_NVIDIA_PAGES; page++) {
    const url =
      page === 1
        ? NVIDIA_FREE_CATALOG_PAGE_URL
        : `${NVIDIA_FREE_CATALOG_PAGE_URL}&page=${page}`;
    try {
      const res = await fetch(url, {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: 'text/html,application/xhtml+xml',
        },
        signal: AbortSignal.timeout(9000),
      });
      if (!res.ok) break;
      const html = await res.text();
      const { endpoints, reportedTotal: pageTotal } = extractNvidiaRscEndpointsFromHtml(html);
      if (page === 1 && pageTotal !== null) {
        reportedTotal = pageTotal;
      }

      let addedThisPage = 0;
      for (const ep of endpoints) {
        const publisher =
          ep.labels?.find((l) => l.key === 'publisher')?.values?.[0]?.trim() || 'nvidia';
        const slugName = String(ep.name || '').trim();
        if (!slugName) continue;
        const key = `${publisher.toLowerCase()}/${slugName.toLowerCase()}`;
        if (!dedupedBySlugKey.has(key)) {
          dedupedBySlugKey.set(key, ep);
          addedThisPage++;
        }
      }

      if (addedThisPage === 0) break;
      if (reportedTotal !== null && dedupedBySlugKey.size >= reportedTotal) break;
    } catch {
      break;
    }
  }

  const liveIdLookup = await liveIdLookupPromise;
  const entries: FreeApiCatalogEntry[] = [];

  for (const ep of dedupedBySlugKey.values()) {
    const labels = Array.isArray(ep.labels) ? ep.labels : [];
    const getLabel = (key: string) =>
      labels.find((l) => l.key === key)?.values ?? [];
    const getUnresolved = (key: string) =>
      labels.find((l) => l.key === key)?.unresolvedValues ?? [];

    const nimTypes = [...getLabel('nimType'), ...getUnresolved('nimType')].map((s) =>
      s.toLowerCase()
    );
    // Double-check endpoint actually has Free Endpoint / nim_type_preview badge
    if (
      nimTypes.length > 0 &&
      !nimTypes.some((v) => v.includes('preview') || v.includes('free endpoint'))
    ) {
      continue;
    }

    const publisher = (getLabel('publisher')[0] || 'nvidia').trim();
    const slugName = String(ep.name || '').trim();
    const displayName = String(ep.displayName || slugName).trim();
    const playgroundTypes = [
      ...getLabel('playgroundType'),
      ...getUnresolved('playgroundType'),
    ].map((s) => s.toLowerCase());

    const rawPathId = `${publisher}/${slugName}`;
    // Resolve exact OpenAI-compatible API ID from integrate.api.nvidia.com/v1/models when available
    // (handles underscore->dot differences like kimi-k3_1-pro -> moonshotai/kimi-k3.1-pro, glm-5-3-flash -> z-ai/glm-5.3-flash)
    const exactLiveId =
      liveIdLookup.get(normalizeSlugKey(rawPathId)) ||
      liveIdLookup.get(normalizeSlugKey(`${publisher}/${displayName}`)) ||
      liveIdLookup.get(normalizeSlugKey(slugName));

    const apiModelId =
      exactLiveId ||
      `${publisher}/${slugName.replace(/(\d)_(\d)/g, '$1.$2')}`;

    const pageUrl = `https://build.nvidia.com/${encodeURIComponent(publisher)}/${encodeURIComponent(slugName)}`;
    if (!isSafeHttpsUrl(pageUrl, ['build.nvidia.com'])) continue;

    const rawDate = String(ep.dateCreated || ep.dateModified || '').trim();
    const parsedMs = rawDate ? Date.parse(rawDate) : NaN;
    const createdTimestamp = Number.isFinite(parsedMs) ? parsedMs : 0;
    const createdAt = createdTimestamp > 0 ? new Date(createdTimestamp).toISOString().slice(0, 10) : null;

    const hasChatPlayground = playgroundTypes.some((p) => p === 'chat' || p.includes('chat'));
    const isChatModel =
      hasChatPlayground && !NON_CHAT_MODEL_RE.test(apiModelId) && !NON_CHAT_MODEL_RE.test(displayName);

    entries.push({
      id: `nvidia:${apiModelId.toLowerCase()}`,
      provider: 'nvidia_nim',
      providerLabel: 'NVIDIA NIM (Free)',
      apiModelId,
      displayName,
      publisher,
      pageUrl,
      endpointUrl: NVIDIA_CHAT_ENDPOINT_URL,
      createdAt,
      createdTimestamp,
      isChatModel,
      description: ep.description ? String(ep.description).trim().slice(0, 220) : undefined,
    });
  }

  entries.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  return entries;
}

export function extractOpenRouterFreeChatEntries(
  rawModels: OpenRouterCatalogRawModel[]
): FreeApiCatalogEntry[] {
  const entries: FreeApiCatalogEntry[] = [];
  const seen = new Set<string>();

  for (const m of rawModels) {
    const id = String(m?.id || '').trim();
    if (!id) continue;
    // Skip meta-routers (openrouter/free, openrouter/auto)
    if (/^openrouter\//i.test(id)) continue;

    const promptPrice = Number(m?.pricing?.prompt);
    const completionPrice = Number(m?.pricing?.completion);
    const isZeroPriced =
      Number.isFinite(promptPrice) &&
      promptPrice === 0 &&
      Number.isFinite(completionPrice) &&
      completionPrice === 0;
    const hasFreeSuffix = /:free$/i.test(id);
    if (!hasFreeSuffix && !isZeroPriced) continue;

    // Exclude audio/music/image-only models (e.g. google/lyria-3-*)
    const outputModalities = m?.architecture?.output_modalities;
    if (
      Array.isArray(outputModalities) &&
      outputModalities.length > 0 &&
      !outputModalities.some((mod) => String(mod).toLowerCase() === 'text')
    ) {
      continue;
    }
    if (NON_CHAT_MODEL_RE.test(id)) continue;

    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const publisher = id.includes('/') ? id.split('/')[0].replace(/^~/, '') : 'openrouter';
    const displayName = stripOpenRouterVendorAndFree(m.name || id.split('/').slice(1).join('/') || id);
    const pageUrl = `https://openrouter.ai/${id}`;
    if (!isSafeHttpsUrl(pageUrl, ['openrouter.ai'])) continue;

    const createdSec = typeof m.created === 'number' && Number.isFinite(m.created) ? m.created : 0;
    const createdTimestamp = createdSec > 0 ? createdSec * 1000 : 0;
    const createdAt = createdTimestamp > 0 ? new Date(createdTimestamp).toISOString().slice(0, 10) : null;

    entries.push({
      id: `openrouter:${key}`,
      provider: 'openrouter_free',
      providerLabel: 'OpenRouter (Free)',
      apiModelId: id,
      displayName,
      publisher,
      pageUrl,
      endpointUrl: OPENROUTER_CHAT_ENDPOINT_URL,
      createdAt,
      createdTimestamp,
      isChatModel: true,
      description: m.description ? String(m.description).trim().slice(0, 220) : undefined,
    });
  }

  entries.sort((a, b) => b.createdTimestamp - a.createdTimestamp);
  return entries;
}

async function fetchOpenRouterFreeChatEndpoints(
  existingRawCatalog?: OpenRouterCatalogRawModel[]
): Promise<FreeApiCatalogEntry[]> {
  if (Array.isArray(existingRawCatalog) && existingRawCatalog.length > 0) {
    return extractOpenRouterFreeChatEntries(existingRawCatalog);
  }
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const json = (await res.json()) as { data?: OpenRouterCatalogRawModel[] };
    const raw = Array.isArray(json?.data) ? json.data : [];
    return extractOpenRouterFreeChatEntries(raw);
  } catch {
    return [];
  }
}

const STEALTH_MODELS_DEV_PROVIDERS = new Set(['opencode', 'opencode-go', 'zen']);

async function fetchModelsDevAuditRecords(): Promise<ModelsDevEndpointAuditRecord[]> {
  try {
    const res = await fetch('https://models.dev/api.json', {
      headers: {
        'User-Agent': 'Science-AI-Charts/1.0 (+https://github.com)',
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(9000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as Record<
      string,
      {
        name?: string;
        api?: string;
        doc?: string;
        models?: Record<
          string,
          {
            name?: string;
            status?: string;
            cost?: { input?: number; output?: number };
          }
        >;
      }
    >;
    if (!data || typeof data !== 'object') return [];

    const records: ModelsDevEndpointAuditRecord[] = [];
    for (const [providerId, prov] of Object.entries(data)) {
      if (!prov || typeof prov !== 'object' || !prov.models) continue;
      const provLow = providerId.toLowerCase();
      const isStealthProvider = STEALTH_MODELS_DEV_PROVIDERS.has(provLow);
      const providerName = String(prov.name || providerId).trim();
      const apiBaseUrl = String(prov.api || '').trim();
      const docUrl = String(prov.doc || '').trim();

      for (const [modelId, m] of Object.entries(prov.models)) {
        if (!m || typeof m !== 'object') continue;
        const statusLow = String(m.status || '').trim().toLowerCase();
        const isDeprecated = statusLow === 'deprecated' || statusLow === 'retired';
        const costIn = typeof m.cost?.input === 'number' ? m.cost.input : null;
        const costOut = typeof m.cost?.output === 'number' ? m.cost.output : null;
        const isFree =
          costIn !== null && costOut !== null
            ? costIn === 0 && costOut === 0
            : /(?:^|[-/:])free$/i.test(modelId);

        records.push({
          providerId,
          providerName,
          apiModelId: modelId,
          displayName: String(m.name || modelId).trim(),
          apiBaseUrl,
          docUrl,
          isFree,
          isDeprecated,
          isStealthProvider,
        });
      }
    }
    return records;
  } catch {
    return [];
  }
}

export async function fetchLiveFreeApiCatalog(options?: {
  forceRefresh?: boolean;
  openRouterRawCatalog?: OpenRouterCatalogRawModel[];
}): Promise<LiveFreeApiCatalogSnapshot> {
  if (
    !options?.forceRefresh &&
    cachedSnapshot &&
    Date.now() - cachedSnapshot.fetchedAtMs < CATALOG_CACHE_TTL_MS
  ) {
    return cachedSnapshot.data;
  }

  const [nvidiaAllPreview, openRouterFreeChat, modelsDevRecords] = await Promise.all([
    fetchNvidiaFreePreviewEndpoints(),
    fetchOpenRouterFreeChatEndpoints(options?.openRouterRawCatalog),
    fetchModelsDevAuditRecords(),
  ]);

  const nvidiaChatFree = nvidiaAllPreview.filter((e) => e.isChatModel);
  const snapshot: LiveFreeApiCatalogSnapshot = {
    fetchedAt: new Date().toISOString(),
    nvidiaAllPreview,
    nvidiaChatFree,
    openRouterFreeChat,
    allChatFree: [...nvidiaChatFree, ...openRouterFreeChat],
    modelsDevRecords,
  };

  if (nvidiaAllPreview.length > 0 || openRouterFreeChat.length > 0) {
    cachedSnapshot = { fetchedAtMs: Date.now(), data: snapshot };
  }

  return snapshot;
}

function normalizeMatchCompact(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/:free$/i, '')
    .replace(/\bchatgpt[-\s]*/g, 'gpt ')
    .replace(/\bdeepseek\s+v(?=\d)/g, 'deepseek ')
    .replace(/\bqwen(?=\d)/g, 'qwen ')
    .replace(/\bminimax[-\s]*/g, 'minimax ')
    .replace(/\b(\d+)\.0\b/g, '$1')
    .replace(/[^a-z0-9]/g, '');
}

function normalizeMatchTokenKey(raw: string): string {
  const tokens = (raw || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/:free$/i, '')
    .replace(/\bchatgpt[-\s]*/g, 'gpt ')
    .replace(/\b(\d+)\.0\b/g, '$1')
    .replace(/(\d+)\.(\d+)/g, '$1_$2')
    .replace(/[^a-z0-9_]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((t) => t.replace(/_/g, '.'));
  if (tokens.length < 2) return '';
  return [...tokens].sort().join('|');
}

/**
 * Matches a model name (e.g. "Step 5", "ERNIE 5.5 Flash Preview", "Nemotron 3.5 Bolt", "Kimi K3.1 Pro")
 * against a list of FreeApiCatalogEntry items using strict token/prefix scoring.
 */
export function findBestFreeApiCatalogMatch(
  entries: FreeApiCatalogEntry[],
  targetName: string
): FreeApiCatalogEntry | null {
  const needle = normalizeMatchCompact(targetName);
  const needleTokens = normalizeMatchTokenKey(targetName);
  if (!needle || needle.length < 3) return null;

  let bestEntry: FreeApiCatalogEntry | null = null;
  let bestScore = 0;

  for (const entry of entries) {
    if (!entry.isChatModel) continue;

    const idBase = entry.apiModelId.replace(/:free$/i, '');
    const idSlug = idBase.includes('/') ? idBase.split('/').slice(1).join('/') : idBase;
    const cSlug = normalizeMatchCompact(idSlug);
    const cDisplay = normalizeMatchCompact(entry.displayName);
    const tSlug = needleTokens ? normalizeMatchTokenKey(idSlug) : '';
    const tDisplay = needleTokens ? normalizeMatchTokenKey(entry.displayName) : '';

    // Also compare stripping trailing "-preview" or "-it" or "-instruct"
    const slugCore = idSlug.replace(/-(?:preview|it|instruct|chat|latest|reasoning)$/i, '');
    const dispCore = entry.displayName.replace(/\s+(?:preview|instruct|chat|latest|reasoning)$/i, '');
    const cSlugCore = normalizeMatchCompact(slugCore);
    const cDispCore = normalizeMatchCompact(dispCore);

    let score = 0;
    if (cSlug === needle || cDisplay === needle) {
      score = 1000;
    } else if (cSlugCore === needle || cDispCore === needle) {
      score = 960;
    } else if (needleTokens && (tSlug === needleTokens || tDisplay === needleTokens)) {
      score = 930;
    } else if (
      needle.length >= 5 &&
      cSlug.startsWith(needle) &&
      /^(?:instruct|it|chat|preview|reasoning|v\d|e\d+[bm]|\d+[bmt](?:a\d+[bm])?|a\d+[bm]|\d{4})+$/i.test(
        cSlug.slice(needle.length)
      )
    ) {
      score = 890;
    } else if (
      needle.length >= 5 &&
      cDisplay.startsWith(needle) &&
      /^(?:instruct|it|chat|preview|reasoning|v\d|e\d+[bm]|\d+[bmt](?:a\d+[bm])?|a\d+[bm]|\d{4})+$/i.test(
        cDisplay.slice(needle.length)
      )
    ) {
      score = 880;
    } else if (
      needle.length >= 6 &&
      needle.startsWith(cDisplay) &&
      cDisplay.length >= 6 &&
      /^(?:instruct|it|chat|preview|reasoning|e\d+[bm]|\d+[bmt](?:a\d+[bm])?|\d{4})+$/i.test(
        needle.slice(cDisplay.length)
      )
    ) {
      score = 850;
    }

    if (score === 0) continue;
    // Tie-breaker: prefer NVIDIA NIM (Primary) over OpenRouter Free (Secondary)
    if (entry.provider === 'nvidia_nim') score += 20;

    if (score > bestScore) {
      bestScore = score;
      bestEntry = entry;
    }
  }

  return bestScore >= 800 ? bestEntry : null;
}

/**
 * Checks if a first-party LLM lab offers a known free API tier (Tertiary priority).
 */
export function hasOfficialLabFreeApiTier(companyName: string, modelName: string): {
  hasFreeTier: boolean;
  apiLink?: string;
} {
  const combined = `${companyName} ${modelName}`.toLowerCase();
  if (/\bgoogle\b|\bgemini\b|\bgemma\b/.test(combined)) {
    return { hasFreeTier: true, apiLink: 'https://aistudio.google.com/app/api-keys' };
  }
  // Note: Mistral discontinued its official Free API tier on 2026-11-05 — do NOT mark Mistral as free API here.
  if (/\bcohere\b|\bcommand\b/.test(combined)) {
    return { hasFreeTier: true, apiLink: 'https://dashboard.cohere.com/api-keys' };
  }
  if (/\bnvidia\b|\bnemotron\b/.test(combined)) {
    return { hasFreeTier: true, apiLink: NVIDIA_FREE_CATALOG_PAGE_URL };
  }
  return { hasFreeTier: false };
}
