import type {
  ChatLinkAuditInputRow,
  ChatLinkAuditItem,
  ChatLinkAuditResponse,
} from '../types/chatLinkAudit';
import { AuditBatchOptions, runChunkedAudit } from './monitorApiClient';

function mergeChatLinkAuditResponses(parts: ChatLinkAuditResponse[]): ChatLinkAuditResponse {
  const byRow = new Map<number, ChatLinkAuditItem>();
  const warningSet = new Set<string>();
  let modelUsed: string | undefined;

  for (const part of parts) {
    if (part.modelUsed) modelUsed = part.modelUsed;
    for (const w of part.warnings ?? []) {
      if (w) warningSet.add(w);
    }
    for (const item of part.items) {
      byRow.set(item.sheetRowNumber, item);
    }
  }

  const items = Array.from(byRow.values()).sort((a, b) => {
    if (a.verdict !== b.verdict) {
      return a.verdict === 'switch_to_free_chat' ? -1 : 1;
    }
    const labCmp = a.companyName.localeCompare(b.companyName, 'en', { sensitivity: 'base' });
    if (labCmp !== 0) return labCmp;
    return b.releaseDate.localeCompare(a.releaseDate);
  });

  const switchCount = items.filter((i) => i.verdict === 'switch_to_free_chat').length;
  const keepCount = items.length - switchCount;
  const warnings = Array.from(warningSet);

  return {
    auditedAt: parts[parts.length - 1]?.auditedAt || new Date().toISOString(),
    items,
    switchCount,
    keepCount,
    modelUsed,
    warnings: warnings.length > 0 ? warnings : undefined,
  };
}

export const CHAT_LINK_AUDIT_BATCH_SIZE = 15;

export async function requestHistoricalChatLinkAudit(
  rows: ChatLinkAuditInputRow[],
  options?: AuditBatchOptions<ChatLinkAuditResponse>
): Promise<ChatLinkAuditResponse> {
  return runChunkedAudit({
    endpoint: '/api/chat-links-audit/research',
    rows,
    defaultBatchSize: CHAT_LINK_AUDIT_BATCH_SIZE,
    buildPayload: (batch) => ({ rows: batch }),
    mergeResponses: mergeChatLinkAuditResponses,
    options,
  });
}
