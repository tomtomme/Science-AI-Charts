import {
  createInteractionWithThinkingFallback,
  extractJsonObject,
  getOptionalGeminiClient,
  isGeminiModelCoolingDown,
  RESEARCH_GEMINI_MODELS,
  RESEARCH_THINKING_LEVELS,
  RESEARCH_THINKING_TIMEOUTS_MS,
  sanitizeHttpUrl,
} from './utils/geminiPolicy.ts';
import {
  fetchLiveAaLeaderboard,
  getAaMonitorStatus,
  selectHighestReasoningVariantPerRelease,
} from './aaMonitor.ts';
import { applyKnownModelAliases } from './utils/modelAliases.ts';
import {
  DEFAULT_RESEARCH_BATCH_SIZE,
  getRawModelsDevJson,
  getRawOpenRouterJson,
} from './utils/modelEvidence.ts';
import type { AaLeaderboardModel } from '../src/types/aaMonitor.ts';
import type {
  MetadataAuditInputRow,
  MetadataAuditItem,
  MetadataAuditKind,
  MetadataAuditResponse,
  MetadataAuditSource,
} from '../src/types/metadataAudit.ts';

const CATALOG_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const GEMINI_BATCH_SIZE = DEFAULT_RESEARCH_BATCH_SIZE;
const AUDIT_GEMINI_MODELS = RESEARCH_GEMINI_MODELS;
const METADATA_AUDIT_DEADLINE_MS = 48_000;
const MIN_REMAINING_FOR_BATCH_MS = 6_000;

interface ModelsDevEntry {
  provider: string;
  id: string;
  name: string;
  releaseDate: string;
  openWeights?: boolean;
}

interface OpenRouterEntry {
  id: string;
  name: string;
  createdDate: string;
  huggingFaceId: string;
  providerPrefix: string;
}

interface ExternalCatalogCache {
  fetchedAt: number;
  modelsDevByKey: Map<string, ModelsDevEntry>;
  openRouterByKey: Map<string, OpenRouterEntry>;
  openRouterById: Map<string, OpenRouterEntry>;
}

let catalogCache: ExternalCatalogCache | null = null;
let catalogFetchPromise: Promise<ExternalCatalogCache> | null = null;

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
        .replace(/\b(?:preview|prev|exp|experimental|free)\b/gi, ' ')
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

function cleanCatalogIdTail(id: string): string {
  const tail = (id || '').split('/').pop() || id;
  return tail
    .replace(/:free$/i, '')
    .replace(/:0$/i, '')
    .replace(/-v\d+$/i, '')
    .replace(/^(?:us|eu|global|apac)\./i, '')
    .replace(/^(?:amazon|anthropic|deepseek|minimax|mistral|meta|cohere)\./i, '');
}

