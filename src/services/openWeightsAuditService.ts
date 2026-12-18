import type {
  OpenWeightsAuditInputRow,
  OpenWeightsAuditResponse,
} from '../types/openWeightsAudit';
import { buildAuthJsonHeaders } from './monitorApiClient';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

export async function requestOpenWeightsAudit(
  rows: OpenWeightsAuditInputRow[]
): Promise<OpenWeightsAuditResponse> {
  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    '/api/open-weights-audit/research',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ rows }),
    },
    120_000
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as OpenWeightsAuditResponse;
}
