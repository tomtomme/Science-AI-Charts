import type {
  MetadataAuditInputRow,
  MetadataAuditKind,
  MetadataAuditResponse,
} from '../types/metadataAudit';
import { buildAuthJsonHeaders } from './monitorApiClient';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

export async function requestMetadataAudit(
  kind: MetadataAuditKind,
  rows: MetadataAuditInputRow[],
  lookupCompanies?: string[]
): Promise<MetadataAuditResponse> {
  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    '/api/metadata-audit/research',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ kind, rows, lookupCompanies }),
    },
    120_000
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as MetadataAuditResponse;
}
