import type {
  BasicsAuditRequestRow,
  BasicsAuditResponse,
  BasicsColumnKind,
  MetadataAuditInputRow,
  MetadataAuditItem,
  MetadataAuditKind,
  MetadataAuditResponse,
  MetadataAuditSource,
} from '../types/metadataAudit';
import { AuditBatchOptions, runChunkedAudit } from './monitorApiClient';

const METADATA_AUDIT_BATCH_SIZE = 40;
const BASICS_KINDS: BasicsColumnKind[] = ['release_date', 'model_creator', 'api_link'];

function mergeMetadataAuditResponses(
  kind: MetadataAuditKind,
  parts: MetadataAuditResponse[]
): MetadataAuditResponse {
  const byRow = new Map<number, MetadataAuditItem>();
  const sourceBreakdown: Record<MetadataAuditSource, number> = {
    aa_leaderboard: 0,
    models_dev: 0,
    openrouter: 0,
    huggingface: 0,
    sheet_lookup: 0,
    provider_rule: 0,
    gemini_llm: 0,
  };
  let usedGemini = false;

  for (const part of parts) {
    if (part.usedGemini) usedGemini = true;
    for (const item of part.items) {
      byRow.set(item.sheetRowNumber, item);
    }
  }

  const items = Array.from(byRow.values()).sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  let missingCount = 0;
  let changedCount = 0;
  let unchangedCount = 0;
  let unverifiedCount = 0;

  for (const item of items) {
    sourceBreakdown[item.source] = (sourceBreakdown[item.source] || 0) + 1;
    if (item.status === 'missing') missingCount++;
    else if (item.status === 'changed') changedCount++;
    else if (item.status === 'unchanged') unchangedCount++;
    else unverifiedCount++;
  }

  return {
    kind,
    checkedAt: parts[parts.length - 1]?.checkedAt || new Date().toISOString(),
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

function mergeBasicsAuditResponses(parts: BasicsAuditResponse[]): BasicsAuditResponse {
  const resultsByKind: Partial<Record<BasicsColumnKind, MetadataAuditResponse>> = {};
  for (const kind of BASICS_KINDS) {
    const kindParts = parts
      .map((p) => p.resultsByKind?.[kind])
      .filter((r): r is MetadataAuditResponse => Boolean(r));
    if (kindParts.length > 0) {
      resultsByKind[kind] = mergeMetadataAuditResponses(kind, kindParts);
    }
  }
  return {
    checkedAt: parts[parts.length - 1]?.checkedAt || new Date().toISOString(),
    totalRows: parts.reduce((sum, p) => sum + (p.totalRows || 0), 0),
    resultsByKind,
  };
}

export async function requestMetadataAudit(
  kind: MetadataAuditKind,
  rows: MetadataAuditInputRow[],
  lookupCompanies?: string[],
  options?: AuditBatchOptions<MetadataAuditResponse>
): Promise<MetadataAuditResponse> {
  return runChunkedAudit({
    endpoint: '/api/metadata-audit/research',
    rows,
    defaultBatchSize: METADATA_AUDIT_BATCH_SIZE,
    buildPayload: (batch) => ({ kind, rows: batch, lookupCompanies }),
    mergeResponses: (parts) => mergeMetadataAuditResponses(kind, parts),
    options,
  });
}

export async function requestBasicsAudit(
  rows: BasicsAuditRequestRow[],
  lookupCompanies?: string[],
  options?: AuditBatchOptions<BasicsAuditResponse>
): Promise<BasicsAuditResponse> {
  return runChunkedAudit({
    endpoint: '/api/metadata-audit/basics',
    rows,
    defaultBatchSize: METADATA_AUDIT_BATCH_SIZE,
    buildPayload: (batch) => ({ rows: batch, lookupCompanies }),
    mergeResponses: mergeBasicsAuditResponses,
    options,
  });
}
