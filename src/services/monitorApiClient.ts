import { ManualRowMapping } from '../types/integrityMonitor';
import { getFirebaseIdToken } from './googleAuthService';
import { StaticPreviewApiError } from './pricingMonitorService';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

export async function buildAuthJsonHeaders(): Promise<Record<string, string>> {
  const idToken = await getFirebaseIdToken();
  return {
    'Content-Type': 'application/json',
    ...(idToken ? { Authorization: `Bearer ${idToken}` } : {}),
  };
}

export function parseMonitorCellNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const clean = raw.trim().replace(/\s+/g, '').replace(',', '.').replace(/%$/, '');
  if (!clean || clean === '-' || clean === '—' || !/^-?\d+(\.\d+)?$/.test(clean)) {
    return null;
  }
  const num = Number(clean);
  return Number.isFinite(num) ? num : null;
}

export async function parseMonitorJsonResponse<T>(res: Response): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const rawText = await res.text();
  if (!contentType.includes('application/json')) {
    if (res.status === 502 || res.status === 503 || res.status === 504) {
      throw new Error(
        `Zeitüberschreitung oder Gateway-Fehler vom Server (HTTP ${res.status}). Bitte erneut versuchen.`
      );
    }
    if (!res.ok) {
      const clean = rawText
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, 140);
      throw new Error(
        clean ? `Serverfehler (HTTP ${res.status}): ${clean}` : `Serverfehler (HTTP ${res.status})`
      );
    }
    throw new StaticPreviewApiError();
  }
  let data: Record<string, unknown> | null = null;
  try {
    data = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : null;
  } catch {
    throw new Error(`Ungültige JSON-Antwort vom Server (HTTP ${res.status}).`);
  }
  if (!res.ok) {
    const errMsg = typeof data?.error === 'string' && data.error.trim() ? data.error : '';
    throw new Error(errMsg || `Request failed (HTTP ${res.status})`);
  }
  return data as T;
}

export interface BenchmarkPreferencesPayload<TSnapshot> {
  replaceAll?: boolean;
  ignoredIds?: string[];
  ignoreIds?: string[];
  unignoreIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
  unmapIds?: string[];
  models?: TSnapshot[];
}

export interface BenchmarkCheckPreferences {
  replaceAll?: boolean;
  ignoredIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
}

export interface BenchmarkMonitorApiClient<TStatus, TReport, TSnapshot> {
  fetchStatus: () => Promise<TStatus>;
  triggerCheck: (
    models?: TSnapshot[],
    trigger?: 'manual' | 'daily_auto',
    preferences?: BenchmarkCheckPreferences
  ) => Promise<TReport>;
  updatePreferences: (
    options: BenchmarkPreferencesPayload<TSnapshot>
  ) => Promise<TReport | null>;
}

export function createMonitorApiClient<TStatus, TReport, TSnapshot>(
  basePath: string
): BenchmarkMonitorApiClient<TStatus, TReport, TSnapshot> {
  return {
    async fetchStatus(): Promise<TStatus> {
      const res = await fetchWithTimeout(`${basePath}/status`, {}, 15_000);
      return parseMonitorJsonResponse<TStatus>(res);
    },

    async triggerCheck(
      models: TSnapshot[] = [],
      trigger: 'manual' | 'daily_auto' = 'manual',
      preferences?: BenchmarkCheckPreferences
    ): Promise<TReport> {
      const headers = await buildAuthJsonHeaders();
      const res = await fetchWithTimeout(
        `${basePath}/check`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            models,
            trigger,
            ...(preferences?.replaceAll
              ? {
                  replaceAll: true,
                  ignoredIds: preferences.ignoredIds ?? [],
                  manualMappings: preferences.manualMappings ?? {},
                }
              : {}),
          }),
        },
        90_000
      );
      const data = await parseMonitorJsonResponse<{ report: TReport }>(res);
      return data.report;
    },

    async updatePreferences(
      options: BenchmarkPreferencesPayload<TSnapshot>
    ): Promise<TReport | null> {
      const headers = await buildAuthJsonHeaders();
      const res = await fetchWithTimeout(
        `${basePath}/preferences`,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(options),
        },
        20_000
      );
      const data = await parseMonitorJsonResponse<{ report: TReport | null }>(res);
      return data.report;
    },
  };
}

export const CLIENT_AUDIT_BATCH_SIZE = 7;

export interface AuditBatchProgress {
  completedRows: number;
  totalRows: number;
  completedBatches: number;
  totalBatches: number;
}

