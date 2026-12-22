export type MonitoredLab =
  | 'OpenAI'
  | 'Anthropic'
  | 'Google'
  | 'Meta'
  | 'SpaceXSI'
  | 'Alibaba'
  | 'Moonshot'
  | 'Z.ai'
  | 'Mistral'
  | 'MiniMax'
  | 'Microsoft'
  | 'Proton'
  | 'Perplexity'
  | 'Poe'
  | 'Kagi';

export type PriceDiffStatus = 'changed' | 'missing' | 'unchanged' | 'uncertain';

export interface LabPlanInfo {
  lab: MonitoredLab;
  planName: string;
  tierKey: 'standard' | 'pro' | 'ultra' | 'free';
  usMonthly: string;
  deMonthly: string;
  billingNotes: string;
  sourceUrl?: string;
  includesApiKey?: boolean;
  apiAccessKind?: 'credits' | 'key' | 'coding-key';
  apiKeyNoteDe?: string;
  apiKeyNoteEn?: string;
}

export interface ModelPricingSnapshot {
  id: string;
  displayName: string;
  companyName: string;
  sheetRowNumber: number;
  releaseDate?: string;
  isFuture?: boolean;
  isAvailable: boolean;
  isPaid: boolean;
  priceDeMonthly?: string;
  priceUsMonthly?: string;
}

export interface PricingDiffItem {
  modelId: string;
  displayName: string;
  lab: MonitoredLab;
  sheetRowNumber: number;
  isAvailable: boolean;
  matchedPlanName: string;
  currentDe: string;
  liveDe: string;
  deStatus: PriceDiffStatus;
  currentUs: string;
  liveUs: string;
  usStatus: PriceDiffStatus;
  reason: string;
  sourceUrl?: string;
  supersededBy?: string;
  replacesModel?: string;
  tierResearchMode?: 'deterministic' | 'auto_researched' | 'uncertain';
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export type ApiTokenLabGroup = 'core6' | 'extended';
export type ApiTokenTier = 'flagship' | 'balanced' | 'fast';

export interface ApiTokenPriceItem {
  id: string;
  openRouterId: string;
  lab: string;
  labDisplay: string;
  group: ApiTokenLabGroup;
  modelName: string;
  tier: ApiTokenTier;
  inputPer1M: number;
  outputPer1M: number;
  blendedPer1M: number;
  /** Empirical USD cost to run an Artificial Analysis Intelligence Index v5 task (includes actual reasoning tokens). */
  costPerTaskUsd?: number | null;
  /** Optional [min, max] empirical Cost per Task across effort tiers (e.g. Low..Max). */
  costPerTaskRangeUsd?: [number, number] | null;
  /** Effort tier label of the matched AA variant (e.g. "Max", "Xhigh", "High"). */
  costPerTaskEffort?: string;
  /** Matched Artificial Analysis Intelligence Index v5 score (0-100). */
  aaIntelligenceIndex?: number | null;
  /** Empirical wall-clock seconds per AA Intelligence Index task. */
  timePerTaskSec?: number | null;
  contextLength: number | null;
  consoleUrl: string;
  releasedAt?: string;
}

export interface PricingCheckReport {
  checkedAt: string;
  nextCheckDueAt: string;
  trigger: 'manual' | 'daily_auto';
  labs: LabPlanInfo[];
  apiTokenPrices?: ApiTokenPriceItem[];
  apiTokenPricesCheckedAt?: string;
  diffs: PricingDiffItem[];
  changedCount: number;
  missingCount: number;
  uncertainCount?: number;
  unchangedCount: number;
  summaryDe: string;
  summaryEn: string;
  sources: GroundingSource[];
}

export interface PricingMonitorStatusResponse {
  report: PricingCheckReport | null;
  isDue: boolean;
  isRunning: boolean;
  checkIntervalHours: number;
  hasGeminiKey: boolean;
  lastError: string | null;
  cooldownUntil?: string | null;
}