function isValidIsoDate(raw: string): boolean {
  const m = raw.trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (year < 2018 || year > 2035 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  return true;
}

function parseIsoDateFlexible(raw: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  if (isValidIsoDate(trimmed)) return trimmed;
  const prefix = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (prefix) {
    const candidate = `${prefix[1]}-${prefix[2]}-${prefix[3]}`;
    if (isValidIsoDate(candidate)) return candidate;
  }
  const ym = trimmed.match(/^(\d{4})-(\d{2})$/);
  if (ym) {
    const candidate = `${ym[1]}-${ym[2]}-01`;
    if (isValidIsoDate(candidate)) return candidate;
  }
  const dmy = trimmed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dmy) {
    const candidate = `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    if (isValidIsoDate(candidate)) return candidate;
  }
  return '';
}

function daysBetweenIso(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 9999;
  return Math.abs(Math.round((ta - tb) / (24 * 60 * 60 * 1000)));
}

function unixToIsoDate(unixSeconds: unknown): string {
  const num = Number(unixSeconds);
  if (!Number.isFinite(num) || num < 1_500_000_000 || num > 2_200_000_000) return '';
  try {
    return new Date(num * 1000).toISOString().slice(0, 10);
  } catch {
    return '';
  }
}

async function getExternalCatalogs(): Promise<ExternalCatalogCache> {
  if (catalogCache && Date.now() - catalogCache.fetchedAt < CATALOG_CACHE_TTL_MS) {
    return catalogCache;
  }
  if (catalogFetchPromise) return catalogFetchPromise;

  catalogFetchPromise = (async () => {
    const modelsDevByKey = new Map<string, ModelsDevEntry>();
    const openRouterByKey = new Map<string, OpenRouterEntry>();
    const openRouterById = new Map<string, OpenRouterEntry>();

    const [mdParsed, orParsed] = await Promise.all([
      getRawModelsDevJson<
        Record<
          string,
          {
            models?: Record<
              string,
              { id?: string; name?: string; release_date?: string; open_weights?: boolean }
            >;
          }
        >
      >(CATALOG_CACHE_TTL_MS, 14_000),
      getRawOpenRouterJson<{
        data?: Array<{
          id?: string;
          name?: string;
          created?: number;
          hugging_face_id?: string;
        }>;
      }>(CATALOG_CACHE_TTL_MS, 14_000),
    ]);

    if (mdParsed && typeof mdParsed === 'object') {
      for (const [provider, provObj] of Object.entries(mdParsed)) {
        if (!provObj?.models || typeof provObj.models !== 'object') continue;
        for (const [modelKey, model] of Object.entries(provObj.models)) {
          const id = String(model?.id || modelKey || '').trim();
          const name = String(model?.name || id).trim();
          const releaseDate = parseIsoDateFlexible(String(model?.release_date || ''));
          const entry: ModelsDevEntry = {
            provider: provider.trim(),
            id,
            name,
            releaseDate,
            openWeights: typeof model?.open_weights === 'boolean' ? model.open_weights : undefined,
          };
          const isOfficial = [
            'openai',
            'anthropic',
            'google',
            'deepseek',
            'xai',
            'mistral',
            'qwen',
            'alibaba',
            'minimax',
            'zhipuai',
            'zai',
            'moonshotai',
            'inception',
            'stepfun',
            'cohere',
            'meta',
            'upstage',
            'nvidia',
            'amazon-bedrock',
          ].includes(provider.toLowerCase());
          for (const key of buildLookupKeys([name, id, cleanCatalogIdTail(id)])) {
            const prev = modelsDevByKey.get(key);
            if (
              !prev ||
              (isOfficial && !prev.releaseDate && entry.releaseDate) ||
              (!prev.releaseDate && entry.releaseDate)
            ) {
              modelsDevByKey.set(key, entry);
            }
          }
        }
      }
    }

    if (orParsed && Array.isArray(orParsed.data)) {
      for (const item of orParsed.data) {
        const id = String(item?.id || '').trim();
        if (!id) continue;
        const name = String(item?.name || id).trim();
        const providerPrefix = id.includes('/') ? id.split('/')[0].toLowerCase() : '';
        const entry: OpenRouterEntry = {
          id,
          name,
          createdDate: unixToIsoDate(item?.created),
          huggingFaceId: String(item?.hugging_face_id || '').trim(),
          providerPrefix,
        };
        openRouterById.set(id.toLowerCase(), entry);
        const cleanName = name.includes(':') ? name.split(':').slice(1).join(':').trim() : name;
        for (const key of buildLookupKeys([cleanName, name, id, cleanCatalogIdTail(id)])) {
          if (!openRouterByKey.has(key)) {
            openRouterByKey.set(key, entry);
          }
        }
      }
    }

    const next: ExternalCatalogCache = {
      fetchedAt: Date.now(),
      modelsDevByKey,
      openRouterByKey,
      openRouterById,
    };
    catalogCache = next;
    catalogFetchPromise = null;
    return next;
  })();

  try {
    return await catalogFetchPromise;
  } finally {
    catalogFetchPromise = null;
  }
}

async function getAaModelsSafe(): Promise<AaLeaderboardModel[]> {
  try {
    const status = await getAaMonitorStatus();
    if (status.report?.models && status.report.models.length > 0) {
      return status.report.models;
    }
  } catch {
    // fallback to live fetch
  }
  try {
    const live = await fetchLiveAaLeaderboard();
    return live.models || [];
  } catch {
    return [];
  }
}

function emptySourceBreakdown(): Record<MetadataAuditSource, number> {
  return {
    aa_leaderboard: 0,
    models_dev: 0,
    openrouter: 0,
    huggingface: 0,
    sheet_lookup: 0,
    provider_rule: 0,
    gemini_llm: 0,
  };
}

function buildResponse(
  kind: MetadataAuditKind,
  items: MetadataAuditItem[],
  usedGemini: boolean
): MetadataAuditResponse {
  const sourceBreakdown = emptySourceBreakdown();
  let missingCount = 0;
  let changedCount = 0;
  let unchangedCount = 0;
  let unverifiedCount = 0;
  for (const item of items) {
    sourceBreakdown[item.source] = (sourceBreakdown[item.source] || 0) + 1;
    if (item.status === 'missing') missingCount += 1;
    else if (item.status === 'changed') changedCount += 1;
    else if (item.status === 'unchanged') unchangedCount += 1;
    else unverifiedCount += 1;
  }
  return {
    kind,
    checkedAt: new Date().toISOString(),
    totalRows: items.length,
    missingCount,
    changedCount,
    unchangedCount,
    unverifiedCount,
    sourceBreakdown,
    usedGemini,
    items,
  };
}

function lookupModelsDev(
  row: MetadataAuditInputRow,
  map: Map<string, ModelsDevEntry>
): ModelsDevEntry | null {
  const keys = buildLookupKeys([row.apiModelName, row.aaModelName, row.displayName]);
  for (const k of keys) {
    const hit = map.get(k);
    if (hit) return hit;
  }
  return null;
}

function lookupOpenRouter(
  row: MetadataAuditInputRow,
  catalog: ExternalCatalogCache
): OpenRouterEntry | null {
  if (row.apiModelName) {
    const byId = catalog.openRouterById.get(row.apiModelName.trim().toLowerCase());
    if (byId) return byId;
  }
  const keys = buildLookupKeys([row.apiModelName, row.aaModelName, row.displayName]);
  for (const k of keys) {
    const hit = catalog.openRouterByKey.get(k);
    if (hit) return hit;
  }
  return null;
}

async function runGeminiBatch<T extends Record<string, unknown>>(
  prompt: string,
  rowCount: number,
  deadlineMs: number
): Promise<Map<number, T>> {
  const results = new Map<number, T>();
  if (rowCount === 0 || deadlineMs - Date.now() < MIN_REMAINING_FOR_BATCH_MS) return results;
  const ai = getOptionalGeminiClient();
  if (!ai) return results;

  for (const modelName of AUDIT_GEMINI_MODELS) {
    if (deadlineMs - Date.now() < MIN_REMAINING_FOR_BATCH_MS) break;
    if (isGeminiModelCoolingDown(modelName)) continue;
    try {
      const { interaction } = await createInteractionWithThinkingFallback({
        ai,
        model: modelName,
        input: prompt,
        system_instruction:
          'You are an expert AI model metadata curator. Return strictly valid JSON with no markdown fences.',
        response_format: {
          type: 'text',
          mime_type: 'application/json',
        },
        deadlineMs,
        timeoutsMs: RESEARCH_THINKING_TIMEOUTS_MS,
        thinkingLevels: [...RESEARCH_THINKING_LEVELS],
        label: `MetadataAudit (${modelName})`,
      });
      const text = (interaction.output_text || '').trim();
      const parsed = extractJsonObject(text);
      const arr = Array.isArray(parsed?.items) ? (parsed.items as T[]) : [];
      for (const entry of arr) {
        const rowNum = Number(entry?.sheetRowNumber);
        if (Number.isFinite(rowNum) && rowNum > 0) {
          results.set(rowNum, entry);
        }
      }
      if (results.size > 0) break;
    } catch {
      continue;
    }
  }
  return results;
}

// ---------- 1. Release Date Audit ----------
async function auditReleaseDates(
  rows: MetadataAuditInputRow[],
  deadlineMs: number
): Promise<MetadataAuditResponse> {
  const [catalog, aaModels] = await Promise.all([getExternalCatalogs(), getAaModelsSafe()]);
  const aaNamesByKey = new Map<string, string>();
  for (const m of aaModels) {
    for (const k of buildLookupKeys([m.name, m.shortName, m.releaseName])) {
      if (!aaNamesByKey.has(k)) aaNamesByKey.set(k, m.name);
    }
  }

  const items: MetadataAuditItem[] = [];
  const unresolved: MetadataAuditInputRow[] = [];

  for (const row of rows) {
    const currentRaw = (row.currentValue || '').trim();
    const currentIso = parseIsoDateFlexible(currentRaw);
    const mdHit = lookupModelsDev(row, catalog.modelsDevByKey);
    const orHit = lookupOpenRouter(row, catalog);
    const aaMatched = buildLookupKeys([row.aaModelName, row.displayName]).some((k) =>
      aaNamesByKey.has(k)
    );

    const extDate = mdHit?.releaseDate || orHit?.createdDate || '';
    const source: MetadataAuditSource = mdHit?.releaseDate
      ? 'models_dev'
      : orHit?.createdDate
      ? 'openrouter'
      : aaMatched
      ? 'aa_leaderboard'
      : 'models_dev';
    const evidenceUrl = mdHit?.releaseDate
      ? 'https://models.dev/'
      : orHit?.id
      ? `https://openrouter.ai/${orHit.id}`
      : undefined;

    if (!extDate) {
      if (!currentIso) {
        unresolved.push(row);
      } else {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: currentRaw,
          proposedValue: currentIso,
          status: 'unchanged',
          confidence: 'low',
          source: aaMatched ? 'aa_leaderboard' : 'models_dev',
          reasonDe: aaMatched
            ? 'In AA gefunden; kein externes Datum in models.dev/OpenRouter abweichend.'
            : 'Vorhandenes Datum formal gültig; kein Treffer in models.dev/OpenRouter.',
          reasonEn: aaMatched
            ? 'Matched in AA; no differing external date in models.dev/OpenRouter.'
            : 'Existing date is valid; no match in models.dev/OpenRouter.',
        });
      }
      continue;
    }

    if (!currentIso) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: currentRaw,
        proposedValue: extDate,
        status: 'missing',
        confidence: mdHit?.releaseDate ? 'high' : 'medium',
        source,
        evidenceUrl,
        reasonDe: `Release-Datum aus ${mdHit?.releaseDate ? `models.dev (${mdHit.provider}/${mdHit.id})` : `OpenRouter (${orHit?.id})`}.`,
        reasonEn: `Release date from ${mdHit?.releaseDate ? `models.dev (${mdHit.provider}/${mdHit.id})` : `OpenRouter (${orHit?.id})`}.`,
      });
      continue;
    }

    const diffDays = daysBetweenIso(currentIso, extDate);
    if (diffDays <= 14) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: currentRaw,
        proposedValue: currentRaw,
        status: 'unchanged',
        confidence: 'high',
        source,
        evidenceUrl,
        reasonDe:
          diffDays === 0
            ? 'Datum stimmt exakt mit externer Quelle überein.'
            : `Abweichung nur ${diffDays} Tag(e) (${extDate}) – innerhalb der Toleranz.`,
        reasonEn:
          diffDays === 0
            ? 'Date matches external source exactly.'
            : `Only ${diffDays} day(s) apart (${extDate}) – within tolerance.`,
      });
    } else {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: currentRaw,
        proposedValue: extDate,
        status: 'changed',
        confidence: mdHit?.releaseDate ? 'high' : 'medium',
        source,
        evidenceUrl,
        reasonDe: `Abweichung ${diffDays} Tage gegenüber ${mdHit?.releaseDate ? 'models.dev' : 'OpenRouter'} (${extDate}).`,
        reasonEn: `${diffDays}-day mismatch vs ${mdHit?.releaseDate ? 'models.dev' : 'OpenRouter'} (${extDate}).`,
      });
    }
  }

  let usedGemini = false;
  if (unresolved.length > 0 && getOptionalGeminiClient()) {
    for (let i = 0; i < unresolved.length; i += GEMINI_BATCH_SIZE) {
      const batch = unresolved.slice(i, i + GEMINI_BATCH_SIZE);
      const prompt = [
        'Return ONLY valid JSON: {"items":[{"sheetRowNumber":number,"releaseDate":"YYYY-MM-DD"|"","confidence":"high"|"medium"|"low","reasonDe":"...","reasonEn":"..."}]}',
        'For each AI model below, provide its official public release date (YYYY-MM-DD) ONLY if you are confident. Otherwise return empty string "".',
        'Rows:',
        JSON.stringify(
          batch.map((r) => ({
            sheetRowNumber: r.sheetRowNumber,
            displayName: r.displayName,
            companyName: r.companyName || '',
          }))
        ),
      ].join('\n');
      if (deadlineMs - Date.now() < MIN_REMAINING_FOR_BATCH_MS) {
        for (const row of unresolved.slice(i)) {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: (row.currentValue || '').trim(),
            proposedValue: '',
            status: 'unverified',
            confidence: 'low',
            source: 'gemini_llm',
            reasonDe: 'Zeitlimit für KI-Prüfung erreicht – bitte erneut versuchen.',
            reasonEn: 'Time budget reached for AI lookup — please retry.',
          });
        }
        break;
      }
      const gem = await runGeminiBatch<{
        sheetRowNumber: number;
        releaseDate?: string;
        confidence?: string;
        reasonDe?: string;
        reasonEn?: string;
      }>(prompt, batch.length, deadlineMs);
      if (gem.size > 0) usedGemini = true;
      for (const row of batch) {
        const hit = gem.get(row.sheetRowNumber);
        const iso = parseIsoDateFlexible(String(hit?.releaseDate || ''));
        if (iso) {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: (row.currentValue || '').trim(),
            proposedValue: iso,
            status: 'missing',
            confidence:
              hit?.confidence === 'high' || hit?.confidence === 'medium' ? hit.confidence : 'low',
            source: 'gemini_llm',
            reasonDe: String(hit?.reasonDe || 'KI-Schätzung ohne Katalogtreffer.'),
            reasonEn: String(hit?.reasonEn || 'AI estimate without catalog match.'),
          });
        } else {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: (row.currentValue || '').trim(),
            proposedValue: '',
            status: 'unverified',
            confidence: 'low',
            source: 'gemini_llm',
            reasonDe: 'Kein verifiziertes Release-Datum gefunden.',
            reasonEn: 'No verified release date found.',
          });
        }
      }
    }
  } else {
    for (const row of unresolved) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: (row.currentValue || '').trim(),
        proposedValue: '',
        status: 'unverified',
        confidence: 'low',
        source: 'models_dev',
        reasonDe: 'Kein Treffer in models.dev oder OpenRouter.',
        reasonEn: 'No match in models.dev or OpenRouter.',
      });
    }
  }

  items.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  return buildResponse('release_date', items, usedGemini);
}

