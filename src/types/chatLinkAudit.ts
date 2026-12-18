export interface ChatLinkAuditInputRow {
  sheetRowNumber: number;
  displayName: string;
  companyName: string;
  releaseDate: string;
  currentChatLink: string;
  apiLink?: string;
  storyline?: string;
  era?: string;
}

export type ChatLinkAuditVerdict = 'switch_to_free_chat' | 'keep_paid_console';
export type ChatLinkAuditConfidence = 'high' | 'medium' | 'low';
export type ChatLinkAuditSource = 'verified_rule' | 'gemini_research';

export interface ChatLinkAuditItem {
  sheetRowNumber: number;
  displayName: string;
  companyName: string;
  releaseDate: string;
  currentChatLink: string;
  verdict: ChatLinkAuditVerdict;
  proposedChatUrl: string;
  confidence: ChatLinkAuditConfidence;
  source: ChatLinkAuditSource;
  reasonDe: string;
  reasonEn: string;
}

export interface ChatLinkAuditResponse {
  auditedAt: string;
  items: ChatLinkAuditItem[];
  switchCount: number;
  keepCount: number;
  modelUsed?: string;
  warnings?: string[];
}
