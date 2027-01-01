import type {
  ArchitectureAuditInputRow,
  ArchitectureAuditItem,
  ArchitectureAuditResponse,
  ArchitectureAuditSource,
} from '../types/architectureAudit';
import { AuditBatchOptions, runChunkedAudit } from './monitorApiClient';

function mergeArchitectureAuditResponses(
  parts: ArchitectureAuditResponse[]
): ArchitectureAuditResponse {
  const byRow = new Map<number, ArchitectureAuditItem>();
  const sourceBreakdown: Record<ArchitectureAuditSource, number> = {
    hf_config: 0,
    name_signal: 0,
    known_family: 0,
    gemini_llm: 0,
    existing_looped: 0,
    estimated: 0,
    unknown: 0,
  };
  let usedGeminiCount = 0;
  let cachedGeminiCount = 0;
  let failedGeminiCount = 0;

  for (const part of parts) {
    usedGeminiCount += part.usedGeminiCount || 0;
    cachedGeminiCount += part.cachedGeminiCount || 0;
    failedGeminiCount += part.failedGeminiCount || 0;
    for (const item of part.items) {
      byRow.set(item.sheetRowNumber, item);
    }
  }

  const items = Array.from(byRow.values()).sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  let denseCount = 0;
  let denseLoopedCount = 0;
  let moeCount = 0;
  let moeLoopedCount = 0;
  let estimatedCount = 0;
  let loopedCount = 0;
  let diffusionCount = 0;
  let unknownCount = 0;
  let changedOrMissingCount = 0;

  for (const item of items) {
    sourceBreakdown[item.source] = (sourceBreakdown[item.source] || 0) + 1;
    const isMoE = item.proposedValue === 'MoE' || item.proposedValue === 'MoE?';
    const isDense = item.proposedValue === 'Dense' || item.proposedValue === 'Dense?';
    const isLooped = item.proposedDepth === 'Looped' || item.proposedDepth === 'Looped?';
    const isDiff =
      item.proposedDecoding === 'Diffusion' ||
      item.proposedDecoding === 'Diffusion?' ||
      item.proposedDecoding === 'Hybrid' ||
      item.proposedDecoding === 'Hybrid?';
    if (isMoE && isLooped) moeLoopedCount++;
    else if (isMoE) moeCount++;
    else if (isDense && isLooped) denseLoopedCount++;
    else if (isDense) denseCount++;
    else unknownCount++;
    if (isLooped) loopedCount++;
    if (isDiff) diffusionCount++;
    if (
      item.proposedValue.endsWith('?') ||
      item.proposedDepth.endsWith('?') ||
      item.proposedDecoding.endsWith('?') ||
      item.proposedAttention.endsWith('?')
    ) {
      estimatedCount++;
    }
    if (
      item.currentValue.trim().toLowerCase() !== item.proposedValue.toLowerCase() ||
      item.currentDepth.trim().toLowerCase() !== item.proposedDepth.toLowerCase() ||
      item.currentDecoding.trim().toLowerCase() !== item.proposedDecoding.toLowerCase() ||
      item.currentAttention.trim().toLowerCase() !== item.proposedAttention.toLowerCase()
    ) {
      changedOrMissingCount++;
    }
  }

  return {
    checkedAt: parts[parts.length - 1]?.checkedAt || new Date().toISOString(),
    totalAudited: items.length,
    denseCount,
    denseLoopedCount,
    moeCount,
    moeLoopedCount,
    estimatedCount,
    loopedCount,
    diffusionCount,
    unknownCount,
    changedOrMissingCount,
    sourceBreakdown,
    usedGeminiCount,
    cachedGeminiCount,
    failedGeminiCount,
    items,
  };
}

export async function requestArchitectureAudit(
  rows: ArchitectureAuditInputRow[],
  options?: AuditBatchOptions<ArchitectureAuditResponse>
): Promise<ArchitectureAuditResponse> {
  return runChunkedAudit({
    endpoint: '/api/architecture-audit/research',
    rows,
    defaultBatchSize: 10,
    timeoutMs: 90_000,
    buildPayload: (batch) => ({ rows: batch }),
    mergeResponses: mergeArchitectureAuditResponses,
    options,
  });
}
