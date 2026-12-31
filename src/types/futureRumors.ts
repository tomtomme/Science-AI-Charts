export type RumorSourceCategory =
  | 'leaks'
  | 'community'
  | 'code_commits'
  | 'arena'
  | 'journalism'
  | 'research'
  | 'video';

export interface RumorSourceDescriptor {
  id: string;
  name: string;
  category: RumorSourceCategory;
  url: string;
  descriptionDe: string;
  descriptionEn: string;
  liveFetched?: boolean;
  signalCount?: number;
}

export type FutureRumorConfidence = 'high' | 'medium' | 'speculative';

export interface FutureEstimatedScores {
  iq: number | null;
  nonHallucination: number | null;
  scienceKnowledge: number | null;
  integrity: number | null;
  diagnostics: number | null;
  excelAnalyst: number | null;
  gdpx: number | null;
  vals: number | null;
  trickQuestions?: number | null;
  plotReading?: number | null;
}

export interface FutureRumorModel {
  id: string;
  modelName: string;
  companyName: string;
  flag: string;
  expectedWindow: string;
  estimatedReleaseDate: string; // YYYY-MM-DD estimated future release date
  confidence: FutureRumorConfidence;
  storyline: string;
  sourceUrl: string;
  sourceName: string;
  signals: string[];
  estimatedScores: FutureEstimatedScores;
  /** Which score keys are written as Raw anchors (others stay blank in Raw so Sheet MAP imputation computes them). */
  rawAnchorKeys?: Array<keyof FutureEstimatedScores>;
  estimatedNewScore: number | null;
  forecastBasis?: string;
  dePrice?: string;
  usPrice?: string;
  aaModelName?: string;
  apiModelName?: string;
  apiProviderSource?: string;
  apiEndpointUrl?: string;
  /** True when a stealth / codename model is already publicly usable right now (e.g. OpenRouter / LMArena / Playground). */
  isLiveStealth?: boolean;
  /** Direct Chat / Arena / Playground URL for already-live stealth models (written to Col AF). */
  chatUrl?: string;
  /** Direct API / Key / OpenRouter console URL for already-live stealth models (written to Col AG). */
  apiUrl?: string;
}

export type FutureRumorDiffField =
  | 'modelName'
  | 'companyName'
  | 'estimatedReleaseDate'
  | 'storyline'
  | 'dePrice'
  | 'usPrice'
  | 'chatUrl'
  | 'apiUrl';

export interface ExistingFutureRumorSnapshot {
  sheetRowNumber: number;
  modelName: string;
  companyName: string;
  estimatedReleaseDate: string;
  storyline: string;
  dePrice?: string;
  usPrice?: string;
  aaModelName?: string;
  apiModelName?: string;
  chatUrl?: string;
  apiUrl?: string;
  scoreNew?: number | null;
}

export interface FutureRumorDiffUpdate {
  id: string;
  sheetRowNumber: number;
  existingModelName: string;
  existingCompanyName: string;
  existingReleaseDate: string;
  existingStoryline: string;
  existingDePrice?: string;
  existingUsPrice?: string;
  existingChatUrl?: string;
  existingApiUrl?: string;
  proposedModelName: string;
  proposedCompanyName: string;
  proposedReleaseDate: string;
  proposedStoryline: string;
  proposedDePrice?: string;
  proposedUsPrice?: string;
  proposedChatUrl?: string;
  proposedApiUrl?: string;
  changeSummary: string;
  changedFields: FutureRumorDiffField[];
  sourceName: string;
  sourceUrl: string;
  confidence: FutureRumorConfidence;
}

export interface FutureRumorsGroundingSource {
  title: string;
  url: string;
}

export interface FutureRumorsReport {
  generatedAt: string;
  modelUsed: string;
  sources: RumorSourceDescriptor[];
  models: FutureRumorModel[];
  updates: FutureRumorDiffUpdate[];
  groundingSources: FutureRumorsGroundingSource[];
  warnings?: string[];
}

export interface LabTrajectoryBaseline {
  modelName: string;
  companyName: string;
  releaseDate: string;
  scoreNew: number | null;
  scores: FutureEstimatedScores;
  dePrice?: string;
  usPrice?: string;
  apiProviderSource?: string;
  apiEndpointUrl?: string;
}

export interface FutureRumorsResearchRequest {
  existingModelNames: string[];
  existingFutureModels?: ExistingFutureRumorSnapshot[];
  existingExpectationsNote?: string;
  labTrajectories?: LabTrajectoryBaseline[];
  targetCount?: number;
}

export type FutureRumorsJobStatus = 'running' | 'completed' | 'failed';

export type FutureRumorsJobPhase = 'feeds' | 'pass1_primary' | 'pass2_community' | 'done';

export interface FutureRumorsJobSnapshot {
  jobId: string;
  status: FutureRumorsJobStatus;
  phase: FutureRumorsJobPhase;
  progressMessage: string;
  startedAt: string;
  updatedAt: string;
  report?: FutureRumorsReport;
  error?: string;
}