// ---------- 2. AA Model Name Audit ----------
function tokenizeModelName(raw: string): string[] {
  return stripEmojiAndFlags(raw)
    .toLowerCase()
    .replace(/[^a-z0-9.]+/g, ' ')
    .split(/\s+/)
    .filter((t) => t.length > 0 && !['the', 'preview', 'reasoning', 'non'].includes(t));
}

function tokenJaccard(a: string, b: string): number {
  const sa = new Set(tokenizeModelName(a));
  const sb = new Set(tokenizeModelName(b));
  if (sa.size === 0 || sb.size === 0) return 0;
  let inter = 0;
  for (const t of sa) {
    if (sb.has(t)) inter += 1;
  }
  return inter / (sa.size + sb.size - inter);
}

async function auditAaModelNames(
  rows: MetadataAuditInputRow[]
): Promise<MetadataAuditResponse> {
  const [aaModels, catalog] = await Promise.all([getAaModelsSafe(), getExternalCatalogs()]);
  const { topVariants: winners } = selectHighestReasoningVariantPerRelease(aaModels);
  const aaExactLower = new Map<string, AaLeaderboardModel>();
  const aaByKey = new Map<string, AaLeaderboardModel>();

  // Index highest-reasoning winners first so canonical names are preferred
  for (const m of [...winners, ...aaModels]) {
    const exact = m.name.trim().toLowerCase();
    if (!aaExactLower.has(exact)) aaExactLower.set(exact, m);
    for (const k of buildLookupKeys([m.name, m.shortName, m.releaseName])) {
      if (!aaByKey.has(k)) aaByKey.set(k, m);
    }
  }

  const sheetUsageCounts = new Map<string, number>();
  for (const row of rows) {
    const cur = (row.currentValue || '').trim().toLowerCase();
    if (cur) sheetUsageCounts.set(cur, (sheetUsageCounts.get(cur) || 0) + 1);
  }

  const items: MetadataAuditItem[] = [];
  for (const row of rows) {
    const cur = (row.currentValue || '').trim();
    const curLower = cur.toLowerCase();
    const exactHit = curLower ? aaExactLower.get(curLower) : undefined;
    const isDuplicate = curLower ? (sheetUsageCounts.get(curLower) || 0) > 1 : false;

    if (exactHit && !isDuplicate) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: cur,
        status: 'unchanged',
        confidence: 'high',
        source: 'aa_leaderboard',
        evidenceUrl: 'https://artificialanalysis.ai/leaderboards/models',
        reasonDe: 'Exakter Treffer im Live-AA-Leaderboard.',
        reasonEn: 'Exact match in live AA leaderboard.',
      });
      continue;
    }

    // Try normalized key match against AA leaderboard
    let candidate: AaLeaderboardModel | null = null;
    let bestScore = 0;
    for (const k of buildLookupKeys([cur, row.displayName, row.apiModelName])) {
      const hit = aaByKey.get(k);
      if (hit) {
        candidate = hit;
        bestScore = 1;
        break;
      }
    }

    if (!candidate && winners.length > 0) {
      const targetName = cur || row.displayName;
      for (const m of winners) {
        const score = Math.max(
          tokenJaccard(targetName, m.name),
          tokenJaccard(row.displayName, m.releaseName || m.name)
        );
        if (score > bestScore && score >= 0.72) {
          bestScore = score;
          candidate = m;
        }
      }
    }

    if (candidate) {
      const isSame = cur === candidate.name;
      if (isSame && isDuplicate) {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: cur,
          proposedValue: cur,
          status: 'changed',
          confidence: 'medium',
          source: 'aa_leaderboard',
          evidenceUrl: 'https://artificialanalysis.ai/leaderboards/models',
          reasonDe: `Doppelt im Sheet vergeben (${sheetUsageCounts.get(curLower)}×). Bitte Variante prüfen.`,
          reasonEn: `Duplicate in Sheet (${sheetUsageCounts.get(curLower)}×). Please verify variant.`,
        });
      } else if (isSame) {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: cur,
          proposedValue: cur,
          status: 'unchanged',
          confidence: 'high',
          source: 'aa_leaderboard',
          evidenceUrl: 'https://artificialanalysis.ai/leaderboards/models',
          reasonDe: 'Exakter Treffer im Live-AA-Leaderboard.',
          reasonEn: 'Exact match in live AA leaderboard.',
        });
      } else {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: cur,
          proposedValue: candidate.name,
          status: cur ? 'changed' : 'missing',
          confidence: bestScore >= 0.99 ? 'high' : 'medium',
          source: 'aa_leaderboard',
          evidenceUrl: 'https://artificialanalysis.ai/leaderboards/models',
          reasonDe:
            bestScore >= 0.99
              ? `AA-Name normalisiert gefunden (${candidate.creator || 'AA'}).`
              : `Ähnlicher AA-Name (${Math.round(bestScore * 100)} % Überdeckung).`,
          reasonEn:
            bestScore >= 0.99
              ? `Normalized AA match (${candidate.creator || 'AA'}).`
              : `Similar AA name (${Math.round(bestScore * 100)}% overlap).`,
        });
      }
      continue;
    }

    const mdHit = lookupModelsDev(row, catalog.modelsDevByKey);
    const orHit = lookupOpenRouter(row, catalog);
    const contextSource: MetadataAuditSource = mdHit
      ? 'models_dev'
      : orHit
      ? 'openrouter'
      : 'aa_leaderboard';

    items.push({
      sheetRowNumber: row.sheetRowNumber,
      displayName: row.displayName,
      currentValue: cur,
      proposedValue: cur,
      status: cur ? 'unchanged' : 'unverified',
      confidence: 'low',
      source: contextSource,
      evidenceUrl: orHit ? `https://openrouter.ai/${orHit.id}` : undefined,
      reasonDe: cur
        ? `Kein Live-AA-Treffer (evtl. deprecated oder nicht gelistet)${mdHit ? ` · models.dev: ${mdHit.id}` : orHit ? ` · OpenRouter: ${orHit.id}` : ''}.`
        : `Fehlt und nicht im Live-AA-Leaderboard gefunden${mdHit ? ` · models.dev: ${mdHit.id}` : orHit ? ` · OpenRouter: ${orHit.id}` : ''}.`,
      reasonEn: cur
        ? `Not found in live AA (possibly deprecated or unlisted)${mdHit ? ` · models.dev: ${mdHit.id}` : orHit ? ` · OpenRouter: ${orHit.id}` : ''}.`
        : `Missing and not found in live AA leaderboard${mdHit ? ` · models.dev: ${mdHit.id}` : orHit ? ` · OpenRouter: ${orHit.id}` : ''}.`,
    });
  }

  items.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  return buildResponse('aa_model_name', items, false);
}

