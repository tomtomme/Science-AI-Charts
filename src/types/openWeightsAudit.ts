export type OpenWeightsValue = 'Open' | 'Closed';

export type OpenWeightsSource =
  | 'aa_leaderboard'
  | 'gdpx'
  | 'models_dev'
  | 'openrouter_hf'
  | 'hf_hub'
  | 'sheet_signal'
  | 'lab_policy'
  | 'gemini_llm';

export interface OpenWeightsAuditInputRow {
  sheetRowNumber: number;
  displayName: string;
  companyName: string;
  releaseDate?: string;
  aaModelName?: string;
  apiModelName?: string;
  chatLink?: string;
  apiLink?: string;
  storyline?: string;
  currentValue?: string; // '' | 'Open' | 'Closed'
}

export interface OpenWeightsAuditItem {
  sheetRowNumber: number;
  displayName: string;
  companyName: string;
  releaseDate?: string;
  currentValue: string;
  proposedValue: OpenWeightsValue;
  confidence: 'high' | 'medium' | 'low';
  source: OpenWeightsSource;
  reasonDe: string;
  reasonEn: string;
  evidence?: string;
}

export interface OpenWeightsAuditResponse {
  checkedAt: string;
  totalAudited: number;
  openCount: number;
  closedCount: number;
  changedOrMissingCount: number;
  sourceBreakdown: Record<OpenWeightsSource, number>;
  usedGeminiCount: number;
  items: OpenWeightsAuditItem[];
}
