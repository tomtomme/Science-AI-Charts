import type { ManualRowMapping } from './integrityMonitor';

export type AaMetricKey =
  | 'iq'
  | 'nonHallucination'
  | 'accuracy'
  | 'mmmuPro'
  | 'mlcr'
  | 'excelAgent';

export const AA_METRIC_KEYS: AaMetricKey[] = [
  'iq',
  'nonHallucination',
  'accuracy',
  'mmmuPro',
  'mlcr',
  'excelAgent',
];

export interface AaMetricValues {
  iq: number | null;
  nonHallucination: number | null;
  accuracy: number | null;
  mmmuPro: number | null;
  mlcr: number | null;
  excelAgent: number | null;
}

export interface AaMetricBoldMask {
  iq: boolean | null;
  nonHallucination: boolean | null;
  accuracy: boolean | null;
  mmmuPro: boolean | null;
  mlcr: boolean | null;
  excelAgent: boolean | null;
}

export type ReasoningLevel =
  | 'None'
  | 'Minimal'
  | 'Low'
  | 'Medium'
  | 'High'
  | 'Xhigh'
  | 'Max'
  | 'Reasoning';

export const REASONING_LEVEL_OPTIONS: ReasoningLevel[] = [
  'None',
  'Reasoning',
  'Minimal',
  'Low',
  'Medium',
  'High',
  'Xhigh',
  'Max',
];

export interface AaLeaderboardModel {
  id: string;
  name: string;
  shortName: string;
  suffix: string;
  releaseSlug: string;
  releaseName: string;
  creator: string;
  deprecated: boolean;
  isReasoning: boolean;
  reasoningLevel?: ReasoningLevel;
  isOpenWeights: boolean;
  contextWindowTokens: number | null;
  price1mInputTokens: number | null;
  price1mOutputTokens: number | null;
  intelligenceIndexCostPerTask?: number | null;
  intelligenceIndexTimePerTask?: number | null;
  scores: AaMetricValues;
  hasImageInput?: boolean | null;
  rank: number;
  isNewToSource: boolean;
}

export interface AaSheetModelSnapshot {
  id: string;
  name: string;
  displayName: string;
  aaModelName?: string; // Exact Artificial Analysis model name from Column AH/AW (if present)
  companyName: string;
  releaseDate: string;
  sheetRowNumber: number;
  isReasoning?: boolean | null;
  reasoningLevel?: ReasoningLevel | null;
  scores: AaMetricValues;
  boldMask: AaMetricBoldMask;
}

export type AaMetricDiffStatus =
  | 'missing'
  | 'overwrite_estimate'
  | 'changed'
  | 'unchanged'
  | 'unavailable';

export interface AaMetricDiffItem {
  metric: AaMetricKey;
  liveScore: number | null;
  currentScore: number | null;
  currentIsBold: boolean | null;
  imputedScore?: number | null;
  status: AaMetricDiffStatus;
}

export type AaDiffStatus =
  | 'new_unmatched'
  | 'missing'
  | 'overwrite_estimate'
  | 'changed'
  | 'unchanged'
  | 'ignored';

export interface AaDiffItem {
  aaId: string;
  aaName: string;
  releaseSlug: string;
  releaseName: string;
  suffix: string;
  creator: string;
  isReasoning?: boolean;
  reasoningLevel?: ReasoningLevel;
  sheetIsReasoning?: boolean | null;
  sheetReasoningLevel?: ReasoningLevel | null;
  reasoningNeedsUpdate?: boolean;
  isOpenWeights: boolean;
  hasImageInput?: boolean | null;
  rank: number;
  liveScores: AaMetricValues;
  status: AaDiffStatus;
  matchSource?: 'manual' | 'col_ah' | 'auto';
  matchedModelId: string | null;
  matchedDisplayName: string | null;
  sheetRowNumber: number | null;
  metricDiffs: AaMetricDiffItem[];
  actionableMetricCount: number;
  reason: string;
}

export interface AaVersionLabels {
  iq?: string;
  omniscience?: string;
}

export interface AaRemovedMetricItem {
  sheetRowNumber: number;
  modelId: string;
  displayName: string;
  aaId: string;
  aaName: string;
  metric: AaMetricKey;
  currentScore: number;
  reason: string;
}

export interface AaCheckReport {
  checkedAt: string;
  nextCheckDueAt: string;
  sourceUpdatedAt: string | null;
  sourceUrl: string;
  versionLabels?: AaVersionLabels;
  underReviewBenchmarks?: string[];
  totalSourceModels: number;
  totalUniqueReleases: number;
  baselineKnownCount: number;
  newlyDiscoveredSourceIds: string[];
  trigger: 'manual' | 'daily_auto';
  models: AaLeaderboardModel[];
  diffs: AaDiffItem[];
  removedMetrics?: AaRemovedMetricItem[];
  removedCount?: number;
  unmatchedCount: number;
  missingCount: number;
  overwriteEstimateCount: number;
  changedCount: number;
  unchangedCount: number;
  ignoredCount?: number;
  actionableCount: number;
  ignoredIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
  summaryDe: string;
  summaryEn: string;
}