// ---------- 3. API Link Audit ----------
const OFFICIAL_API_KEY_URLS: Array<{ patterns: RegExp[]; url: string; label: string }> = [
  { patterns: [/^openai$/i], url: 'https://platform.openai.com/api-keys', label: 'OpenAI Platform' },
  { patterns: [/^anthropic$/i], url: 'https://platform.claude.com/keys/api-keys', label: 'Anthropic Console' },
  { patterns: [/^google$/i, /deepmind/i], url: 'https://aistudio.google.com/app/api-keys', label: 'Google AI Studio' },
  { patterns: [/^xai$/i, /^spacexsi$/i, /grok/i], url: 'https://console.x.ai/', label: 'xAI Console' },
  { patterns: [/^deepseek$/i], url: 'https://platform.deepseek.com', label: 'DeepSeek Platform' },
  { patterns: [/^mistral/i], url: 'https://console.mistral.ai/api-keys', label: 'Mistral Console' },
  { patterns: [/^moonshot/i, /kimi/i], url: 'https://platform.kimi.ai/console/api-keys', label: 'Moonshot Platform' },
  { patterns: [/^z\s*ai$/i, /zhipu/i, /^glm/i], url: 'https://z.ai/manage-apikey/apikey-list', label: 'Z.ai Console' },
  { patterns: [/^minimax$/i], url: 'https://platform.minimax.io/user-center/basic-information/interface-key', label: 'MiniMax Platform' },
  { patterns: [/^meta$/i], url: 'https://llama.developer.meta.com/api-keys', label: 'Meta Llama API' },
  { patterns: [/^cohere$/i], url: 'https://dashboard.cohere.com/api-keys', label: 'Cohere Dashboard' },
  { patterns: [/^upstage$/i], url: 'https://console.upstage.ai/api-keys', label: 'Upstage Console' },
  { patterns: [/^nvidia$/i], url: 'https://build.nvidia.com/', label: 'NVIDIA Build' },
  { patterns: [/^stepfun$/i], url: 'https://platform.stepfun.com/', label: 'StepFun Platform' },
  { patterns: [/^alibaba$/i, /^qwen$/i], url: 'https://dashscope.console.aliyun.com/apiKey', label: 'Alibaba DashScope' },
  { patterns: [/^inception$/i], url: 'https://platform.inceptionlabs.ai/', label: 'Inception Platform' },
  { patterns: [/^liquid\s*ai$/i], url: 'https://playground.liquid.ai/', label: 'Liquid AI' },
  { patterns: [/^inclusionai$/i], url: 'https://chat.ant-ling.com/open', label: 'InclusionAI Open' },
  { patterns: [/^amazon$/i, /bedrock/i], url: 'https://aws.amazon.com/bedrock/', label: 'Amazon Bedrock' },
  { patterns: [/^microsoft$/i], url: 'https://ai.azure.com/', label: 'Azure AI Foundry' },
  { patterns: [/^ibm$/i], url: 'https://www.ibm.com/products/watsonx-ai', label: 'IBM watsonx.ai' },
  { patterns: [/^bytedance$/i], url: 'https://www.volcengine.com/product/ark', label: 'ByteDance Ark' },
  { patterns: [/^baidu$/i], url: 'https://console.bce.baidu.com/qianfan/ais/console/applicationConsole/application', label: 'Baidu Qianfan' },
  { patterns: [/^tencent$/i], url: 'https://console.cloud.tencent.com/hunyuan', label: 'Tencent Hunyuan' },
];

