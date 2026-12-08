export type MonitoredLab = 'OpenAI' | 'Anthropic' | 'Google' | 'Meta' | 'SpaceXSI' | 'Moonshot';

export type PriceDiffStatus = 'changed' | 'missing' | 'unchanged';

export interface LabPlanInfo {
  lab: MonitoredLab;
  planName: string;
  tierKey: 'standard' | 'pro' | 'ultra' | 'free';
  usMonthly: string;
  deMonthly: string;
  billingNotes: string;
  sourceUrl?: string;
}

export interface ModelPricingSnapshot {
  id: string;
  displayName: string;
  companyName: string;
  sheetRowNumber: number;
  releaseDate?: string;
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