export interface AaMonitorStatusResponse {
  report: AaCheckReport | null;
  isDue: boolean;
  isRunning: boolean;
  checkIntervalHours: number;
  lastError: string | null;
}

export interface ResearchedBenchmarkCell {
  value: number | null;
  isOfficial: boolean;
  source?: string;
}

export interface GraduatingBenchmarkBaseline {
  value: number;
  isImputed: boolean;
  isIntegrityRawScale?: boolean;
}

export interface NewModelRowDraft {
  sourceMonitor: 'aa' | 'gdpx' | 'vals' | 'simpleBench' | 'integrity' | 'freeApi';
  sourceId: string;
  sourceName: string;
  aaModelName?: string;
  canonicalName: string;
  displayNameColB: string;
  companyName: string;
  countryFlag: string;
  releaseDate: string;
  releaseDateSource?: string;
  apiModelId: string;
  apiModelIdSource?: string;
  apiEndpointUrl?: string;
  isPaidOnly: boolean;
  hasFreeApi: boolean;
  isOpenWeights: boolean;
  isReasoning?: boolean | null;
  reasoningLevel?: ReasoningLevel | null;
  storyline: string;
  chatLink: string;
  apiLink: string;
  priceDeMonthly: string;
  priceUsMonthly: string;
  benchmarks: {
    iq: ResearchedBenchmarkCell;
    nonHallucination: ResearchedBenchmarkCell;
    accuracy: ResearchedBenchmarkCell;
    mmmuPro: ResearchedBenchmarkCell;
    mlcr: ResearchedBenchmarkCell;
    excelAgent: ResearchedBenchmarkCell;
    gdpx: ResearchedBenchmarkCell;
    vals: ResearchedBenchmarkCell;
    simpleBench: ResearchedBenchmarkCell;
    integrity: ResearchedBenchmarkCell;
  };
  /** Official historical Vals archive scores (e.g. v2.3, v2.2, v2.1, v2, v1) to write in bold into archive columns on insert. */
  valsArchiveScores?: Record<string, number>;
  researchTier: 'gemini_grounded' | 'gemini_free' | 'deterministic';
  researchNote?: string;
  sources: Array<{ title: string; uri: string }>;
  /** When migrating a 🔮 Future row into a released row via the review dialog, tracks the exact Future row to replace. */
  graduatingFutureRowNumber?: number;
  graduatingFutureDisplayName?: string;
  /** Existing forecast / imputed scores from the Future row being migrated, keyed by benchmark field. */
  graduatingFutureBaselines?: Partial<
    Record<keyof NewModelRowDraft['benchmarks'], GraduatingBenchmarkBaseline>
  >;
}

export interface ModelResearchRequest {
  sourceMonitor: 'aa' | 'gdpx' | 'vals' | 'simpleBench' | 'integrity' | 'freeApi';
  sourceId: string;
  modelName: string;
  creatorHint?: string;
  releaseDateHint?: string;
  isOpenWeightsHint?: boolean;
  knownScores?: Partial<Record<keyof NewModelRowDraft['benchmarks'], number | null>>;
  /** Optional historical Vals archive scores (e.g. v2.3..v1) when creating a row from an archive-only Vals model. */
  valsArchiveScores?: Record<string, number>;
  existingCompanies?: Array<{ name: string; flag: string; domain?: string }>;
}

export interface ReasoningResolveRowInput {
  sheetRowNumber: number;
  displayName: string;
  name?: string;
  aaModelName?: string;
  companyName?: string;
  releaseDate?: string;
  currentReasoningCell?: string;
}

export type ReasoningResolveSource =
  | 'aa_leaderboard'
  | 'sheet_aa_tag'
  | 'aa_page'
  | 'gdpx'
  | 'models_dev'
  | 'openrouter'
  | 'litellm'
  | 'pre_o1_era'
  | 'sheet_fallback';

export interface ReasoningResolveHit {
  sheetRowNumber: number;
  displayName: string;
  isReasoning: boolean;
  reasoningLevel: ReasoningLevel;
  source: ReasoningResolveSource;
  sourceLabelDe: string;
  sourceLabelEn: string;
  evidence: string;
  currentAaModelName?: string;
  suggestedAaModelName?: string;
  aaNameNeedsUpdate?: boolean;
  aaNameMatchType?: 'exact' | 'normalized' | 'fuzzy';
  aaNameSimilarity?: number;
  aaDuplicateCount?: number;
  aaContextHint?: string;
  aaContextUrl?: string;
}

export interface ReasoningResolveResponse {
  resolved: ReasoningResolveHit[];
  unresolved: Array<{ sheetRowNumber: number; displayName: string }>;
  sourceCounts: Record<string, number>;
}