function isValidHttpLink(raw: string): boolean {
  const s = (raw || '').trim();
  if (!s || s === '-' || s === 'n/a' || s === 'N/A') return false;
  return /^https?:\/\/[^\s]+\.[^\s]+/i.test(s);
}

function matchOfficialApiUrl(company: string, displayName: string): { url: string; label: string } | null {
  const comp = (company || '').trim();
  for (const rule of OFFICIAL_API_KEY_URLS) {
    if (rule.patterns.some((p) => p.test(comp))) {
      return { url: rule.url, label: rule.label };
    }
  }
  const dn = (displayName || '').trim();
  for (const rule of OFFICIAL_API_KEY_URLS) {
    if (rule.patterns.some((p) => p.test(dn))) {
      return { url: rule.url, label: rule.label };
    }
  }
  return null;
}

async function auditApiLinks(
  rows: MetadataAuditInputRow[],
  deadlineMs: number
): Promise<MetadataAuditResponse> {
  const catalog = await getExternalCatalogs();
  const items: MetadataAuditItem[] = [];
  const unresolved: MetadataAuditInputRow[] = [];

  for (const row of rows) {
    const cur = (row.currentValue || '').trim();
    const isPlaceholder = cur === '-' || cur.toLowerCase() === 'n/a';
    if (isValidHttpLink(cur)) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: cur,
        status: 'unchanged',
        confidence: 'high',
        source: 'provider_rule',
        evidenceUrl: cur,
        reasonDe: 'Gültiger HTTP/HTTPS-API-Link vorhanden.',
        reasonEn: 'Valid HTTP/HTTPS API link present.',
      });
      continue;
    }

    const orHit = lookupOpenRouter(row, catalog);
    const official = matchOfficialApiUrl(row.companyName || '', row.displayName);
    const mdHit = lookupModelsDev(row, catalog.modelsDevByKey);

    if (official && (!orHit || !orHit.huggingFaceId)) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: official.url,
        status: isPlaceholder ? 'changed' : 'missing',
        confidence: 'high',
        source: 'provider_rule',
        evidenceUrl: official.url,
        reasonDe: `Offizielle API-Konsole von ${official.label}.`,
        reasonEn: `Official API console for ${official.label}.`,
      });
      continue;
    }

    if (orHit?.huggingFaceId && row.openWeights?.toLowerCase() === 'open') {
      const hfUrl = `https://huggingface.co/${orHit.huggingFaceId}`;
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: hfUrl,
        status: isPlaceholder ? 'changed' : 'missing',
        confidence: 'high',
        source: 'huggingface',
        evidenceUrl: hfUrl,
        reasonDe: `Open-Weights-Repo über OpenRouter (${orHit.huggingFaceId}).`,
        reasonEn: `Open-weights repo via OpenRouter (${orHit.huggingFaceId}).`,
      });
      continue;
    }

    if (orHit?.id) {
      const orUrl = `https://openrouter.ai/${orHit.id}`;
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: orUrl,
        status: isPlaceholder ? 'changed' : 'missing',
        confidence: 'medium',
        source: 'openrouter',
        evidenceUrl: orUrl,
        reasonDe: `Kein direkter Konsolen-Link; OpenRouter-Modellseite gefunden (${orHit.id}).`,
        reasonEn: `No direct console rule; OpenRouter model page found (${orHit.id}).`,
      });
      continue;
    }

    if (official) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: official.url,
        status: isPlaceholder ? 'changed' : 'missing',
        confidence: 'high',
        source: 'provider_rule',
        evidenceUrl: official.url,
        reasonDe: `Offizielle API-Konsole von ${official.label}.`,
        reasonEn: `Official API console for ${official.label}.`,
      });
      continue;
    }

    if (mdHit) {
      const mdOfficial = matchOfficialApiUrl(mdHit.provider, mdHit.name);
      if (mdOfficial) {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: cur,
          proposedValue: mdOfficial.url,
          status: isPlaceholder ? 'changed' : 'missing',
          confidence: 'medium',
          source: 'models_dev',
          evidenceUrl: mdOfficial.url,
          reasonDe: `Über models.dev-Provider „${mdHit.provider}“ auf ${mdOfficial.label} zugeordnet.`,
          reasonEn: `Mapped via models.dev provider "${mdHit.provider}" to ${mdOfficial.label}.`,
        });
        continue;
      }
    }

    unresolved.push(row);
  }

  let usedGemini = false;
  if (unresolved.length > 0 && getOptionalGeminiClient()) {
    for (let i = 0; i < unresolved.length; i += GEMINI_BATCH_SIZE) {
      const batch = unresolved.slice(i, i + GEMINI_BATCH_SIZE);
      const prompt = [
        'Return ONLY valid JSON: {"items":[{"sheetRowNumber":number,"apiLink":"https://..."|"","confidence":"high"|"medium"|"low","reasonDe":"...","reasonEn":"..."}]}',
        'For each AI model below, suggest its official API key console URL or official Hugging Face model repo URL ONLY if confident. Otherwise return "".',
        'Rows:',
        JSON.stringify(
          batch.map((r) => ({
            sheetRowNumber: r.sheetRowNumber,
            displayName: r.displayName,
            companyName: r.companyName || '',
            openWeights: r.openWeights || '',
          }))
        ),
      ].join('\n');
      if (deadlineMs - Date.now() < MIN_REMAINING_FOR_BATCH_MS) {
        for (const row of unresolved.slice(i)) {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: (row.currentValue || '').trim(),
            proposedValue: '',
            status: 'unverified',
            confidence: 'low',
            source: 'gemini_llm',
            reasonDe: 'Zeitlimit für KI-Prüfung erreicht – bitte erneut versuchen.',
            reasonEn: 'Time budget reached for AI lookup — please retry.',
          });
        }
        break;
      }
      const gem = await runGeminiBatch<{
        sheetRowNumber: number;
        apiLink?: string;
        confidence?: string;
        reasonDe?: string;
        reasonEn?: string;
      }>(prompt, batch.length, deadlineMs);
      if (gem.size > 0) usedGemini = true;
      for (const row of batch) {
        const cur = (row.currentValue || '').trim();
        const hit = gem.get(row.sheetRowNumber);
        const safeUrl = sanitizeHttpUrl(hit?.apiLink || '', '');
        if (safeUrl) {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: cur,
            proposedValue: safeUrl,
            status: cur ? 'changed' : 'missing',
            confidence:
              hit?.confidence === 'high' || hit?.confidence === 'medium' ? hit.confidence : 'low',
            source: 'gemini_llm',
            evidenceUrl: safeUrl,
            reasonDe: String(hit?.reasonDe || 'KI-Vorschlag (bitte URL kurz prüfen).'),
            reasonEn: String(hit?.reasonEn || 'AI suggestion (please verify URL).'),
          });
        } else {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: cur,
            proposedValue: '',
            status: 'unverified',
            confidence: 'low',
            source: 'gemini_llm',
            reasonDe: 'Kein verifizierter API- oder Repo-Link gefunden.',
            reasonEn: 'No verified API or repo link found.',
          });
        }
      }
    }
  } else {
    for (const row of unresolved) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: (row.currentValue || '').trim(),
        proposedValue: '',
        status: 'unverified',
        confidence: 'low',
        source: 'provider_rule',
        reasonDe: 'Kein API-Link in Regeln, OpenRouter oder models.dev gefunden.',
        reasonEn: 'No API link found in rules, OpenRouter, or models.dev.',
      });
    }
  }

  items.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  return buildResponse('api_link', items, usedGemini);
}

