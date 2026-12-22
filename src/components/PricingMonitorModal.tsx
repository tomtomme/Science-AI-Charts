import React, { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import {
  X,
  RefreshCw,
  Bell,
  CheckCircle2,
  AlertTriangle,
  Save,
  LogOut,
  ChevronDown,
  ChevronRight,
  Wrench,
} from 'lucide-react';
import type { User } from 'firebase/auth';
import { isGoogleAuthReady, preloadGoogleAuth } from '../services/googleAuthService';
import { useModalDialog } from '../hooks/useModalDialog';
import { LabEntry } from '../types';
import { LoadedDatasets } from '../services/dataService';
import {
  applyCellsBoldFormatting,
  batchUpdateSheetCells,
  CellBoldSpec,
  CellUpdateSpec,
  columnIndexToA1,
  deleteWholeRowPreservingLookupTable,
  ensureSheetColumnCount,
  fetchMultiRowFormulas,
  FormulaCopySpec,
  GoogleSheetsApiError,
  insertRowAndWriteSparseCells,
  MAIN_SHEET_GID,
  quoteSheetTitle,
} from '../services/googleSheetsService';
import { getCompanyMeta } from '../data/companies';
import { PricingCheckReport } from '../types/pricingMonitor';
import { isGitHubPagesHost } from '../services/pricingMonitorService';
import { GdpxCheckReport, GdpxDiffItem } from '../types/gdpxMonitor';
import { GDPX_COL_INDEX } from '../services/gdpxMonitorService';
import {
  IntegrityCheckReport,
  IntegrityDiffItem,
  ManualRowMapping,
} from '../types/integrityMonitor';
import { INTEGRITY_COL_INDEX } from '../services/integrityMonitorService';
import { ValsCheckReport, ValsDiffItem } from '../types/valsMonitor';
import { VALS_COL_INDEX } from '../services/valsMonitorService';
import {
  SimpleBenchCheckReport,
  SimpleBenchDiffItem,
} from '../types/simpleBenchMonitor';
import { DEFAULT_SIMPLEBENCH_COL_INDEX } from '../services/simpleBenchMonitorService';
import {
  AA_METRIC_KEYS,
  AaCheckReport,
  AaDiffItem,
  AaMetricDiffItem,
  AaMetricDiffStatus,
  AaMetricKey,
  ModelResearchRequest,
  NewModelRowDraft,
} from '../types/aaMonitor';
import {
  requestNewModelRowDraft,
} from '../services/aaMonitorService';
import { parseMonitorCellNumber } from '../services/monitorApiClient';
import {
  DEFAULT_PRICING_SNAPSHOT_DATE,
  DEFAULT_PRICING_SOURCES,
  mergePricingPlansWithDefaults,
} from '../data/pricingPlansFallback';
import { Language } from '../utils/i18n';
import { syncStorylineFreeJaspTag } from '../utils/storylineUtils';
import {
  findChronologicalReleasedInsertRow,
  SheetRowDateEntry,
} from '../utils/sheetChronology';
import {
  IGNORE_OPTION_VALUE,
  INSERT_NEW_ROW_OPTION_VALUE,
  PendingSheetCellChange,
  computeModelNameSimilarity,
  decimalsToPattern,
  formatCreatorColC,
  formatExactScore,
  formatImputedComparison,
  formatMonitorTimestamp,
  readImputedScoreFromSheetRow,
} from './monitor/monitorTypes';
import { BillingAndHiddenCostsSection } from './monitor/BillingAndHiddenCostsSection';
import { PlansOverviewGrid } from './monitor/PlansOverviewGrid';
import { ApiTokenPricingSection } from './monitor/ApiTokenPricingSection';
import { PricingDiffSection } from './monitor/PricingDiffSection';
import {
  BenchmarkDiffRowViewModel,
  BenchmarkPickerOption,
  ResolvedBenchmarkTarget,
  useBenchmarkSelectionState,
} from './monitor/BenchmarkDiffSection';
import {
  AA_METRIC_LABELS,
  ResolvedAaTarget,
} from './monitor/ArtificialAnalysisDiffSection';
import { UnifiedScoreDiffSection } from './monitor/UnifiedScoreDiffSection';
import { BenchmarkVersionAndRemovedSection } from './monitor/BenchmarkVersionAndRemovedSection';
import { NewModelRowDraftDialog } from './monitor/NewModelRowDraftDialog';
import { SheetWriteConfirmDialog } from './monitor/SheetWriteConfirmDialog';
import { MissingLabsSection } from './monitor/MissingLabsSection';
import { FutureRumorsSection } from './monitor/FutureRumorsSection';
import { ImputationSetupSection } from './monitor/ImputationSetupSection';
import { SheetNotesDiffSection } from './monitor/SheetNotesDiffSection';
import { HistoricalChatLinkAuditSection } from './monitor/HistoricalChatLinkAuditSection';
import { OpenWeightsAuditSection } from './monitor/OpenWeightsAuditSection';
import { ReasoningLevelAuditSection } from './monitor/ReasoningLevelAuditSection';
import { ArchitectureAuditSection } from './monitor/ArchitectureAuditSection';
import { FreeApiCheckReport, FreeApiDiffItem } from '../types/freeApiMonitor';
import { resolveFreeApiSheetColumns } from '../services/freeApiMonitorService';
import {
  FreeApiDiffSection,
  ResolvedFreeApiTarget,
} from './monitor/FreeApiDiffSection';

interface PricingMonitorModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  // Pricing monitor state
  report: PricingCheckReport | null;
  isDiffValid?: boolean;
  isChecking: boolean;
  checkError: string | null;
  onRunCheck: () => Promise<void>;
  // Artificial Analysis 6-column monitor state (Columns D–I)
  aaReport: AaCheckReport | null;
  isAaDiffValid?: boolean;
  isCheckingAa: boolean;
  aaCheckError: string | null;
  onRunAaCheck: () => Promise<void>;
  onIgnoreAaModel?: (aaId: string) => Promise<void>;
  onRestoreAaModel?: (aaId: string) => Promise<void>;
  onPersistAaMapping?: (aaId: string, mapping: ManualRowMapping) => Promise<void>;
  onRemoveAaMapping?: (aaId: string) => Promise<void>;
  // GDPx monitor state (unified)
  gdpxReport: GdpxCheckReport | null;
  isGdpxDiffValid?: boolean;
  isCheckingGdpx: boolean;
  gdpxCheckError: string | null;
  onRunGdpxCheck: () => Promise<void>;
  // Integrity-Bench monitor state (unified)
  integrityReport: IntegrityCheckReport | null;
  isIntegrityDiffValid?: boolean;
  isCheckingIntegrity: boolean;
  integrityCheckError: string | null;
  onRunIntegrityCheck: () => Promise<void>;
  // Vals Index v2.2 monitor state (Column K)
  valsReport: ValsCheckReport | null;
  isValsDiffValid?: boolean;
  isCheckingVals: boolean;
  valsCheckError: string | null;
  onRunValsCheck: () => Promise<void>;
  // SimpleBench monitor state (Column Y)
  simpleBenchReport: SimpleBenchCheckReport | null;
  isSimpleBenchDiffValid?: boolean;
  isCheckingSimpleBench: boolean;
  simpleBenchCheckError: string | null;
  onRunSimpleBenchCheck: () => Promise<void>;
  // Free-API endpoints monitor state (Columns Q, AO–AQ)
  freeApiReport: FreeApiCheckReport | null;
  isFreeApiDiffValid?: boolean;
  isCheckingFreeApi: boolean;
  freeApiCheckError: string | null;
  onRunFreeApiCheck: () => Promise<void>;
  // Persistent ignore & manual row mapping callbacks
  onIgnoreGdpxModel?: (gdpxId: string) => Promise<void>;
  onRestoreGdpxModel?: (gdpxId: string) => Promise<void>;
  onPersistGdpxMapping?: (gdpxId: string, mapping: ManualRowMapping) => Promise<void>;
  onRemoveGdpxMapping?: (gdpxId: string) => Promise<void>;
  onIgnoreValsModel?: (valsId: string) => Promise<void>;
  onRestoreValsModel?: (valsId: string) => Promise<void>;
  onPersistValsMapping?: (valsId: string, mapping: ManualRowMapping) => Promise<void>;
  onRemoveValsMapping?: (valsId: string) => Promise<void>;
  onIgnoreSimpleBenchModel?: (simpleBenchId: string) => Promise<void>;
  onRestoreSimpleBenchModel?: (simpleBenchId: string) => Promise<void>;
  onPersistSimpleBenchMapping?: (simpleBenchId: string, mapping: ManualRowMapping) => Promise<void>;
  onRemoveSimpleBenchMapping?: (simpleBenchId: string) => Promise<void>;
  onIgnoreIntegrityModel?: (integrityId: string) => Promise<void>;
  onRestoreIntegrityModel?: (integrityId: string) => Promise<void>;
  onPersistIntegrityMapping?: (integrityId: string, mapping: ManualRowMapping) => Promise<void>;
  onRemoveIntegrityMapping?: (integrityId: string) => Promise<void>;
  onIgnoreFreeApiModel?: (entryId: string) => Promise<void>;
  onRestoreFreeApiModel?: (entryId: string) => Promise<void>;
  onPersistFreeApiMapping?: (entryId: string, mapping: ManualRowMapping) => Promise<void>;
  onRemoveFreeApiMapping?: (entryId: string) => Promise<void>;
  onSaveManualMappings?: (mappings: {
    aa?: Record<string, ManualRowMapping>;
    gdpx?: Record<string, ManualRowMapping>;
    integrity?: Record<string, ManualRowMapping>;
    vals?: Record<string, ManualRowMapping>;
    simpleBench?: Record<string, ManualRowMapping>;
    freeApi?: Record<string, ManualRowMapping>;
  }) => Promise<void>;
  // Shared auto-24h & Google Sheets state
  dailyAutoEnabled: boolean;
  onToggleDailyAuto: (enabled: boolean) => void;
  loadedData: LoadedDatasets;
  labs?: LabEntry[];
  accessToken: string | null;
  authUser: User | null;
  isSigningIn: boolean;
  signInError?: string | null;
  onClearSignInError?: () => void;
  onSignIn: () => Promise<void>;
  onSignOut?: () => Promise<void> | void;
  onSheetsAuthExpired?: () => void;
  activeSpreadsheetId: string;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  isSheetsConnected: boolean;
  apiAvailable?: boolean;
  onOpenImputationMethodology?: () => void;
}

interface SingleColViewData<TDiff> {
  rows: Array<BenchmarkDiffRowViewModel<TDiff>>;
  ignored: Array<{ id: string; name: string }>;
  mapped: Array<{
    id: string;
    sourceName: string;
    sheetRowNumber: number;
    matchedDisplayName?: string;
  }>;
}

function buildSingleColViewData<
  TDiff extends {
    rank: number;
    status: BenchmarkDiffRowViewModel<TDiff>['status'];
    liveScore: number;
    scoreDecimals?: number;
  }
>(
  report: { diffs: TDiff[]; manualMappings?: Record<string, ManualRowMapping> } | null | undefined,
  getId: (d: TDiff) => string,
  getName: (d: TDiff) => string,
  sheetRowByNumber: Map<number, { displayName: string }>,
  getIsSiteNew?: (d: TDiff) => boolean | undefined
): SingleColViewData<TDiff> {
  if (!report) return { rows: [], ignored: [], mapped: [] };
  const rows: Array<BenchmarkDiffRowViewModel<TDiff>> = [];
  const ignored: Array<{ id: string; name: string }> = [];
  const byId = new Map<string, string>();

  for (const d of report.diffs) {
    const id = getId(d);
    const name = getName(d);
    byId.set(id, name);
    if (d.status === 'ignored') {
      ignored.push({ id, name });
    } else if (d.status !== 'unchanged') {
      rows.push({
        id,
        name,
        rank: d.rank,
        ...(getIsSiteNew ? { isSiteNew: getIsSiteNew(d) } : {}),
        status: d.status,
        liveScore: d.liveScore,
        scoreDecimals: d.scoreDecimals,
        raw: d,
      });
    }
  }

  const mapped = Object.entries(report.manualMappings ?? {}).map(([id, m]) => ({
    id,
    sourceName: byId.get(id) || id,
    sheetRowNumber: m.sheetRowNumber,
    matchedDisplayName:
      m.matchedDisplayName || sheetRowByNumber.get(m.sheetRowNumber)?.displayName,
  }));

  return { rows, ignored, mapped };
}

function resolveSingleColTarget(params: {
  sourceId: string;
  sourceName: string;
  defaultRow: number | null;
  defaultDisplayName: string | null;
  defaultScore: number | null;
  defaultIsBold: boolean | null;
  overrides: Record<string, number>;
  minHistoryRow: number;
  allowNewRowInsert: boolean;
  colIdx: number;
  rawByRow: Map<number, number | null>;
  imputedByRow?: Map<number, number | null>;
  isIntegrityRawScale?: boolean;
  sheetRowByNumber: Map<number, { displayName: string; isFuture?: boolean }>;
  boldMask?: boolean[][];
}): ResolvedBenchmarkTarget {
  const overrideRow = params.overrides[params.sourceId];
  if (params.allowNewRowInsert && overrideRow === INSERT_NEW_ROW_OPTION_VALUE) {
    return {
      sheetRowNumber: null,
      isNewRowInsert: true,
      matchedDisplayName: params.sourceName,
      currentScore: null,
      currentIsBold: null,
      imputedScore: null,
    };
  }
  if (typeof overrideRow === 'number' && overrideRow >= params.minHistoryRow) {
    const sheetModel = params.sheetRowByNumber.get(overrideRow);
    const maskCell = params.boldMask?.[overrideRow - 1]?.[params.colIdx];
    const currentScore = params.rawByRow.get(overrideRow) ?? null;
    const imputedScore =
      currentScore === null ? params.imputedByRow?.get(overrideRow) ?? null : null;
    return {
      sheetRowNumber: overrideRow,
      ...(params.allowNewRowInsert ? { isNewRowInsert: false } : {}),
      matchedDisplayName: sheetModel?.displayName || `Row ${overrideRow}`,
      currentScore,
      currentIsBold: typeof maskCell === 'boolean' ? maskCell : null,
      imputedScore,
      isFutureRow: Boolean(sheetModel?.isFuture),
      ...(params.isIntegrityRawScale ? { isIntegrityRawScale: true } : {}),
    };
  }
  const defaultModel =
    typeof params.defaultRow === 'number' ? params.sheetRowByNumber.get(params.defaultRow) : undefined;
  const imputedScore =
    params.defaultScore === null &&
    typeof params.defaultRow === 'number' &&
    params.defaultRow >= params.minHistoryRow
      ? params.imputedByRow?.get(params.defaultRow) ?? null
      : null;
  return {
    sheetRowNumber: params.defaultRow,
    ...(params.allowNewRowInsert ? { isNewRowInsert: false } : {}),
    matchedDisplayName: params.defaultDisplayName,
    currentScore: params.defaultScore,
    currentIsBold: params.defaultIsBold,
    imputedScore,
    isFutureRow: Boolean(defaultModel?.isFuture),
    ...(params.isIntegrityRawScale ? { isIntegrityRawScale: true } : {}),
  };
}

function filterSelectedSingleColItems<TDiff>(
  rows: Array<BenchmarkDiffRowViewModel<TDiff>>,
  selectedIds: Record<string, boolean>,
  manualRowOverrides: Record<string, number>,
  resolveTarget: (item: TDiff, overrides: Record<string, number>) => ResolvedBenchmarkTarget,
  minHistoryRow: number,
  allowNewRowInsert: boolean
): TDiff[] {
  return rows
    .filter((row) => {
      if (!selectedIds[row.id]) return false;
      const target = resolveTarget(row.raw, manualRowOverrides);
      return (
        (allowNewRowInsert && Boolean(target.isNewRowInsert)) ||
        (typeof target.sheetRowNumber === 'number' && target.sheetRowNumber >= minHistoryRow)
      );
    })
    .map((row) => row.raw);
}

