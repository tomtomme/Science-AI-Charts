import type {
  ArchitectureAuditInputRow,
  ArchitectureAuditResponse,
} from '../types/architectureAudit';
import { buildAuthJsonHeaders } from './monitorApiClient';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

export async function requestArchitectureAudit(
  rows: ArchitectureAuditInputRow[]
): Promise<ArchitectureAuditResponse> {
  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    '/api/architecture-audit/research',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ rows }),
    },
    210_000
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as ArchitectureAuditResponse;
}