// ---------- 4. Model Creator Audit ----------
const PROVIDER_PREFIX_TO_CREATOR: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  'google-vertex': 'Google',
  deepseek: 'DeepSeek',
  xai: 'xAI',
  'x-ai': 'xAI',
  mistral: 'Mistral',
  mistralai: 'Mistral',
  qwen: 'Alibaba',
  alibaba: 'Alibaba',
  meta: 'Meta',
  'meta-llama': 'Meta',
  minimax: 'MiniMax',
  zhipuai: 'Z AI',
  'z-ai': 'Z AI',
  zai: 'Z AI',
  moonshotai: 'Moonshot AI',
  moonshot: 'Moonshot AI',
  cohere: 'Cohere',
  amazon: 'Amazon',
  'amazon-bedrock': 'Amazon',
  nvidia: 'NVIDIA',
  microsoft: 'Microsoft',
  ibm: 'IBM',
  upstage: 'Upstage',
  stepfun: 'StepFun',
  inception: 'Inception',
  bytedance: 'ByteDance',
  'bytedance-seed': 'ByteDance',
  baidu: 'Baidu',
  tencent: 'Tencent',
  allenai: 'Allen Institute for AI',
  openbmb: 'OpenBMB',
  xiaomi: 'Xiaomi',
  liquid: 'Liquid AI',
  deepmind: 'Google',
};

