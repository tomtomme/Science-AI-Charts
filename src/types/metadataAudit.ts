export type MetadataAuditKind =
  | 'release_date'
  | 'api_link'
  | 'model_creator';

export type BasicsColumnKind = MetadataAuditKind;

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

export interface BasicsAuditRequestRow {
  sheetRowNumber: number;
  displayName: string;
  companyName?: string;
  releaseDate?: string;
  aaModelName?: string;
  apiModelName?: string;
  apiLink?: string;
  chatLink?: string;
  openWeights?: string;
  requestedKinds: BasicsColumnKind[];
  currentReleaseDate?: string;
  currentModelCreator?: string;
  currentApiLink?: string;
}

export interface BasicsAuditRequest {
  rows: BasicsAuditRequestRow[];
  lookupCompanies?: string[];
}

export interface BasicsAuditResponse {
  checkedAt: string;
  totalRows: number;
  resultsByKind: Partial<Record<BasicsColumnKind, MetadataAuditResponse>>;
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