export interface AuditBatchOptions<TResponse> {
  batchSize?: number;
  signal?: AbortSignal;
  onBatch?: (progress: AuditBatchProgress, mergedReport: TResponse) => void;
}

export class PartialAuditError extends Error {
  public readonly aborted: boolean;
  public readonly completedBatches: number;
  public readonly totalBatches: number;

  constructor(message: string, aborted: boolean, completedBatches: number, totalBatches: number) {
    super(message);
    this.name = 'PartialAuditError';
    this.aborted = aborted;
    this.completedBatches = completedBatches;
    this.totalBatches = totalBatches;
  }
}

/**
 * Splits audit input rows into small sequential batches (default 7),
 * sorted by companyName so variants from the same creator stay grouped
 * without inflating single-row creators into extra HTTP requests.
 */
export function chunkAuditRowsByCreator<T extends { companyName?: string }>(
  rows: T[],
  maxBatchSize = CLIENT_AUDIT_BATCH_SIZE
): T[][] {
  if (rows.length === 0) return [];
  const size = Math.max(1, Math.trunc(maxBatchSize));
  if (rows.length <= size) return [rows];
  const sorted = [...rows].sort((a, b) =>
    (a.companyName || '').localeCompare(b.companyName || '', 'en', { sensitivity: 'base' })
  );
  const batches: T[][] = [];
  for (let i = 0; i < sorted.length; i += size) {
    batches.push(sorted.slice(i, i + size));
  }
  return batches;
}

export const DEFAULT_AUDIT_BATCH_TIMEOUT_MS = 75_000;

export interface RunChunkedAuditParams<TRow extends { companyName?: string }, TResponse> {
  endpoint: string;
  rows: TRow[];
  buildPayload: (batch: TRow[]) => Record<string, unknown>;
  mergeResponses: (parts: TResponse[]) => TResponse;
  defaultBatchSize?: number;
  timeoutMs?: number;
  options?: AuditBatchOptions<TResponse>;
}

/**
 * Executes a chunked sequential audit POST loop with auth headers, timeout,
 * AbortSignal support, JSON safety, live batch progress callbacks, and consistent partial-error messages.
 */
export async function runChunkedAudit<TRow extends { companyName?: string }, TResponse>({
  endpoint,
  rows,
  buildPayload,
  mergeResponses,
  defaultBatchSize = CLIENT_AUDIT_BATCH_SIZE,
  timeoutMs = DEFAULT_AUDIT_BATCH_TIMEOUT_MS,
  options,
}: RunChunkedAuditParams<TRow, TResponse>): Promise<TResponse> {
  const batches = chunkAuditRowsByCreator(rows, options?.batchSize ?? defaultBatchSize);
  const headers = await buildAuthJsonHeaders();
  const parts: TResponse[] = [];
  let completedRows = 0;
  const signal = options?.signal;

  for (let i = 0; i < batches.length; i++) {
    if (signal?.aborted) {
      throw new PartialAuditError(
        parts.length > 0
          ? `Abgebrochen — ${parts.length}/${batches.length} Paket(e) übernommen.`
          : 'Prüfung abgebrochen.',
        true,
        parts.length,
        batches.length
      );
    }
    const batch = batches[i];
    try {
      const res = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers,
          body: JSON.stringify(buildPayload(batch)),
          signal,
        },
        timeoutMs
      );
      const part = await parseMonitorJsonResponse<TResponse>(res);
      parts.push(part);
      completedRows += batch.length;
      const merged = mergeResponses(parts);
      options?.onBatch?.(
        {
          completedRows,
          totalRows: rows.length,
          completedBatches: i + 1,
          totalBatches: batches.length,
        },
        merged
      );
    } catch (err) {
      if (signal?.aborted) {
        throw new PartialAuditError(
          parts.length > 0
            ? `Abgebrochen — ${parts.length}/${batches.length} Paket(e) übernommen.`
            : 'Prüfung abgebrochen.',
          true,
          parts.length,
          batches.length
        );
      }
      const detail = err instanceof Error ? err.message : String(err);
      if (batches.length > 1) {
        const suffix =
          parts.length > 0
            ? ` (${parts.length}/${batches.length} vorherige Paket(e) behalten)`
            : '';
        throw new PartialAuditError(
          `Paket ${i + 1}/${batches.length} fehlgeschlagen: ${detail}${suffix}`,
          false,
          parts.length,
          batches.length
        );
      }
      throw err;
    }
  }

  return mergeResponses(parts);
}

