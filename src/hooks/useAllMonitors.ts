import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { User } from 'firebase/auth';
import { ModelRecord } from '../types';
import { LoadedDatasets } from '../services/dataService';
import { PricingCheckReport } from '../types/pricingMonitor';
import {
  extractMonitoredModelSnapshots,
  fetchPricingMonitorStatus,
  isGitHubPagesHost,
  isStaticPreviewError,
  triggerPricingCheck,
} from '../services/pricingMonitorService';
import { roundCurrencyString } from '../utils/priceFormat';
import { GdpxCheckReport } from '../types/gdpxMonitor';
import {
  extractGdpxSheetSnapshots,
  GDPX_COL_INDEX,
  gdpxMonitorApi,
} from '../services/gdpxMonitorService';
import { IntegrityCheckReport, ManualRowMapping } from '../types/integrityMonitor';
import {
  extractIntegritySheetSnapshots,
  INTEGRITY_COL_INDEX,
  integrityMonitorApi,
} from '../services/integrityMonitorService';
import { ValsCheckReport } from '../types/valsMonitor';
import {
  extractValsSheetSnapshots,
  VALS_COL_INDEX,
  valsMonitorApi,
} from '../services/valsMonitorService';
import { SimpleBenchCheckReport } from '../types/simpleBenchMonitor';
import {
  DEFAULT_SIMPLEBENCH_COL_INDEX,
  extractSimpleBenchSheetSnapshots,
  simpleBenchMonitorApi,
} from '../services/simpleBenchMonitorService';
import { AA_METRIC_KEYS, AaCheckReport } from '../types/aaMonitor';
import { aaMonitorApi, extractAaSheetSnapshots } from '../services/aaMonitorService';
import { FreeApiCheckReport } from '../types/freeApiMonitor';
import {
  extractFreeApiSheetSnapshots,
  freeApiMonitorApi,
} from '../services/freeApiMonitorService';
import { useBenchmarkMonitor } from './useBenchmarkMonitor';
import { computeSheetSnapshotsFingerprint } from '../utils/sheetFingerprint';

interface SingleColSnapshotBase {
  id: string;
  sheetRowNumber: number;
  displayName: string;
}

interface SingleColDiffBase {
  matchedModelId: string | null;
  sheetRowNumber: number | null;
  matchedDisplayName: string | null;
}

function doesSingleColReportMatchLive<
  TSnap extends SingleColSnapshotBase,
  TReport extends { diffs: SingleColDiffBase[]; sheetSnapshotsFingerprint?: string }
>(
  report: TReport,
  liveSnapshots: TSnap[],
  getLiveScore: (snap: TSnap) => number | null,
  getLiveBold: (snap: TSnap) => boolean | null,
  getDiffScore: (diff: TReport['diffs'][number]) => number | null,
  getDiffBold: (diff: TReport['diffs'][number]) => boolean | null,
  extraCheck?: (report: TReport) => boolean
): boolean {
  if (liveSnapshots.length === 0 || report.diffs.length === 0) return false;
  if (extraCheck && !extraCheck(report)) return false;
  if (report.sheetSnapshotsFingerprint !== computeSheetSnapshotsFingerprint(liveSnapshots)) {
    return false;
  }
  const liveById = new Map(liveSnapshots.map((m) => [m.id, m]));
  for (const diff of report.diffs) {
    if (!diff.matchedModelId) continue;
    const live = liveById.get(diff.matchedModelId);
    if (
      !live ||
      getLiveScore(live) !== getDiffScore(diff) ||
      getLiveBold(live) !== getDiffBold(diff) ||
      (diff.sheetRowNumber !== null && live.sheetRowNumber !== diff.sheetRowNumber) ||
      (diff.matchedDisplayName && live.displayName !== diff.matchedDisplayName)
    ) {
      return false;
    }
  }
  return true;
}

interface UseAllMonitorsParams {
  loadedData: LoadedDatasets;
  authUser: User | null;
  oauthAccessToken: string | null;
  isSheetsConnected: boolean;
  isModalOpen: boolean;
}