export const PricingMonitorModal: React.FC<PricingMonitorModalProps> = ({
  isOpen,
  onClose,
  lang,
  report,
  isDiffValid = true,
  isChecking,
  checkError,
  onRunCheck,
  aaReport,
  isAaDiffValid = true,
  isCheckingAa,
  aaCheckError,
  onRunAaCheck,
  onIgnoreAaModel,
  onRestoreAaModel,
  onPersistAaMapping,
  onRemoveAaMapping,
  gdpxReport,
  isGdpxDiffValid = true,
  isCheckingGdpx,
  gdpxCheckError,
  onRunGdpxCheck,
  integrityReport,
  isIntegrityDiffValid = true,
  isCheckingIntegrity,
  integrityCheckError,
  onRunIntegrityCheck,
  valsReport,
  isValsDiffValid = true,
  isCheckingVals,
  valsCheckError,
  onRunValsCheck,
  simpleBenchReport,
  isSimpleBenchDiffValid = true,
  isCheckingSimpleBench,
  simpleBenchCheckError,
  onRunSimpleBenchCheck,
  freeApiReport,
  isFreeApiDiffValid = true,
  isCheckingFreeApi,
  freeApiCheckError,
  onRunFreeApiCheck,
  onIgnoreGdpxModel,
  onRestoreGdpxModel,
  onPersistGdpxMapping,
  onRemoveGdpxMapping,
  onIgnoreValsModel,
  onRestoreValsModel,
  onPersistValsMapping,
  onRemoveValsMapping,
  onIgnoreSimpleBenchModel,
  onRestoreSimpleBenchModel,
  onPersistSimpleBenchMapping,
  onRemoveSimpleBenchMapping,
  onIgnoreIntegrityModel,
  onRestoreIntegrityModel,
  onPersistIntegrityMapping,
  onRemoveIntegrityMapping,
  onIgnoreFreeApiModel,
  onRestoreFreeApiModel,
  onPersistFreeApiMapping,
  onRemoveFreeApiMapping,
  onSaveManualMappings,
  dailyAutoEnabled,
  onToggleDailyAuto,
  loadedData,
  labs = [],
  accessToken,
  authUser,
  isSigningIn,
  signInError = null,
  onClearSignInError,
  onSignIn,
  onSignOut,
  onSheetsAuthExpired,
  activeSpreadsheetId,
  onRefreshFromSheets,
  isSheetsConnected,
  apiAvailable = true,
  onOpenImputationMethodology,
}) => {
  const modalDialogRef = useRef<HTMLDivElement>(null);
  const [selectedPriceIds, setSelectedPriceIds] = useState<Record<string, boolean>>({});
  const [selectedAaCells, setSelectedAaCells] = useState<Record<string, boolean>>({});
  const [aaManualOverrides, setAaManualOverrides] = useState<Record<string, number>>({});
  const [aaShowIgnored, setAaShowIgnored] = useState<boolean>(false);
  const [selectedFreeApiIds, setSelectedFreeApiIds] = useState<Record<string, boolean>>({});
  const [freeApiManualOverrides, setFreeApiManualOverrides] = useState<Record<string, number>>({});
  const [freeApiShowIgnored, setFreeApiShowIgnored] = useState<boolean>(false);
  const [researchingRowId, setResearchingRowId] = useState<string | null>(null);
  const [activeRowDraft, setActiveRowDraft] = useState<NewModelRowDraft | null>(null);
  const [isWritingFullRow, setIsWritingFullRow] = useState<boolean>(false);
  const [pendingWrite, setPendingWrite] = useState<PendingSheetCellChange[] | null>(null);
  const [isWriting, setIsWriting] = useState(false);
  const [writeError, setWriteError] = useState<string | null>(null);
  const [writeSuccess, setWriteSuccess] = useState<string | null>(null);
  const [showOneOffAudits, setShowOneOffAudits] = useState(false);

  const layout = loadedData.columnLayout;
  const minHistoryRow = loadedData.historyStartRow ?? layout?.historyStartRow ?? 36;
  const colDeIdx = layout?.colDePrice ?? 19;
  const colUsIdx = layout?.colUsPrice ?? null;
  const aaColByMetric = useMemo<Record<AaMetricKey, number>>(
    () => ({
      iq: layout?.colActCodeReasonRaw ?? layout?.colActCodeReason ?? 3,
      nonHallucination: layout?.colNonHallucinationRaw ?? layout?.colNonHallucination ?? 4,
      accuracy: layout?.colScienceKnowledgeRaw ?? layout?.colScienceKnowledge ?? 5,
      mmmuPro: layout?.colMmmuProOldRaw ?? layout?.colMmmuProOld ?? 27,
      mlcr: layout?.colMedReasoningRaw ?? layout?.colMedReasoning ?? 7,
      excelAgent: layout?.colExcelAgentRaw ?? layout?.colExcelAgent ?? 8,
    }),
    [layout]
  );
  const gdpxColIdx = layout?.colTrickQuestionsRaw ?? layout?.colTrickQuestions ?? GDPX_COL_INDEX;
  const valsColIdx = layout?.colEconLegalRaw ?? layout?.colEconLegal ?? VALS_COL_INDEX;
  const simpleBenchColIdx =
    layout?.colTrickOldRaw ?? layout?.colTrickOld ?? DEFAULT_SIMPLEBENCH_COL_INDEX;
  const integrityColIdx = layout?.colIntegrityRaw ?? INTEGRITY_COL_INDEX;
  const colDeLetter = columnIndexToA1(colDeIdx);
  const colUsLetter = colUsIdx !== null ? columnIndexToA1(colUsIdx) : null;
  const gdpxColLetter = columnIndexToA1(gdpxColIdx);
  const valsColLetter = columnIndexToA1(valsColIdx);
  const simpleBenchColLetter = columnIndexToA1(simpleBenchColIdx);
  const integrityColLetter = columnIndexToA1(integrityColIdx);
  const sheetTitle = loadedData.activeSheetTitle || 'Sheet1';

  const isGitHubPages = isGitHubPagesHost();
  const isStaticPublicView = isGitHubPages || !apiAvailable;
  const showBackendControls = apiAvailable && !isGitHubPages;
  const [authWarmReady, setAuthWarmReady] = useState<boolean>(() => isGoogleAuthReady());

  // Warm up Firebase Auth + hidden popup resolver iframe while the modal is open
  // so clicking "Mit Google anmelden" opens the popup synchronously without Firefox blocking it.
  useEffect(() => {
    if (!showBackendControls || accessToken || authWarmReady) return;
    let cancelled = false;
    void preloadGoogleAuth()
      .catch(() => {
        // Release button even if preload fails so user can retry and see the error banner
      })
      .finally(() => {
        if (!cancelled) setAuthWarmReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, [showBackendControls, accessToken, authWarmReady]);

  const effectiveDiffReport =
    showBackendControls && isSheetsConnected && isDiffValid && report ? report : null;
  const effectiveAaDiffReport =
    showBackendControls && isSheetsConnected && isAaDiffValid && aaReport && aaReport.diffs.length > 0
      ? aaReport
      : null;
  const effectiveGdpxDiffReport =
    showBackendControls && isSheetsConnected && isGdpxDiffValid && gdpxReport && gdpxReport.diffs.length > 0
      ? gdpxReport
      : null;
  const effectiveValsDiffReport =
    showBackendControls && isSheetsConnected && isValsDiffValid && valsReport && valsReport.diffs.length > 0
      ? valsReport
      : null;
  const effectiveSimpleBenchDiffReport =
    showBackendControls &&
    isSheetsConnected &&
    isSimpleBenchDiffValid &&
    simpleBenchReport &&
    simpleBenchReport.diffs.length > 0
      ? simpleBenchReport
      : null;
  const freeApiCols = useMemo(() => resolveFreeApiSheetColumns(layout), [layout]);
  const effectiveIntegrityDiffReport =
    showBackendControls &&
    isSheetsConnected &&
    isIntegrityDiffValid &&
    integrityReport &&
    integrityReport.diffs.length > 0
      ? integrityReport
      : null;
  const effectiveFreeApiDiffReport =
    showBackendControls &&
    isSheetsConnected &&
    isFreeApiDiffValid &&
    freeApiReport &&
    freeApiReport.diffs.length > 0
      ? freeApiReport
      : null;

  const sheetRowsForPicker = useMemo(() => {
    return loadedData.allModels
      .filter((m) => typeof m.sheetRowNumber === 'number' && m.sheetRowNumber >= minHistoryRow)
      .sort((a, b) => (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999));
  }, [loadedData.allModels, minHistoryRow]);

  // First released History row (strictly below any Future Rumors block), where new real releases get inserted.
  // Scans rawRows directly so even partially-filled or unparsed Future Rumor rows above the newest release are never overwritten or split.
  const firstReleasedHistoryRow = useMemo(() => {
    const rawRows = loadedData.rawRows;
    const colNameIdx = layout?.colModelName ?? 18;
    const colLabelIdx = layout?.colNameLabel ?? 1;
    const colCreatorYearIdx = layout?.colCreatorYear ?? 2;
    const colStorylineIdx = layout?.colStoryline ?? 14;
    const colReleaseIdx = layout?.colReleaseDate ?? 26;
    const todayIso = new Date().toISOString().slice(0, 10);
    const scoreCheckCols = [
      ...(layout?.colOldScore !== undefined && layout.colOldScore >= 0 ? [layout.colOldScore] : []),
      layout?.colNewScore ?? 11,
      layout?.colWorstCaseScore ?? 12,
      aaColByMetric.iq,
      aaColByMetric.nonHallucination,
      aaColByMetric.accuracy,
      integrityColIdx,
      aaColByMetric.mlcr,
      aaColByMetric.excelAgent,
      gdpxColIdx,
      valsColIdx,
      simpleBenchColIdx,
    ];
    const concreteDateRe = /\b(\d{4}-\d{2}-\d{2}|\d{1,2}\.\d{1,2}\.\d{4}|\d{1,2}\/\d{1,2}\/\d{4})\b/;
    const futureTextRe = /\b(rumor|rumoured|rumored|gerücht|upcoming|unreleased|tba|expected|forecast|prognose|est\.)\b/i;

    let detectedFromRaw: number | null = null;
    if (rawRows && rawRows.length >= minHistoryRow) {
      for (let idx = minHistoryRow - 1; idx < rawRows.length; idx++) {
        const row = rawRows[idx] || [];
        const rawName = String(row[colNameIdx] || row[colLabelIdx] || '').trim();
        const rawLabel = String(row[colLabelIdx] || '').trim();
        if (!rawName) continue;
        const lowerName = rawName.toLowerCase();
        const releaseCell = String(row[colReleaseIdx] || '').trim();
        const creatorYearCell = String(row[colCreatorYearIdx] || '').trim();
        const storylineCell = String(row[colStorylineIdx] || '').trim();
        const isoMatch = releaseCell.match(/^(\d{4}-\d{2}-\d{2})$/);
        const isFutureDate = Boolean(isoMatch && isoMatch[1] > todayIso);

        if (
          rawName.includes('🔮') ||
          rawLabel.includes('🔮') ||
          lowerName === 'expectations' ||
          lowerName.startsWith('history') ||
          lowerName.startsWith('chatbot') ||
          lowerName.startsWith('future') ||
          lowerName.startsWith('zukunft') ||
          /^\[(prognose|forecast|rumor|gerücht)\]/i.test(storylineCell) ||
          futureTextRe.test(`${rawName} ${rawLabel} ${creatorYearCell} ${releaseCell}`) ||
          isFutureDate
        ) {
          continue;
        }
        const hasConcreteDate =
          concreteDateRe.test(releaseCell) || concreteDateRe.test(creatorYearCell);
        const hasAnyNumericScore = scoreCheckCols.some((cIdx) => {
          const val = parseMonitorCellNumber(row[cIdx]);
          return val !== null && Number.isFinite(val);
        });
        if (hasConcreteDate || hasAnyNumericScore) {
          detectedFromRaw = idx + 1;
          break;
        }
      }
    }

    const firstReleasedFromModels = sheetRowsForPicker.find(
      (m) =>
        !m.isFuture &&
        (m.hasConcreteReleaseDate ||
          m.rawScores.actCodeReason !== null ||
          m.rawScores.nonHallucination !== null ||
          m.rawScores.scienceKnowledge !== null ||
          m.rawScores.econLegal !== null ||
          m.rawScores.trickQuestionsOld !== null)
    )?.sheetRowNumber;

    const candidateRow = detectedFromRaw ?? firstReleasedFromModels ?? minHistoryRow;

    // Extra safety: never return a row that sits at or above any parsed Future Rumor row in the upper History block
    const maxFutureRowAbove = sheetRowsForPicker
      .filter(
        (m) =>
          m.isFuture &&
          typeof m.sheetRowNumber === 'number' &&
          m.sheetRowNumber >= minHistoryRow &&
          m.sheetRowNumber <= candidateRow + 15
      )
      .reduce((max, m) => Math.max(max, m.sheetRowNumber ?? 0), 0);

    return maxFutureRowAbove >= candidateRow ? maxFutureRowAbove + 1 : candidateRow;
  }, [
    loadedData.rawRows,
    layout,
    aaColByMetric,
    integrityColIdx,
    gdpxColIdx,
    valsColIdx,
    simpleBenchColIdx,
    sheetRowsForPicker,
    minHistoryRow,
  ]);

  const sheetRowByNumber = useMemo(() => {
    const map = new Map<number, (typeof sheetRowsForPicker)[number]>();
    for (const m of sheetRowsForPicker) {
      if (typeof m.sheetRowNumber === 'number') {
        map.set(m.sheetRowNumber, m);
      }
    }
    return map;
  }, [sheetRowsForPicker]);

  const handleChildWriteSuccess = useCallback((msg: string) => {
    setWriteError(null);
    setWriteSuccess(msg);
  }, []);

  const handleChildWriteError = useCallback((msg: string) => {
    setWriteSuccess(null);
    setWriteError(msg);
  }, []);

  const integrityColByRow = useMemo(() => {
    const map = new Map<number, number | null>();
    const rawRows = loadedData.rawRows;
    for (const m of sheetRowsForPicker) {
      if (typeof m.sheetRowNumber === 'number') {
        const rawCell = rawRows?.[m.sheetRowNumber - 1]?.[integrityColIdx];
        map.set(m.sheetRowNumber, parseMonitorCellNumber(rawCell));
      }
    }
    return map;
  }, [sheetRowsForPicker, loadedData.rawRows, integrityColIdx]);

  const simpleBenchRawByRow = useMemo(() => {
    const map = new Map<number, number | null>();
    const rawRows = loadedData.rawRows;
    for (const m of sheetRowsForPicker) {
      if (typeof m.sheetRowNumber === 'number') {
        const val = rawRows
          ? parseMonitorCellNumber(rawRows[m.sheetRowNumber - 1]?.[simpleBenchColIdx])
          : typeof m.rawScores.trickQuestionsOld === 'number' &&
            Number.isFinite(m.rawScores.trickQuestionsOld)
          ? m.rawScores.trickQuestionsOld
          : null;
        map.set(m.sheetRowNumber, val);
      }
    }
    return map;
  }, [sheetRowsForPicker, loadedData.rawRows, simpleBenchColIdx]);

  const mmmuRawByRow = useMemo(() => {
    const map = new Map<number, number | null>();
    const rawRows = loadedData.rawRows;
    const hasSeparateMmmuRaw =
      layout?.colMmmuProOldRaw !== undefined && layout.colMmmuProOldRaw !== layout.colMmmuProOld;
    for (const m of sheetRowsForPicker) {
      if (typeof m.sheetRowNumber === 'number') {
        const val =
          hasSeparateMmmuRaw && rawRows
            ? parseMonitorCellNumber(rawRows[m.sheetRowNumber - 1]?.[aaColByMetric.mmmuPro])
            : typeof m.rawScores.visionPlotOld === 'number' &&
              Number.isFinite(m.rawScores.visionPlotOld)
            ? m.rawScores.visionPlotOld
            : null;
        map.set(m.sheetRowNumber, val);
      }
    }
    return map;
  }, [sheetRowsForPicker, loadedData.rawRows, layout, aaColByMetric.mmmuPro]);

  const gdpxRawByRow = useMemo(() => {
    const map = new Map<number, number | null>();
    const rawRows = loadedData.rawRows;
    const hasSeparate =
      layout?.colTrickQuestionsRaw !== undefined &&
      layout.colTrickQuestionsRaw !== layout.colTrickQuestions;
    for (const m of sheetRowsForPicker) {
      if (typeof m.sheetRowNumber === 'number') {
        const val =
          hasSeparate && rawRows
            ? parseMonitorCellNumber(rawRows[m.sheetRowNumber - 1]?.[gdpxColIdx])
            : typeof m.rawScores.trickQuestions === 'number' &&
              Number.isFinite(m.rawScores.trickQuestions)
            ? m.rawScores.trickQuestions
            : null;
        map.set(m.sheetRowNumber, val);
      }
    }
    return map;
  }, [sheetRowsForPicker, loadedData.rawRows, layout, gdpxColIdx]);

  const valsRawByRow = useMemo(() => {
    const map = new Map<number, number | null>();
    const rawRows = loadedData.rawRows;
    const hasSeparate =
      layout?.colEconLegalRaw !== undefined && layout.colEconLegalRaw !== layout.colEconLegal;
    for (const m of sheetRowsForPicker) {
      if (typeof m.sheetRowNumber === 'number') {
        const val =
          hasSeparate && rawRows
            ? parseMonitorCellNumber(rawRows[m.sheetRowNumber - 1]?.[valsColIdx])
            : typeof m.rawScores.econLegal === 'number' && Number.isFinite(m.rawScores.econLegal)
            ? m.rawScores.econLegal
            : null;
        map.set(m.sheetRowNumber, val);
      }
    }
    return map;
  }, [sheetRowsForPicker, loadedData.rawRows, layout, valsColIdx]);

  const buildImputedByRow = useCallback(
    (impColIdx: number | undefined, primaryColIdx: number | undefined, rawColIdx: number) => {
      const map = new Map<number, number | null>();
      const rawRows = loadedData.rawRows;
      if (!rawRows) return map;
      for (const m of sheetRowsForPicker) {
        if (typeof m.sheetRowNumber === 'number') {
          const val = readImputedScoreFromSheetRow({
            rawRow: rawRows[m.sheetRowNumber - 1],
            impColIdx,
            primaryColIdx,
            rawColIdx,
            parseCell: parseMonitorCellNumber,
          });
          if (val !== null) map.set(m.sheetRowNumber, val);
        }
      }
      return map;
    },
    [sheetRowsForPicker, loadedData.rawRows]
  );

  const integrityImputedByRow = useMemo(
    () => buildImputedByRow(layout?.colIntegrityImp, layout?.colIntegrity, integrityColIdx),
    [buildImputedByRow, layout?.colIntegrityImp, layout?.colIntegrity, integrityColIdx]
  );

  const gdpxImputedByRow = useMemo(
    () => buildImputedByRow(layout?.colTrickQuestionsImp, layout?.colTrickQuestions, gdpxColIdx),
    [buildImputedByRow, layout?.colTrickQuestionsImp, layout?.colTrickQuestions, gdpxColIdx]
  );

  const valsImputedByRow = useMemo(
    () => buildImputedByRow(layout?.colEconLegalImp, layout?.colEconLegal, valsColIdx),
    [buildImputedByRow, layout?.colEconLegalImp, layout?.colEconLegal, valsColIdx]
  );

  const simpleBenchImputedByRow = useMemo(
    () => buildImputedByRow(layout?.colTrickOldImp, layout?.colTrickOld, simpleBenchColIdx),
    [buildImputedByRow, layout?.colTrickOldImp, layout?.colTrickOld, simpleBenchColIdx]
  );

  const getAaImputedScore = useCallback(
    (rowNumber: number, metric: AaMetricKey): number | null => {
      const rawRow = loadedData.rawRows?.[rowNumber - 1];
      if (!rawRow || !layout) return null;
      const colMap: Record<AaMetricKey, { imp?: number; primary?: number }> = {
        iq: { imp: layout.colActCodeReasonImp, primary: layout.colActCodeReason },
        nonHallucination: {
          imp: layout.colNonHallucinationImp,
          primary: layout.colNonHallucination,
        },
        accuracy: { imp: layout.colScienceKnowledgeImp, primary: layout.colScienceKnowledge },
        mmmuPro: { imp: layout.colMmmuProOldImp, primary: layout.colMmmuProOld },
        mlcr: { imp: layout.colMedReasoningImp, primary: layout.colMedReasoning },
        excelAgent: { imp: layout.colExcelAgentImp, primary: layout.colExcelAgent },
      };
      const spec = colMap[metric];
      return readImputedScoreFromSheetRow({
        rawRow,
        impColIdx: spec.imp,
        primaryColIdx: spec.primary,
        rawColIdx: aaColByMetric[metric],
        parseCell: parseMonitorCellNumber,
      });
    },
    [loadedData.rawRows, layout, aaColByMetric]
  );

  const IGNORED_PRICING_STORAGE_KEY = 'science-ai-charts:ignored-pricing-models-v1';
  const [ignoredPriceModels, setIgnoredPriceModels] = useState<Record<string, string>>(() => {
    try {
      const raw = window.localStorage.getItem(IGNORED_PRICING_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });

  const persistIgnoredPriceModels = (next: Record<string, string>) => {
    setIgnoredPriceModels(next);
    try {
      window.localStorage.setItem(IGNORED_PRICING_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleIgnorePriceItem = (modelId: string, displayName: string) => {
    persistIgnoredPriceModels({ ...ignoredPriceModels, [modelId]: displayName });
    setSelectedPriceIds((prev) => {
      if (!prev[modelId]) return prev;
      const next = { ...prev };
      delete next[modelId];
      return next;
    });
  };

  const handleUnignorePriceItem = (modelId: string) => {
    const next = { ...ignoredPriceModels };
    delete next[modelId];
    persistIgnoredPriceModels(next);
  };

  // Pre-select changed and missing prices so new 0-5€ / 0-8€ etc. entries are ready to write to Col T/U
  useEffect(() => {
    if (!effectiveDiffReport) {
      setSelectedPriceIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const item of effectiveDiffReport.diffs) {
      if (ignoredPriceModels[item.modelId]) continue;
      const hasChange = item.deStatus === 'changed' || item.usStatus === 'changed';
      const hasMissing = item.deStatus === 'missing' || item.usStatus === 'missing';
      if (hasChange || hasMissing) {
        next[item.modelId] = true;
      }
    }
    setSelectedPriceIds(next);
  }, [effectiveDiffReport, ignoredPriceModels]);

  useEffect(() => {
    if (isOpen) {
      setWriteError(null);
      setWriteSuccess(null);
      setPendingWrite(null);
      setAaManualOverrides({});
      setFreeApiManualOverrides({});
      setActiveRowDraft(null);
      onClearSignInError?.();
    }
  }, [isOpen, onClearSignInError]);

  const actionablePriceDiffs = useMemo(() => {
    if (!effectiveDiffReport) return [];
    return effectiveDiffReport.diffs.filter(
      (d) =>
        !ignoredPriceModels[d.modelId] &&
        (d.deStatus !== 'unchanged' || d.usStatus !== 'unchanged')
    );
  }, [effectiveDiffReport, ignoredPriceModels]);

  const ignoredPriceRows = useMemo(
    () =>
      Object.entries(ignoredPriceModels)
        .map(([id, name]) => ({ id, name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })),
    [ignoredPriceModels]
  );

  // --- Artificial Analysis (6-column) rows, manual target resolution & selection ---
  const aaRows = useMemo((): AaDiffItem[] => {
    if (!effectiveAaDiffReport) return [];
    return effectiveAaDiffReport.diffs.filter(
      (d) => d.status !== 'unchanged' && d.status !== 'ignored'
    );
  }, [effectiveAaDiffReport]);

  const aaIgnored = useMemo(
    () =>
      (effectiveAaDiffReport?.diffs ?? [])
        .filter((d) => d.status === 'ignored')
        .map((d) => ({ id: d.aaId, name: d.aaName })),
    [effectiveAaDiffReport]
  );

  const aaMapped = useMemo(() => {
    const mappings = effectiveAaDiffReport?.manualMappings ?? {};
    const byId = new Map((effectiveAaDiffReport?.diffs ?? []).map((d) => [d.aaId, d.aaName]));
    return Object.entries(mappings).map(([id, m]) => ({
      id,
      sourceName: byId.get(id) || id,
      sheetRowNumber: m.sheetRowNumber,
      matchedDisplayName: m.matchedDisplayName || sheetRowByNumber.get(m.sheetRowNumber)?.displayName,
    }));
  }, [effectiveAaDiffReport, sheetRowByNumber]);

  const resolveAaTarget = useCallback(
    (item: AaDiffItem, overrides: Record<string, number> = aaManualOverrides): ResolvedAaTarget => {
      const overrideRow = overrides[item.aaId];
      if (typeof overrideRow === 'number' && overrideRow >= minHistoryRow) {
        const sheetModel = sheetRowByNumber.get(overrideRow);
        const raw = sheetModel?.rawScores;
        const rawRows = loadedData.rawRows;
        const readAaRaw = (
          hasSep: boolean,
          colIdx: number,
          fallback: number | null | undefined
        ): number | null =>
          hasSep && rawRows
            ? parseMonitorCellNumber(rawRows[overrideRow - 1]?.[colIdx])
            : typeof fallback === 'number' && Number.isFinite(fallback)
            ? fallback
            : null;
        const sheetScores: Record<AaMetricKey, number | null> = {
          iq: readAaRaw(
            layout?.colActCodeReasonRaw !== undefined &&
              layout.colActCodeReasonRaw !== layout.colActCodeReason,
            aaColByMetric.iq,
            raw?.actCodeReason
          ),
          nonHallucination: readAaRaw(
            layout?.colNonHallucinationRaw !== undefined &&
              layout.colNonHallucinationRaw !== layout.colNonHallucination,
            aaColByMetric.nonHallucination,
            raw?.nonHallucination
          ),
          accuracy: readAaRaw(
            layout?.colScienceKnowledgeRaw !== undefined &&
              layout.colScienceKnowledgeRaw !== layout.colScienceKnowledge,
            aaColByMetric.accuracy,
            raw?.scienceKnowledge
          ),
          mmmuPro: mmmuRawByRow.get(overrideRow) ?? null,
          mlcr: readAaRaw(
            layout?.colMedReasoningRaw !== undefined &&
              layout.colMedReasoningRaw !== layout.colMedReasoning,
            aaColByMetric.mlcr,
            raw?.medReasoning
          ),
          excelAgent: readAaRaw(
            layout?.colExcelAgentRaw !== undefined &&
              layout.colExcelAgentRaw !== layout.colExcelAgent,
            aaColByMetric.excelAgent,
            raw?.excelAgent
          ),
        };
        const isFutureOverride = Boolean(sheetModel?.isFuture);
        const metricDiffs: AaMetricDiffItem[] = AA_METRIC_KEYS.map((metric) => {
          const liveScore = item.liveScores[metric];
          const currentScore = sheetScores[metric];
          const maskCell = loadedData.boldMask?.[overrideRow - 1]?.[aaColByMetric[metric]];
          const currentIsBold = typeof maskCell === 'boolean' ? maskCell : null;
          let status: AaMetricDiffStatus;
          if (liveScore === null) {
            status = 'unavailable';
          } else if (currentScore === null) {
            status = 'missing';
          } else if (metric === 'mmmuPro' && liveScore === 0 && Math.abs(currentScore) < 0.05) {
            status = 'unchanged';
          } else if (currentIsBold === false) {
            status = 'overwrite_estimate';
          } else if (Math.abs(currentScore - liveScore) < 0.05) {
            status = 'unchanged';
          } else if (
            Math.abs(currentScore - Math.round(currentScore)) < 1e-6 &&
            Math.abs(currentScore - liveScore) <= 0.55
          ) {
            status = 'unchanged';
          } else {
            status = 'changed';
          }
          const imputedScore =
            currentScore === null && liveScore !== null
              ? getAaImputedScore(overrideRow, metric)
              : null;
          return { metric, liveScore, currentScore, currentIsBold, imputedScore, status };
        });
        return {
          sheetRowNumber: overrideRow,
          matchedDisplayName: sheetModel?.displayName || `Row ${overrideRow}`,
          isFutureRow: isFutureOverride,
          metricDiffs,
        };
      }
      const defaultModel =
        typeof item.sheetRowNumber === 'number' ? sheetRowByNumber.get(item.sheetRowNumber) : undefined;
      const isFutureDefault = Boolean(defaultModel?.isFuture);
      const enrichedMetricDiffs: AaMetricDiffItem[] =
        typeof item.sheetRowNumber === 'number' &&
        item.sheetRowNumber >= minHistoryRow
          ? item.metricDiffs.map((md) =>
              md.currentScore === null && md.liveScore !== null
                ? {
                    ...md,
                    imputedScore: getAaImputedScore(item.sheetRowNumber as number, md.metric),
                  }
                : md
            )
          : item.metricDiffs;
      return {
        sheetRowNumber: item.sheetRowNumber,
        matchedDisplayName: item.matchedDisplayName,
        isFutureRow: isFutureDefault,
        metricDiffs: enrichedMetricDiffs,
      };
    },
    [
      aaManualOverrides,
      minHistoryRow,
      sheetRowByNumber,
      mmmuRawByRow,
      loadedData.rawRows,
      loadedData.boldMask,
      layout,
      aaColByMetric,
      getAaImputedScore,
    ]
  );

  // Pre-select actionable AA metric cells whenever effectiveAaDiffReport updates
  useEffect(() => {
    if (!effectiveAaDiffReport) {
      setSelectedAaCells({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const item of aaRows) {
      if (typeof item.sheetRowNumber === 'number' && item.sheetRowNumber >= minHistoryRow) {
        for (const md of item.metricDiffs) {
          if (
            md.liveScore !== null &&
            (md.status === 'missing' || md.status === 'overwrite_estimate' || md.status === 'changed')
          ) {
            next[`${item.aaId}:${md.metric}`] = true;
          }
        }
      }
    }
    setSelectedAaCells(next);
  }, [effectiveAaDiffReport, aaRows, minHistoryRow]);

  const handleToggleAaMetricCell = useCallback((aaId: string, metric: AaMetricKey) => {
    const key =`${aaId}:${metric}`;
    setSelectedAaCells((prev) => ({ ...prev, [key]: !prev[key] }));
  }, []);

  const handleToggleAaRowAllMetrics = useCallback(
    (aaId: string, metrics: AaMetricKey[], checked: boolean) => {
      setSelectedAaCells((prev) => {
        const next = { ...prev };
        for (const m of metrics) {
          next[`${aaId}:${m}`] = checked;
        }
        return next;
      });
    },
    []
  );

  const handleToggleAaSectionAll = useCallback(
    (checked: boolean) => {
      setSelectedAaCells((prev) => {
        const next = { ...prev };
        for (const item of aaRows) {
          const target = resolveAaTarget(item);
          if (typeof target.sheetRowNumber === 'number' && target.sheetRowNumber >= minHistoryRow) {
            for (const md of target.metricDiffs) {
              if (
                md.liveScore !== null &&
                (md.status === 'missing' ||
                  md.status === 'overwrite_estimate' ||
                  md.status === 'changed')
              ) {
                next[`${item.aaId}:${md.metric}`] = checked;
              }
            }
          }
        }
        return next;
      });
    },
    [aaRows, resolveAaTarget, minHistoryRow]
  );

  const handleAssignAaManualRow = useCallback(
    (aaId: string, rowValue: string) => {
      if (rowValue === IGNORE_OPTION_VALUE) {
        setAaManualOverrides((prev) => {
          const next = { ...prev };
          delete next[aaId];
          return next;
        });
        setSelectedAaCells((prev) => {
          const next = { ...prev };
          for (const m of AA_METRIC_KEYS) delete next[`${aaId}:${m}`];
          return next;
        });
        if (onIgnoreAaModel) void onIgnoreAaModel(aaId);
        return;
      }

      const parsed = Number(rowValue);

      if (!rowValue || !Number.isFinite(parsed) || parsed < minHistoryRow) {
        setAaManualOverrides((prev) => {
          const next = { ...prev };
          delete next[aaId];
          return next;
        });
        setSelectedAaCells((prev) => {
          const next = { ...prev };
          for (const m of AA_METRIC_KEYS) delete next[`${aaId}:${m}`];
          return next;
        });
        return;
      }

      const nextOverrides = { ...aaManualOverrides, [aaId]: parsed };
      setAaManualOverrides(nextOverrides);
      const item = aaRows.find((r) => r.aaId === aaId);
      if (item) {
        const target = resolveAaTarget(item, nextOverrides);
        setSelectedAaCells((prev) => {
          const next = { ...prev };
          for (const md of target.metricDiffs) {
            const actionable =
              md.liveScore !== null &&
              (md.status === 'missing' ||
                md.status === 'overwrite_estimate' ||
                md.status === 'changed');
            next[`${aaId}:${md.metric}`] = actionable;
          }
          return next;
        });
      }

      const sheetModel = sheetRowByNumber.get(parsed);
      if (onPersistAaMapping) {
        void onPersistAaMapping(aaId, {
          sheetRowNumber: parsed,
          ...(sheetModel ? { matchedModelId: sheetModel.id, matchedDisplayName: sheetModel.displayName } : {}),
        });
      }
    },
    [aaManualOverrides, aaRows, minHistoryRow, onIgnoreAaModel, onPersistAaMapping, resolveAaTarget, sheetRowByNumber]
  );

  // --- View-model adapters for the 4 single-column benchmark monitors ---
  const {
    rows: gdpxRows,
    ignored: gdpxIgnored,
    mapped: gdpxMapped,
  } = useMemo(
    () =>
      buildSingleColViewData(
        effectiveGdpxDiffReport,
        (d) => d.gdpxId,
        (d) => d.gdpxName,
        sheetRowByNumber
      ),
    [effectiveGdpxDiffReport, sheetRowByNumber]
  );

  const {
    rows: valsRows,
    ignored: valsIgnored,
    mapped: valsMapped,
  } = useMemo(
    () =>
      buildSingleColViewData(
        effectiveValsDiffReport,
        (d) => d.valsId,
        (d) => d.valsName,
        sheetRowByNumber
      ),
    [effectiveValsDiffReport, sheetRowByNumber]
  );

  const {
    rows: simpleBenchRows,
    ignored: simpleBenchIgnored,
    mapped: simpleBenchMapped,
  } = useMemo(
    () =>
      buildSingleColViewData(
        effectiveSimpleBenchDiffReport,
        (d) => d.simpleBenchId,
        (d) => d.simpleBenchName,
        sheetRowByNumber
      ),
    [effectiveSimpleBenchDiffReport, sheetRowByNumber]
  );

  const {
    rows: integrityRows,
    ignored: integrityIgnored,
    mapped: integrityMapped,
  } = useMemo(
    () =>
      buildSingleColViewData(
        effectiveIntegrityDiffReport,
        (d) => d.integrityId,
        (d) => d.integrityName,
        sheetRowByNumber,
        (d) => d.isSiteNew
      ),
    [effectiveIntegrityDiffReport, sheetRowByNumber]
  );

  // --- Selection & manual override hooks ---
  const resolveGdpxTarget = useCallback(
    (item: GdpxDiffItem, overrides: Record<string, number>): ResolvedBenchmarkTarget =>
      resolveSingleColTarget({
        sourceId: item.gdpxId,
        sourceName: item.gdpxName,
        defaultRow: item.sheetRowNumber,
        defaultDisplayName: item.matchedDisplayName,
        defaultScore: item.currentColJ,
        defaultIsBold: item.currentColJIsBold,
        overrides,
        minHistoryRow,
        allowNewRowInsert: false,
        colIdx: gdpxColIdx,
        rawByRow: gdpxRawByRow,
        imputedByRow: gdpxImputedByRow,
        sheetRowByNumber,
        boldMask: loadedData.boldMask,
      }),
    [
      sheetRowByNumber,
      gdpxRawByRow,
      gdpxImputedByRow,
      loadedData.boldMask,
      gdpxColIdx,
      minHistoryRow,
    ]
  );

  const resolveValsTarget = useCallback(
    (item: ValsDiffItem, overrides: Record<string, number>): ResolvedBenchmarkTarget =>
      resolveSingleColTarget({
        sourceId: item.valsId,
        sourceName: item.valsName,
        defaultRow: item.sheetRowNumber,
        defaultDisplayName: item.matchedDisplayName,
        defaultScore: item.currentColK,
        defaultIsBold: item.currentColKIsBold,
        overrides,
        minHistoryRow,
        allowNewRowInsert: true,
        colIdx: valsColIdx,
        rawByRow: valsRawByRow,
        imputedByRow: item.archiveOnlyVersion ? undefined : valsImputedByRow,
        sheetRowByNumber,
        boldMask: loadedData.boldMask,
      }),
    [
      sheetRowByNumber,
      valsRawByRow,
      valsImputedByRow,
      loadedData.boldMask,
      valsColIdx,
      minHistoryRow,
    ]
  );

  const resolveSimpleBenchTarget = useCallback(
    (item: SimpleBenchDiffItem, overrides: Record<string, number>): ResolvedBenchmarkTarget =>
      resolveSingleColTarget({
        sourceId: item.simpleBenchId,
        sourceName: item.simpleBenchName,
        defaultRow: item.sheetRowNumber,
        defaultDisplayName: item.matchedDisplayName,
        defaultScore: item.currentColY,
        defaultIsBold: item.currentColYIsBold,
        overrides,
        minHistoryRow,
        allowNewRowInsert: true,
        colIdx: simpleBenchColIdx,
        rawByRow: simpleBenchRawByRow,
        imputedByRow: simpleBenchImputedByRow,
        sheetRowByNumber,
        boldMask: loadedData.boldMask,
      }),
    [
      sheetRowByNumber,
      simpleBenchRawByRow,
      simpleBenchImputedByRow,
      loadedData.boldMask,
      simpleBenchColIdx,
      minHistoryRow,
    ]
  );

  const resolveIntegrityTarget = useCallback(
    (item: IntegrityDiffItem, overrides: Record<string, number>): ResolvedBenchmarkTarget =>
      resolveSingleColTarget({
        sourceId: item.integrityId,
        sourceName: item.integrityName,
        defaultRow: item.sheetRowNumber,
        defaultDisplayName: item.matchedDisplayName,
        defaultScore: item.currentColAN,
        defaultIsBold: item.currentColANIsBold,
        overrides,
        minHistoryRow,
        allowNewRowInsert: false,
        colIdx: integrityColIdx,
        rawByRow: integrityColByRow,
        imputedByRow: integrityImputedByRow,
        isIntegrityRawScale: item.isRescaled !== true,
        sheetRowByNumber,
        boldMask: loadedData.boldMask,
      }),
    [
      sheetRowByNumber,
      integrityColByRow,
      integrityImputedByRow,
      loadedData.boldMask,
      integrityColIdx,
      minHistoryRow,
    ]
  );

  const getSheetRowInfo = useCallback(
    (rowNumber: number) => {
      const m = sheetRowByNumber.get(rowNumber);
      return m ? { id: m.id, displayName: m.displayName } : undefined;
    },
    [sheetRowByNumber]
  );

  // Selection states
  const gdpxSel = useBenchmarkSelectionState(
    isOpen,
    gdpxRows,
    Boolean(effectiveGdpxDiffReport),
    useCallback((r, ov) => resolveGdpxTarget(r.raw, ov), [resolveGdpxTarget]),
    onIgnoreGdpxModel,
    onPersistGdpxMapping,
    getSheetRowInfo,
    minHistoryRow
  );

  const valsSel = useBenchmarkSelectionState(
    isOpen,
    valsRows,
    Boolean(effectiveValsDiffReport),
    useCallback((r, ov) => resolveValsTarget(r.raw, ov), [resolveValsTarget]),
    onIgnoreValsModel,
    onPersistValsMapping,
    getSheetRowInfo,
    minHistoryRow
  );

  const sbSel = useBenchmarkSelectionState(
    isOpen,
    simpleBenchRows,
    Boolean(effectiveSimpleBenchDiffReport),
    useCallback((r, ov) => resolveSimpleBenchTarget(r.raw, ov), [resolveSimpleBenchTarget]),
    onIgnoreSimpleBenchModel,
    onPersistSimpleBenchMapping,
    getSheetRowInfo,
    minHistoryRow
  );

  const intSel = useBenchmarkSelectionState(
    isOpen,
    integrityRows,
    Boolean(effectiveIntegrityDiffReport),
    useCallback((r, ov) => resolveIntegrityTarget(r.raw, ov), [resolveIntegrityTarget]),
    onIgnoreIntegrityModel,
    onPersistIntegrityMapping,
    getSheetRowInfo,
    minHistoryRow
  );

  // --- Actionable selected item lists ---
  const selectedPriceCount = useMemo(
    () => actionablePriceDiffs.filter((d) => selectedPriceIds[d.modelId]).length,
    [actionablePriceDiffs, selectedPriceIds]
  );

  const selectedGdpxItems = useMemo(
    () =>
      filterSelectedSingleColItems(
        gdpxRows,
        gdpxSel.selectedIds,
        gdpxSel.manualRowOverrides,
        resolveGdpxTarget,
        minHistoryRow,
        false
      ),
    [gdpxRows, gdpxSel.selectedIds, gdpxSel.manualRowOverrides, resolveGdpxTarget, minHistoryRow]
  );

  const selectedValsItems = useMemo(
    () =>
      filterSelectedSingleColItems(
        valsRows,
        valsSel.selectedIds,
        valsSel.manualRowOverrides,
        resolveValsTarget,
        minHistoryRow,
        true
      ),
    [valsRows, valsSel.selectedIds, valsSel.manualRowOverrides, resolveValsTarget, minHistoryRow]
  );

  const selectedSimpleBenchItems = useMemo(
    () =>
      filterSelectedSingleColItems(
        simpleBenchRows,
        sbSel.selectedIds,
        sbSel.manualRowOverrides,
        resolveSimpleBenchTarget,
        minHistoryRow,
        true
      ),
    [simpleBenchRows, sbSel.selectedIds, sbSel.manualRowOverrides, resolveSimpleBenchTarget, minHistoryRow]
  );

  const selectedIntegrityItems = useMemo(
    () =>
      filterSelectedSingleColItems(
        integrityRows,
        intSel.selectedIds,
        intSel.manualRowOverrides,
        resolveIntegrityTarget,
        minHistoryRow,
        false
      ),
    [integrityRows, intSel.selectedIds, intSel.manualRowOverrides, resolveIntegrityTarget, minHistoryRow]
  );

  const selectedAaCellEntries = useMemo(() => {
    const entries: Array<{
      item: AaDiffItem;
      target: ResolvedAaTarget;
      mDiff: AaMetricDiffItem;
    }> = [];
    for (const item of aaRows) {
      const target = resolveAaTarget(item);
      if (typeof target.sheetRowNumber !== 'number' || target.sheetRowNumber < minHistoryRow) {
        continue;
      }
      for (const mDiff of target.metricDiffs) {
        if (
          mDiff.liveScore !== null &&
          (mDiff.status === 'missing' ||
            mDiff.status === 'overwrite_estimate' ||
            mDiff.status === 'changed') &&
          selectedAaCells[`${item.aaId}:${mDiff.metric}`]
        ) {
          entries.push({ item, target, mDiff });
        }
      }
    }
    return entries;
  }, [aaRows, resolveAaTarget, minHistoryRow, selectedAaCells]);

  // --- Free-API Endpoints rows, target resolution & selection ---
  const freeApiRows = useMemo((): FreeApiDiffItem[] => {
    if (!effectiveFreeApiDiffReport) return [];
    return effectiveFreeApiDiffReport.diffs.filter(
      (d) => d.status !== 'unchanged' && d.status !== 'ignored'
    );
  }, [effectiveFreeApiDiffReport]);

  const freeApiIgnored = useMemo(
    () =>
      (effectiveFreeApiDiffReport?.diffs ?? [])
        .filter((d) => d.status === 'ignored')
        .map((d) => ({ id: d.entryId, name: d.displayName })),
    [effectiveFreeApiDiffReport]
  );

  const freeApiMapped = useMemo(() => {
    const mappings = effectiveFreeApiDiffReport?.manualMappings ?? {};
    const byId = new Map(
      (effectiveFreeApiDiffReport?.diffs ?? []).map((d) => [d.entryId, d.displayName])
    );
    return Object.entries(mappings).map(([id, m]) => ({
      id,
      sourceName: byId.get(id) || id,
      sheetRowNumber: m.sheetRowNumber,
      matchedDisplayName: m.matchedDisplayName || sheetRowByNumber.get(m.sheetRowNumber)?.displayName,
    }));
  }, [effectiveFreeApiDiffReport, sheetRowByNumber]);

  const resolveFreeApiTarget = useCallback(
    (
      item: FreeApiDiffItem,
      overrides: Record<string, number> = freeApiManualOverrides
    ): ResolvedFreeApiTarget => {
      const targetWillBeFree =
        item.status !== 'deprecated_in_sheet' ||
        /\bfree\b/i.test(item.proposedApiSource || '') ||
        /:free$/i.test(item.proposedApiModelId || '');
      const overrideRow = overrides[item.entryId];
      if (typeof overrideRow === 'number' && overrideRow >= minHistoryRow) {
        const sheetModel = sheetRowByNumber.get(overrideRow);
        const rawRow = loadedData.rawRows?.[overrideRow - 1];
        const currentStoryline = String(
          rawRow?.[freeApiCols.colStoryline] ?? sheetModel?.storyline ?? ''
        ).trim();
        return {
          sheetRowNumber: overrideRow,
          matchedDisplayName: sheetModel?.displayName || `Row ${overrideRow}`,
          currentStoryline,
          proposedStoryline: syncStorylineFreeJaspTag(currentStoryline, targetWillBeFree),
          currentApiLink: String(rawRow?.[freeApiCols.colApiLink] ?? sheetModel?.apiLink ?? '').trim(),
          currentApiModelId: String(rawRow?.[freeApiCols.colApiModelName] ?? '').trim(),
          currentApiSource: String(rawRow?.[freeApiCols.colApiModelSource] ?? '').trim(),
          currentApiEndpointUrl: String(rawRow?.[freeApiCols.colApiEndpointUrl] ?? '').trim(),
        };
      }
      const currentStoryline = item.currentStoryline ?? '';
      return {
        sheetRowNumber: item.sheetRowNumber,
        matchedDisplayName: item.matchedDisplayName,
        currentStoryline,
        proposedStoryline:
          item.proposedStoryline ?? syncStorylineFreeJaspTag(currentStoryline, targetWillBeFree),
        currentApiLink: item.currentApiLink,
        currentApiModelId: item.currentApiModelId,
        currentApiSource: item.currentApiSource,
        currentApiEndpointUrl: item.currentApiEndpointUrl,
      };
    },
    [freeApiManualOverrides, minHistoryRow, sheetRowByNumber, loadedData.rawRows, freeApiCols]
  );

  useEffect(() => {
    if (!effectiveFreeApiDiffReport) {
      setSelectedFreeApiIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const item of freeApiRows) {
      if (
        typeof item.sheetRowNumber === 'number' &&
        item.sheetRowNumber >= minHistoryRow &&
        (item.status === 'deprecated_in_sheet' ||
          item.status === 'upgrade_to_primary' ||
          item.status === 'new_free_for_model')
      ) {
        next[item.entryId] = true;
      }
    }
    setSelectedFreeApiIds(next);
  }, [effectiveFreeApiDiffReport, freeApiRows, minHistoryRow]);

  const handleToggleFreeApiItem = useCallback((entryId: string) => {
    setSelectedFreeApiIds((prev) => ({ ...prev, [entryId]: !prev[entryId] }));
  }, []);

  const handleToggleFreeApiAll = useCallback(
    (checked: boolean) => {
      if (!checked) {
        setSelectedFreeApiIds({});
        return;
      }
      const next: Record<string, boolean> = {};
      for (const item of freeApiRows) {
        const target = resolveFreeApiTarget(item);
        if (target.sheetRowNumber && target.sheetRowNumber >= minHistoryRow) {
          next[item.entryId] = true;
        }
      }
      setSelectedFreeApiIds(next);
    },
    [freeApiRows, resolveFreeApiTarget, minHistoryRow]
  );

  const handleAssignFreeApiManualRow = useCallback(
    (entryId: string, rowValue: string) => {
      if (rowValue === IGNORE_OPTION_VALUE) {
        setFreeApiManualOverrides((prev) => {
          const next = { ...prev };
          delete next[entryId];
          return next;
        });
        setSelectedFreeApiIds((prev) => ({ ...prev, [entryId]: false }));
        if (onIgnoreFreeApiModel) void onIgnoreFreeApiModel(entryId);
        return;
      }

      const parsed = Number(rowValue);
      if (!rowValue || !Number.isFinite(parsed) || parsed < minHistoryRow) {
        setFreeApiManualOverrides((prev) => {
          const next = { ...prev };
          delete next[entryId];
          return next;
        });
        setSelectedFreeApiIds((prev) => ({ ...prev, [entryId]: false }));
        return;
      }

      setFreeApiManualOverrides((prev) => ({ ...prev, [entryId]: parsed }));
      setSelectedFreeApiIds((prev) => ({ ...prev, [entryId]: true }));

      const sheetModel = sheetRowByNumber.get(parsed);
      if (onPersistFreeApiMapping) {
        void onPersistFreeApiMapping(entryId, {
          sheetRowNumber: parsed,
          ...(sheetModel
            ? { matchedModelId: sheetModel.id, matchedDisplayName: sheetModel.displayName }
            : {}),
        });
      }
    },
    [minHistoryRow, onIgnoreFreeApiModel, onPersistFreeApiMapping, sheetRowByNumber]
  );

  const selectedFreeApiItems = useMemo(
    () =>
      freeApiRows.filter((item) => {
        if (!selectedFreeApiIds[item.entryId]) return false;
        const target = resolveFreeApiTarget(item);
        return typeof target.sheetRowNumber === 'number' && target.sheetRowNumber >= minHistoryRow;
      }),
    [freeApiRows, selectedFreeApiIds, resolveFreeApiTarget, minHistoryRow]
  );

  const totalSelectedCount =
    selectedPriceCount +
    selectedAaCellEntries.length +
    selectedGdpxItems.length +
    selectedValsItems.length +
    selectedSimpleBenchItems.length +
    selectedIntegrityItems.length +
    selectedFreeApiItems.length;

  const hasAnyActionable =
    actionablePriceDiffs.length > 0 ||
    aaRows.length > 0 ||
    gdpxRows.length > 0 ||
    valsRows.length > 0 ||
    simpleBenchRows.length > 0 ||
    integrityRows.length > 0 ||
    freeApiRows.length > 0;

  const isAnyChecking =
    isChecking ||
    isCheckingAa ||
    isCheckingGdpx ||
    isCheckingVals ||
    isCheckingSimpleBench ||
    isCheckingIntegrity ||
    isCheckingFreeApi;

  const displayedLabs = useMemo(
    () => mergePricingPlansWithDefaults(report?.labs),
    [report]
  );
  const displayedSources =
    report?.sources && report.sources.length > 0 ? report.sources : DEFAULT_PRICING_SOURCES;
  const displayedTimestamp = report?.checkedAt || DEFAULT_PRICING_SNAPSHOT_DATE;
  const isUsingLiveReport = Boolean(report?.labs && report.labs.length > 0);

  useModalDialog(isOpen, onClose, {
    disableEscape:
      isWriting || isWritingFullRow || Boolean(pendingWrite) || Boolean(activeRowDraft),
    containerRef: modalDialogRef,
  });

  if (!isOpen) return null;

  const handleRunAllChecks = async () => {
    if (!accessToken) return;
    await Promise.allSettled([
      isSheetsConnected ? onRunCheck() : Promise.resolve(),
      onRunAaCheck(),
      onRunGdpxCheck(),
      onRunValsCheck(),
      onRunSimpleBenchCheck(),
      onRunIntegrityCheck(),
      onRunFreeApiCheck(),
    ]);
  };

  // --- Picker option sorters (closest model name ALWAYS at the top) ---
  const sortRowsByNameSimilarity = (
    sourceName: string,
    sourceCompany: string | undefined,
    isEmpty: (m: (typeof sheetRowsForPicker)[number]) => boolean
  ) => {
    const scored = sheetRowsForPicker.map((m) => ({
      m,
      sim: computeModelNameSimilarity(
        sourceName,
        m.displayName,
        m.name,
        sourceCompany,
        m.companyName
      ),
      empty: isEmpty(m) ? 0 : 1,
    }));
    scored.sort((a, b) => {
      if (Math.abs(b.sim - a.sim) > 1e-3) return b.sim - a.sim;
      if (a.empty !== b.empty) return a.empty - b.empty;
      return (a.m.sheetRowNumber ?? 0) - (b.m.sheetRowNumber ?? 0);
    });
    return scored.map((entry) => entry.m);
  };

  const buildPickerOptions = (
    rows: typeof sheetRowsForPicker,
    formatRow: (m: (typeof sheetRowsForPicker)[number]) => string
  ): BenchmarkPickerOption[] =>
    rows
      .filter((m) => typeof m.sheetRowNumber === 'number')
      .map((m) => ({
        id: m.id,
        sheetRowNumber: m.sheetRowNumber as number,
        displayName: m.displayName,
        labelSuffix: formatRow(m),
      }));

  const getAaPickerOptions = (item: AaDiffItem) => {
    const sorted = sortRowsByNameSimilarity(
      item.aaName,
      item.creator || undefined,
      (m) => m.rawScores.actCodeReason === null
    );
    return buildPickerOptions(sorted, (m) => {
      const iq = m.rawScores.actCodeReason;
      const rowTag = typeof m.sheetRowNumber === 'number' ? `Z.${m.sheetRowNumber} ·` : '';
      return iq !== null
        ? `${rowTag}IQ ${formatExactScore(iq, lang)}`
        : lang === 'de'
        ? `${rowTag}IQ leer`
        : `${rowTag}IQ empty`;
    });
  };

  const getGdpxPickerOptions = (row: BenchmarkDiffRowViewModel<GdpxDiffItem>) => {
    const sorted = sortRowsByNameSimilarity(
      row.raw.gdpxName,
      row.raw.lab,
      (m) => (gdpxRawByRow.get(m.sheetRowNumber ?? 0) ?? null) === null
    );
    return buildPickerOptions(sorted, (m) => {
      const rowNum = m.sheetRowNumber ?? 0;
      const rowVal = gdpxRawByRow.get(rowNum) ?? null;
      const maskVal =
        typeof m.sheetRowNumber === 'number'
          ? loadedData.boldMask?.[m.sheetRowNumber - 1]?.[gdpxColIdx]
          : undefined;
      const estimateTag =
        rowVal !== null && maskVal === false
          ? lang === 'de'
            ? ', Schätzwert'
            : ', Estimate'
          : '';
      return rowVal !== null
        ? `${formatExactScore(rowVal, lang)}${estimateTag}`
        : lang === 'de'
        ? 'leer'
        : 'empty';
    });
  };

  const getValsPickerOptions = (row: BenchmarkDiffRowViewModel<ValsDiffItem>) => {
    const sorted = sortRowsByNameSimilarity(
      row.raw.valsName,
      row.raw.company,
      (m) => (valsRawByRow.get(m.sheetRowNumber ?? 0) ?? null) === null
    );
    return buildPickerOptions(sorted, (m) => {
      const rowNum = m.sheetRowNumber ?? 0;
      const rowVal = valsRawByRow.get(rowNum) ?? null;
      const maskVal =
        typeof m.sheetRowNumber === 'number'
          ? loadedData.boldMask?.[m.sheetRowNumber - 1]?.[valsColIdx]
          : undefined;
      const estimateTag =
        rowVal !== null && maskVal === false
          ? lang === 'de'
            ? ', Schätzwert'
            : ', Estimate'
          : '';
      return rowVal !== null
        ? `${formatExactScore(rowVal, lang)}${estimateTag}`
        : lang === 'de'
        ? 'leer'
        : 'empty';
    });
  };

  const getSimpleBenchPickerOptions = (row: BenchmarkDiffRowViewModel<SimpleBenchDiffItem>) => {
    const sorted = sortRowsByNameSimilarity(
      row.raw.simpleBenchName,
      row.raw.organization,
      (m) => (simpleBenchRawByRow.get(m.sheetRowNumber ?? 0) ?? null) === null
    );
    return buildPickerOptions(sorted, (m) => {
      const rowNum = m.sheetRowNumber ?? 0;
      const rowVal = simpleBenchRawByRow.get(rowNum) ?? null;
      const maskVal = rowNum > 0 ? loadedData.boldMask?.[rowNum - 1]?.[simpleBenchColIdx] : undefined;
      const estimateTag =
        rowVal !== null && maskVal === false
          ? lang === 'de'
            ? ', Schätzwert'
            : ', Estimate'
          : '';
      return rowVal !== null
        ? `${formatExactScore(rowVal, lang)}${estimateTag}`
        : lang === 'de'
        ? 'leer'
        : 'empty';
    });
  };

  const getIntegrityPickerOptions = (row: BenchmarkDiffRowViewModel<IntegrityDiffItem>) => {
    const sorted = sortRowsByNameSimilarity(
      row.raw.integrityName,
      undefined,
      (m) => (integrityColByRow.get(m.sheetRowNumber ?? 0) ?? null) === null
    );
    return buildPickerOptions(sorted, (m) => {
      const rowNum = m.sheetRowNumber ?? 0;
      const rowVal = integrityColByRow.get(rowNum) ?? null;
      const maskVal = rowNum > 0 ? loadedData.boldMask?.[rowNum - 1]?.[integrityColIdx] : undefined;
      const estimateTag =
        rowVal !== null && maskVal === false
          ? lang === 'de'
            ? ', Schätzwert'
            : ', Estimate'
          : '';
      return rowVal !== null
        ? `${formatExactScore(rowVal, lang)}${estimateTag}`
        : lang === 'de'
        ? 'leer'
        : 'empty';
    });
  };

  const getFreeApiPickerOptions = (item: FreeApiDiffItem) => {
    const sorted = sortRowsByNameSimilarity(
      item.displayName,
      item.publisher || undefined,
      (m) => {
        const rowNum = m.sheetRowNumber ?? 0;
        const src = String(loadedData.rawRows?.[rowNum - 1]?.[freeApiCols.colApiModelSource] ?? '');
        return !/\bfree\b|nvidia/i.test(src);
      }
    );
    return buildPickerOptions(sorted, (m) => {
      const rowNum = m.sheetRowNumber ?? 0;
      const src = String(
        loadedData.rawRows?.[rowNum - 1]?.[freeApiCols.colApiModelSource] ?? ''
      ).trim();
      const apiId = String(
        loadedData.rawRows?.[rowNum - 1]?.[freeApiCols.colApiModelName] ?? ''
      ).trim();
      if (src && apiId) return `${src}: ${apiId}`;
      if (apiId) return apiId;
      if (src) return src;
      return lang === 'de' ? 'API leer' : 'API empty';
    });
  };

  const resolveCompanyFlagAndName = (rawCompany: string) => {
    const needle = (rawCompany || '').trim().toLowerCase();
    if (needle) {
      const match = loadedData.allModels.find(
        (m) =>
          m.companyName.toLowerCase() === needle ||
          m.companyName.toLowerCase().includes(needle) ||
          needle.includes(m.companyName.toLowerCase())
      );
      if (match) {
        return {
          companyName: match.companyName,
          flag: match.flag || getCompanyMeta(rawCompany).flag,
        };
      }
    }
    const meta = getCompanyMeta(rawCompany || 'Unknown');
    return { companyName: rawCompany || meta.name, flag: meta.flag };
  };

  const handlePrepareSheetUpdates = () => {
    setWriteError(null);
    setWriteSuccess(null);

    const changes: PendingSheetCellChange[] = [];

    if (effectiveDiffReport) {
      for (const item of actionablePriceDiffs) {
        if (!selectedPriceIds[item.modelId] || item.sheetRowNumber < minHistoryRow) continue;

        if (
          (item.deStatus === 'changed' || (item.deStatus === 'missing' && Boolean(item.liveDe))) &&
          item.currentDe !== item.liveDe
        ) {
          changes.push({
            cellRef: `${colDeLetter}${item.sheetRowNumber}`,
            label: `${item.displayName} (${item.lab} · DE)`,
            before: item.currentDe || (lang === 'de' ? '(leer)' : '(empty)'),
            after: item.liveDe || (lang === 'de' ? '(leer — abgelöst)' : '(empty — superseded)'),
            range: `${quoteSheetTitle(sheetTitle)}!${colDeLetter}${item.sheetRowNumber}`,
            value: item.liveDe,
            kind: 'price',
          });
        }

        if (
          colUsIdx !== null &&
          colUsLetter &&
          (item.usStatus === 'changed' || (item.usStatus === 'missing' && Boolean(item.liveUs))) &&
          item.currentUs !== item.liveUs
        ) {
          changes.push({
            cellRef: `${colUsLetter}${item.sheetRowNumber}`,
            label: `${item.displayName} (${item.lab} · US)`,
            before: item.currentUs || (lang === 'de' ? '(leer)' : '(empty)'),
            after: item.liveUs || (lang === 'de' ? '(leer — abgelöst)' : '(empty — superseded)'),
            range: `${quoteSheetTitle(sheetTitle)}!${colUsLetter}${item.sheetRowNumber}`,
            value: item.liveUs,
            kind: 'price',
          });
        }
      }
    }

    const pendingClearChanges: PendingSheetCellChange[] = [];

    const pushBenchmarkExistingChange = (params: {
      kind: PendingSheetCellChange['kind'];
      sourceId: string;
      sourceName: string;
      prefix: string;
      colIdx: number;
      colLetter: string;
      liveScore: number;
      defaultDecimals: number;
      scoreDecimals?: number;
      target: ResolvedBenchmarkTarget;
      previousSheetRowNumber?: number | null;
      hasSeparateRawCol?: boolean;
      itemMatchedModelId: string | null;
      isManualAssignment: boolean;
      applyBold?: boolean;
      graduationReleaseDate?: string;
      graduationReleaseName?: string;
      graduationAaModelName?: string;
    }) => {
      if (!params.target.sheetRowNumber || params.target.sheetRowNumber < minHistoryRow) return;
      const sheetModel = sheetRowByNumber.get(params.target.sheetRowNumber);
      const scoreDec = params.scoreDecimals ?? params.defaultDecimals;
      const isFutureForecastRow = Boolean(sheetModel?.isFuture);
      const imputedCmp =
        params.target.currentScore === null &&
        typeof params.target.imputedScore === 'number' &&
        Number.isFinite(params.target.imputedScore)
          ? formatImputedComparison(params.target.imputedScore, params.liveScore, lang, {
              rescaleLiveIntegrityRaw: params.target.isIntegrityRawScale,
              decimals: params.target.isIntegrityRawScale ? 1 : Math.max(1, scoreDec),
            })
          : null;

      let forecastDeltaSuffix = '';
      if (isFutureForecastRow && params.target.currentScore !== null) {
        const rawDelta = params.liveScore - params.target.currentScore;
        const roundedDelta = Number(rawDelta.toFixed(Math.max(1, scoreDec)));
        const formattedAbs = formatExactScore(Math.abs(roundedDelta), lang, Math.min(1, scoreDec));
        const signedDelta =
          roundedDelta > 0
            ? `+${formattedAbs}`
            : roundedDelta < 0
            ? `-${formattedAbs}`
            : `±${formattedAbs}`;
        forecastDeltaSuffix =
          lang === 'de'
            ? ` [🔮→Veröffentlicht · Δ ${signedDelta} · wird chronologisch einsortiert]`
            : ` [🔮→Released · Δ ${signedDelta} · moved chronologically]`;
      } else if (isFutureForecastRow && imputedCmp) {
        forecastDeltaSuffix =
          lang === 'de'
            ? ` [🔮→Veröffentlicht · Δ ${imputedCmp.pointFormatted} vs. Imp · wird chronologisch einsortiert]`
            : ` [🔮→Released · Δ ${imputedCmp.pointFormatted} vs. Imp · moved chronologically]`;
      } else if (isFutureForecastRow) {
        forecastDeltaSuffix =
          lang === 'de'
            ? ' [🔮→Veröffentlicht · wird chronologisch einsortiert]'
            : ' [🔮→Released · moved chronologically]';
      }
      const beforeFormatted =
        params.target.currentScore !== null
          ? isFutureForecastRow
            ? `~${formatExactScore(params.target.currentScore, lang)} (${
                lang === 'de' ? 'Prognose' : 'Forecast'
              })`
            : formatExactScore(params.target.currentScore, lang)
          : lang === 'de'
          ? '(leer)'
          : '(empty)';
      let imputedComparisonNote: string | undefined;
      let imputedIsLargeDiff: boolean | undefined;
      if (imputedCmp) {
        const impStr = formatExactScore(imputedCmp.imputedScore, lang, imputedCmp.displayDecimals);
        const liveCmpStr = formatExactScore(
          imputedCmp.comparableLiveScore,
          lang,
          imputedCmp.displayDecimals
        );
        imputedIsLargeDiff = imputedCmp.isLargeDiff;
        const impLabelDe = isFutureForecastRow
          ? 'Bisher imputiert (Prognose)'
          : 'Bisher imputiert';
        const impLabelEn = isFutureForecastRow
          ? 'Previously imputed (Forecast)'
          : 'Previously imputed';
        if (imputedCmp.isIntegrityRescaled) {
          imputedComparisonNote =
            lang === 'de'
              ? `${impLabelDe} (0–100): ${impStr} → ${liveCmpStr} (Δ ${imputedCmp.pointFormatted} Pkt. / ${imputedCmp.pctFormatted})`
              : `${impLabelEn} (0–100): ${impStr} → ${liveCmpStr} (Δ ${imputedCmp.pointFormatted} pts / ${imputedCmp.pctFormatted})`;
        } else {
          imputedComparisonNote =
            lang === 'de'
              ? `${impLabelDe}: ${impStr} → ${liveCmpStr} (Δ ${imputedCmp.pointFormatted} Pkt. / ${imputedCmp.pctFormatted})`
              : `${impLabelEn}: ${impStr} → ${liveCmpStr} (Δ ${imputedCmp.pointFormatted} pts / ${imputedCmp.pctFormatted})`;
        }
      }
      const shouldBold = Boolean(params.applyBold || isFutureForecastRow);
      changes.push({
        cellRef: `${params.colLetter}${params.target.sheetRowNumber}`,
        label: `${params.prefix}: ${params.sourceName} → ${
          params.target.matchedDisplayName || params.sourceName
        }${forecastDeltaSuffix}`,
        before: beforeFormatted,
        beforeIsBold: isFutureForecastRow ? false : params.target.currentIsBold,
        after: formatExactScore(params.liveScore, lang, scoreDec),
        ...(shouldBold ? { afterIsBold: true, applyBold: true } : {}),
        ...(imputedComparisonNote
          ? { imputedComparisonNote, imputedIsLargeDiff }
          : {}),
        ...(isFutureForecastRow
          ? {
              clearForecastTint: true,
              isForecastToActual: true,
              ...(params.graduationReleaseDate
                ? { graduationReleaseDate: params.graduationReleaseDate }
                : {}),
              ...(params.graduationReleaseName
                ? { graduationReleaseName: params.graduationReleaseName }
                : {}),
              ...(params.graduationAaModelName
                ? { graduationAaModelName: params.graduationAaModelName }
                : {}),
            }
          : {}),
        range: `${quoteSheetTitle(sheetTitle)}!${params.colLetter}${params.target.sheetRowNumber}`,
        value: params.liveScore,
        kind: params.kind,
        sourceId: params.sourceId,
        sheetRowNumber: params.target.sheetRowNumber,
        col0Based: params.colIdx,
        numberFormatPattern: decimalsToPattern(params.liveScore, scoreDec),
        matchedModelId: sheetModel?.id ?? params.itemMatchedModelId ?? undefined,
        matchedDisplayName: sheetModel?.displayName ?? params.target.matchedDisplayName ?? undefined,
        isManualAssignment: params.isManualAssignment,
      });

      // When reassigning an already-matched benchmark entry to a different Sheet row,
      // automatically offer to clear the stale value on the previous row so it is never duplicated.
      const prevRow = params.previousSheetRowNumber;
      if (
        typeof prevRow === 'number' &&
        prevRow >= minHistoryRow &&
        prevRow !== params.target.sheetRowNumber
      ) {
        const prevModel = sheetRowByNumber.get(prevRow);
        if (!prevModel?.isFuture) {
          const prevCellVal = parseMonitorCellNumber(
            loadedData.rawRows?.[prevRow - 1]?.[params.colIdx]
          );
          const prevIsBold = loadedData.boldMask?.[prevRow - 1]?.[params.colIdx] ?? null;
          const canSafelyClear =
            prevCellVal !== null &&
            Number.isFinite(prevCellVal) &&
            (params.hasSeparateRawCol !== false || prevIsBold === true);
          if (canSafelyClear) {
            const prevName = prevModel?.displayName || prevModel?.name || `Row ${prevRow}`;
            pendingClearChanges.push({
              cellRef: `${params.colLetter}${prevRow}`,
              label:
                lang === 'de'
                  ? `${params.prefix}: ${prevName} (alte Zuordnung leeren)`
                  : `${params.prefix}: ${prevName} (clear previous row)`,
              before: formatExactScore(prevCellVal, lang, scoreDec),
              beforeIsBold: prevIsBold,
              after: lang === 'de' ? '(leer — umgehängt)' : '(empty — reassigned)',
              range: `${quoteSheetTitle(sheetTitle)}!${params.colLetter}${prevRow}`,
              value: '',
              kind: params.kind,
              sourceId: params.sourceId,
              sheetRowNumber: prevRow,
              col0Based: params.colIdx,
              isManualAssignment: false,
              isClearCell: true,
            });
          }
        }
      }
    };

    const releasedRowsSnapshot: SheetRowDateEntry[] = loadedData.allModels
      .filter((m) => !m.isFuture && typeof m.sheetRowNumber === 'number')
      .map((m) => ({
        sheetRowNumber: m.sheetRowNumber as number,
        releaseDate: m.releaseDate,
        hasConcreteReleaseDate: m.hasConcreteReleaseDate,
      }));

    const pushBenchmarkNewRowInsert = (params: {
      kind: 'vals' | 'simpleBench';
      sourceId: string;
      sourceName: string;
      companyRaw: string;
      releaseDate: string;
      prefix: string;
      colIdx: number;
      colLetter: string;
      liveScore: number;
      scoreDecimals?: number;
      defaultDecimals: number;
    }) => {
      const scoreDec = params.scoreDecimals ?? params.defaultDecimals;
      const numberFormatPattern = decimalsToPattern(params.liveScore, scoreDec);
      const companyMeta = resolveCompanyFlagAndName(params.companyRaw);
      const placement = findChronologicalReleasedInsertRow({
        targetReleaseDate: params.releaseDate,
        releasedRows: releasedRowsSnapshot,
        firstReleasedHistoryRow,
      });
      const targetRow = placement.insertAtRow1Based;
      changes.push({
        cellRef: `${params.colLetter}${targetRow}-NEW`,
        label: `${params.prefix}: ${params.sourceName} (${companyMeta.companyName})`,
        before: lang === 'de' ? '(neues Modell)' : '(new model)',
        beforeIsBold: false,
        after: formatExactScore(params.liveScore, lang, scoreDec),
        afterIsBold: true,
        range: `${quoteSheetTitle(sheetTitle)}!${params.colLetter}${targetRow}`,
        value: params.liveScore,
        kind: params.kind,
        sourceId: params.sourceId,
        col0Based: params.colIdx,
        applyBold: true,
        numberFormatPattern,
        isNewRowInsert: true,
        newRowSpec: {
          insertAtRow1Based: targetRow,
          canonicalName: params.sourceName,
          companyName: companyMeta.companyName,
          releaseDate: params.releaseDate,
          targetCol0Based: params.colIdx,
          targetValue: params.liveScore,
          numberFormatPattern,
        },
      });
    };

    if (effectiveAaDiffReport) {
      const aaHasSeparateRaw: Record<AaMetricKey, boolean> = {
        iq:
          typeof layout?.colActCodeReasonRaw === 'number' &&
          layout.colActCodeReasonRaw !== layout.colActCodeReason,
        nonHallucination:
          typeof layout?.colNonHallucinationRaw === 'number' &&
          layout.colNonHallucinationRaw !== layout.colNonHallucination,
        accuracy:
          typeof layout?.colScienceKnowledgeRaw === 'number' &&
          layout.colScienceKnowledgeRaw !== layout.colScienceKnowledge,
        mmmuPro:
          typeof layout?.colMmmuProOldRaw === 'number' &&
          layout.colMmmuProOldRaw !== layout.colMmmuProOld,
        mlcr:
          typeof layout?.colMedReasoningRaw === 'number' &&
          layout.colMedReasoningRaw !== layout.colMedReasoning,
        excelAgent:
          typeof layout?.colExcelAgentRaw === 'number' &&
          layout.colExcelAgentRaw !== layout.colExcelAgent,
      };
      for (const { item, target, mDiff } of selectedAaCellEntries) {
        const colIdx = aaColByMetric[mDiff.metric];
        const colLetter = columnIndexToA1(colIdx);
        const metricLabel = AA_METRIC_LABELS[mDiff.metric].short;
        const isTextOnlyZero = mDiff.metric === 'mmmuPro' && mDiff.liveScore === 0;
        pushBenchmarkExistingChange({
          kind: 'aa',
          sourceId: item.aaId,
          sourceName: `${item.aaName} (${metricLabel})`,
          prefix: 'AA',
          colIdx,
          colLetter,
          liveScore: mDiff.liveScore as number,
          defaultDecimals: isTextOnlyZero ? 0 : 1,
          scoreDecimals: isTextOnlyZero ? 0 : 1,
          target: {
            sheetRowNumber: target.sheetRowNumber,
            matchedDisplayName: target.matchedDisplayName,
            currentScore: mDiff.currentScore,
            currentIsBold: mDiff.currentIsBold,
            imputedScore: mDiff.imputedScore,
          },
          previousSheetRowNumber: item.sheetRowNumber,
          hasSeparateRawCol: aaHasSeparateRaw[mDiff.metric],
          itemMatchedModelId: item.matchedModelId,
          isManualAssignment: typeof aaManualOverrides[item.aaId] === 'number',
          applyBold: !isTextOnlyZero,
          graduationReleaseName: (
            item.releaseName ||
            item.aaName.replace(/\s*\([^)]+\)\s*$/, '')
          ).trim(),
          graduationAaModelName: item.aaName.trim(),
        });
      }
    }

    if (effectiveGdpxDiffReport) {
      const gdpxHasSeparateRaw =
        typeof layout?.colTrickQuestionsRaw === 'number' &&
        layout.colTrickQuestionsRaw !== layout.colTrickQuestions;
      for (const item of selectedGdpxItems) {
        const target = resolveGdpxTarget(item, gdpxSel.manualRowOverrides);
        pushBenchmarkExistingChange({
          kind: 'gdpx',
          sourceId: item.gdpxId,
          sourceName: item.gdpxName,
          prefix: 'GDPx',
          colIdx: gdpxColIdx,
          colLetter: gdpxColLetter,
          liveScore: item.liveScore,
          defaultDecimals: 1,
          scoreDecimals: item.scoreDecimals,
          target,
          previousSheetRowNumber: item.sheetRowNumber,
          hasSeparateRawCol: gdpxHasSeparateRaw,
          itemMatchedModelId: item.matchedModelId,
          isManualAssignment: typeof gdpxSel.manualRowOverrides[item.gdpxId] === 'number',
          applyBold: true,
          graduationReleaseName: item.gdpxName.replace(/\s*\([^)]+\)\s*$/, '').trim(),
        });
      }
    }

    if (effectiveValsDiffReport) {
      const valsPrefix = effectiveValsDiffReport.versionLabel
        ? `Vals ${effectiveValsDiffReport.versionLabel}`
        : 'Vals';
      const valsHasSeparateRaw =
        typeof layout?.colEconLegalRaw === 'number' &&
        layout.colEconLegalRaw !== layout.colEconLegal;
      const valsArchiveColsByVer = new Map<string, number>();
      for (const ac of layout?.archiveColumns?.vals ?? []) {
        const key = ac.versionTag.trim().toLowerCase().replace(/\.0$/, '');
        if (key) valsArchiveColsByVer.set(key, ac.colIndex);
      }

      for (const item of selectedValsItems) {
        const target = resolveValsTarget(item, valsSel.manualRowOverrides);
        if (item.archiveOnlyVersion) {
          const scoreEntries = Object.entries(
            item.archiveScores && Object.keys(item.archiveScores).length > 0
              ? item.archiveScores
              : { [item.archiveOnlyVersion]: item.liveScore }
          ).filter((e): e is [string, number] => typeof e[1] === 'number' && Number.isFinite(e[1]));

          const primaryArchColIdx =
            valsArchiveColsByVer.get(item.archiveOnlyVersion.toLowerCase().replace(/\.0$/, '')) ??
            null;

          if (target.isNewRowInsert) {
            if (primaryArchColIdx !== null) {
              pushBenchmarkNewRowInsert({
                kind: 'vals',
                sourceId: item.valsId,
                sourceName: item.valsName,
                companyRaw: item.company,
                releaseDate: new Date().toISOString().slice(0, 10),
                prefix: `Vals ${item.archiveOnlyVersion}`,
                colIdx: primaryArchColIdx,
                colLetter: columnIndexToA1(primaryArchColIdx),
                liveScore: item.liveScore,
                scoreDecimals: item.scoreDecimals,
                defaultDecimals: 2,
              });
            }
          } else {
            for (const [ver, sc] of scoreEntries) {
              const colIdx = valsArchiveColsByVer.get(ver.toLowerCase().replace(/\.0$/, ''));
              if (colIdx === undefined) continue;
              pushBenchmarkExistingChange({
                kind: 'vals',
                sourceId: item.valsId,
                sourceName: item.valsName,
                prefix: `Vals ${ver}`,
                colIdx,
                colLetter: columnIndexToA1(colIdx),
                liveScore: sc,
                defaultDecimals: 2,
                scoreDecimals: 2,
                target,
                previousSheetRowNumber: item.sheetRowNumber,
                hasSeparateRawCol: true,
                itemMatchedModelId: item.matchedModelId,
                isManualAssignment: typeof valsSel.manualRowOverrides[item.valsId] === 'number',
                applyBold: true,
              });
            }
          }
          continue;
        }

        if (target.isNewRowInsert) {
          pushBenchmarkNewRowInsert({
            kind: 'vals',
            sourceId: item.valsId,
            sourceName: item.valsName,
            companyRaw: item.company,
            releaseDate: new Date().toISOString().slice(0, 10),
            prefix: valsPrefix,
            colIdx: valsColIdx,
            colLetter: valsColLetter,
            liveScore: item.liveScore,
            scoreDecimals: item.scoreDecimals,
            defaultDecimals: 2,
          });
        } else {
          pushBenchmarkExistingChange({
            kind: 'vals',
            sourceId: item.valsId,
            sourceName: item.valsName,
            prefix: valsPrefix,
            colIdx: valsColIdx,
            colLetter: valsColLetter,
            liveScore: item.liveScore,
            defaultDecimals: 2,
            scoreDecimals: item.scoreDecimals,
            target,
            previousSheetRowNumber: item.sheetRowNumber,
            hasSeparateRawCol: valsHasSeparateRaw,
            itemMatchedModelId: item.matchedModelId,
            isManualAssignment: typeof valsSel.manualRowOverrides[item.valsId] === 'number',
            applyBold: true,
            graduationReleaseName: item.valsName.replace(/\s*\([^)]+\)\s*$/, '').trim(),
          });
        }
      }
    }

    if (effectiveSimpleBenchDiffReport) {
      const sbHasSeparateRaw =
        typeof layout?.colTrickOldRaw === 'number' &&
        layout.colTrickOldRaw !== layout.colTrickOld;
      for (const item of selectedSimpleBenchItems) {
        const target = resolveSimpleBenchTarget(item, sbSel.manualRowOverrides);
        if (target.isNewRowInsert) {
          const releaseDate =
            item.dateAdded && /^\d{4}-\d{2}-\d{2}$/.test(item.dateAdded)
              ? item.dateAdded
              : new Date().toISOString().slice(0, 10);
          pushBenchmarkNewRowInsert({
            kind: 'simpleBench',
            sourceId: item.simpleBenchId,
            sourceName: item.simpleBenchName,
            companyRaw: item.organization,
            releaseDate,
            prefix: 'SimpleBench',
            colIdx: simpleBenchColIdx,
            colLetter: simpleBenchColLetter,
            liveScore: item.liveScore,
            scoreDecimals: item.scoreDecimals,
            defaultDecimals: 1,
          });
        } else {
          pushBenchmarkExistingChange({
            kind: 'simpleBench',
            sourceId: item.simpleBenchId,
            sourceName: item.simpleBenchName,
            prefix: 'SimpleBench',
            colIdx: simpleBenchColIdx,
            colLetter: simpleBenchColLetter,
            liveScore: item.liveScore,
            defaultDecimals: 1,
            scoreDecimals: item.scoreDecimals,
            target,
            previousSheetRowNumber: item.sheetRowNumber,
            hasSeparateRawCol: sbHasSeparateRaw,
            itemMatchedModelId: item.matchedModelId,
            isManualAssignment: typeof sbSel.manualRowOverrides[item.simpleBenchId] === 'number',
            applyBold: true,
            graduationReleaseDate:
              item.dateAdded && /^\d{4}-\d{2}-\d{2}$/.test(item.dateAdded)
                ? item.dateAdded
                : undefined,
            graduationReleaseName: item.simpleBenchName.replace(/\s*\([^)]+\)\s*$/, '').trim(),
          });
        }
      }
    }

    if (effectiveIntegrityDiffReport) {
      const integrityHasSeparateRaw =
        typeof layout?.colIntegrityRaw === 'number' &&
        layout.colIntegrityRaw !== layout.colIntegrity;
      for (const item of selectedIntegrityItems) {
        const target = resolveIntegrityTarget(item, intSel.manualRowOverrides);
        pushBenchmarkExistingChange({
          kind: 'integrity',
          sourceId: item.integrityId,
          sourceName: item.integrityName,
          prefix: 'Integrity',
          colIdx: integrityColIdx,
          colLetter: integrityColLetter,
          liveScore: item.liveScore,
          defaultDecimals: 1,
          scoreDecimals: item.scoreDecimals,
          target,
          previousSheetRowNumber: item.sheetRowNumber,
          hasSeparateRawCol: integrityHasSeparateRaw,
          itemMatchedModelId: item.matchedModelId,
          isManualAssignment: typeof intSel.manualRowOverrides[item.integrityId] === 'number',
          applyBold: true,
          graduationReleaseName: item.integrityName.replace(/\s*\([^)]+\)\s*$/, '').trim(),
        });
      }
    }

    if (effectiveFreeApiDiffReport) {
      const quotedTitle = quoteSheetTitle(sheetTitle);
      const colSpecs: Array<{
        colIdx: number;
        fieldLabel: string;
        allowEmpty?: boolean;
        getCur: (t: ResolvedFreeApiTarget) => string;
        getNext: (it: FreeApiDiffItem, t: ResolvedFreeApiTarget) => string;
      }> = [
        {
          colIdx: freeApiCols.colStoryline,
          fieldLabel: 'Storyline',
          allowEmpty: true,
          getCur: (t) => t.currentStoryline,
          getNext: (_it, t) => t.proposedStoryline,
        },
        {
          colIdx: freeApiCols.colApiLink,
          fieldLabel: 'API Link',
          getCur: (t) => t.currentApiLink,
          getNext: (it) => it.proposedApiLink,
        },
        {
          colIdx: freeApiCols.colApiModelName,
          fieldLabel: 'API Model',
          getCur: (t) => t.currentApiModelId,
          getNext: (it) => it.proposedApiModelId,
        },
        {
          colIdx: freeApiCols.colApiModelSource,
          fieldLabel: 'API Provider',
          getCur: (t) => t.currentApiSource,
          getNext: (it) => it.proposedApiSource,
        },
        {
          colIdx: freeApiCols.colApiEndpointUrl,
          fieldLabel: 'Endpoint URL',
          getCur: (t) => t.currentApiEndpointUrl,
          getNext: (it) => it.proposedApiEndpointUrl,
        },
      ];

      for (const item of selectedFreeApiItems) {
        const target = resolveFreeApiTarget(item);
        if (!target.sheetRowNumber || target.sheetRowNumber < minHistoryRow) continue;
        const sheetModel = sheetRowByNumber.get(target.sheetRowNumber);
        const isManual = typeof freeApiManualOverrides[item.entryId] === 'number';
        for (const spec of colSpecs) {
          const curVal = spec.getCur(target).trim();
          const nextVal = spec.getNext(item, target).trim();
          if (curVal === nextVal) continue;
          if (!nextVal && !spec.allowEmpty && item.status !== 'deprecated_in_sheet') continue;
          const colLetter = columnIndexToA1(spec.colIdx);
          changes.push({
            cellRef: `${colLetter}${target.sheetRowNumber}`,
            label: `Free API (${spec.fieldLabel}): ${target.matchedDisplayName || item.displayName}`,
            before: curVal || (lang === 'de' ? '(leer)' : '(empty)'),
            after: nextVal || (lang === 'de' ? '(leer)' : '(empty)'),
            range: `${quotedTitle}!${colLetter}${target.sheetRowNumber}`,
            value: nextVal,
            kind: 'freeApi',
            sourceId: item.entryId,
            sheetRowNumber: target.sheetRowNumber,
            col0Based: spec.colIdx,
            matchedModelId: sheetModel?.id ?? item.matchedModelId ?? undefined,
            matchedDisplayName: sheetModel?.displayName ?? target.matchedDisplayName ?? undefined,
            isManualAssignment: isManual,
          });
        }
      }
    }

    if (pendingClearChanges.length > 0) {
      const writtenRanges = new Set(changes.map((c) => c.range));
      const seenClearRanges = new Set<string>();
      for (const cc of pendingClearChanges) {
        if (writtenRanges.has(cc.range) || seenClearRanges.has(cc.range)) continue;
        seenClearRanges.add(cc.range);
        changes.push(cc);
      }
    }

    if (changes.length === 0) {
      setWriteError(
        lang === 'de'
          ? 'Keine gültigen Änderungen ausgewählt. Bei neuen Modellen bitte zuerst ein Zielmodell zuordnen oder „Als neues Modell ergänzen“ wählen.'
          : 'No valid updates selected. For unmatched models, please assign a target model or choose "Add as new model".'
      );
      return;
    }

    setPendingWrite(changes);
  };

  const handleConfirmSheetWrite = async (overrideChanges?: PendingSheetCellChange[]) => {
    const effectivePending = overrideChanges ?? pendingWrite;
    if (!effectivePending || effectivePending.length === 0 || !accessToken) return;
    setIsWriting(true);
    setWriteError(null);
    setWriteSuccess(null);

    let didMutateSheet = false;
    try {
      const targetSheetId = loadedData.activeSheetId ?? MAIN_SHEET_GID;
      const existingUpdates = effectivePending.filter((c) => !c.isNewRowInsert);
      const newRowInserts = effectivePending.filter((c) => c.isNewRowInsert && c.newRowSpec);

      const sheetRowByNumber = new Map<number, (typeof loadedData.allModels)[number]>();
      for (const m of loadedData.allModels) {
        if (typeof m.sheetRowNumber === 'number') {
          sheetRowByNumber.set(m.sheetRowNumber, m);
        }
      }

      // Detect Future (🔮) rows that are receiving real measured benchmark scores -> graduate them
      // out of the Future block into normal chronologically sorted Released rows!
      const BENCHMARK_GRADUATION_KINDS = new Set([
        'aa',
        'gdpx',
        'integrity',
        'vals',
        'simpleBench',
      ]);
      const graduatingFutureRowSet = new Set<number>();
      for (const c of existingUpdates) {
        if (
          !c.isClearCell &&
          c.isForecastToActual === true &&
          typeof c.sheetRowNumber === 'number' &&
          BENCHMARK_GRADUATION_KINDS.has(c.kind) &&
          sheetRowByNumber.get(c.sheetRowNumber)?.isFuture
        ) {
          graduatingFutureRowSet.add(c.sheetRowNumber);
        }
      }

      const normalExistingUpdates = existingUpdates.filter(
        (c) => !(typeof c.sheetRowNumber === 'number' && graduatingFutureRowSet.has(c.sheetRowNumber))
      );
      const graduatingFutureRows = Array.from(graduatingFutureRowSet).sort((a, b) => b - a);

      let totalUpdatedCells = 0;
      let insertedRowsCount = 0;
      let graduatedRowsCount = 0;
      const graduatedRowMap = new Map<number, number>();

      // 1. Update normal (already-released) existing rows FIRST before row shifts
      if (normalExistingUpdates.length > 0) {
        const maxUpdateCol = normalExistingUpdates.reduce(
          (acc, c) => (typeof c.col0Based === 'number' && c.col0Based > acc ? c.col0Based : acc),
          0
        );
        if (maxUpdateCol >= 40) {
          await ensureSheetColumnCount(
            activeSpreadsheetId,
            targetSheetId,
            maxUpdateCol + 1,
            accessToken
          );
        }
        const updates: CellUpdateSpec[] = normalExistingUpdates.map((c) => ({
          range: c.range,
          value: c.value,
        }));
        const res = await batchUpdateSheetCells(activeSpreadsheetId, updates, accessToken);
        didMutateSheet = true;
        totalUpdatedCells += res.totalUpdatedCells;

        const formatSpecs: CellBoldSpec[] = normalExistingUpdates
          .filter(
            (c) =>
              !c.isClearCell &&
              (c.applyBold || c.numberFormatPattern || c.clearForecastTint) &&
              typeof c.sheetRowNumber === 'number' &&
              typeof c.col0Based === 'number'
          )
          .map((c) => ({
            row1Based: c.sheetRowNumber as number,
            col0Based: c.col0Based as number,
            ...(c.applyBold ? { bold: true } : {}),
            ...(c.clearForecastTint ? { clearForecastTint: true } : {}),
            ...(c.numberFormatPattern ? { numberFormatPattern: c.numberFormatPattern } : {}),
          }));

        if (formatSpecs.length > 0) {
          await applyCellsBoldFormatting(
            activeSpreadsheetId,
            targetSheetId,
            formatSpecs,
            accessToken
          );
        }
      }

      // 2. Shared column layout & released template formula inspection for Graduation + New Row Inserts
      const colNameLabelIdx = layout?.colNameLabel ?? 1;
      const colCreatorYearIdx = layout?.colCreatorYear ?? 2;
      const colStorylineIdx = layout?.colStoryline ?? 14;
      const colChatLinkIdx = layout?.colChatLink ?? 15;
      const colApiLinkIdx = layout?.colApiLink ?? 16;
      const colModelNameIdx = layout?.colModelName ?? 18;
      const colReleaseIdx = layout?.colReleaseDate ?? 25;
      const colCreatorIdx = layout?.colModelCreator ?? 26;
      const colAaModelNameIdx = layout?.colAaModelName ?? 34;
      const colApiModelNameIdx =
        layout?.colApiModelName ?? Math.max(41, (layout?.colFlag ?? 55) + 2);
      const colApiModelSourceIdx = layout?.colApiModelSource ?? colApiModelNameIdx + 1;
      const colApiEndpointUrlIdx = layout?.colApiEndpointUrl ?? colApiModelNameIdx + 2;

      const colCreatorYearLetter = columnIndexToA1(colCreatorYearIdx);
      const colModelNameLetter = columnIndexToA1(colModelNameIdx);
      const colReleaseLetter = columnIndexToA1(colReleaseIdx);
      const colCreatorLetter = columnIndexToA1(colCreatorIdx);

      const colOldScoreIdx = layout?.colOldScore ?? -1;

      let workingFirstReleasedRow = firstReleasedHistoryRow;
      let workingFutureRowNums = loadedData.allModels
        .filter((m) => m.isFuture && typeof m.sheetRowNumber === 'number')
        .map((m) => m.sheetRowNumber as number)
        .sort((a, b) => a - b);
      let workingReleasedRows: SheetRowDateEntry[] = loadedData.allModels
        .filter((m) => !m.isFuture && typeof m.sheetRowNumber === 'number')
        .map((m) => ({
          sheetRowNumber: m.sheetRowNumber as number,
          releaseDate: m.releaseDate,
          hasConcreteReleaseDate: m.hasConcreteReleaseDate,
        }));
      const initialLastReleasedRow =
        workingReleasedRows.length > 0
          ? Math.max(...workingReleasedRows.map((r) => r.sheetRowNumber))
          : firstReleasedHistoryRow;
      const templateFormulaAbsRow = new Map<number, number>();
      if (graduatingFutureRows.length > 0 || newRowInserts.length > 0) {
        try {
          const lookupBoundaryCol =
            typeof layout?.colCompany === 'number' && layout.colCompany > 40
              ? layout.colCompany - 1
              : 58;
          const maxInspectCol = lookupBoundaryCol;
          const templateEndRow = Math.min(initialLastReleasedRow, firstReleasedHistoryRow + 14);
          const templateRows = await fetchMultiRowFormulas(
            activeSpreadsheetId,
            sheetTitle,
            firstReleasedHistoryRow,
            Math.max(firstReleasedHistoryRow, templateEndRow),
            accessToken,
            columnIndexToA1(maxInspectCol)
          );
          for (let rowOffset = 0; rowOffset < templateRows.length; rowOffset++) {
            const trow = templateRows[rowOffset] || [];
            for (let colIdx = 0; colIdx < trow.length; colIdx++) {
              if (colIdx === colOldScoreIdx) continue;
              if (!templateFormulaAbsRow.has(colIdx) && String(trow[colIdx] || '').startsWith('=')) {
                templateFormulaAbsRow.set(colIdx, firstReleasedHistoryRow + rowOffset);
              }
            }
          }
        } catch {
          // If reading template formulas fails, proceed safely without copying formulas
        }
      }

      const benchmarkCols = [
        aaColByMetric.iq,
        aaColByMetric.nonHallucination,
        aaColByMetric.accuracy,
        aaColByMetric.mmmuPro,
        aaColByMetric.mlcr,
        aaColByMetric.excelAgent,
        gdpxColIdx,
        valsColIdx,
        simpleBenchColIdx,
        integrityColIdx,
      ];

      const quotedTitle = quoteSheetTitle(sheetTitle);
      const rowOps: Array<{ type: 'insert' | 'delete'; row: number }> = [];
      const resolveLiveTemplateRowAfterInsert = (
        origAbsRow: number,
        currentInsertRow: number
      ): number => {
        let shifted = origAbsRow;
        for (const op of rowOps) {
          if (op.type === 'insert' && op.row <= shifted) shifted += 1;
          else if (op.type === 'delete' && op.row < shifted) shifted -= 1;
        }
        if (currentInsertRow <= shifted) shifted += 1;
        return shifted;
      };
      const todayIso = new Date().toISOString().slice(0, 10);

      // 2a. Graduate any 🔮 Future rows receiving real benchmarks into clean, chronologically sorted Released rows
      const existingCompaniesForResearch: Array<{ name: string; flag: string; domain?: string }> = [];
      if (graduatingFutureRows.length > 0) {
        const seenComp = new Set<string>();
        for (const m of loadedData.allModels) {
          const cleanName = (m.companyName || '').trim();
          if (!cleanName) continue;
          const low = cleanName.toLowerCase();
          if (seenComp.has(low)) continue;
          seenComp.add(low);
          existingCompaniesForResearch.push({
            name: cleanName,
            flag: m.flag || '',
            domain: m.companyDomain || undefined,
          });
        }
      }

      const isStaleRumorOrStealthUrl = (url: string): boolean => {
        const low = (url || '').trim().toLowerCase();
        if (!low) return true;
        return (
          low.includes('models.dev') ||
          low.includes('opencode.ai') ||
          low.includes('huggingface.co') ||
          low.includes('lmarena.ai') ||
          low.includes('x.com/') ||
          low.includes('twitter.com/') ||
          low.includes('reddit.com/')
        );
      };

      const isStaleStealthApiMeta = (source: string, endpoint: string): boolean => {
        const srcLow = (source || '').trim().toLowerCase();
        const epLow = (endpoint || '').trim().toLowerCase();
        return srcLow.includes('stealth') || epLow.includes('opencode.ai');
      };

      const graduationBenchMappings: Array<{
        key: keyof NewModelRowDraft['benchmarks'];
        colIdx: number;
        defaultDecimals: number;
      }> = [
        { key: 'iq', colIdx: aaColByMetric.iq, defaultDecimals: 1 },
        { key: 'nonHallucination', colIdx: aaColByMetric.nonHallucination, defaultDecimals: 1 },
        { key: 'accuracy', colIdx: aaColByMetric.accuracy, defaultDecimals: 1 },
        { key: 'mmmuPro', colIdx: aaColByMetric.mmmuPro, defaultDecimals: 1 },
        { key: 'mlcr', colIdx: aaColByMetric.mlcr, defaultDecimals: 1 },
        { key: 'excelAgent', colIdx: aaColByMetric.excelAgent, defaultDecimals: 1 },
        { key: 'gdpx', colIdx: gdpxColIdx, defaultDecimals: 1 },
        { key: 'vals', colIdx: valsColIdx, defaultDecimals: 2 },
        { key: 'simpleBench', colIdx: simpleBenchColIdx, defaultDecimals: 1 },
        { key: 'integrity', colIdx: integrityColIdx, defaultDecimals: 1 },
      ];

      for (const origFutureRow of graduatingFutureRows) {
        const rowChanges = existingUpdates.filter((c) => c.sheetRowNumber === origFutureRow);
        const sheetModel = sheetRowByNumber.get(origFutureRow);
        const rawRow = loadedData.rawRows?.[origFutureRow - 1] || [];

        const rawModelName = (rawRow[colModelNameIdx] || sheetModel?.displayName || '')
          .replace(/^🔮\s*/, '')
          .trim();
        const rawCreator = (rawRow[colCreatorIdx] || sheetModel?.companyName || '')
          .replace(/^(?:suspected|rumored|probable|likely)\s*:\s*/i, '')
          .replace(/\s*\((?:stealth|cloaked|rumor|preview|alpha|beta|leak)\)\s*/gi, ' ')
          .replace(/\s+/g, ' ')
          .trim();
        const companyName = rawCreator || 'Unknown';
        const releaseNameHint =
          rowChanges.map((c) => (c.graduationReleaseName || '').trim()).find(Boolean) ||
          rawModelName ||
          'New Model';
        const graduationAaName =
          rowChanges.map((c) => (c.graduationAaModelName || '').trim()).find(Boolean) || '';

        let liveRelDate =
          rowChanges
            .map((c) => (c.graduationReleaseDate || '').trim())
            .find((d) => /^\d{4}-\d{2}-\d{2}$/.test(d) && d <= todayIso) || '';

        // Collect already-known live scores from rowChanges so research stays 100% consistent
        const knownScoresForResearch: Partial<Record<keyof NewModelRowDraft['benchmarks'], number | null>> = {};
        for (const ch of rowChanges) {
          if (typeof ch.col0Based !== 'number' || typeof ch.value !== 'number') continue;
          const matchedBm = graduationBenchMappings.find((bm) => bm.colIdx === ch.col0Based);
          if (matchedBm) knownScoresForResearch[matchedBm.key] = ch.value;
        }

        // Research verified official release name, release date, live benchmarks & released metadata
        // (chat/API links, pricing, API ID/provider/endpoint, storyline) using the official live source name
        let researchedDraft: NewModelRowDraft | null = null;
        try {
          const primaryChange = rowChanges.find(
            (c) =>
              c.kind === 'aa' ||
              c.kind === 'gdpx' ||
              c.kind === 'vals' ||
              c.kind === 'simpleBench' ||
              c.kind === 'integrity'
          );
          const srcMonitor =
            primaryChange && primaryChange.kind !== 'price' ? primaryChange.kind : 'aa';
          researchedDraft = await requestNewModelRowDraft({
            sourceMonitor: srcMonitor,
            sourceId: primaryChange?.sourceId || releaseNameHint,
            modelName: graduationAaName || releaseNameHint,
            creatorHint: companyName !== 'Unknown' ? companyName : undefined,
            releaseDateHint: liveRelDate || undefined,
            knownScores: knownScoresForResearch,
            existingCompanies: existingCompaniesForResearch,
          });
          if (
            !liveRelDate &&
            researchedDraft?.releaseDate &&
            /^\d{4}-\d{2}-\d{2}$/.test(researchedDraft.releaseDate) &&
            researchedDraft.releaseDate <= todayIso
          ) {
            liveRelDate = researchedDraft.releaseDate;
          }
        } catch {
          // Safe fallback if live research endpoint is temporarily unavailable
        }
        if (!liveRelDate) liveRelDate = todayIso;

        // Adopt official release name (e.g. "Mistral 5 Flash" instead of old rumor "Mistral 5 Flash Preview")
        const canonicalName =
          researchedDraft?.canonicalName?.trim() || releaseNameHint || rawModelName || 'New Model';
        const finalCompanyName =
          researchedDraft?.companyName?.trim() ||
          (companyName !== 'Unknown' ? companyName : 'Unknown');
        const colCValue = formatCreatorColC(finalCompanyName, liveRelDate);

        const placement = findChronologicalReleasedInsertRow({
          targetReleaseDate: liveRelDate,
          releasedRows: workingReleasedRows,
          firstReleasedHistoryRow: workingFirstReleasedRow,
        });
        const insertRowNum = placement.insertAtRow1Based;

        const sparseUpdates: CellUpdateSpec[] = [];
        const writtenCols = new Set<number>();
        const pushCell = (colIdx: number, value: string | number) => {
          if (colIdx < 0) return;
          sparseUpdates.push({
            range: `${quotedTitle}!${columnIndexToA1(colIdx)}${insertRowNum}`,
            value,
          });
          writtenCols.add(colIdx);
        };

        pushCell(colCreatorYearIdx, colCValue);
        pushCell(colModelNameIdx, canonicalName);
        pushCell(colReleaseIdx, liveRelDate);
        pushCell(colCreatorIdx, finalCompanyName);

        // On graduation, ALWAYS prefer newly researched release metadata over stale Future rumor/stealth guesses!
        const oldStoryRaw = (rawRow[colStorylineIdx] || '').trim();
        const cleanedOldStory = oldStoryRaw
          .replace(/^\s*(?:\[prognose\]|\[forecast\]|\[rumor\]|🔮)\s*/i, '')
          .trim();
        const finalStory = researchedDraft?.storyline?.trim() || cleanedOldStory || '';
        if (finalStory) pushCell(colStorylineIdx, finalStory);

        const oldChatLink = (rawRow[colChatLinkIdx] || '').trim();
        const rawDraftChat = (researchedDraft?.chatLink || '').trim();
        const cleanDraftChat =
          rawDraftChat &&
          rawDraftChat.toLowerCase() !== 'paid' &&
          !rawDraftChat.toLowerCase().includes('better version')
            ? rawDraftChat
            : '';
        const finalChatLink =
          cleanDraftChat || (!isStaleRumorOrStealthUrl(oldChatLink) ? oldChatLink : '');
        if (finalChatLink) pushCell(colChatLinkIdx, finalChatLink);

        const oldApiLink = (rawRow[colApiLinkIdx] || '').trim();
        const finalApiLink =
          (researchedDraft?.apiLink || '').trim() ||
          (!isStaleRumorOrStealthUrl(oldApiLink) ? oldApiLink : '');
        if (finalApiLink) pushCell(colApiLinkIdx, finalApiLink);

        // Pricing: when live research succeeded, trust it authoritatively (even empty "" for free-chat models,
        // so speculative rumor prices like "0-8€" / "$0-8" are never carried over onto free released models!)
        const finalDePrice = researchedDraft
          ? (researchedDraft.priceDeMonthly || '').trim()
          : (rawRow[colDeIdx] || '').trim();
        if (finalDePrice) pushCell(colDeIdx, finalDePrice);

        if (colUsIdx !== null) {
          const finalUsPrice = researchedDraft
            ? (researchedDraft.priceUsMonthly || '').trim()
            : (rawRow[colUsIdx] || '').trim();
          if (finalUsPrice) pushCell(colUsIdx, finalUsPrice);
        }

        const finalAaName =
          (researchedDraft?.aaModelName || '').trim() ||
          graduationAaName ||
          (rawRow[colAaModelNameIdx] || '').trim();
        if (finalAaName) pushCell(colAaModelNameIdx, finalAaName);

        if (typeof layout?.colReasoning === 'number' && layout.colReasoning >= 0) {
          const finalReasoning =
            (researchedDraft?.reasoningLevel || '').trim() ||
            (typeof researchedDraft?.isReasoning === 'boolean'
              ? researchedDraft.isReasoning
                ? 'Reasoning'
                : 'None'
              : (rawRow[layout.colReasoning] || '').trim());
          if (finalReasoning) pushCell(layout.colReasoning, finalReasoning);
        }

        if (typeof layout?.colOpenWeights === 'number' && layout.colOpenWeights >= 0) {
          const finalOpenWeights =
            typeof researchedDraft?.isOpenWeights === 'boolean'
              ? researchedDraft.isOpenWeights
                ? 'Open'
                : 'Closed'
              : (rawRow[layout.colOpenWeights] || '').trim();
          if (finalOpenWeights) pushCell(layout.colOpenWeights, finalOpenWeights);
        }

        const oldApiId = (rawRow[colApiModelNameIdx] || '').trim();
        const oldApiSrc = (rawRow[colApiModelSourceIdx] || '').trim();
        const oldApiEp = (rawRow[colApiEndpointUrlIdx] || '').trim();
        const discardOldStealthApi = isStaleStealthApiMeta(oldApiSrc, oldApiEp);

        const finalApiId =
          (researchedDraft?.apiModelId || '').trim() || (!discardOldStealthApi ? oldApiId : '');
        const finalApiSrc =
          (researchedDraft?.apiModelIdSource || '').trim() ||
          (!discardOldStealthApi ? oldApiSrc : '');
        const finalApiEp =
          (researchedDraft?.apiEndpointUrl || '').trim() ||
          (!discardOldStealthApi ? oldApiEp : '');

        if (finalApiId) pushCell(colApiModelNameIdx, finalApiId);
        if (finalApiSrc) pushCell(colApiModelSourceIdx, finalApiSrc);
        if (finalApiEp) pushCell(colApiEndpointUrlIdx, finalApiEp);

        // Write ALL newly measured live benchmark & price changes from rowChanges FIRST
        // (old forecast Raw scores are intentionally discarded!)
        const boldSpecs: CellBoldSpec[] = [];
        const measuredCols = new Set<number>();
        for (const ch of rowChanges) {
          if (typeof ch.col0Based !== 'number' || ch.col0Based < 0) continue;
          const cellRange = `${quotedTitle}!${columnIndexToA1(ch.col0Based)}${insertRowNum}`;
          const existingIdx = sparseUpdates.findIndex((u) => u.range === cellRange);
          if (existingIdx >= 0) {
            sparseUpdates[existingIdx].value = ch.value;
          } else {
            pushCell(ch.col0Based, ch.value);
          }
          measuredCols.add(ch.col0Based);
          boldSpecs.push({
            row1Based: insertRowNum,
            col0Based: ch.col0Based,
            bold: Boolean(ch.applyBold ?? true),
            ...(ch.numberFormatPattern ? { numberFormatPattern: ch.numberFormatPattern } : {}),
          });
        }

        // Also backfill any additional official live benchmark scores returned by researchedDraft
        if (researchedDraft?.benchmarks) {
          for (const bm of graduationBenchMappings) {
            if (measuredCols.has(bm.colIdx)) continue;
            const cell = researchedDraft.benchmarks[bm.key];
            if (cell && cell.isOfficial && cell.value !== null && Number.isFinite(cell.value)) {
              const isZeroMmmu = bm.key === 'mmmuPro' && cell.value === 0;
              pushCell(bm.colIdx, cell.value);
              measuredCols.add(bm.colIdx);
              boldSpecs.push({
                row1Based: insertRowNum,
                col0Based: bm.colIdx,
                bold: !isZeroMmmu,
                numberFormatPattern: isZeroMmmu
                  ? '0'
                  : decimalsToPattern(cell.value, bm.defaultDecimals),
              });
            }
          }
        }

        // Preserve previously measured BOLD benchmark cells on the old 🔮 row (e.g. AA scores already written
        // earlier) while STILL discarding all non-bold italic forecast Raw scores!
        const oldBoldRow = loadedData.boldMask?.[origFutureRow - 1];
        for (const bCol of benchmarkCols) {
          if (measuredCols.has(bCol)) continue;
          const isPreviouslyMeasuredBold = oldBoldRow?.[bCol] === true;
          const prevRawStr = (rawRow[bCol] || '').trim();
          const prevNum = prevRawStr ? parseMonitorCellNumber(prevRawStr) : null;
          if (isPreviouslyMeasuredBold && prevNum !== null && Number.isFinite(prevNum)) {
            pushCell(bCol, prevNum);
            measuredCols.add(bCol);
            boldSpecs.push({
              row1Based: insertRowNum,
              col0Based: bCol,
              bold: true,
              numberFormatPattern: decimalsToPattern(prevNum, bCol === valsColIdx ? 2 : 1),
            });
          } else {
            boldSpecs.push({ row1Based: insertRowNum, col0Based: bCol, bold: false });
          }
        }

        const formulaCopySpecs: FormulaCopySpec[] = [];
        for (const [colIdx, origAbsRow] of templateFormulaAbsRow.entries()) {
          if (colIdx !== colOldScoreIdx && !writtenCols.has(colIdx)) {
            formulaCopySpecs.push({
              sourceRow1BasedAfterInsert: resolveLiveTemplateRowAfterInsert(
                origAbsRow,
                insertRowNum
              ),
              col0Based: colIdx,
            });
          }
        }
        if (!templateFormulaAbsRow.has(colNameLabelIdx) && !writtenCols.has(colNameLabelIdx)) {
          formulaCopySpecs.push({
            sourceRow1BasedAfterInsert: resolveLiveTemplateRowAfterInsert(
              firstReleasedHistoryRow,
              insertRowNum
            ),
            col0Based: colNameLabelIdx,
          });
        }

        const gradInsertRes = await insertRowAndWriteSparseCells(
          activeSpreadsheetId,
          targetSheetId,
          insertRowNum,
          sparseUpdates,
          boldSpecs,
          accessToken,
          formulaCopySpecs,
          typeof layout?.colCompany === 'number' && layout.colCompany > 40 ? layout.colCompany : 59,
          sheetTitle
        );
        didMutateSheet = true;
        totalUpdatedCells += gradInsertRes.totalUpdatedCells;
        rowOps.push({ type: 'insert', row: insertRowNum });

        workingReleasedRows = workingReleasedRows.map((entry) =>
          entry.sheetRowNumber >= insertRowNum
            ? { ...entry, sheetRowNumber: entry.sheetRowNumber + 1 }
            : entry
        );
        workingReleasedRows.push({
          sheetRowNumber: insertRowNum,
          releaseDate: liveRelDate,
          hasConcreteReleaseDate: true,
        });
        workingFutureRowNums = workingFutureRowNums.map((r) =>
          r >= insertRowNum ? r + 1 : r
        );

        // Delete the old 🔮 Future row cleanly (net Sheet row-count change = 0!)
        const liveFutureRowToDelete =
          origFutureRow >= insertRowNum ? origFutureRow + 1 : origFutureRow;

        await deleteWholeRowPreservingLookupTable({
          spreadsheetId: activeSpreadsheetId,
          sheetId: targetSheetId,
          sheetTitle,
          deleteRow1Based: liveFutureRowToDelete,
          maxTableColumnExclusive:
            typeof layout?.colCompany === 'number' && layout.colCompany > 40
              ? layout.colCompany
              : 59,
          accessToken,
        });
        rowOps.push({ type: 'delete', row: liveFutureRowToDelete });

        if (liveFutureRowToDelete < workingFirstReleasedRow) {
          workingFirstReleasedRow = Math.max(36, workingFirstReleasedRow - 1);
        }
        workingReleasedRows = workingReleasedRows.map((entry) =>
          entry.sheetRowNumber > liveFutureRowToDelete
            ? { ...entry, sheetRowNumber: entry.sheetRowNumber - 1 }
            : entry
        );
        workingFutureRowNums = workingFutureRowNums
          .filter((r) => r !== liveFutureRowToDelete)
          .map((r) => (r > liveFutureRowToDelete ? r - 1 : r));

        const finalGraduatedRow =
          liveFutureRowToDelete < insertRowNum ? insertRowNum - 1 : insertRowNum;
        graduatedRowMap.set(origFutureRow, finalGraduatedRow);
        graduatedRowsCount += 1;
      }

      // 2b. Insert new unmatched model rows chronologically (descending by date: newer higher up)
      for (const item of newRowInserts) {
        const spec = item.newRowSpec!;
        const placement = findChronologicalReleasedInsertRow({
          targetReleaseDate: spec.releaseDate,
          releasedRows: workingReleasedRows,
          firstReleasedHistoryRow: workingFirstReleasedRow,
        });
        const rowNum = placement.insertAtRow1Based;
        const companyMeta = resolveCompanyFlagAndName(spec.companyName);
        const colCValue = formatCreatorColC(companyMeta.companyName, spec.releaseDate);
        const targetColLetter = columnIndexToA1(spec.targetCol0Based);

        // Never write static text into Column B (colNameLabelIdx): it is formula-driven and cloned via PASTE_FORMULA.
        const sparseUpdates: CellUpdateSpec[] = [
          { range: `${quotedTitle}!${colCreatorYearLetter}${rowNum}`, value: colCValue },
          { range: `${quotedTitle}!${colModelNameLetter}${rowNum}`, value: spec.canonicalName },
          { range: `${quotedTitle}!${colReleaseLetter}${rowNum}`, value: spec.releaseDate },
          { range: `${quotedTitle}!${colCreatorLetter}${rowNum}`, value: companyMeta.companyName },
          { range: `${quotedTitle}!${targetColLetter}${rowNum}`, value: spec.targetValue },
        ];

        const explicitlyWrittenCols = new Set<number>([
          colCreatorYearIdx,
          colModelNameIdx,
          colReleaseIdx,
          colCreatorIdx,
          spec.targetCol0Based,
        ]);

        const formulaCopySpecs: FormulaCopySpec[] = [];
        for (const [colIdx, origAbsRow] of templateFormulaAbsRow.entries()) {
          if (colIdx !== colOldScoreIdx && !explicitlyWrittenCols.has(colIdx)) {
            formulaCopySpecs.push({
              sourceRow1BasedAfterInsert: resolveLiveTemplateRowAfterInsert(origAbsRow, rowNum),
              col0Based: colIdx,
            });
          }
        }
        if (!templateFormulaAbsRow.has(colNameLabelIdx) && !explicitlyWrittenCols.has(colNameLabelIdx)) {
          formulaCopySpecs.push({
            sourceRow1BasedAfterInsert: resolveLiveTemplateRowAfterInsert(
              firstReleasedHistoryRow,
              rowNum
            ),
            col0Based: colNameLabelIdx,
          });
        }

        const boldSpecs: CellBoldSpec[] = benchmarkCols.map((colIdx) => ({
          row1Based: rowNum,
          col0Based: colIdx,
          bold: colIdx === spec.targetCol0Based,
          ...(colIdx === spec.targetCol0Based && spec.numberFormatPattern
            ? { numberFormatPattern: spec.numberFormatPattern }
            : {}),
        }));

        const insertRes = await insertRowAndWriteSparseCells(
          activeSpreadsheetId,
          targetSheetId,
          rowNum,
          sparseUpdates,
          boldSpecs,
          accessToken,
          formulaCopySpecs,
          typeof layout?.colCompany === 'number' && layout.colCompany > 40 ? layout.colCompany : 59,
          sheetTitle
        );
        didMutateSheet = true;
        totalUpdatedCells += insertRes.totalUpdatedCells;
        insertedRowsCount += 1;
        rowOps.push({ type: 'insert', row: rowNum });
        workingReleasedRows = workingReleasedRows.map((entry) =>
          entry.sheetRowNumber >= rowNum
            ? { ...entry, sheetRowNumber: entry.sheetRowNumber + 1 }
            : entry
        );
        workingReleasedRows.push({
          sheetRowNumber: rowNum,
          releaseDate: spec.releaseDate,
          hasConcreteReleaseDate: Boolean(spec.releaseDate),
        });
      }

      const aaMappings: Record<string, ManualRowMapping> = {};
      const gdpxMappings: Record<string, ManualRowMapping> = {};
      const valsMappings: Record<string, ManualRowMapping> = {};
      const simpleBenchMappings: Record<string, ManualRowMapping> = {};
      const integrityMappings: Record<string, ManualRowMapping> = {};
      const freeApiMappings: Record<string, ManualRowMapping> = {};
      for (const c of existingUpdates) {
        if (c.isClearCell || !c.isManualAssignment || !c.sourceId || !c.sheetRowNumber) continue;
        const mappedRowNum = graduatedRowMap.get(c.sheetRowNumber) ?? c.sheetRowNumber;
        const mapping: ManualRowMapping = {
          sheetRowNumber: mappedRowNum,
          ...(c.matchedModelId ? { matchedModelId: c.matchedModelId } : {}),
          ...(c.matchedDisplayName ? { matchedDisplayName: c.matchedDisplayName } : {}),
        };
        if (c.kind === 'aa') aaMappings[c.sourceId] = mapping;
        else if (c.kind === 'gdpx') gdpxMappings[c.sourceId] = mapping;
        else if (c.kind === 'vals') valsMappings[c.sourceId] = mapping;
        else if (c.kind === 'simpleBench') simpleBenchMappings[c.sourceId] = mapping;
        else if (c.kind === 'integrity') integrityMappings[c.sourceId] = mapping;
        else if (c.kind === 'freeApi') freeApiMappings[c.sourceId] = mapping;
      }

      if (
        onSaveManualMappings &&
        (Object.keys(aaMappings).length > 0 ||
          Object.keys(gdpxMappings).length > 0 ||
          Object.keys(valsMappings).length > 0 ||
          Object.keys(simpleBenchMappings).length > 0 ||
          Object.keys(integrityMappings).length > 0 ||
          Object.keys(freeApiMappings).length > 0)
      ) {
        await onSaveManualMappings({
          aa: Object.keys(aaMappings).length > 0 ? aaMappings : undefined,
          gdpx: Object.keys(gdpxMappings).length > 0 ? gdpxMappings : undefined,
          vals: Object.keys(valsMappings).length > 0 ? valsMappings : undefined,
          simpleBench:
            Object.keys(simpleBenchMappings).length > 0 ? simpleBenchMappings : undefined,
          integrity: Object.keys(integrityMappings).length > 0 ? integrityMappings : undefined,
          freeApi: Object.keys(freeApiMappings).length > 0 ? freeApiMappings : undefined,
        });
      }

      setWriteSuccess(
        lang === 'de'
          ? `${totalUpdatedCells} Wert(e)${
              graduatedRowsCount > 0
                ? `, ${graduatedRowsCount} Zukunftszeile(n) regulär einsortiert`
                : ''
            }${
              insertedRowsCount > 0 ? ` und ${insertedRowsCount} neues Modell` : ''
            } erfolgreich in Google Sheets aktualisiert.`
          : `Successfully updated ${totalUpdatedCells} value(s)${
              graduatedRowsCount > 0
                ? `, graduated ${graduatedRowsCount} future row(s) chronologically`
                : ''
            }${
              insertedRowsCount > 0 ? ` and ${insertedRowsCount} new model(s)` : ''
            } in Google Sheets.`
      );
      setPendingWrite(null);
      setSelectedPriceIds({});
      setSelectedAaCells({});
      setSelectedFreeApiIds({});
      setAaManualOverrides({});
      setFreeApiManualOverrides({});
      gdpxSel.toggleAll(false);
      valsSel.toggleAll(false);
      sbSel.toggleAll(false);
      intSel.toggleAll(false);
      gdpxSel.clearOverrides();
      valsSel.clearOverrides();
      sbSel.clearOverrides();
      intSel.clearOverrides();
      await onRefreshFromSheets(activeSpreadsheetId);
    } catch (err) {
      const isAuthExpired = err instanceof GoogleSheetsApiError && err.isAuthError;
      if (isAuthExpired) {
        onSheetsAuthExpired?.();
        setWriteError(
          lang === 'de'
            ? 'Google-Sheets-Sitzung abgelaufen (OAuth-Token nach ca. 60 Min. ungültig). Bitte oben rechts erneut mit Google anmelden.'
            : 'Google Sheets session expired (OAuth token expires after ~60 min). Please sign in with Google again.'
        );
      } else {
        setWriteError(err instanceof Error ? err.message : 'Failed to update Google Sheet.');
      }
      setPendingWrite(null);
      if (didMutateSheet && !isAuthExpired) {
        // Resync live row numbers from Google Sheets so a retry never writes to shifted rows
        await onRefreshFromSheets(activeSpreadsheetId).catch(() => {});
      }
    } finally {
      setIsWriting(false);
    }
  };

  // --- Full-Row New Model Research & Insert (all used Sheet columns) ---
  const handleResearchNewModel = async (
    req: Omit<ModelResearchRequest, 'existingCompanies'>,
    graduatingFutureRowNumber?: number
  ) => {
    const key = `${req.sourceMonitor}:${req.sourceId}`;
    setResearchingRowId(key);
    setWriteError(null);
    setWriteSuccess(null);
    try {
      const seen = new Set<string>();
      const existingCompanies: Array<{ name: string; flag: string; domain?: string }> = [];
      for (const m of loadedData.allModels) {
        const cleanName = (m.companyName || '').trim();
        if (!cleanName) continue;
        const low = cleanName.toLowerCase();
        if (seen.has(low)) continue;
        seen.add(low);
        existingCompanies.push({
          name: cleanName,
          flag: m.flag || '',
          domain: m.companyDomain || undefined,
        });
      }
      const draft = await requestNewModelRowDraft({
        ...req,
        existingCompanies,
      });
      const gradFutureModel =
        typeof graduatingFutureRowNumber === 'number'
          ? loadedData.allModels.find(
              (m) => m.isFuture && m.sheetRowNumber === graduatingFutureRowNumber
            )
          : undefined;
      let graduatingFutureBaselines: NewModelRowDraft['graduatingFutureBaselines'];
      if (gradFutureModel && typeof gradFutureModel.sheetRowNumber === 'number') {
        const futureRow = loadedData.rawRows?.[gradFutureModel.sheetRowNumber - 1];
        if (futureRow && layout) {
          const baselines: NonNullable<NewModelRowDraft['graduatingFutureBaselines']> = {};
          const benchSpecs: Array<{
            key: keyof NewModelRowDraft['benchmarks'];
            rawColIdx: number;
            impColIdx?: number;
            primaryColIdx?: number;
            isIntegrityRawScale?: boolean;
          }> = [
            {
              key: 'iq',
              rawColIdx: aaColByMetric.iq,
              impColIdx: layout.colActCodeReasonImp,
              primaryColIdx: layout.colActCodeReason,
            },
            {
              key: 'nonHallucination',
              rawColIdx: aaColByMetric.nonHallucination,
              impColIdx: layout.colNonHallucinationImp,
              primaryColIdx: layout.colNonHallucination,
            },
            {
              key: 'accuracy',
              rawColIdx: aaColByMetric.accuracy,
              impColIdx: layout.colScienceKnowledgeImp,
              primaryColIdx: layout.colScienceKnowledge,
            },
            {
              key: 'integrity',
              rawColIdx: integrityColIdx,
              impColIdx: layout.colIntegrityImp,
              primaryColIdx: layout.colIntegrity,
              isIntegrityRawScale:
                typeof layout.colIntegrityRaw === 'number' &&
                layout.colIntegrityRaw !== layout.colIntegrity,
            },
            {
              key: 'mlcr',
              rawColIdx: aaColByMetric.mlcr,
              impColIdx: layout.colMedReasoningImp,
              primaryColIdx: layout.colMedReasoning,
            },
            {
              key: 'excelAgent',
              rawColIdx: aaColByMetric.excelAgent,
              impColIdx: layout.colExcelAgentImp,
              primaryColIdx: layout.colExcelAgent,
            },
            {
              key: 'gdpx',
              rawColIdx: gdpxColIdx,
              impColIdx: layout.colTrickQuestionsImp,
              primaryColIdx: layout.colTrickQuestions,
            },
            {
              key: 'vals',
              rawColIdx: valsColIdx,
              impColIdx: layout.colEconLegalImp,
              primaryColIdx: layout.colEconLegal,
            },
            {
              key: 'simpleBench',
              rawColIdx: simpleBenchColIdx,
              impColIdx: layout.colTrickOldImp,
              primaryColIdx: layout.colTrickOld,
            },
            {
              key: 'mmmuPro',
              rawColIdx: aaColByMetric.mmmuPro,
              impColIdx: layout.colMmmuProOldImp,
              primaryColIdx: layout.colMmmuProOld,
            },
          ];
          for (const spec of benchSpecs) {
            const rawVal =
              spec.rawColIdx >= 0 ? parseMonitorCellNumber(futureRow[spec.rawColIdx]) : null;
            if (rawVal !== null && Number.isFinite(rawVal)) {
              baselines[spec.key] = { value: rawVal, isImputed: false };
            } else {
              const impVal = readImputedScoreFromSheetRow({
                rawRow: futureRow,
                impColIdx: spec.impColIdx,
                primaryColIdx: spec.primaryColIdx,
                rawColIdx: spec.rawColIdx,
                parseCell: parseMonitorCellNumber,
              });
              if (impVal !== null && Number.isFinite(impVal)) {
                baselines[spec.key] = {
                  value: impVal,
                  isImputed: true,
                  ...(spec.isIntegrityRawScale ? { isIntegrityRawScale: true } : {}),
                };
              }
            }
          }
          if (Object.keys(baselines).length > 0) {
            graduatingFutureBaselines = baselines;
          }
        }
      }
      setActiveRowDraft(
        gradFutureModel && typeof gradFutureModel.sheetRowNumber === 'number'
          ? {
              ...draft,
              graduatingFutureRowNumber: gradFutureModel.sheetRowNumber,
              graduatingFutureDisplayName: gradFutureModel.displayName || gradFutureModel.name,
              ...(graduatingFutureBaselines ? { graduatingFutureBaselines } : {}),
            }
          : draft
      );
    } catch (err) {
      setWriteError(
        err instanceof Error
          ? err.message
          : lang === 'de'
          ? 'Modell-Recherche fehlgeschlagen.'
          : 'Model research failed.'
      );
    } finally {
      setResearchingRowId(null);
    }
  };

  const handleConfirmWriteFullRow = async (draft: NewModelRowDraft) => {
    if (!accessToken) {
      setWriteError(
        lang === 'de'
          ? 'Bitte zuerst mit Google anmelden, um eine Zeile in die Tabelle zu schreiben.'
          : 'Please sign in with Google first to write a row to Google Sheets.'
      );
      return;
    }

    setIsWritingFullRow(true);
    setWriteError(null);
    setWriteSuccess(null);

    try {
      const targetSheetId = loadedData.activeSheetId ?? MAIN_SHEET_GID;
      const releasedRowsForDraft: SheetRowDateEntry[] = loadedData.allModels
        .filter((m) => !m.isFuture && typeof m.sheetRowNumber === 'number')
        .map((m) => ({
          sheetRowNumber: m.sheetRowNumber as number,
          releaseDate: m.releaseDate,
          hasConcreteReleaseDate: m.hasConcreteReleaseDate,
        }));
      const chronology = findChronologicalReleasedInsertRow({
        targetReleaseDate: draft.releaseDate,
        releasedRows: releasedRowsForDraft,
        firstReleasedHistoryRow,
      });
      const rowNum = chronology.insertAtRow1Based;
      const quotedTitle = quoteSheetTitle(sheetTitle);

      const colNameLabelIdx = layout?.colNameLabel ?? 1;
      const colCreatorYearIdx = layout?.colCreatorYear ?? 2;
      const colStorylineIdx = layout?.colStoryline ?? 14;
      const colChatLinkIdx = layout?.colChatLink ?? 15;
      const colApiLinkIdx = layout?.colApiLink ?? 16;
      const colModelNameIdx = layout?.colModelName ?? 18;
      const colReleaseIdx = layout?.colReleaseDate ?? 26;
      const colCreatorIdx = layout?.colModelCreator ?? 27;
      const colAaModelNameIdx = layout?.colAaModelName ?? 34;
      const colApiModelNameIdx =
        layout?.colApiModelName ?? Math.max(41, (layout?.colFlag ?? 55) + 2);
      const colApiModelSourceIdx = layout?.colApiModelSource ?? colApiModelNameIdx + 1;
      const colApiEndpointUrlIdx = layout?.colApiEndpointUrl ?? colApiModelNameIdx + 2;

      if (draft.apiModelId?.trim() || draft.apiModelIdSource?.trim() || draft.apiEndpointUrl?.trim()) {
        await ensureSheetColumnCount(
          activeSpreadsheetId,
          targetSheetId,
          colApiEndpointUrlIdx + 1,
          accessToken
        );
      }

      const colOldScoreIdx = layout?.colOldScore ?? -1;

      // Clone existing Sheet formulas (Col A Logo, Col B Label, Col M/N composite scores, etc.) verbatim
      // from adjacent released rows strictly inside the released block (never crossing into Sources & Notes).
      const templateFormulaAbsRow = new Map<number, number>();
      try {
        const lookupBoundaryCol =
          layout?.colCompany && layout.colCompany > 40 ? layout.colCompany - 1 : 58;
        const maxInspectCol = lookupBoundaryCol;
        const inspectStartRow = chronology.isAppendingAtBottom
          ? Math.max(firstReleasedHistoryRow, chronology.lastReleasedRow1Based - 14)
          : chronology.templateAnchorRow1Based;
        const inspectEndRow = chronology.isAppendingAtBottom
          ? chronology.lastReleasedRow1Based
          : Math.min(chronology.lastReleasedRow1Based, chronology.templateAnchorRow1Based + 14);
        const templateRows = await fetchMultiRowFormulas(
          activeSpreadsheetId,
          sheetTitle,
          inspectStartRow,
          Math.max(inspectStartRow, inspectEndRow),
          accessToken,
          columnIndexToA1(maxInspectCol)
        );
        for (let rowOffset = 0; rowOffset < templateRows.length; rowOffset++) {
          const trow = templateRows[rowOffset] || [];
          for (let colIdx = 0; colIdx < trow.length; colIdx++) {
            if (colIdx === colOldScoreIdx) continue;
            if (!templateFormulaAbsRow.has(colIdx) && String(trow[colIdx] || '').startsWith('=')) {
              templateFormulaAbsRow.set(colIdx, inspectStartRow + rowOffset);
            }
          }
        }
      } catch {
        // Proceed safely without cloning formulas if inspection fails
      }

      const colCValue = formatCreatorColC(draft.companyName, draft.releaseDate);

      const sparseUpdates: CellUpdateSpec[] = [];
      const explicitlyWrittenCols = new Set<number>();
      const pushCell = (colIdx: number, value: string | number) => {
        sparseUpdates.push({
          range: `${quotedTitle}!${columnIndexToA1(colIdx)}${rowNum}`,
          value,
        });
        explicitlyWrittenCols.add(colIdx);
      };

      // Never write static text into Column B (colNameLabelIdx): its formula is cloned via PASTE_FORMULA.
      pushCell(colCreatorYearIdx, colCValue);
      pushCell(colModelNameIdx, draft.canonicalName.trim());
      const aaColNameVal =
        draft.aaModelName?.trim() ||
        (draft.sourceMonitor === 'aa' ? draft.sourceName.trim() : '');
      if (aaColNameVal) {
        pushCell(colAaModelNameIdx, aaColNameVal);
      }
      if (
        typeof layout?.colReasoning === 'number' &&
        layout.colReasoning >= 0 &&
        (draft.reasoningLevel || typeof draft.isReasoning === 'boolean')
      ) {
        const levelVal =
          draft.reasoningLevel || (draft.isReasoning ? 'Reasoning' : 'None');
        pushCell(layout.colReasoning, levelVal);
      }
      if (
        typeof layout?.colOpenWeights === 'number' &&
        layout.colOpenWeights >= 0 &&
        typeof draft.isOpenWeights === 'boolean'
      ) {
        pushCell(layout.colOpenWeights, draft.isOpenWeights ? 'Open' : 'Closed');
      }
      if (draft.releaseDate.trim()) pushCell(colReleaseIdx, draft.releaseDate.trim());
      if (draft.companyName.trim()) pushCell(colCreatorIdx, draft.companyName.trim());
      if (draft.storyline.trim()) pushCell(colStorylineIdx, draft.storyline.trim());

      const rawChatLinkVal = draft.chatLink.trim();
      const chatLinkVal =
        rawChatLinkVal &&
        rawChatLinkVal.toLowerCase() !== 'paid' &&
        !rawChatLinkVal.toLowerCase().includes('better version')
          ? rawChatLinkVal
          : '';
      if (chatLinkVal) pushCell(colChatLinkIdx, chatLinkVal);
      if (draft.apiLink.trim()) pushCell(colApiLinkIdx, draft.apiLink.trim());
      if (draft.apiModelId?.trim()) pushCell(colApiModelNameIdx, draft.apiModelId.trim());
      if (draft.apiModelIdSource?.trim()) pushCell(colApiModelSourceIdx, draft.apiModelIdSource.trim());
      if (draft.apiEndpointUrl?.trim()) pushCell(colApiEndpointUrlIdx, draft.apiEndpointUrl.trim());
      if (draft.priceDeMonthly.trim()) pushCell(colDeIdx, draft.priceDeMonthly.trim());
      if (colUsIdx !== null && draft.priceUsMonthly.trim()) {
        pushCell(colUsIdx, draft.priceUsMonthly.trim());
      }

      const benchmarkMappings: Array<{
        key: keyof NewModelRowDraft['benchmarks'];
        colIdx: number;
        defaultDecimals: number;
      }> = [
        { key: 'iq', colIdx: aaColByMetric.iq, defaultDecimals: 1 },
        { key: 'nonHallucination', colIdx: aaColByMetric.nonHallucination, defaultDecimals: 1 },
        { key: 'accuracy', colIdx: aaColByMetric.accuracy, defaultDecimals: 1 },
        { key: 'mmmuPro', colIdx: aaColByMetric.mmmuPro, defaultDecimals: 1 },
        { key: 'mlcr', colIdx: aaColByMetric.mlcr, defaultDecimals: 1 },
        { key: 'excelAgent', colIdx: aaColByMetric.excelAgent, defaultDecimals: 1 },
        { key: 'gdpx', colIdx: gdpxColIdx, defaultDecimals: 1 },
        { key: 'vals', colIdx: valsColIdx, defaultDecimals: 2 },
        { key: 'simpleBench', colIdx: simpleBenchColIdx, defaultDecimals: 1 },
        { key: 'integrity', colIdx: integrityColIdx, defaultDecimals: 1 },
      ];

      const boldSpecs: CellBoldSpec[] = [];
      for (const bm of benchmarkMappings) {
        const cell = draft.benchmarks[bm.key];
        if (cell.value !== null && Number.isFinite(cell.value)) {
          const isZeroMmmu = bm.key === 'mmmuPro' && cell.value === 0;
          pushCell(bm.colIdx, cell.value);
          boldSpecs.push({
            row1Based: rowNum,
            col0Based: bm.colIdx,
            bold: isZeroMmmu ? false : Boolean(cell.isOfficial),
            numberFormatPattern: isZeroMmmu
              ? '0'
              : decimalsToPattern(cell.value, bm.defaultDecimals),
          });
        } else {
          boldSpecs.push({
            row1Based: rowNum,
            col0Based: bm.colIdx,
            bold: false,
          });
        }
      }

      // Also write official historical Vals archive scores (e.g. v2.3, v2.2, v2.1, v2, v1) in bold into
      // any matching archive columns present in the Sheet.
      if (draft.valsArchiveScores && layout?.archiveColumns?.vals?.length) {
        for (const archCol of layout.archiveColumns.vals) {
          const normTag = archCol.versionTag.trim().toLowerCase().replace(/\.0$/, '');
          const archVal =
            draft.valsArchiveScores[normTag] ??
            draft.valsArchiveScores[archCol.versionTag.trim().toLowerCase()];
          if (typeof archVal === 'number' && Number.isFinite(archVal)) {
            pushCell(archCol.colIndex, archVal);
            boldSpecs.push({
              row1Based: rowNum,
              col0Based: archCol.colIndex,
              bold: true,
              numberFormatPattern: decimalsToPattern(archVal, 2),
            });
          }
        }
      }

      const formulaCopySpecs: FormulaCopySpec[] = [];
      for (const [colIdx, absRow] of templateFormulaAbsRow.entries()) {
        if (colIdx !== colOldScoreIdx && !explicitlyWrittenCols.has(colIdx)) {
          formulaCopySpecs.push({
            sourceRow1BasedAfterInsert: absRow >= rowNum ? absRow + 1 : absRow,
            col0Based: colIdx,
          });
        }
      }
      if (!templateFormulaAbsRow.has(colNameLabelIdx) && !explicitlyWrittenCols.has(colNameLabelIdx)) {
        const fallbackAnchor = chronology.templateAnchorRow1Based;
        formulaCopySpecs.push({
          sourceRow1BasedAfterInsert: fallbackAnchor >= rowNum ? fallbackAnchor + 1 : fallbackAnchor,
          col0Based: colNameLabelIdx,
        });
      }

      const res = await insertRowAndWriteSparseCells(
        activeSpreadsheetId,
        targetSheetId,
        rowNum,
        sparseUpdates,
        boldSpecs,
        accessToken,
        formulaCopySpecs,
        typeof layout?.colCompany === 'number' && layout.colCompany > 40 ? layout.colCompany : 59,
        sheetTitle
      );

      // If migrating an explicit 🔮 Future row (or a matching Future row exists for this newly released model),
      // automatically graduate & remove the old Future row while preserving BF:BH.
      const normFutureKey = (raw: string): string =>
        raw
          .replace(/[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/g, ' ')
          .replace(/[🔮🕶️💲🌐✦]/g, ' ')
          .replace(/\bnew\b/gi, ' ')
          .replace(/\bchatgpt\b/gi, 'gpt')
          .replace(/\([^)]*\)/g, ' ')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();
      const stripFutureRumorSuffix = (norm: string): string =>
        norm
          .replace(/\b(?:preview|alpha|beta|stealth|rumor|free|experimental|early|dev)\b/g, ' ')
          .replace(/\s+/g, ' ')
          .trim();
      const draftKeys = new Set<string>();
      for (const rawName of [draft.canonicalName, draft.sourceName, draft.aaModelName || '']) {
        const k = normFutureKey(rawName);
        if (k.length >= 4) draftKeys.add(k);
        const ks = stripFutureRumorSuffix(k);
        if (ks.length >= 4) draftKeys.add(ks);
      }
      const futureRowsSorted = loadedData.allModels
        .filter((m) => m.isFuture && typeof m.sheetRowNumber === 'number')
        .sort((a, b) => (a.sheetRowNumber as number) - (b.sheetRowNumber as number));
      const matchedFuture =
        (typeof draft.graduatingFutureRowNumber === 'number'
          ? futureRowsSorted.find((m) => m.sheetRowNumber === draft.graduatingFutureRowNumber)
          : undefined) ??
        futureRowsSorted.find((m) => {
          const mKey = normFutureKey(m.displayName || m.name);
          const mKeyStripped = stripFutureRumorSuffix(mKey);
          return (
            (mKey.length >= 4 && draftKeys.has(mKey)) ||
            (mKeyStripped.length >= 4 && draftKeys.has(mKeyStripped))
          );
        });

      let finalInsertedRowNum = rowNum;
      let removedFutureRowNum: number | null = null;
      if (matchedFuture && typeof matchedFuture.sheetRowNumber === 'number') {
        const origFutureRow = matchedFuture.sheetRowNumber;
        const rowToDelete = origFutureRow >= rowNum ? origFutureRow + 1 : origFutureRow;

        await deleteWholeRowPreservingLookupTable({
          spreadsheetId: activeSpreadsheetId,
          sheetId: targetSheetId,
          sheetTitle,
          deleteRow1Based: rowToDelete,
          maxTableColumnExclusive:
            typeof layout?.colCompany === 'number' && layout.colCompany > 40
              ? layout.colCompany
              : 59,
          accessToken,
        });
        removedFutureRowNum = origFutureRow;
        if (rowToDelete < rowNum) {
          finalInsertedRowNum = rowNum - 1;
        }
      }

      setActiveRowDraft(null);
      setWriteSuccess(
        lang === 'de'
          ? `Komplette Zeile für „${draft.canonicalName}“ chronologisch in Zeile ${finalInsertedRowNum} (${draft.releaseDate || 'ohne Datum'}) angelegt (${res.totalUpdatedCells} Zellen + Formeln geklont)${
              removedFutureRowNum !== null
                ? ` · alte Zukunftszeile #${removedFutureRowNum} (🔮) automatisch entfernt.`
                : '.'
            }`
          : `Created complete row for "${draft.canonicalName}" chronologically at row ${finalInsertedRowNum} (${draft.releaseDate || 'undated'}) (${res.totalUpdatedCells} cells + cloned formulas)${
              removedFutureRowNum !== null
                ? ` · automatically removed old future row #${removedFutureRowNum} (🔮).`
                : '.'
            }`
      );
      await onRefreshFromSheets(activeSpreadsheetId);
    } catch (err) {
      const isAuthExpired = err instanceof GoogleSheetsApiError && err.isAuthError;
      if (isAuthExpired) {
        onSheetsAuthExpired?.();
        setWriteError(
          lang === 'de'
            ? 'Google-Sheets-Sitzung abgelaufen (OAuth-Token nach ca. 60 Min. ungültig). Bitte oben rechts erneut mit Google anmelden.'
            : 'Google Sheets session expired (OAuth token expires after ~60 min). Please sign in with Google again.'
        );
      } else {
        setWriteError(
          err instanceof Error
            ? err.message
            : lang === 'de'
            ? 'Konnte neue Modellzeile nicht in Google Sheets schreiben.'
            : 'Failed to write new model row to Google Sheets.'
        );
      }
    } finally {
      setIsWritingFullRow(false);
    }
  };

  const totalBadgeAlerts =
    (effectiveDiffReport?.changedCount ?? 0) +
    (effectiveDiffReport?.missingCount ?? 0) +
    (effectiveAaDiffReport?.actionableCount ?? 0) +
    (effectiveGdpxDiffReport?.actionableCount ?? 0) +
    (effectiveValsDiffReport?.actionableCount ?? 0) +
    (effectiveSimpleBenchDiffReport?.actionableCount ?? 0) +
    (effectiveIntegrityDiffReport?.actionableCount ?? 0) +
    (effectiveFreeApiDiffReport?.actionableCount ?? 0);

  const errorBanners = [
    signInError,
    checkError,
    aaCheckError,
    gdpxCheckError,
    valsCheckError,
    simpleBenchCheckError,
    integrityCheckError,
    freeApiCheckError,
    writeError,
  ].filter((msg): msg is string => Boolean(msg));

  const releasedRowsForInsert = useMemo(
    () =>
      (loadedData?.allModels ?? [])
        .filter(
          (m) =>
            !m.isFuture &&
            typeof m.sheetRowNumber === 'number' &&
            m.sheetRowNumber >= firstReleasedHistoryRow
        )
        .map((m) => ({
          sheetRowNumber: m.sheetRowNumber!,
          releaseDate: m.releaseDate,
        })),
    [loadedData?.allModels, firstReleasedHistoryRow]
  );

  const resolveInsertRowForDraft = useCallback(
    (releaseDate: string) =>
      findChronologicalReleasedInsertRow({
        targetReleaseDate: releaseDate,
        releasedRows: releasedRowsForInsert,
        firstReleasedHistoryRow,
      }).insertAtRow1Based,
    [releasedRowsForInsert, firstReleasedHistoryRow]
  );

  const handleCancelRowDraft = useCallback(() => {
    if (!isWritingFullRow) setActiveRowDraft(null);
  }, [isWritingFullRow]);

  const handleCancelPendingWrite = useCallback(() => {
    setPendingWrite(null);
  }, []);

  const handleTogglePriceItem = useCallback((modelId: string) => {
    setSelectedPriceIds((prev) => ({ ...prev, [modelId]: !prev[modelId] }));
  }, []);

  const handleToggleFreeApiShowIgnored = useCallback(() => {
    setFreeApiShowIgnored((prev) => !prev);
  }, []);

  // Stable ref proxy for render-defined helper closures so memoized child sections
  // don't re-render when unrelated Checker state changes
  const helperFnsRef = useRef({
    handleResearchNewModel,
    resolveFreeApiTarget,
    resolveAaTarget,
    resolveIntegrityTarget,
    resolveGdpxTarget,
    resolveValsTarget,
    resolveSimpleBenchTarget,
    getFreeApiPickerOptions,
    getAaPickerOptions,
    getIntegrityPickerOptions,
    getGdpxPickerOptions,
    getValsPickerOptions,
    getSimpleBenchPickerOptions,
  });
  helperFnsRef.current = {
    handleResearchNewModel,
    resolveFreeApiTarget,
    resolveAaTarget,
    resolveIntegrityTarget,
    resolveGdpxTarget,
    resolveValsTarget,
    resolveSimpleBenchTarget,
    getFreeApiPickerOptions,
    getAaPickerOptions,
    getIntegrityPickerOptions,
    getGdpxPickerOptions,
    getValsPickerOptions,
    getSimpleBenchPickerOptions,
  };

  const stableResolveFreeApiTarget = useCallback(
    (item: Parameters<typeof resolveFreeApiTarget>[0]) =>
      helperFnsRef.current.resolveFreeApiTarget(item),
    []
  );
  const stableGetFreeApiPickerOptions = useCallback(
    (item: Parameters<typeof getFreeApiPickerOptions>[0]) =>
      helperFnsRef.current.getFreeApiPickerOptions(item),
    []
  );
  const stableResearchFreeApiNewModel = useCallback(
    (item: Parameters<typeof resolveFreeApiTarget>[0]) =>
      void helperFnsRef.current.handleResearchNewModel({
        sourceMonitor: 'freeApi',
        sourceId: item.entryId,
        modelName: item.displayName,
        creatorHint: item.publisher || undefined,
        releaseDateHint: item.createdAt || undefined,
      }),
    []
  );

  const stableResolveAaTarget = useCallback(
    (item: Parameters<typeof resolveAaTarget>[0]) =>
      helperFnsRef.current.resolveAaTarget(item),
    []
  );
  const stableGetAaPickerOptions = useCallback(
    (item: Parameters<typeof getAaPickerOptions>[0]) =>
      helperFnsRef.current.getAaPickerOptions(item),
    []
  );
  const stableResearchAaNewModel = useCallback(
    (item: Parameters<typeof resolveAaTarget>[0], graduatingFutureRowNumber?: number) =>
      void helperFnsRef.current.handleResearchNewModel(
        {
          sourceMonitor: 'aa',
          sourceId: item.aaId,
          modelName: item.aaName,
          creatorHint: item.creator || undefined,
          isOpenWeightsHint: item.isOpenWeights,
          knownScores: {
            iq: item.liveScores.iq,
            nonHallucination: item.liveScores.nonHallucination,
            accuracy: item.liveScores.accuracy,
            mmmuPro: item.liveScores.mmmuPro,
            mlcr: item.liveScores.mlcr,
            excelAgent: item.liveScores.excelAgent,
          },
        },
        graduatingFutureRowNumber
      ),
    []
  );

  const offerClearCellsAfterUnmapping = useCallback(
    (params: {
      kind: 'aa' | 'integrity' | 'gdpx' | 'vals' | 'simpleBench';
      sourceId: string;
      oldRow: number | undefined;
      oldDisplayName?: string;
      columns: Array<{
        colIdx: number;
        prefix: string;
        hasSeparateRawCol: boolean;
        decimals: number;
      }>;
    }) => {
      if (!isSheetsConnected || !accessToken || !params.oldRow || params.oldRow < minHistoryRow) {
        return;
      }
      const oldModel = loadedData.allModels.find((m) => m.sheetRowNumber === params.oldRow);
      if (oldModel?.isFuture) return;
      const rowLabel =
        params.oldDisplayName || oldModel?.displayName || oldModel?.name || `Row ${params.oldRow}`;
      const quotedTitle = quoteSheetTitle(sheetTitle);
      const clearChanges: PendingSheetCellChange[] = [];

      for (const col of params.columns) {
        if (col.colIdx < 0) continue;
        const num = parseMonitorCellNumber(
          loadedData.rawRows?.[params.oldRow - 1]?.[col.colIdx]
        );
        const isBold = loadedData.boldMask?.[params.oldRow - 1]?.[col.colIdx] ?? null;
        if (num === null || !Number.isFinite(num)) continue;
        if (!col.hasSeparateRawCol && isBold !== true) continue;
        const colLetter = columnIndexToA1(col.colIdx);
        clearChanges.push({
          cellRef: `${colLetter}${params.oldRow}`,
          label:
            lang === 'de'
              ? `${col.prefix}: ${rowLabel} (aufgehobene Zuordnung leeren)`
              : `${col.prefix}: ${rowLabel} (clear unmapped row)`,
          before: formatExactScore(num, lang, col.decimals),
          beforeIsBold: isBold,
          after: lang === 'de' ? '(leer — Zuordnung aufgehoben)' : '(empty — unmapped)',
          range: `${quotedTitle}!${colLetter}${params.oldRow}`,
          value: '',
          kind: params.kind,
          sourceId: params.sourceId,
          sheetRowNumber: params.oldRow,
          col0Based: col.colIdx,
          isManualAssignment: false,
          isClearCell: true,
        });
      }

      if (clearChanges.length > 0) {
        setPendingWrite(clearChanges);
      }
    },
    [
      isSheetsConnected,
      accessToken,
      minHistoryRow,
      loadedData.allModels,
      loadedData.rawRows,
      loadedData.boldMask,
      sheetTitle,
      lang,
    ]
  );

  const handleRemoveIntegrityMappingWithClear = useCallback(
    async (integrityId: string) => {
      if (!onRemoveIntegrityMapping) return;
      const mapped = (effectiveIntegrityDiffReport ?? integrityReport)?.manualMappings?.[
        integrityId
      ];
      await onRemoveIntegrityMapping(integrityId);
      offerClearCellsAfterUnmapping({
        kind: 'integrity',
        sourceId: integrityId,
        oldRow: mapped?.sheetRowNumber,
        oldDisplayName: mapped?.matchedDisplayName,
        columns: [
          {
            colIdx: integrityColIdx,
            prefix: 'Integrity',
            hasSeparateRawCol:
              typeof layout?.colIntegrityRaw === 'number' &&
              layout.colIntegrityRaw !== layout.colIntegrity,
            decimals: 1,
          },
        ],
      });
    },
    [
      onRemoveIntegrityMapping,
      effectiveIntegrityDiffReport,
      integrityReport,
      offerClearCellsAfterUnmapping,
      integrityColIdx,
      layout,
    ]
  );

  const handleRemoveGdpxMappingWithClear = useCallback(
    async (gdpxId: string) => {
      if (!onRemoveGdpxMapping) return;
      const mapped = (effectiveGdpxDiffReport ?? gdpxReport)?.manualMappings?.[gdpxId];
      await onRemoveGdpxMapping(gdpxId);
      offerClearCellsAfterUnmapping({
        kind: 'gdpx',
        sourceId: gdpxId,
        oldRow: mapped?.sheetRowNumber,
        oldDisplayName: mapped?.matchedDisplayName,
        columns: [
          {
            colIdx: gdpxColIdx,
            prefix: 'GDPx',
            hasSeparateRawCol:
              typeof layout?.colTrickQuestionsRaw === 'number' &&
              layout.colTrickQuestionsRaw !== layout.colTrickQuestions,
            decimals: 1,
          },
        ],
      });
    },
    [
      onRemoveGdpxMapping,
      effectiveGdpxDiffReport,
      gdpxReport,
      offerClearCellsAfterUnmapping,
      gdpxColIdx,
      layout,
    ]
  );

  const handleRemoveValsMappingWithClear = useCallback(
    async (valsId: string) => {
      if (!onRemoveValsMapping) return;
      const activeVals = effectiveValsDiffReport ?? valsReport;
      const mapped = activeVals?.manualMappings?.[valsId];
      await onRemoveValsMapping(valsId);
      const valsCols = [
        {
          colIdx: valsColIdx,
          prefix: activeVals?.versionLabel ? `Vals ${activeVals.versionLabel}` : 'Vals',
          hasSeparateRawCol:
            typeof layout?.colEconLegalRaw === 'number' &&
            layout.colEconLegalRaw !== layout.colEconLegal,
          decimals: 2,
        },
        ...(layout?.archiveColumns?.vals ?? []).map((ac) => ({
          colIdx: ac.colIndex,
          prefix: `Vals ${ac.versionTag}`,
          hasSeparateRawCol: true,
          decimals: 2,
        })),
      ];
      offerClearCellsAfterUnmapping({
        kind: 'vals',
        sourceId: valsId,
        oldRow: mapped?.sheetRowNumber,
        oldDisplayName: mapped?.matchedDisplayName,
        columns: valsCols,
      });
    },
    [
      onRemoveValsMapping,
      effectiveValsDiffReport,
      valsReport,
      offerClearCellsAfterUnmapping,
      valsColIdx,
      layout,
    ]
  );

  const handleRemoveSimpleBenchMappingWithClear = useCallback(
    async (simpleBenchId: string) => {
      if (!onRemoveSimpleBenchMapping) return;
      const mapped = (effectiveSimpleBenchDiffReport ?? simpleBenchReport)?.manualMappings?.[
        simpleBenchId
      ];
      await onRemoveSimpleBenchMapping(simpleBenchId);
      offerClearCellsAfterUnmapping({
        kind: 'simpleBench',
        sourceId: simpleBenchId,
        oldRow: mapped?.sheetRowNumber,
        oldDisplayName: mapped?.matchedDisplayName,
        columns: [
          {
            colIdx: simpleBenchColIdx,
            prefix: 'SimpleBench',
            hasSeparateRawCol:
              typeof layout?.colTrickOldRaw === 'number' &&
              layout.colTrickOldRaw !== layout.colTrickOld,
            decimals: 1,
          },
        ],
      });
    },
    [
      onRemoveSimpleBenchMapping,
      effectiveSimpleBenchDiffReport,
      simpleBenchReport,
      offerClearCellsAfterUnmapping,
      simpleBenchColIdx,
      layout,
    ]
  );

  const handleRemoveAaMappingWithClear = useCallback(
    async (aaId: string) => {
      if (!onRemoveAaMapping) return;
      const mapped = (effectiveAaDiffReport ?? aaReport)?.manualMappings?.[aaId];
      await onRemoveAaMapping(aaId);
      offerClearCellsAfterUnmapping({
        kind: 'aa',
        sourceId: aaId,
        oldRow: mapped?.sheetRowNumber,
        oldDisplayName: mapped?.matchedDisplayName,
        columns: [
          {
            colIdx: aaColByMetric.iq,
            prefix: `AA (${AA_METRIC_LABELS.iq.short})`,
            hasSeparateRawCol:
              typeof layout?.colActCodeReasonRaw === 'number' &&
              layout.colActCodeReasonRaw !== layout.colActCodeReason,
            decimals: 1,
          },
          {
            colIdx: aaColByMetric.nonHallucination,
            prefix: `AA (${AA_METRIC_LABELS.nonHallucination.short})`,
            hasSeparateRawCol:
              typeof layout?.colNonHallucinationRaw === 'number' &&
              layout.colNonHallucinationRaw !== layout.colNonHallucination,
            decimals: 1,
          },
          {
            colIdx: aaColByMetric.accuracy,
            prefix: `AA (${AA_METRIC_LABELS.accuracy.short})`,
            hasSeparateRawCol:
              typeof layout?.colScienceKnowledgeRaw === 'number' &&
              layout.colScienceKnowledgeRaw !== layout.colScienceKnowledge,
            decimals: 1,
          },
          {
            colIdx: aaColByMetric.mmmuPro,
            prefix: `AA (${AA_METRIC_LABELS.mmmuPro.short})`,
            hasSeparateRawCol:
              typeof layout?.colMmmuProOldRaw === 'number' &&
              layout.colMmmuProOldRaw !== layout.colMmmuProOld,
            decimals: 1,
          },
          {
            colIdx: aaColByMetric.mlcr,
            prefix: `AA (${AA_METRIC_LABELS.mlcr.short})`,
            hasSeparateRawCol:
              typeof layout?.colMedReasoningRaw === 'number' &&
              layout.colMedReasoningRaw !== layout.colMedReasoning,
            decimals: 1,
          },
          {
            colIdx: aaColByMetric.excelAgent,
            prefix: `AA (${AA_METRIC_LABELS.excelAgent.short})`,
            hasSeparateRawCol:
              typeof layout?.colExcelAgentRaw === 'number' &&
              layout.colExcelAgentRaw !== layout.colExcelAgent,
            decimals: 1,
          },
        ],
      });
    },
    [
      onRemoveAaMapping,
      effectiveAaDiffReport,
      aaReport,
      offerClearCellsAfterUnmapping,
      aaColByMetric,
      layout,
    ]
  );

  const integritySource = useMemo(
    () => ({
      key: 'integrity' as const,
      shortLabel: 'Integrity',
      colHintDe: `Spalte ${integrityColLetter}`,
      colHintEn: `Col ${integrityColLetter}`,
      sourceUrl: 'https://integrity-bench.com/',
      sourceDomain: 'integrity-bench.com',
      badgeClass: '',
      checkboxClass: 'text-teal-600',
      isChecking: isCheckingIntegrity,
      rawReport: integrityReport,
      effectiveReport: effectiveIntegrityDiffReport,
      actionableRows: integrityRows,
      ignoredRows: integrityIgnored,
      mappedRows: integrityMapped,
      selectedIds: intSel.selectedIds,
      manualRowOverrides: intSel.manualRowOverrides,
      supportsInsertNewRow: false,
      showRankInRow: true,
      defaultLiveDecimals: 1,
      onToggleItem: intSel.toggleItem,
      onToggleAll: intSel.toggleAll,
      onAssignManualRow: (id: string, val: string) => intSel.assignManualRow(id, val, false),
      onRestoreModel: onRestoreIntegrityModel,
      onRemoveManualMapping: onRemoveIntegrityMapping
        ? handleRemoveIntegrityMappingWithClear
        : undefined,
      resolveTarget: (row: (typeof integrityRows)[number]) =>
        helperFnsRef.current.resolveIntegrityTarget(row.raw, intSel.manualRowOverrides),
      getPickerOptionsForRow: (row: (typeof integrityRows)[number]) =>
        helperFnsRef.current.getIntegrityPickerOptions(row),
      onResearchNewModel: (
        row: (typeof integrityRows)[number],
        graduatingFutureRowNumber?: number
      ) =>
        void helperFnsRef.current.handleResearchNewModel(
          {
            sourceMonitor: 'integrity',
            sourceId: row.id,
            modelName: row.name,
            knownScores: { integrity: row.liveScore },
          },
          graduatingFutureRowNumber
        ),
    }),
    [
      integrityColLetter,
      isCheckingIntegrity,
      integrityReport,
      effectiveIntegrityDiffReport,
      integrityRows,
      integrityIgnored,
      integrityMapped,
      intSel.selectedIds,
      intSel.manualRowOverrides,
      intSel.toggleItem,
      intSel.toggleAll,
      intSel.assignManualRow,
      onRestoreIntegrityModel,
      onRemoveIntegrityMapping,
      handleRemoveIntegrityMappingWithClear,
    ]
  );

  const gdpxSource = useMemo(
    () => ({
      key: 'gdpx' as const,
      shortLabel: 'GDPx',
      colHintDe: `Spalte ${gdpxColLetter}`,
      colHintEn: `Col ${gdpxColLetter}`,
      sourceUrl: 'https://gdpx.semianalysis.com/',
      sourceDomain: 'gdpx.semianalysis.com',
      badgeClass: '',
      checkboxClass: 'text-indigo-600',
      isChecking: isCheckingGdpx,
      rawReport: gdpxReport,
      effectiveReport: effectiveGdpxDiffReport,
      actionableRows: gdpxRows,
      ignoredRows: gdpxIgnored,
      mappedRows: gdpxMapped,
      selectedIds: gdpxSel.selectedIds,
      manualRowOverrides: gdpxSel.manualRowOverrides,
      supportsInsertNewRow: false,
      showRankInRow: false,
      defaultLiveDecimals: 1,
      onToggleItem: gdpxSel.toggleItem,
      onToggleAll: gdpxSel.toggleAll,
      onAssignManualRow: (id: string, val: string) => gdpxSel.assignManualRow(id, val, false),
      onRestoreModel: onRestoreGdpxModel,
      onRemoveManualMapping: onRemoveGdpxMapping ? handleRemoveGdpxMappingWithClear : undefined,
      resolveTarget: (row: (typeof gdpxRows)[number]) =>
        helperFnsRef.current.resolveGdpxTarget(row.raw, gdpxSel.manualRowOverrides),
      getPickerOptionsForRow: (row: (typeof gdpxRows)[number]) =>
        helperFnsRef.current.getGdpxPickerOptions(row),
      onResearchNewModel: (
        row: (typeof gdpxRows)[number],
        graduatingFutureRowNumber?: number
      ) =>
        void helperFnsRef.current.handleResearchNewModel(
          {
            sourceMonitor: 'gdpx',
            sourceId: row.id,
            modelName: row.name,
            creatorHint: row.raw.lab || undefined,
            knownScores: { gdpx: row.liveScore },
          },
          graduatingFutureRowNumber
        ),
    }),
    [
      gdpxColLetter,
      isCheckingGdpx,
      gdpxReport,
      effectiveGdpxDiffReport,
      gdpxRows,
      gdpxIgnored,
      gdpxMapped,
      gdpxSel.selectedIds,
      gdpxSel.manualRowOverrides,
      gdpxSel.toggleItem,
      gdpxSel.toggleAll,
      gdpxSel.assignManualRow,
      onRestoreGdpxModel,
      onRemoveGdpxMapping,
      handleRemoveGdpxMappingWithClear,
    ]
  );

  const valsSource = useMemo(
    () => ({
      key: 'vals' as const,
      shortLabel: valsReport?.versionLabel ? `Vals ${valsReport.versionLabel}` : 'Vals',
      colHintDe: `Spalte ${valsColLetter}`,
      colHintEn: `Col ${valsColLetter}`,
      sourceUrl: 'https://www.vals.ai/benchmarks/vals_index',
      sourceDomain: 'vals.ai/benchmarks/vals_index',
      badgeClass: '',
      checkboxClass: 'text-cyan-600',
      isChecking: isCheckingVals,
      rawReport: valsReport,
      effectiveReport: effectiveValsDiffReport,
      actionableRows: valsRows,
      ignoredRows: valsIgnored,
      mappedRows: valsMapped,
      selectedIds: valsSel.selectedIds,
      manualRowOverrides: valsSel.manualRowOverrides,
      supportsInsertNewRow: true,
      showRankInRow: true,
      defaultLiveDecimals: 2,
      onToggleItem: valsSel.toggleItem,
      onToggleAll: valsSel.toggleAll,
      onAssignManualRow: (id: string, val: string) => valsSel.assignManualRow(id, val, true),
      onRestoreModel: onRestoreValsModel,
      onRemoveManualMapping: onRemoveValsMapping ? handleRemoveValsMappingWithClear : undefined,
      resolveTarget: (row: (typeof valsRows)[number]) =>
        helperFnsRef.current.resolveValsTarget(row.raw, valsSel.manualRowOverrides),
      getPickerOptionsForRow: (row: (typeof valsRows)[number]) =>
        helperFnsRef.current.getValsPickerOptions(row),
      onResearchNewModel: (
        row: (typeof valsRows)[number],
        graduatingFutureRowNumber?: number
      ) =>
        void helperFnsRef.current.handleResearchNewModel(
          {
            sourceMonitor: 'vals',
            sourceId: row.id,
            modelName: row.name,
            creatorHint: row.raw.company || undefined,
            ...(row.raw.archiveOnlyVersion
              ? {
                  valsArchiveScores:
                    row.raw.archiveScores ?? { [row.raw.archiveOnlyVersion]: row.liveScore },
                }
              : {
                  knownScores: { vals: row.liveScore },
                  ...(row.raw.archiveScores ? { valsArchiveScores: row.raw.archiveScores } : {}),
                }),
          },
          graduatingFutureRowNumber
        ),
    }),
    [
      valsColLetter,
      isCheckingVals,
      valsReport,
      effectiveValsDiffReport,
      valsRows,
      valsIgnored,
      valsMapped,
      valsSel.selectedIds,
      valsSel.manualRowOverrides,
      valsSel.toggleItem,
      valsSel.toggleAll,
      valsSel.assignManualRow,
      onRestoreValsModel,
      onRemoveValsMapping,
      handleRemoveValsMappingWithClear,
    ]
  );

  const simpleBenchSource = useMemo(
    () => ({
      key: 'simpleBench' as const,
      shortLabel: 'SimpleBench',
      colHintDe: `Spalte ${simpleBenchColLetter}`,
      colHintEn: `Col ${simpleBenchColLetter}`,
      sourceUrl: 'https://simple-bench.com/',
      sourceDomain: 'simple-bench.com',
      badgeClass: '',
      checkboxClass: 'text-amber-600',
      isChecking: isCheckingSimpleBench,
      rawReport: simpleBenchReport,
      effectiveReport: effectiveSimpleBenchDiffReport,
      actionableRows: simpleBenchRows,
      ignoredRows: simpleBenchIgnored,
      mappedRows: simpleBenchMapped,
      selectedIds: sbSel.selectedIds,
      manualRowOverrides: sbSel.manualRowOverrides,
      supportsInsertNewRow: true,
      showRankInRow: true,
      defaultLiveDecimals: 1,
      onToggleItem: sbSel.toggleItem,
      onToggleAll: sbSel.toggleAll,
      onAssignManualRow: (id: string, val: string) => sbSel.assignManualRow(id, val, true),
      onRestoreModel: onRestoreSimpleBenchModel,
      onRemoveManualMapping: onRemoveSimpleBenchMapping
        ? handleRemoveSimpleBenchMappingWithClear
        : undefined,
      resolveTarget: (row: (typeof simpleBenchRows)[number]) =>
        helperFnsRef.current.resolveSimpleBenchTarget(row.raw, sbSel.manualRowOverrides),
      getPickerOptionsForRow: (row: (typeof simpleBenchRows)[number]) =>
        helperFnsRef.current.getSimpleBenchPickerOptions(row),
      onResearchNewModel: (
        row: (typeof simpleBenchRows)[number],
        graduatingFutureRowNumber?: number
      ) =>
        void helperFnsRef.current.handleResearchNewModel(
          {
            sourceMonitor: 'simpleBench',
            sourceId: row.id,
            modelName: row.name,
            creatorHint: row.raw.organization || undefined,
            releaseDateHint: row.raw.dateAdded || undefined,
            knownScores: { simpleBench: row.liveScore },
          },
          graduatingFutureRowNumber
        ),
    }),
    [
      simpleBenchColLetter,
      isCheckingSimpleBench,
      simpleBenchReport,
      effectiveSimpleBenchDiffReport,
      simpleBenchRows,
      simpleBenchIgnored,
      simpleBenchMapped,
      sbSel.selectedIds,
      sbSel.manualRowOverrides,
      sbSel.toggleItem,
      sbSel.toggleAll,
      sbSel.assignManualRow,
      onRestoreSimpleBenchModel,
      onRemoveSimpleBenchMapping,
      handleRemoveSimpleBenchMappingWithClear,
    ]
  );

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-slate-950/70 p-0 sm:p-3"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isWriting && !isWritingFullRow) {
          onClose();
        }
      }}
    >
      <div
        ref={modalDialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="pricing-monitor-modal-title"
        className="relative w-full max-w-[1440px] h-[100dvh] sm:h-auto sm:max-h-[94dvh] bg-white dark:bg-slate-900 border-0 sm:border border-slate-200 dark:border-slate-800 rounded-none sm:rounded-2xl flex flex-col overflow-hidden outline-none"
      >
        {/* Compact Responsive Header */}
        <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-1.5 sm:gap-2 px-2.5 sm:px-3.5 py-1.5 sm:py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/95 shrink-0">
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0">
            <div
              className={`p-1 rounded-md shrink-0 ${
                totalBadgeAlerts > 0
                  ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400'
                  : 'bg-blue-100 dark:bg-blue-950/60 text-blue-700 dark:text-blue-400'
              }`}
            >
              <Bell className="w-3.5 h-3.5" />
            </div>
            <h2
              id="pricing-monitor-modal-title"
              className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-tight truncate"
            >
              {showBackendControls ? (
                <>
                  <span className="sm:hidden">{lang === 'de' ? 'Prüfer' : 'Checker'}</span>
                  <span className="hidden sm:inline">
                    {lang === 'de' ? 'Preise / Kosten & Prüfer' : 'Prices / Costs & Checker'}
                  </span>
                </>
              ) : lang === 'de' ? (
                'Preise / Kosten'
              ) : (
                'Prices / Costs'
              )}
            </h2>
            <span className="hidden sm:inline text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
              · {formatMonitorTimestamp(displayedTimestamp, lang)}
            </span>
          </div>

          <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
            {showBackendControls && (
              <>
                <label className="inline-flex items-center gap-1 sm:gap-1.5 px-1.5 sm:px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-[11px] sm:text-xs font-medium text-slate-700 dark:text-slate-200 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={dailyAutoEnabled}
                    onChange={(e) => onToggleDailyAuto(e.target.checked)}
                    className="rounded border-slate-300 text-blue-600 cursor-pointer"
                  />
                  <span className="sm:hidden">Auto</span>
                  <span className="hidden sm:inline">{lang === 'de' ? 'Auto (24 Std.)' : 'Auto (24h)'}</span>
                </label>

                <button
                  type="button"
                  onClick={() => void handleRunAllChecks()}
                  disabled={isAnyChecking || !accessToken}
                  title={
                    !accessToken
                      ? lang === 'de'
                        ? 'Bitte zuerst mit Google anmelden'
                        : 'Sign in with Google first'
                      : undefined
                  }
                  className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-lg bg-blue-600 hover:bg-blue-700 disabled:bg-slate-400 dark:disabled:bg-slate-700 text-white text-[11px] sm:text-xs font-bold cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isAnyChecking ? 'animate-spin' : ''}`} />
                  <span className="sm:hidden">
                    {isAnyChecking
                      ? lang === 'de'
                        ? '…'
                        : '…'
                      : lang === 'de'
                      ? 'Prüfen'
                      : 'Check'}
                  </span>
                  <span className="hidden sm:inline">
                    {isAnyChecking
                      ? lang === 'de'
                        ? 'Prüfe…'
                        : 'Checking…'
                      : lang === 'de'
                      ? 'Jetzt prüfen'
                      : 'Check Live'}
                  </span>
                </button>

                {!accessToken && (
                  <button
                    type="button"
                    onClick={() => void onSignIn()}
                    disabled={isSigningIn || !authWarmReady}
                    className="inline-flex items-center gap-1 sm:gap-1.5 px-2 sm:px-2.5 py-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 text-slate-800 dark:text-white text-[11px] sm:text-xs font-semibold cursor-pointer disabled:opacity-55 shrink-0"
                  >
                    <svg className="w-3.5 h-3.5 block shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                    </svg>
                    <span className="sm:hidden">
                      {isSigningIn
                        ? '…'
                        : !authWarmReady
                        ? '…'
                        : 'Login'}
                    </span>
                    <span className="hidden sm:inline">
                      {isSigningIn
                        ? lang === 'de'
                          ? 'Verbinde…'
                          : 'Signing in…'
                        : !authWarmReady
                        ? lang === 'de'
                          ? 'Lade Login…'
                          : 'Loading sign-in…'
                        : lang === 'de'
                        ? 'Mit Google anmelden'
                        : 'Sign in with Google'}
                    </span>
                  </button>
                )}
              </>
            )}

            {showBackendControls && (accessToken || authUser) && onSignOut && (
              <button
                type="button"
                onClick={() => void onSignOut()}
                title={lang === 'de' ? 'Von Google abmelden' : 'Sign out of Google'}
                className="p-1.5 rounded-lg text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
                aria-label={lang === 'de' ? 'Von Google abmelden' : 'Sign out of Google'}
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer"
              aria-label={lang === 'de' ? 'Schließen' : 'Close'}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2 sm:p-3 space-y-2 sm:space-y-2.5">
          {errorBanners.map((msg, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2 px-2.5 py-2 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-xs"
            >
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{msg}</span>
            </div>
          ))}

          {writeSuccess && (
            <div className="flex items-start gap-2 px-2.5 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-200 text-xs">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{writeSuccess}</span>
            </div>
          )}

          <BillingAndHiddenCostsSection lang={lang} />

          <PlansOverviewGrid
            lang={lang}
            displayedLabs={displayedLabs}
            displayedSources={displayedSources}
            defaultExpanded={isStaticPublicView}
          />

          <ApiTokenPricingSection
            lang={lang}
            serverItems={report?.apiTokenPrices}
            serverCheckedAt={report?.apiTokenPricesCheckedAt}
            aaModels={aaReport?.models}
            defaultExpanded={isStaticPublicView}
          />

          {showBackendControls && isSheetsConnected && isChecking && !effectiveDiffReport && (
            <div className="px-3.5 py-2 rounded-xl border border-blue-200 dark:border-blue-900 bg-blue-50/70 dark:bg-blue-950/30 flex items-center gap-2.5 text-xs">
              <RefreshCw className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="font-medium text-slate-800 dark:text-slate-200">
                {lang === 'de' ? 'Prüfe aktuelle Preise…' : 'Checking live pricing…'}
              </span>
            </div>
          )}

          {effectiveDiffReport && (
            <PricingDiffSection
              lang={lang}
              report={effectiveDiffReport}
              actionableDiffs={actionablePriceDiffs}
              ignoredRows={ignoredPriceRows}
              selectedPriceIds={selectedPriceIds}
              onTogglePriceItem={handleTogglePriceItem}
              onIgnorePriceItem={handleIgnorePriceItem}
              onUnignorePriceItem={handleUnignorePriceItem}
            />
          )}

          {showBackendControls && (
            <>
              {/* Free API Endpoints Section — thematically right below Pricing & Plans */}
              <FreeApiDiffSection
                lang={lang}
                isChecking={isCheckingFreeApi}
                isSheetsConnected={isSheetsConnected}
                rawReport={freeApiReport}
                effectiveReport={effectiveFreeApiDiffReport}
                actionableRows={freeApiRows}
                ignoredRows={freeApiIgnored}
                mappedRows={freeApiMapped}
                selectedIds={selectedFreeApiIds}
                manualRowOverrides={freeApiManualOverrides}
                showIgnored={freeApiShowIgnored}
                minHistoryRow={minHistoryRow}
                researchingRowId={researchingRowId}
                onToggleShowIgnored={handleToggleFreeApiShowIgnored}
                onToggleItem={handleToggleFreeApiItem}
                onToggleAll={handleToggleFreeApiAll}
                onAssignManualRow={handleAssignFreeApiManualRow}
                onRestoreModel={onRestoreFreeApiModel}
                onRemoveManualMapping={onRemoveFreeApiMapping}
                onResearchNewModel={stableResearchFreeApiNewModel}
                resolveTarget={stableResolveFreeApiTarget}
                getPickerOptionsForRow={stableGetFreeApiPickerOptions}
              />

              {/* Live Benchmark Versions, Version-Jump Migration Banner & Removed-Value Audit */}
              <BenchmarkVersionAndRemovedSection
                lang={lang}
                models={loadedData.allModels}
                rawRows={loadedData.rawRows}
                layout={loadedData.columnLayout}
                aaReport={effectiveAaDiffReport ?? aaReport}
                valsReport={effectiveValsDiffReport ?? valsReport}
                integrityReport={effectiveIntegrityDiffReport ?? integrityReport}
                gdpxReport={effectiveGdpxDiffReport ?? gdpxReport}
                simpleBenchReport={effectiveSimpleBenchDiffReport ?? simpleBenchReport}
                minHistoryRow={minHistoryRow}
                activeSpreadsheetId={activeSpreadsheetId}
                activeSheetId={loadedData.activeSheetId}
                activeSheetTitle={loadedData.activeSheetTitle}
                accessToken={accessToken}
                isSheetsConnected={isSheetsConnected}
                onRefreshFromSheets={onRefreshFromSheets}
                onSheetsAuthExpired={onSheetsAuthExpired}
                onWriteSuccess={handleChildWriteSuccess}
                onWriteError={handleChildWriteError}
              />

              {/* Unified Score Checker — combines all 5 score sources (AA 6-col, Integrity, GDPx, Vals, SimpleBench)
                  into a single table with source filter pills while keeping per-source ignore & mapping lists separate */}
              <UnifiedScoreDiffSection
                lang={lang}
                isSheetsConnected={isSheetsConnected}
                minHistoryRow={minHistoryRow}
                researchingRowId={researchingRowId}
                isCheckingAa={isCheckingAa}
                aaRawReport={aaReport}
                aaEffectiveReport={effectiveAaDiffReport}
                aaActionableRows={aaRows}
                aaIgnoredRows={aaIgnored}
                aaMappedRows={aaMapped}
                selectedAaCells={selectedAaCells}
                aaManualOverrides={aaManualOverrides}
                onToggleAaMetricCell={handleToggleAaMetricCell}
                onToggleAaRowAllMetrics={handleToggleAaRowAllMetrics}
                onToggleAaSectionAll={handleToggleAaSectionAll}
                onAssignAaManualRow={handleAssignAaManualRow}
                onRestoreAaModel={onRestoreAaModel}
                onRemoveAaManualMapping={
                  onRemoveAaMapping ? handleRemoveAaMappingWithClear : undefined
                }
                onResearchAaNewModel={stableResearchAaNewModel}
                resolveAaTarget={stableResolveAaTarget}
                getAaPickerOptionsForRow={stableGetAaPickerOptions}
                integritySource={integritySource}
                gdpxSource={gdpxSource}
                valsSource={valsSource}
                simpleBenchSource={simpleBenchSource}
              />
            </>
          )}

          {/* Monthly Maintenance & Audits Group (only visible when backend/admin controls are active) */}
          {showBackendControls && (
            <div className="pt-2 mt-1 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="px-1 text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                {lang === 'de' ? 'Pflege & Audits' : 'Maintenance & Audits'}
              </div>

              <ImputationSetupSection
                lang={lang}
                rawRows={loadedData.rawRows}
                boldMask={loadedData.boldMask}
                columnLayout={loadedData.columnLayout}
                aaReport={aaReport}
                integrityReport={integrityReport}
                gdpxReport={gdpxReport}
                valsReport={valsReport}
                activeSpreadsheetId={activeSpreadsheetId}
                activeSheetId={loadedData.activeSheetId}
                activeSheetTitle={loadedData.activeSheetTitle}
                accessToken={accessToken}
                isSheetsConnected={isSheetsConnected}
                onRefreshFromSheets={onRefreshFromSheets}
                onSheetsAuthExpired={onSheetsAuthExpired}
                onWriteSuccess={handleChildWriteSuccess}
                onWriteError={handleChildWriteError}
                onOpenMethodology={onOpenImputationMethodology}
              />

              <MissingLabsSection
                lang={lang}
                models={loadedData.allModels}
                labs={labs}
                rawRows={loadedData.rawRows}
                columnLayout={loadedData.columnLayout}
                activeSpreadsheetId={activeSpreadsheetId}
                activeSheetTitle={loadedData.activeSheetTitle}
                accessToken={accessToken}
                apiAvailable={showBackendControls}
                onRefreshFromSheets={onRefreshFromSheets}
                onWriteSuccess={handleChildWriteSuccess}
                onWriteError={handleChildWriteError}
              />

              <FutureRumorsSection
                lang={lang}
                models={loadedData.allModels}
                rawRows={loadedData.rawRows}
                columnLayout={loadedData.columnLayout}
                firstReleasedHistoryRow={firstReleasedHistoryRow}
                activeSpreadsheetId={activeSpreadsheetId}
                activeSheetId={loadedData.activeSheetId}
                activeSheetTitle={loadedData.activeSheetTitle}
                accessToken={accessToken}
                isSheetsConnected={isSheetsConnected}
                onRefreshFromSheets={onRefreshFromSheets}
                onSheetsAuthExpired={onSheetsAuthExpired}
                onWriteSuccess={handleChildWriteSuccess}
                onWriteError={handleChildWriteError}
              />

              <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowOneOffAudits((v) => !v)}
                  className="w-full flex items-center justify-between gap-2 px-3 py-2 text-left hover:bg-slate-100/80 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                >
                  <span className="flex items-center gap-2 min-w-0">
                    {showOneOffAudits ? (
                      <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                    <Wrench className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                    <span className="text-xs font-semibold text-slate-700 dark:text-slate-200 truncate">
                      {lang === 'de'
                        ? 'Wartungs- & Einmal-Audits'
                        : 'Maintenance & one-off audits'}
                    </span>
                    <span className="text-[10px] font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400 shrink-0">
                      4
                    </span>
                  </span>
                  <span className="text-[11px] text-slate-500 dark:text-slate-400 hidden sm:inline truncate">
                    {lang === 'de'
                      ? 'Chat-Links · Open/Closed Weights · Reasoning Level · Architektur'
                      : 'Chat links · Open/Closed Weights · Reasoning Level · Architecture'}
                  </span>
                </button>

                {showOneOffAudits && (
                  <div className="p-2.5 pt-1 space-y-2.5 border-t border-slate-200 dark:border-slate-800">
                    <HistoricalChatLinkAuditSection
                      lang={lang}
                      models={loadedData.allModels}
                      rawRows={loadedData.rawRows}
                      columnLayout={loadedData.columnLayout}
                      activeSpreadsheetId={activeSpreadsheetId}
                      activeSheetTitle={loadedData.activeSheetTitle}
                      accessToken={accessToken}
                      isSheetsConnected={isSheetsConnected}
                      apiAvailable={showBackendControls}
                      onRefreshFromSheets={onRefreshFromSheets}
                      onSheetsAuthExpired={onSheetsAuthExpired}
                      onWriteSuccess={handleChildWriteSuccess}
                      onWriteError={handleChildWriteError}
                    />

                    <OpenWeightsAuditSection
                      lang={lang}
                      models={loadedData.allModels}
                      rawRows={loadedData.rawRows}
                      columnLayout={loadedData.columnLayout}
                      activeSpreadsheetId={activeSpreadsheetId}
                      activeSheetTitle={loadedData.activeSheetTitle}
                      accessToken={accessToken}
                      isSheetsConnected={isSheetsConnected}
                      apiAvailable={showBackendControls}
                      onRefreshFromSheets={onRefreshFromSheets}
                      onSheetsAuthExpired={onSheetsAuthExpired}
                      onWriteSuccess={handleChildWriteSuccess}
                      onWriteError={handleChildWriteError}
                    />

                    <ReasoningLevelAuditSection
                      lang={lang}
                      models={loadedData.allModels}
                      rawRows={loadedData.rawRows}
                      columnLayout={loadedData.columnLayout}
                      activeSpreadsheetId={activeSpreadsheetId}
                      activeSheetTitle={loadedData.activeSheetTitle}
                      accessToken={accessToken}
                      isSheetsConnected={isSheetsConnected}
                      apiAvailable={showBackendControls}
                      onRefreshFromSheets={onRefreshFromSheets}
                      onSheetsAuthExpired={onSheetsAuthExpired}
                      onWriteSuccess={handleChildWriteSuccess}
                      onWriteError={handleChildWriteError}
                    />

                    <ArchitectureAuditSection
                      lang={lang}
                      models={loadedData.allModels}
                      rawRows={loadedData.rawRows}
                      columnLayout={loadedData.columnLayout}
                      activeSpreadsheetId={activeSpreadsheetId}
                      activeSheetId={loadedData.activeSheetId}
                      activeSheetTitle={loadedData.activeSheetTitle}
                      accessToken={accessToken}
                      isSheetsConnected={isSheetsConnected}
                      apiAvailable={showBackendControls}
                      onRefreshFromSheets={onRefreshFromSheets}
                      onSheetsAuthExpired={onSheetsAuthExpired}
                      onWriteSuccess={handleChildWriteSuccess}
                      onWriteError={handleChildWriteError}
                    />
                  </div>
                )}
              </div>

              <SheetNotesDiffSection
                lang={lang}
                rawRows={loadedData.rawRows}
                columnLayout={loadedData.columnLayout}
                activeSpreadsheetId={activeSpreadsheetId}
                activeSheetTitle={loadedData.activeSheetTitle}
                accessToken={accessToken}
                isSheetsConnected={isSheetsConnected}
                onRefreshFromSheets={onRefreshFromSheets}
                onWriteSuccess={handleChildWriteSuccess}
                onWriteError={handleChildWriteError}
              />
            </div>
          )}
        </div>

        {/* Sticky Sheet Update Action Footer */}
        {showBackendControls && isSheetsConnected && hasAnyActionable && accessToken && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-3.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-900/95 shrink-0">
            <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
              {totalSelectedCount}{' '}
              {lang === 'de' ? 'ausgewählt' : 'selected'}
            </span>

            <button
              type="button"
              disabled={totalSelectedCount === 0 || isWriting}
              onClick={handlePrepareSheetUpdates}
              className="inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-500 dark:disabled:text-slate-400 disabled:cursor-not-allowed"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {lang === 'de'
                  ? `${totalSelectedCount} Änderung(en) schreiben`
                  : `Write ${totalSelectedCount} Update(s)`}
              </span>
            </button>
          </div>
        )}

      </div>

      {pendingWrite && (
        <SheetWriteConfirmDialog
          lang={lang}
          pendingWrite={pendingWrite}
          isWriting={isWriting}
          onCancel={handleCancelPendingWrite}
          onConfirm={handleConfirmSheetWrite}
        />
      )}

      {activeRowDraft && (
        <NewModelRowDraftDialog
          lang={lang}
          draft={activeRowDraft}
          insertRowNumber={firstReleasedHistoryRow}
          resolveInsertRow={resolveInsertRowForDraft}
          isWriting={isWritingFullRow}
          onCancel={handleCancelRowDraft}
          onConfirmWrite={handleConfirmWriteFullRow}
        />
      )}
    </div>
  );
};
