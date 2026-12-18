import type { ManualRowMapping } from './integrityMonitor';

export type ValsDiffStatus =
  | 'new_unmatched'
  | 'missing'
  | 'overwrite_estimate'
  | 'changed'
  | 'unchanged'
  | 'ignored';

export interface ValsLeaderboardModel {
  id: string;
  name: string;
  company: string;
  rank: number;
  score: number; // Exact reported accuracy percentage (e.g. 71.31)
  scoreDecimals?: number; // Number of decimal places reported on vals.ai (e.g. 2)
  roundedScore: number; // Exact score (kept for backward compatibility)
  cost: number | null;
  isNewToSource: boolean;
  /** Set when this model is no longer on live Vals (e.g. v2.3) and was discovered in a historical archive (v2.2..v1). */
  archiveOnlyVersion?: ValsArchiveVersionKey | null;
  /** Official historical scores across Vals archive versions (v2.2, v2.1, v2, v1). */
  archiveScores?: Partial<Record<ValsArchiveVersionKey, number>>;
}

export interface ValsSheetModelSnapshot {
  id: string;
  name: string;
  displayName: string;
  companyName: string;
  releaseDate: string;
  sheetRowNumber: number;
  colK: number | null;
  colKIsBold: boolean | null;
}

export interface ValsDiffItem {
  valsId: string;
  valsName: string;
  company: string;
  rank: number;
  liveScore: number; // Exact Vals accuracy (e.g. 71.31)
  scoreDecimals?: number; // Number of decimal places reported on vals.ai
  writeScore: number; // Exact score written to Column K (e.g. 71.31)
  status: ValsDiffStatus;
  matchedModelId: string | null;
  matchedDisplayName: string | null;
  sheetRowNumber: number | null;
  currentColK: number | null;
  currentColKIsBold: boolean | null;
  reason: string;
  /** Set when this diff comes from a historical Vals archive (v2.2..v1) rather than the live leaderboard. */
  archiveOnlyVersion?: ValsArchiveVersionKey | null;
  /** Official historical scores across Vals archive versions (v2.2, v2.1, v2, v1). */
  archiveScores?: Partial<Record<ValsArchiveVersionKey, number>>;
}

export interface ValsRemovedRowItem {
  sheetRowNumber: number;
  modelId: string;
  displayName: string;
  currentScore: number;
  currentIsBold: boolean | null;
  reason: string;
}

export interface ValsCheckReport {
  checkedAt: string;
  nextCheckDueAt: string;
  sourceUpdatedAt: string | null;
  versionLabel: string;
  sourceUrl: string;
  totalSourceModels: number;
  baselineKnownCount: number;
  newlyDiscoveredSourceIds: string[];
  trigger: 'manual' | 'daily_auto';
  models: ValsLeaderboardModel[];
  diffs: ValsDiffItem[];
  removedRows?: ValsRemovedRowItem[];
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

export interface ValsMonitorStatusResponse {
  report: ValsCheckReport | null;
  isDue: boolean;
  isRunning: boolean;
  checkIntervalHours: number;
  lastError: string | null;
}

export type ValsArchiveVersionKey = 'v2.2' | 'v2.1' | 'v2' | 'v1';

export interface ValsArchiveMatchedRow {
  sheetRowNumber: number;
  modelId: string;
  displayName: string;
  valsId: string;
  valsName: string;
  company: string;
  score: number;
}

export interface ValsArchiveUnmatchedModel {
  valsId: string;
  valsName: string;
  company: string;
  score: number;
}

export interface ValsArchiveVersionPlan {
  version: ValsArchiveVersionKey;
  sourceUrl: string;
  updatedAt: string | null;
  totalSourceModels: number;
  matchedRows: ValsArchiveMatchedRow[];
  unmatchedModels: ValsArchiveUnmatchedModel[];
}

export interface ValsArchiveBackfillResponse {
  fetchedAt: string;
  versions: ValsArchiveVersionPlan[];
}

