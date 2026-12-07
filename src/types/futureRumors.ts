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
  estimatedNewScore: number | null;
  forecastBasis?: string;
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
  groundingSources: FutureRumorsGroundingSource[];
  warnings?: string[];
}

export interface LabTrajectoryBaseline {
  modelName: string;
  companyName: string;
  releaseDate: string;
  scoreNew: number | null;
  scores: FutureEstimatedScores;
}

export interface FutureRumorsResearchRequest {
  existingModelNames: string[];
  existingExpectationsNote?: string;
  labTrajectories?: LabTrajectoryBaseline[];
  targetCount?: number;
}
