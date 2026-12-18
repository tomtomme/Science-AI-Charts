import { ManualRowMapping } from './integrityMonitor';

export type FreeApiProvider = 'nvidia_nim' | 'openrouter_free' | 'stealth_free';

export interface FreeApiCatalogEntry {
  /** Stable unique ID, e.g. "nvidia:moonshotai/kimi-k3.1-pro" or "openrouter:baidu/ernie-5.5-flash-preview:free" */
  id: string;
  provider: FreeApiProvider;
  providerLabel: string; // "NVIDIA NIM (Free)" | "OpenRouter (Free)"
  /** Exact API model identifier for Col AO (e.g. "moonshotai/kimi-k3.1-pro" or "baidu/ernie-5.5-flash-preview:free") */
  apiModelId: string;
  /** Human-friendly model name (e.g. "Kimi K3.1 Pro" or "ERNIE-5.5-Flash-Preview") */
  displayName: string;
  publisher: string;
  /** Model playground/catalog page URL for Col Q */
  pageUrl: string;
  /** OpenAI-compatible chat completions endpoint URL for Col AQ */
  endpointUrl: string;
  /** ISO date (YYYY-MM-DD) when added/published, used for recency sorting */
  createdAt: string | null;
  createdTimestamp: number;
  isChatModel: boolean;
  description?: string;
}

export interface FreeApiSheetModelSnapshot {
  id: string;
  name: string;
  displayName: string;
  companyName: string;
  releaseDate: string;
  sheetRowNumber: number;
  /** Col O: Storyline / short commentary */
  storyline?: string;
  /** Col Q: Link to API key / playground */
  apiLink: string;
  /** Col AO: API model name */
  apiModelId: string;
  /** Col AP: Provider / Source */
  apiModelSource: string;
  /** Col AQ: Endpoint URL */
  apiEndpointUrl: string;
}

export type FreeApiDiffStatus =
  | 'new_free_for_model' // Matched Sheet model has no free endpoint yet (or missing API cols)
  | 'upgrade_to_primary' // Matched Sheet model uses secondary OpenRouter Free, now also on primary NVIDIA NIM Free
  | 'deprecated_in_sheet' // Sheet model references a NVIDIA NIM Free or OpenRouter :free endpoint that is no longer free/listed
  | 'new_unmatched' // Live free chat LLM not matched to any Sheet row yet
  | 'unchanged' // Sheet model already points to this live free endpoint
  | 'ignored';

export interface FreeApiDiffItem {
  /** Unique diff key: catalog entry ID, or "deprecated:row:<rowNum>:<apiModelId>" */
  entryId: string;
  provider: FreeApiProvider;
  providerLabel: string;
  apiModelId: string;
  displayName: string;
  publisher: string;
  pageUrl: string;
  endpointUrl: string;
  createdAt: string | null;
  createdTimestamp: number;
  /** True if newly appeared since previous cached snapshot or published within 14 days */
  isNewlyAdded: boolean;
  status: FreeApiDiffStatus;
  matchedModelId: string | null;
  matchedDisplayName: string | null;
  sheetRowNumber: number | null;
  currentStoryline: string;
  currentApiLink: string;
  currentApiModelId: string;
  currentApiSource: string;
  currentApiEndpointUrl: string;
  /** Proposed values to write into Col O / Q / AO / AP / AQ */
  proposedStoryline: string;
  proposedApiLink: string;
  proposedApiModelId: string;
  proposedApiSource: string;
  proposedApiEndpointUrl: string;
  reason: string;
}

export interface RecentlyRemovedFreeEndpoint {
  id: string;
  provider: FreeApiProvider;
  providerLabel: string;
  apiModelId: string;
  displayName: string;
  pageUrl: string;
  removedDetectedAt: string;
  affectedSheetModelName?: string;
  affectedSheetRowNumber?: number;
}

export interface FreeApiCheckReport {
  checkedAt: string;
  nextCheckDueAt: string;
  trigger: 'manual' | 'daily_auto';
  nvidiaFreeTotalCount: number;
  nvidiaChatCount: number;
  openRouterFreeChatCount: number;
  newFreeForModelCount: number;
  upgradeToPrimaryCount: number;
  deprecatedInSheetCount: number;
  newUnmatchedCount: number;
  unchangedCount: number;
  ignoredCount: number;
  actionableCount: number;
  diffs: FreeApiDiffItem[];
  recentlyRemoved: RecentlyRemovedFreeEndpoint[];
  ignoredIds: string[];
  manualMappings: Record<string, ManualRowMapping>;
  sheetSnapshotsFingerprint?: string;
  summaryDe: string;
  summaryEn: string;
}

export interface FreeApiMonitorStatusResponse {
  report: FreeApiCheckReport | null;
  isDue: boolean;
  isRunning: boolean;
  checkIntervalHours: number;
  lastError: string | null;
}
