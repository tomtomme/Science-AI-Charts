export type MetadataAuditKind =
  | 'release_date'
  | 'aa_model_name'
  | 'api_link'
  | 'model_creator';

export type MetadataAuditSource =
  | 'aa_leaderboard'
  | 'models_dev'
  | 'openrouter'
  | 'huggingface'
  | 'sheet_lookup'
  | 'provider_rule'
  | 'gemini_llm';

export type MetadataAuditConfidence = 'high' | 'medium' | 'low';

export interface MetadataAuditInputRow {
  sheetRowNumber: number;
  displayName: string;
  companyName?: string;
  releaseDate?: string;
  aaModelName?: string;
  apiModelName?: string;
  apiLink?: string;
  chatLink?: string;
  openWeights?: string;
  currentValue: string;
}

export interface MetadataAuditItem {
  sheetRowNumber: number;
  displayName: string;
  currentValue: string;
  proposedValue: string;
  status: 'missing' | 'changed' | 'unchanged' | 'unverified';
  confidence: MetadataAuditConfidence;
  source: MetadataAuditSource;
  evidenceUrl?: string;
  reasonDe: string;
  reasonEn: string;
}

export interface MetadataAuditResponse {
  kind: MetadataAuditKind;
  checkedAt: string;
  totalRows: number;
  missingCount: number;
  changedCount: number;
  unchangedCount: number;
  unverifiedCount: number;
  sourceBreakdown: Record<MetadataAuditSource, number>;
  usedGemini: boolean;
  items: MetadataAuditItem[];
}

export interface MetadataAuditRequest {
  kind: MetadataAuditKind;
  rows: MetadataAuditInputRow[];
  lookupCompanies?: string[];
}