function canonicalizeViaLookup(raw: string, lookupByLower: Map<string, string>): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const exact = lookupByLower.get(trimmed.toLowerCase());
  if (exact) return exact;
  const compact = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const [k, v] of lookupByLower.entries()) {
    if (k.replace(/[^a-z0-9]/g, '') === compact) return v;
  }
  // Special handling for known dual naming (e.g. xAI vs SpaceXSI in the Sheet)
  if (/^x\.?ai$/i.test(trimmed)) {
    return lookupByLower.get('spacexsi') || lookupByLower.get('xai') || trimmed;
  }
  if (/^z\.?ai$|^zhipu/i.test(trimmed)) {
    return lookupByLower.get('z ai') || lookupByLower.get('zai') || 'Z AI';
  }
  return trimmed;
}

async function auditModelCreators(
  rows: MetadataAuditInputRow[],
  lookupCompanies: string[],
  deadlineMs: number
): Promise<MetadataAuditResponse> {
  const catalog = await getExternalCatalogs();
  const lookupByLower = new Map<string, string>();
  for (const c of lookupCompanies) {
    const t = (c || '').trim();
    if (t) lookupByLower.set(t.toLowerCase(), t);
  }

  const items: MetadataAuditItem[] = [];
  const unresolved: MetadataAuditInputRow[] = [];

  for (const row of rows) {
    const cur = (row.currentValue || '').trim();

    if (cur) {
      const exactLookup = lookupByLower.get(cur.toLowerCase());
      if (exactLookup && exactLookup !== cur) {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: cur,
          proposedValue: exactLookup,
          status: 'changed',
          confidence: 'high',
          source: 'sheet_lookup',
          reasonDe: `Schreibweise an Lookup-Tabelle angepasst („${cur}“ → „${exactLookup}“).`,
          reasonEn: `Case/spelling normalized to Lookup Table ("${cur}" → "${exactLookup}").`,
        });
        continue;
      }
      if (exactLookup) {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: cur,
          proposedValue: cur,
          status: 'unchanged',
          confidence: 'high',
          source: 'sheet_lookup',
          reasonDe: 'Exakt in der Lookup-Tabelle (Company) vorhanden.',
          reasonEn: 'Exact match in Lookup Table (Company).',
        });
        continue;
      }
      // If lookup is present but creator isn't listed, check models.dev / OpenRouter prefix
      const mappedFromCurrent = PROVIDER_PREFIX_TO_CREATOR[cur.toLowerCase().replace(/\s+/g, '')];
      if (mappedFromCurrent) {
        const canon = canonicalizeViaLookup(mappedFromCurrent, lookupByLower);
        if (canon !== cur) {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: cur,
            proposedValue: canon,
            status: 'changed',
            confidence: 'high',
            source: 'sheet_lookup',
            reasonDe: `An Lookup-Tabelle vereinheitlicht („${cur}“ → „${canon}“).`,
            reasonEn: `Normalized to Lookup Table ("${cur}" → "${canon}").`,
          });
          continue;
        }
      }
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: cur,
        status: 'unchanged',
        confidence: 'medium',
        source: 'sheet_lookup',
        reasonDe: 'Wert vorhanden, aber nicht exakt in der Lookup-Tabelle gelistet.',
        reasonEn: 'Present, though not listed verbatim in the Lookup Table.',
      });
      continue;
    }

    // Empty creator: derive from OpenRouter prefix, models.dev provider, or Gemini
    const orHit = lookupOpenRouter(row, catalog);
    const mdHit = lookupModelsDev(row, catalog.modelsDevByKey);

    if (orHit?.providerPrefix && PROVIDER_PREFIX_TO_CREATOR[orHit.providerPrefix]) {
      const prop = canonicalizeViaLookup(
        PROVIDER_PREFIX_TO_CREATOR[orHit.providerPrefix],
        lookupByLower
      );
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: prop,
        status: 'missing',
        confidence: 'high',
        source: 'openrouter',
        evidenceUrl: `https://openrouter.ai/${orHit.id}`,
        reasonDe: `Aus OpenRouter-ID „${orHit.id}“ abgeleitet.`,
        reasonEn: `Derived from OpenRouter ID "${orHit.id}".`,
      });
      continue;
    }

    if (mdHit?.provider && PROVIDER_PREFIX_TO_CREATOR[mdHit.provider.toLowerCase()]) {
      const prop = canonicalizeViaLookup(
        PROVIDER_PREFIX_TO_CREATOR[mdHit.provider.toLowerCase()],
        lookupByLower
      );
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: prop,
        status: 'missing',
        confidence: 'medium',
        source: 'models_dev',
        evidenceUrl: 'https://models.dev/',
        reasonDe: `Aus models.dev-Provider „${mdHit.provider}“ abgeleitet.`,
        reasonEn: `Derived from models.dev provider "${mdHit.provider}".`,
      });
      continue;
    }

    unresolved.push(row);
  }

  let usedGemini = false;
  if (unresolved.length > 0 && getOptionalGeminiClient()) {
    for (let i = 0; i < unresolved.length; i += GEMINI_BATCH_SIZE) {
      const batch = unresolved.slice(i, i + GEMINI_BATCH_SIZE);
      const prompt = [
        'Return ONLY valid JSON: {"items":[{"sheetRowNumber":number,"creator":"string","confidence":"high"|"medium"|"low","reasonDe":"...","reasonEn":"..."}]}',
        'Identify the official model creator/company for each model. Prefer one of these existing Sheet Company labels when applicable:',
        JSON.stringify(lookupCompanies.slice(0, 80)),
        'Rows:',
        JSON.stringify(
          batch.map((r) => ({
            sheetRowNumber: r.sheetRowNumber,
            displayName: r.displayName,
            apiModelName: r.apiModelName || '',
            aaModelName: r.aaModelName || '',
          }))
        ),
      ].join('\n');
      if (deadlineMs - Date.now() < MIN_REMAINING_FOR_BATCH_MS) {
        for (const row of unresolved.slice(i)) {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: '',
            proposedValue: '',
            status: 'unverified',
            confidence: 'low',
            source: 'gemini_llm',
            reasonDe: 'Zeitlimit für KI-Prüfung erreicht – bitte erneut versuchen.',
            reasonEn: 'Time budget reached for AI lookup — please retry.',
          });
        }
        break;
      }
      const gem = await runGeminiBatch<{
        sheetRowNumber: number;
        creator?: string;
        confidence?: string;
        reasonDe?: string;
        reasonEn?: string;
      }>(prompt, batch.length, deadlineMs);
      if (gem.size > 0) usedGemini = true;
      for (const row of batch) {
        const hit = gem.get(row.sheetRowNumber);
        const rawCreator = String(hit?.creator || '').trim();
        if (rawCreator) {
          const canon = canonicalizeViaLookup(rawCreator, lookupByLower);
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: '',
            proposedValue: canon,
            status: 'missing',
            confidence:
              hit?.confidence === 'high' || hit?.confidence === 'medium' ? hit.confidence : 'low',
            source: 'gemini_llm',
            reasonDe: String(hit?.reasonDe || 'KI-Zuordnung anhand des Modellnamens.'),
            reasonEn: String(hit?.reasonEn || 'AI attribution from model name.'),
          });
        } else {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: '',
            proposedValue: '',
            status: 'unverified',
            confidence: 'low',
            source: 'gemini_llm',
            reasonDe: 'Kein eindeutiger Hersteller gefunden.',
            reasonEn: 'No clear creator identified.',
          });
        }
      }
    }
  } else {
    for (const row of unresolved) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: '',
        proposedValue: '',
        status: 'unverified',
        confidence: 'low',
        source: 'sheet_lookup',
        reasonDe: 'Kein Hersteller in OpenRouter/models.dev gefunden.',
        reasonEn: 'No creator found in OpenRouter/models.dev.',
      });
    }
  }

  items.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  return buildResponse('model_creator', items, usedGemini);
}

export async function auditColumnMetadata(
  kind: MetadataAuditKind,
  rows: MetadataAuditInputRow[],
  lookupCompanies: string[] = []
): Promise<MetadataAuditResponse> {
  const deadlineMs = Date.now() + METADATA_AUDIT_DEADLINE_MS;
  switch (kind) {
    case 'release_date':
      return auditReleaseDates(rows, deadlineMs);
    case 'aa_model_name':
      return auditAaModelNames(rows);
    case 'api_link':
      return auditApiLinks(rows, deadlineMs);
    case 'model_creator':
      return auditModelCreators(rows, lookupCompanies, deadlineMs);
  }
}
