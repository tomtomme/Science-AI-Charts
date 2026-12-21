export type ModelArchitecture = 'Dense' | 'Dense-Looped' | 'MoE' | 'MoE-Looped';

export const MODEL_ARCHITECTURE_OPTIONS: ModelArchitecture[] = [
  'Dense',
  'Dense-Looped',
  'MoE',
  'MoE-Looped',
];

export type ArchitectureAuditSource =
  | 'hf_config'
  | 'name_signal'
  | 'known_family'
  | 'gemini_llm'
  | 'existing_looped'
  | 'unknown';

export interface ArchitectureAuditInputRow {
  sheetRowNumber: number;
  displayName: string;
  companyName: string;
  releaseDate?: string;
  aaModelName?: string;
  apiModelName?: string;
  chatLink?: string;
  apiLink?: string;
  storyline?: string;
  openWeights?: boolean;
  currentValue?: string; // '' | ModelArchitecture
}

export interface ArchitectureAuditItem {
  sheetRowNumber: number;
  displayName: string;
  companyName: string;
  releaseDate?: string;
  openWeights?: boolean;
  currentValue: string;
  proposedValue: '' | ModelArchitecture;
  confidence: 'high' | 'medium' | 'low';
  source: ArchitectureAuditSource;
  reasonDe: string;
  reasonEn: string;
  evidence?: string;
}

export interface ArchitectureAuditResponse {
  checkedAt: string;
  totalAudited: number;
  denseCount: number;
  denseLoopedCount: number;
  moeCount: number;
  moeLoopedCount: number;
  unknownCount: number;
  changedOrMissingCount: number;
  sourceBreakdown: Record<ArchitectureAuditSource, number>;
  usedGeminiCount: number;
  items: ArchitectureAuditItem[];
}
