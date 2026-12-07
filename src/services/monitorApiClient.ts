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
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    throw new StaticPreviewApiError();
  }
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `Request failed (HTTP ${res.status})`);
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

