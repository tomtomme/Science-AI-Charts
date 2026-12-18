import type {
  ChatLinkAuditInputRow,
  ChatLinkAuditResponse,
} from '../types/chatLinkAudit';
import { buildAuthJsonHeaders } from './monitorApiClient';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

export async function requestHistoricalChatLinkAudit(
  rows: ChatLinkAuditInputRow[]
): Promise<ChatLinkAuditResponse> {
  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    '/api/chat-links-audit/research',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ rows }),
    },
    90_000
  );
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || `HTTP ${res.status}`);
  }
  return data as ChatLinkAuditResponse;
}
