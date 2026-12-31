import type {
  OpenWeightsAuditInputRow,
  OpenWeightsAuditItem,
  OpenWeightsAuditResponse,
  OpenWeightsSource,
} from '../types/openWeightsAudit';
import { AuditBatchOptions, runChunkedAudit } from './monitorApiClient';

function mergeOpenWeightsAuditResponses(
  parts: OpenWeightsAuditResponse[]
): OpenWeightsAuditResponse {
  const byRow = new Map<number, OpenWeightsAuditItem>();
  const sourceBreakdown: Record<OpenWeightsSource, number> = {
    aa_leaderboard: 0,
    gdpx: 0,
    models_dev: 0,
    openrouter_hf: 0,
    hf_hub: 0,
    sheet_signal: 0,
    lab_policy: 0,
    gemini_llm: 0,
  };
  let usedGeminiCount = 0;

  for (const part of parts) {
    usedGeminiCount += part.usedGeminiCount || 0;
    for (const item of part.items) {
      byRow.set(item.sheetRowNumber, item);
    }
  }

  const items = Array.from(byRow.values()).sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  let openCount = 0;
  let closedCount = 0;
  let changedOrMissingCount = 0;

  for (const item of items) {
    sourceBreakdown[item.source] = (sourceBreakdown[item.source] || 0) + 1;
    if (item.proposedValue === 'Open') openCount++;
    else closedCount++;
    if (item.currentValue.trim().toLowerCase() !== item.proposedValue.toLowerCase()) {
      changedOrMissingCount++;
    }
  }

  return {
    checkedAt: parts[parts.length - 1]?.checkedAt || new Date().toISOString(),
    totalAudited: items.length,
    openCount,
    closedCount,
    changedOrMissingCount,
    sourceBreakdown,
    usedGeminiCount,
    items,
  };
}

export async function requestOpenWeightsAudit(
  rows: OpenWeightsAuditInputRow[],
  options?: AuditBatchOptions<OpenWeightsAuditResponse>
): Promise<OpenWeightsAuditResponse> {
  return runChunkedAudit({
    endpoint: '/api/open-weights-audit/research',
    rows,
    defaultBatchSize: 30,
    buildPayload: (batch) => ({ rows: batch }),
    mergeResponses: mergeOpenWeightsAuditResponses,
    options,
  });
}