export function useAllMonitors({
  loadedData,
  authUser,
  oauthAccessToken,
  isSheetsConnected,
  isModalOpen,
}: UseAllMonitorsParams) {
  // Pricing monitor state
  const [pricingReport, setPricingReport] = useState<PricingCheckReport | null>(null);
  const [isCheckingPricing, setIsCheckingPricing] = useState<boolean>(false);
  const [pricingCheckError, setPricingCheckError] = useState<string | null>(null);
  const [pricingApiAvailable, setPricingApiAvailable] = useState<boolean>(
    () => !isGitHubPagesHost()
  );
  const [dailyAutoCheckEnabled, setDailyAutoCheckEnabled] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem('science_iq_daily_pricing_auto');
      return saved === null ? true : saved === 'true';
    } catch {
      return true;
    }
  });
  const hasAutoCheckedSessionRef = useRef<boolean>(false);
  const isCheckingPricingRef = useRef(isCheckingPricing);
  isCheckingPricingRef.current = isCheckingPricing;

  const handleToggleDailyAutoCheck = useCallback((enabled: boolean) => {
    setDailyAutoCheckEnabled(enabled);
    try {
      localStorage.setItem('science_iq_daily_pricing_auto', String(enabled));
    } catch {}
  }, []);

  const minHistoryRow = loadedData.historyStartRow ?? 36;

  // --- Pricing Monitor ---
  const doesReportMatchLiveSheet = useCallback(
    (report: PricingCheckReport, allModels: ModelRecord[]): boolean => {
      const liveSnapshots = extractMonitoredModelSnapshots(allModels, minHistoryRow);
      if (liveSnapshots.length === 0 || report.diffs.length === 0) {
        return false;
      }
      const liveById = new Map(liveSnapshots.map((m) => [m.id, m]));
      const futureNames = new Set(
        allModels
          .filter((m) => m.isFuture)
          .map((m) => (m.displayName || '').replace(/^🔮\s*/, '').trim().toLowerCase())
          .filter(Boolean)
      );
      for (const diff of report.diffs) {
        const live = liveById.get(diff.modelId);
        if (!live || live.sheetRowNumber !== diff.sheetRowNumber) return false;
        if (diff.supersededBy) {
          const cleanSup = diff.supersededBy.replace(/^🔮\s*/, '').trim().toLowerCase();
          if (diff.supersededBy.includes('🔮') || futureNames.has(cleanSup)) {
            return false;
          }
        }
        if (roundCurrencyString(live.priceDeMonthly || '') !== roundCurrencyString(diff.currentDe || '')) {
          return false;
        }
        if (roundCurrencyString(live.priceUsMonthly || '') !== roundCurrencyString(diff.currentUs || '')) {
          return false;
        }
      }
      return true;
    },
    [minHistoryRow]
  );

  const handleRunPricingCheck = useCallback(
    async (trigger: 'manual' | 'daily_auto' = 'manual') => {
      if (!oauthAccessToken || loadedData.dataSource !== 'sheets_api') {
        return;
      }
      setIsCheckingPricing(true);
      setPricingCheckError(null);
      try {
        const snapshots = extractMonitoredModelSnapshots(loadedData.allModels, minHistoryRow);
        const report = await triggerPricingCheck(snapshots, trigger);
        setPricingApiAvailable(true);
        setPricingReport(report);
      } catch (err) {
        if (isStaticPreviewError(err)) {
          setPricingApiAvailable(false);
          setPricingCheckError(null);
        } else {
          const msg = err instanceof Error ? err.message : 'Pricing check failed.';
          setPricingCheckError(msg);
        }
      } finally {
        setIsCheckingPricing(false);
      }
    },
    [oauthAccessToken, loadedData.dataSource, loadedData.allModels, minHistoryRow]
  );

  const isPricingDiffValidForSheet = useMemo(() => {
    if (!isSheetsConnected || !pricingReport) return false;
    return doesReportMatchLiveSheet(pricingReport, loadedData.allModels);
  }, [isSheetsConnected, pricingReport, loadedData.allModels, doesReportMatchLiveSheet]);

  const checkPricingMonitorStatus = useCallback(async () => {
    if (isGitHubPagesHost()) {
      setPricingApiAvailable(false);
      return null;
    }
    try {
      const status = await fetchPricingMonitorStatus();
      setPricingApiAvailable(true);
      if (status.report) {
        setPricingReport(status.report);
      }
      if (isSheetsConnected && status.lastError) {
        setPricingCheckError(status.lastError);
      }
      return status;
    } catch (err) {
      if (isStaticPreviewError(err)) {
        setPricingApiAvailable(false);
      }
      return null;
    }
  }, [isSheetsConnected]);

  const hasLoadedModels = loadedData.allModels.length > 0;
  const loadedModelsRef = useRef(loadedData.allModels);
  loadedModelsRef.current = loadedData.allModels;
  const checkPricingMonitorStatusRef = useRef(checkPricingMonitorStatus);
  checkPricingMonitorStatusRef.current = checkPricingMonitorStatus;
  const handleRunPricingCheckRef = useRef(handleRunPricingCheck);
  handleRunPricingCheckRef.current = handleRunPricingCheck;
  const doesPricingReportMatchRef = useRef(doesReportMatchLiveSheet);
  doesPricingReportMatchRef.current = doesReportMatchLiveSheet;
  const lastPricingStatusFetchRef = useRef<{ authUid: string | null; at: number } | null>(null);

  useEffect(() => {
    // Skip background status polling on initial load for anonymous visitors until they open the modal
    if (!authUser?.uid && !isModalOpen) {
      return;
    }

    const now = Date.now();
    const prevFetch = lastPricingStatusFetchRef.current;
    const isFreshForSession =
      prevFetch !== null &&
      prevFetch.authUid === (authUser?.uid ?? null) &&
      now - prevFetch.at < 60_000;
    if (isFreshForSession && !isModalOpen && (!dailyAutoCheckEnabled || hasAutoCheckedSessionRef.current)) {
      return;
    }
    if (isFreshForSession && isModalOpen && hasAutoCheckedSessionRef.current) {
      return;
    }

    let cancelled = false;
    (async () => {
      lastPricingStatusFetchRef.current = { authUid: authUser?.uid ?? null, at: Date.now() };
      const status = await checkPricingMonitorStatusRef.current();
      if (
        cancelled ||
        !status ||
        !authUser?.uid ||
        !isSheetsConnected ||
        loadedModelsRef.current.length === 0
      ) {
        return;
      }

      const cachedMatchesLive =
        Boolean(status.report) &&
        doesPricingReportMatchRef.current(status.report as PricingCheckReport, loadedModelsRef.current);
      const needsRun = !cachedMatchesLive || status.isDue;
      const inCooldown =
        Boolean(status.cooldownUntil) &&
        new Date(status.cooldownUntil as string).getTime() > Date.now();

      if (
        isModalOpen &&
        !cachedMatchesLive &&
        !isCheckingPricingRef.current &&
        !hasAutoCheckedSessionRef.current &&
        !inCooldown
      ) {
        hasAutoCheckedSessionRef.current = true;
        await handleRunPricingCheckRef.current('manual');
        return;
      }

      if (
        !hasAutoCheckedSessionRef.current &&
        dailyAutoCheckEnabled &&
        needsRun &&
        status.hasGeminiKey &&
        !status.isRunning &&
        !status.lastError &&
        !inCooldown
      ) {
        hasAutoCheckedSessionRef.current = true;
        await handleRunPricingCheckRef.current('daily_auto');
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    authUser?.uid,
    isSheetsConnected,
    hasLoadedModels,
    dailyAutoCheckEnabled,
    isModalOpen,
  ]);
  const gdpxColIdx =
    loadedData.columnLayout?.colTrickQuestionsRaw ??
    loadedData.columnLayout?.colTrickQuestions ??
    GDPX_COL_INDEX;
  const hasSeparateGdpxRaw =
    loadedData.columnLayout?.colTrickQuestionsRaw !== undefined &&
    loadedData.columnLayout.colTrickQuestionsRaw !== loadedData.columnLayout.colTrickQuestions;
  const valsColIdx =
    loadedData.columnLayout?.colEconLegalRaw ??
    loadedData.columnLayout?.colEconLegal ??
    VALS_COL_INDEX;
  const hasSeparateValsRaw =
    loadedData.columnLayout?.colEconLegalRaw !== undefined &&
    loadedData.columnLayout.colEconLegalRaw !== loadedData.columnLayout.colEconLegal;
  const simpleBenchColIdx =
    loadedData.columnLayout?.colTrickOldRaw ??
    loadedData.columnLayout?.colTrickOld ??
    DEFAULT_SIMPLEBENCH_COL_INDEX;
  const integrityColIdx = loadedData.columnLayout?.colIntegrityRaw ?? INTEGRITY_COL_INDEX;
  const isIntegrityRescaled = false; // Checker always reads/writes raw -300..+100 in the right-side raw column (e.g. AH/AN); Col G converts via Sheet formula

  // --- Artificial Analysis (6-Column) Monitor ---
  const extractAa = useCallback(
    () =>
      extractAaSheetSnapshots(
        loadedData.allModels,
        loadedData.rawRows,
        loadedData.boldMask,
        loadedData.columnLayout,
        minHistoryRow
      ),
    [loadedData.allModels, loadedData.rawRows, loadedData.boldMask, loadedData.columnLayout, minHistoryRow]
  );
  const doesAaMatch = useCallback(
    (report: AaCheckReport) => {
      const liveSnapshots = extractAa();
      if (liveSnapshots.length === 0 || report.diffs.length === 0) {
        return false;
      }
      if (
        (report as { sheetSnapshotsFingerprint?: string }).sheetSnapshotsFingerprint !==
        computeSheetSnapshotsFingerprint(liveSnapshots)
      ) {
        return false;
      }
      const liveById = new Map(liveSnapshots.map((m) => [m.id, m]));
      for (const diff of report.diffs) {
        if (!diff.matchedModelId) continue;
        if (!diff.matchSource) return false;
        const live = liveById.get(diff.matchedModelId);
        if (
          !live ||
          (diff.sheetRowNumber !== null && live.sheetRowNumber !== diff.sheetRowNumber) ||
          (diff.matchedDisplayName && live.displayName !== diff.matchedDisplayName)
        ) {
          return false;
        }
        for (const metric of AA_METRIC_KEYS) {
          const mDiff = diff.metricDiffs.find((m) => m.metric === metric);
          if (!mDiff) return false;
          if (
            live.scores[metric] !== mDiff.currentScore ||
            live.boldMask[metric] !== mDiff.currentIsBold
          ) {
            return false;
          }
        }
      }
      const diffReleaseSlugs = new Set(report.diffs.map((d) => d.releaseSlug));
      const diffAaIds = new Set(report.diffs.map((d) => d.aaId));
      for (const m of report.models || []) {
        if (m.deprecated || !m.releaseSlug) continue;
        const hasAnyMetric = AA_METRIC_KEYS.some((k) => m.scores[k] !== null);
        if (hasAnyMetric && !diffReleaseSlugs.has(m.releaseSlug) && !diffAaIds.has(m.id)) {
          return false;
        }
      }
      return true;
    },
    [extractAa]
  );

  const aa = useBenchmarkMonitor({
    label: 'Artificial Analysis',
    api: aaMonitorApi,
    extractSnapshots: extractAa,
    doesReportMatchLiveSheet: doesAaMatch,
    authUser,
    isSheetsConnected,
    hasLoadedModels,
    isModalOpen,
    dailyAutoCheckEnabled,
  });

  // --- GDPx Monitor ---
  const extractGdpx = useCallback(
    () =>
      extractGdpxSheetSnapshots(
        loadedData.allModels,
        loadedData.rawRows,
        loadedData.boldMask,
        gdpxColIdx,
        minHistoryRow,
        hasSeparateGdpxRaw
      ),
    [loadedData.allModels, loadedData.rawRows, loadedData.boldMask, gdpxColIdx, minHistoryRow, hasSeparateGdpxRaw]
  );
  const doesGdpxMatch = useCallback(
    (report: GdpxCheckReport) =>
      doesSingleColReportMatchLive(
        report,
        extractGdpx(),
        (s) => s.colJ,
        (s) => s.colJIsBold,
        (d) => d.currentColJ,
        (d) => d.currentColJIsBold,
        (r) => typeof r.overwriteEstimateCount === 'number'
      ),
    [extractGdpx]
  );

  const gdpx = useBenchmarkMonitor({
    label: 'GDPx',
    api: gdpxMonitorApi,
    extractSnapshots: extractGdpx,
    doesReportMatchLiveSheet: doesGdpxMatch,
    authUser,
    isSheetsConnected,
    hasLoadedModels,
    isModalOpen,
    dailyAutoCheckEnabled,
  });

  // --- Integrity-Bench Monitor ---
  const extractIntegrity = useCallback(
    () =>
      extractIntegritySheetSnapshots(
        loadedData.allModels,
        loadedData.rawRows,
        loadedData.boldMask,
        integrityColIdx,
        minHistoryRow,
        isIntegrityRescaled
      ),
    [
      loadedData.allModels,
      loadedData.rawRows,
      loadedData.boldMask,
      integrityColIdx,
      minHistoryRow,
      isIntegrityRescaled,
    ]
  );
  const doesIntegrityMatch = useCallback(
    (report: IntegrityCheckReport) =>
      doesSingleColReportMatchLive(
        report,
        extractIntegrity(),
        (s) => s.colAN,
        (s) => s.colANIsBold,
        (d) => d.currentColAN,
        (d) => d.currentColANIsBold,
        (r) =>
          typeof r.overwriteEstimateCount === 'number' &&
          Boolean(r.diffs[0]?.isRescaled) === isIntegrityRescaled
      ),
    [extractIntegrity, isIntegrityRescaled]
  );

  const integrity = useBenchmarkMonitor({
    label: 'Integrity-Bench',
    api: integrityMonitorApi,
    extractSnapshots: extractIntegrity,
    doesReportMatchLiveSheet: doesIntegrityMatch,
    authUser,
    isSheetsConnected,
    hasLoadedModels,
    isModalOpen,
    dailyAutoCheckEnabled,
  });

  // --- Vals Index v2.2 Monitor ---
  const extractVals = useCallback(
    () =>
      extractValsSheetSnapshots(
        loadedData.allModels,
        loadedData.rawRows,
        loadedData.boldMask,
        valsColIdx,
        minHistoryRow,
        hasSeparateValsRaw
      ),
    [loadedData.allModels, loadedData.rawRows, loadedData.boldMask, valsColIdx, minHistoryRow, hasSeparateValsRaw]
  );
  const doesValsMatch = useCallback(
    (report: ValsCheckReport) =>
      doesSingleColReportMatchLive(
        report,
        extractVals(),
        (s) => s.colK,
        (s) => s.colKIsBold,
        (d) => d.currentColK,
        (d) => d.currentColKIsBold
      ),
    [extractVals]
  );

  const vals = useBenchmarkMonitor({
    label: 'Vals Index',
    api: valsMonitorApi,
    extractSnapshots: extractVals,
    doesReportMatchLiveSheet: doesValsMatch,
    authUser,
    isSheetsConnected,
    hasLoadedModels,
    isModalOpen,
    dailyAutoCheckEnabled,
  });

  // --- SimpleBench Monitor ---
  const extractSimpleBench = useCallback(
    () =>
      extractSimpleBenchSheetSnapshots(
        loadedData.allModels,
        loadedData.rawRows,
        loadedData.boldMask,
        simpleBenchColIdx,
        minHistoryRow
      ),
    [loadedData.allModels, loadedData.rawRows, loadedData.boldMask, simpleBenchColIdx, minHistoryRow]
  );
  const doesSimpleBenchMatch = useCallback(
    (report: SimpleBenchCheckReport) =>
      doesSingleColReportMatchLive(
        report,
        extractSimpleBench(),
        (s) => s.colY,
        (s) => s.colYIsBold,
        (d) => d.currentColY,
        (d) => d.currentColYIsBold
      ),
    [extractSimpleBench]
  );

  const simpleBench = useBenchmarkMonitor({
    label: 'SimpleBench',
    api: simpleBenchMonitorApi,
    extractSnapshots: extractSimpleBench,
    doesReportMatchLiveSheet: doesSimpleBenchMatch,
    authUser,
    isSheetsConnected,
    hasLoadedModels,
    isModalOpen,
    dailyAutoCheckEnabled,
  });

  // --- Free-API Endpoints Monitor (NVIDIA NIM Primary + OpenRouter Secondary) ---
  const extractFreeApi = useCallback(
    () =>
      extractFreeApiSheetSnapshots(
        loadedData.allModels,
        loadedData.rawRows,
        loadedData.columnLayout,
        minHistoryRow
      ),
    [loadedData.allModels, loadedData.rawRows, loadedData.columnLayout, minHistoryRow]
  );
  const doesFreeApiMatch = useCallback(
    (report: FreeApiCheckReport) => {
      const liveSnapshots = extractFreeApi();
      if (liveSnapshots.length === 0 || report.diffs.length === 0) return false;
      if (report.sheetSnapshotsFingerprint !== computeSheetSnapshotsFingerprint(liveSnapshots)) {
        return false;
      }
      const liveById = new Map(liveSnapshots.map((m) => [m.id, m]));
      for (const diff of report.diffs) {
        if (!diff.matchedModelId) continue;
        const live = liveById.get(diff.matchedModelId);
        if (
          !live ||
          (diff.sheetRowNumber !== null && live.sheetRowNumber !== diff.sheetRowNumber) ||
          (diff.matchedDisplayName && live.displayName !== diff.matchedDisplayName) ||
          (live.storyline ?? '') !== (diff.currentStoryline ?? '') ||
          live.apiLink !== diff.currentApiLink ||
          live.apiModelId !== diff.currentApiModelId ||
          live.apiModelSource !== diff.currentApiSource ||
          live.apiEndpointUrl !== diff.currentApiEndpointUrl
        ) {
          return false;
        }
      }
      return true;
    },
    [extractFreeApi]
  );

  const freeApi = useBenchmarkMonitor({
    label: 'Free API',
    api: freeApiMonitorApi,
    extractSnapshots: extractFreeApi,
    doesReportMatchLiveSheet: doesFreeApiMatch,
    authUser,
    isSheetsConnected,
    hasLoadedModels,
    isModalOpen,
    dailyAutoCheckEnabled,
    useFirestore: true,
    localMonitorKey: 'freeapi',
  });

  const resetMonitorAuthState = useCallback(() => {
    setPricingReport(null);
    setPricingCheckError(null);
    hasAutoCheckedSessionRef.current = false;
    aa.resetAuthState();
    gdpx.resetAuthState();
    integrity.resetAuthState();
    vals.resetAuthState();
    simpleBench.resetAuthState();
    freeApi.resetAuthState();
  }, [aa, gdpx, integrity, vals, simpleBench, freeApi]);

  const handleSaveManualMappings = useCallback(
    async (mappings: {
      aa?: Record<string, ManualRowMapping>;
      gdpx?: Record<string, ManualRowMapping>;
      integrity?: Record<string, ManualRowMapping>;
      vals?: Record<string, ManualRowMapping>;
      simpleBench?: Record<string, ManualRowMapping>;
      freeApi?: Record<string, ManualRowMapping>;
    }) => {
      const tasks: Promise<unknown>[] = [];
      if (mappings.aa && Object.keys(mappings.aa).length > 0) {
        tasks.push(aa.saveManualMappings(mappings.aa));
      }
      if (mappings.gdpx && Object.keys(mappings.gdpx).length > 0) {
        tasks.push(gdpx.saveManualMappings(mappings.gdpx));
      }
      if (mappings.integrity && Object.keys(mappings.integrity).length > 0) {
        tasks.push(integrity.saveManualMappings(mappings.integrity));
      }
      if (mappings.vals && Object.keys(mappings.vals).length > 0) {
        tasks.push(vals.saveManualMappings(mappings.vals));
      }
      if (mappings.simpleBench && Object.keys(mappings.simpleBench).length > 0) {
        tasks.push(simpleBench.saveManualMappings(mappings.simpleBench));
      }
      if (mappings.freeApi && Object.keys(mappings.freeApi).length > 0) {
        tasks.push(freeApi.saveManualMappings(mappings.freeApi));
      }
      await Promise.allSettled(tasks);
    },
    [aa, gdpx, integrity, vals, simpleBench, freeApi]
  );

  const priceAlertCount =
    isPricingDiffValidForSheet && pricingReport
      ? pricingReport.changedCount + pricingReport.missingCount
      : 0;
  const aaAlertCount =
    aa.isDiffValidForSheet && aa.report ? aa.report.actionableCount : 0;
  const gdpxAlertCount =
    gdpx.isDiffValidForSheet && gdpx.report ? gdpx.report.actionableCount : 0;
  const valsAlertCount =
    vals.isDiffValidForSheet && vals.report ? vals.report.actionableCount : 0;
  const simpleBenchAlertCount =
    simpleBench.isDiffValidForSheet && simpleBench.report ? simpleBench.report.actionableCount : 0;
  const integrityAlertCount =
    integrity.isDiffValidForSheet && integrity.report ? integrity.report.actionableCount : 0;
  const freeApiAlertCount =
    freeApi.isDiffValidForSheet && freeApi.report ? freeApi.report.actionableCount : 0;

  const totalAlerts =
    priceAlertCount +
    aaAlertCount +
    gdpxAlertCount +
    valsAlertCount +
    simpleBenchAlertCount +
    integrityAlertCount +
    freeApiAlertCount;

  const isAnyMonitorChecking =
    isCheckingPricing ||
    aa.isChecking ||
    gdpx.isChecking ||
    vals.isChecking ||
    simpleBench.isChecking ||
    integrity.isChecking ||
    freeApi.isChecking;

  const allSyncedOk = Boolean(
    isPricingDiffValidForSheet &&
      pricingReport &&
      aa.isDiffValidForSheet &&
      aa.report &&
      gdpx.isDiffValidForSheet &&
      gdpx.report &&
      vals.isDiffValidForSheet &&
      vals.report &&
      simpleBench.isDiffValidForSheet &&
      simpleBench.report &&
      integrity.isDiffValidForSheet &&
      integrity.report &&
      freeApi.isDiffValidForSheet &&
      freeApi.report &&
      totalAlerts === 0
  );

  const apiAvailable =
    pricingApiAvailable ||
    aa.apiAvailable ||
    gdpx.apiAvailable ||
    vals.apiAvailable ||
    simpleBench.apiAvailable ||
    integrity.apiAvailable ||
    freeApi.apiAvailable;

  const handlePersistAaMapping = useCallback(
    (id: string, mapping: ManualRowMapping) => aa.saveManualMappings({ [id]: mapping }),
    [aa]
  );
  const handlePersistGdpxMapping = useCallback(
    (id: string, mapping: ManualRowMapping) => gdpx.saveManualMappings({ [id]: mapping }),
    [gdpx]
  );
  const handlePersistValsMapping = useCallback(
    (id: string, mapping: ManualRowMapping) => vals.saveManualMappings({ [id]: mapping }),
    [vals]
  );
  const handlePersistSimpleBenchMapping = useCallback(
    (id: string, mapping: ManualRowMapping) => simpleBench.saveManualMappings({ [id]: mapping }),
    [simpleBench]
  );
  const handlePersistIntegrityMapping = useCallback(
    (id: string, mapping: ManualRowMapping) => integrity.saveManualMappings({ [id]: mapping }),
    [integrity]
  );
  const handlePersistFreeApiMapping = useCallback(
    (id: string, mapping: ManualRowMapping) => freeApi.saveManualMappings({ [id]: mapping }),
    [freeApi]
  );

  return {
    dailyAutoCheckEnabled,
    handleToggleDailyAutoCheck,
    resetMonitorAuthState,
    pricingReport,
    isPricingDiffValidForSheet,
    isCheckingPricing,
    pricingCheckError,
    handleRunPricingCheck,
    aaReport: aa.report,
    isAaDiffValidForSheet: aa.isDiffValidForSheet,
    isCheckingAa: aa.isChecking,
    aaCheckError: aa.checkError,
    handleRunAaCheck: aa.handleRunCheck,
    handleIgnoreAaModel: aa.handleIgnoreModel,
    handleRestoreAaModel: aa.handleRestoreModel,
    handlePersistAaMapping,
    handleRemoveAaMapping: aa.handleRemoveManualMapping,
    gdpxReport: gdpx.report,
    isGdpxDiffValidForSheet: gdpx.isDiffValidForSheet,
    isCheckingGdpx: gdpx.isChecking,
    gdpxCheckError: gdpx.checkError,
    handleRunGdpxCheck: gdpx.handleRunCheck,
    handleIgnoreGdpxModel: gdpx.handleIgnoreModel,
    handleRestoreGdpxModel: gdpx.handleRestoreModel,
    handlePersistGdpxMapping,
    handleRemoveGdpxMapping: gdpx.handleRemoveManualMapping,
    valsReport: vals.report,
    isValsDiffValidForSheet: vals.isDiffValidForSheet,
    isCheckingVals: vals.isChecking,
    valsCheckError: vals.checkError,
    handleRunValsCheck: vals.handleRunCheck,
    handleIgnoreValsModel: vals.handleIgnoreModel,
    handleRestoreValsModel: vals.handleRestoreModel,
    handlePersistValsMapping,
    handleRemoveValsMapping: vals.handleRemoveManualMapping,
    simpleBenchReport: simpleBench.report,
    isSimpleBenchDiffValidForSheet: simpleBench.isDiffValidForSheet,
    isCheckingSimpleBench: simpleBench.isChecking,
    simpleBenchCheckError: simpleBench.checkError,
    handleRunSimpleBenchCheck: simpleBench.handleRunCheck,
    handleIgnoreSimpleBenchModel: simpleBench.handleIgnoreModel,
    handleRestoreSimpleBenchModel: simpleBench.handleRestoreModel,
    handlePersistSimpleBenchMapping,
    handleRemoveSimpleBenchMapping: simpleBench.handleRemoveManualMapping,
    integrityReport: integrity.report,
    isIntegrityDiffValidForSheet: integrity.isDiffValidForSheet,
    isCheckingIntegrity: integrity.isChecking,
    integrityCheckError: integrity.checkError,
    handleRunIntegrityCheck: integrity.handleRunCheck,
    handleIgnoreIntegrityModel: integrity.handleIgnoreModel,
    handleRestoreIntegrityModel: integrity.handleRestoreModel,
    handlePersistIntegrityMapping,
    handleRemoveIntegrityMapping: integrity.handleRemoveManualMapping,
    freeApiReport: freeApi.report,
    isFreeApiDiffValidForSheet: freeApi.isDiffValidForSheet,
    isCheckingFreeApi: freeApi.isChecking,
    freeApiCheckError: freeApi.checkError,
    handleRunFreeApiCheck: freeApi.handleRunCheck,
    handleIgnoreFreeApiModel: freeApi.handleIgnoreModel,
    handleRestoreFreeApiModel: freeApi.handleRestoreModel,
    handlePersistFreeApiMapping,
    handleRemoveFreeApiMapping: freeApi.handleRemoveManualMapping,
    handleSaveManualMappings,
    totalAlerts,
    isAnyMonitorChecking,
    allSyncedOk,
    apiAvailable,
  };
}
