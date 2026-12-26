export type ModelArchitecture =
  | 'Dense'
  | 'Dense?'
  | 'MoE'
  | 'MoE?'
  | 'Dense-Looped'
  | 'MoE-Looped';

export type ArchitectureRouting = 'Dense' | 'Dense?' | 'MoE' | 'MoE?';
export type ArchitectureDepth = 'Standard' | 'Standard?' | 'Looped' | 'Looped?';
export type ArchitectureDecoding =
  | 'AR'
  | 'AR?'
  | 'Diffusion'
  | 'Diffusion?'
  | 'Hybrid'
  | 'Hybrid?';
export type ArchitectureAttention =
  | 'Full'
  | 'Full?'
  | 'MLA'
  | 'MLA?'
  | 'Sparse'
  | 'Sparse?'
  | 'Linear/Hybrid'
  | 'Linear/Hybrid?';

export const ARCHITECTURE_ROUTING_OPTIONS: ArchitectureRouting[] = [
  'Dense',
  'Dense?',
  'MoE',
  'MoE?',
];

export const ARCHITECTURE_DEPTH_OPTIONS: ArchitectureDepth[] = [
  'Standard',
  'Standard?',
  'Looped',
  'Looped?',
];

export const ARCHITECTURE_DECODING_OPTIONS: ArchitectureDecoding[] = [
  'AR',
  'AR?',
  'Diffusion',
  'Diffusion?',
  'Hybrid',
  'Hybrid?',
];

export const ARCHITECTURE_ATTENTION_OPTIONS: ArchitectureAttention[] = [
  'Full',
  'Full?',
  'MLA',
  'MLA?',
  'Sparse',
  'Sparse?',
  'Linear/Hybrid',
  'Linear/Hybrid?',
];

export const MODEL_ARCHITECTURE_OPTIONS: ModelArchitecture[] = [
  'Dense',
  'Dense?',
  'MoE',
  'MoE?',
];

export type ArchitectureAuditSource =
  | 'hf_config'
  | 'name_signal'
  | 'known_family'
  | 'gemini_llm'
  | 'existing_looped'
  | 'estimated'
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
  currentValue?: string; // Routing / legacy Architecture cell
  currentDepth?: string;
  currentDecoding?: string;
  currentAttention?: string;
}

export interface ArchitectureAuditItem {
  sheetRowNumber: number;
  displayName: string;
  companyName: string;
  releaseDate?: string;
  openWeights?: boolean;
  currentValue: string;
  proposedValue: '' | ArchitectureRouting;
  currentDepth: string;
  proposedDepth: '' | ArchitectureDepth;
  currentDecoding: string;
  proposedDecoding: '' | ArchitectureDecoding;
  currentAttention: string;
  proposedAttention: '' | ArchitectureAttention;
  confidence: 'high' | 'medium' | 'low';
  source: ArchitectureAuditSource;
  depthSource?: ArchitectureAuditSource;
  decodingSource?: ArchitectureAuditSource;
  attentionSource?: ArchitectureAuditSource;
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
  estimatedCount: number;
  loopedCount: number;
  diffusionCount: number;
  unknownCount: number;
  changedOrMissingCount: number;
  sourceBreakdown: Record<ArchitectureAuditSource, number>;
  usedGeminiCount: number;
  cachedGeminiCount?: number;
  failedGeminiCount?: number;
  items: ArchitectureAuditItem[];
}
