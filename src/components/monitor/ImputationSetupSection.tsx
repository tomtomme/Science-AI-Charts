import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CalendarClock,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns,
  DatabaseBackup,
  Loader2,
  ShieldCheck,
  Sigma,
  Sparkles,
} from 'lucide-react';
import { useModalDialog } from '../../hooks/useModalDialog';
import { RawBackupRestoreModal } from './RawBackupRestoreModal';
import { SheetColumnLayout } from '../../types';
import { AaCheckReport } from '../../types/aaMonitor';
import { GdpxCheckReport } from '../../types/gdpxMonitor';
import { IntegrityCheckReport } from '../../types/integrityMonitor';
import { ValsCheckReport } from '../../types/valsMonitor';
import { Language } from '../../utils/i18n';
import { GoogleSheetsApiError, MAIN_SHEET_GID } from '../../services/googleSheetsService';
import {
  checkLiveImputationFormulaUpdates,
  CompositeScoreSelection,
  CompositeScoreUpdateKey,
  executeImputationColumnsSetup,
  IMPUTATION_VARIABLE_SPECS,
  ImpToLivePromoStatus,
  ImputationFormulaDiffStatus,
  ImputationSelectionMap,
  ImputationVariableKey,
  planImputationColumnsSetup,
  promoteImpFormulasToLive,
  syncImpTestFormulasOnly,
} from '../../services/imputationSetupService';

const WEEKLY_IMP_AUTO_SYNC_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
const WEEKLY_IMP_AUTO_SYNC_ENABLED_KEY = 'science_ai_weekly_imp_autosync_enabled_v1';
const WEEKLY_IMP_AUTO_SYNC_TS_PREFIX = 'science_ai_weekly_imp_autosync_ts_v1:';

function readWeeklyAutoSyncEnabled(): boolean {
  try {
    const raw = window.localStorage.getItem(WEEKLY_IMP_AUTO_SYNC_ENABLED_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

function writeWeeklyAutoSyncEnabled(enabled: boolean): void {
  try {
    window.localStorage.setItem(WEEKLY_IMP_AUTO_SYNC_ENABLED_KEY, enabled ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

function readLastImpSyncTs(spreadsheetId: string): number | null {
  if (!spreadsheetId) return null;
  try {
    const raw = window.localStorage.getItem(`${WEEKLY_IMP_AUTO_SYNC_TS_PREFIX}${spreadsheetId}`);
    if (!raw) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeLastImpSyncTs(spreadsheetId: string, ts: number): void {
  if (!spreadsheetId) return;
  try {
    window.localStorage.setItem(`${WEEKLY_IMP_AUTO_SYNC_TS_PREFIX}${spreadsheetId}`, String(ts));
  } catch {
    // Ignore storage quota errors
  }
}

interface ImputationSetupSectionProps {
  lang: Language;
  rawRows?: string[][];
  boldMask?: boolean[][];
  columnLayout?: SheetColumnLayout;
  aaReport?: AaCheckReport | null;
  integrityReport?: IntegrityCheckReport | null;
  gdpxReport?: GdpxCheckReport | null;
  valsReport?: ValsCheckReport | null;
  activeSpreadsheetId: string;
  activeSheetId?: number;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
  onOpenMethodology?: () => void;
}

const buildDefaultSelection = (
  columnLayout?: SheetColumnLayout
): ImputationSelectionMap => {
  const map = {} as ImputationSelectionMap;
  for (const spec of IMPUTATION_VARIABLE_SPECS) {
    const missingCol =
      columnLayout !== undefined &&
      (spec.getImpCol(columnLayout) === undefined || spec.getRawCol(columnLayout) === undefined);
    map[spec.key] = {
      enabled: missingCol,
      writeFormula: spec.defaultWriteFormula,
    };
  }
  return map;
};

export const ImputationSetupSection: React.FC<ImputationSetupSectionProps> = React.memo(
  ({
    lang,
    rawRows,
    boldMask,
    columnLayout,
    aaReport,
    integrityReport,
    gdpxReport,
    valsReport,
    activeSpreadsheetId,
    activeSheetId,
    activeSheetTitle,
    accessToken,
    isSheetsConnected,
    onRefreshFromSheets,
    onSheetsAuthExpired,
    onWriteSuccess,
    onWriteError,
    onOpenMethodology,
  }) => {
    const [selection, setSelection] = useState<ImputationSelectionMap>(() =>
      buildDefaultSelection(columnLayout)
    );
    const [compositeSelection, setCompositeSelection] = useState<CompositeScoreSelection>({
      finalScore: false,
    });
    const [liveFormulaStatus, setLiveFormulaStatus] = useState<
      Partial<Record<ImputationVariableKey, ImputationFormulaDiffStatus>>
    >({});
    const [liveCompositeStatus, setLiveCompositeStatus] = useState<
      Partial<Record<CompositeScoreUpdateKey, ImputationFormulaDiffStatus>>
    >({});
    const [livePromoStatus, setLivePromoStatus] = useState<
      Partial<Record<ImputationVariableKey, ImpToLivePromoStatus>>
    >({});
    const [promotableKeys, setPromotableKeys] = useState<ImputationVariableKey[]>([]);
    const [livePromoSelection, setLivePromoSelection] = useState<
      Partial<Record<ImputationVariableKey, boolean>>
    >({});
    const [isCheckingLiveFormulas, setIsCheckingLiveFormulas] = useState(false);
    const [formulaCheckVersion, setFormulaCheckVersion] = useState(0);
    const [showConfirmDialog, setShowConfirmDialog] = useState(false);
    const [showPromoteConfirmDialog, setShowPromoteConfirmDialog] = useState(false);
    const [showRawBackupModal, setShowRawBackupModal] = useState(false);
    const [isExecuting, setIsExecuting] = useState(false);
    const [isPromotingLive, setIsPromotingLive] = useState(false);
    const [weeklyAutoSyncEnabled, setWeeklyAutoSyncEnabled] = useState<boolean>(() =>
      readWeeklyAutoSyncEnabled()
    );
    const [lastImpSyncTs, setLastImpSyncTs] = useState<number | null>(() =>
      readLastImpSyncTs(activeSpreadsheetId)
    );
    const [isAutoSyncingImp, setIsAutoSyncingImp] = useState(false);
    const confirmDialogRef = useRef<HTMLDivElement>(null);
    const promoteDialogRef = useRef<HTMLDivElement>(null);
    const hasManualSelectionRef = useRef(false);
    const autoSyncAttemptedForSheetRef = useRef<string | null>(null);

    useEffect(() => {
      setLastImpSyncTs(readLastImpSyncTs(activeSpreadsheetId));
      autoSyncAttemptedForSheetRef.current = null;
    }, [activeSpreadsheetId]);

    const existingReadyCount = useMemo(() => {
      if (!columnLayout) return 0;
      return IMPUTATION_VARIABLE_SPECS.filter(
        (spec) =>
          spec.getImpCol(columnLayout) !== undefined &&
          spec.getRawCol(columnLayout) !== undefined
      ).length;
    }, [columnLayout]);
    const allReady = existingReadyCount === IMPUTATION_VARIABLE_SPECS.length;

    const formulaErrorCount = useMemo(() => {
      if (!rawRows || rawRows.length === 0 || !columnLayout) return 0;
      const checkCols = new Set<number>();
      for (const spec of IMPUTATION_VARIABLE_SPECS) {
        const impCol = spec.getImpCol(columnLayout);
        if (typeof impCol === 'number' && impCol >= 0) checkCols.add(impCol);
      }
      if (columnLayout.colOldScore !== undefined && columnLayout.colOldScore >= 0) {
        checkCols.add(columnLayout.colOldScore);
      }
      if (columnLayout.colNewScore >= 0) checkCols.add(columnLayout.colNewScore);

      let errs = 0;
      for (let r = 2; r < rawRows.length; r++) {
        const row = rawRows[r];
        if (!row) continue;
        for (const c of checkCols) {
          const val = (row[c] || '').trim().toUpperCase();
          if (val === '#ERROR!' || val === '#NAME?' || val === '#REF!' || val === '#VALUE!') {
            errs += 1;
          }
        }
      }
      return errs;
    }, [rawRows, columnLayout]);

    const formulaChangedCount = useMemo(
      () =>
        Object.values(liveFormulaStatus).filter((st) => st === 'formula_changed').length +
        Object.values(liveCompositeStatus).filter((st) => st === 'formula_changed').length,
      [liveFormulaStatus, liveCompositeStatus]
    );

    const [isExpanded, setIsExpanded] = useState<boolean>(
      () => !allReady || formulaErrorCount > 0
    );

    const reportsBundle = useMemo(
      () => ({ aaReport, integrityReport, gdpxReport, valsReport }),
      [aaReport, integrityReport, gdpxReport, valsReport]
    );

    const shouldComputePlan = isExpanded || showConfirmDialog || showPromoteConfirmDialog;
    const plan = useMemo(() => {
      if (!shouldComputePlan) {
        return {
          previews: [],
          totalNewColumns: 0,
          totalRawCellsToWrite: 0,
          totalFormulaCellsToWrite: 0,
          anchorRow: 36,
          minHistoryRow: 36,
          lastHistoryRow: 36,
          finalScoreColLetter: undefined,
        } as ReturnType<typeof planImputationColumnsSetup>;
      }
      return planImputationColumnsSetup(
        rawRows,
        boldMask,
        columnLayout,
        selection,
        reportsBundle,
        compositeSelection
      );
    }, [
      shouldComputePlan,
      rawRows,
      boldMask,
      columnLayout,
      selection,
      reportsBundle,
      compositeSelection,
    ]);

    // Compare live Google Sheet formulas against current checker MAP formulas and auto-check ONLY changed rows
    useEffect(() => {
      if (
        !isSheetsConnected ||
        !accessToken ||
        !activeSpreadsheetId ||
        !activeSheetTitle ||
        !rawRows ||
        rawRows.length === 0
      ) {
        return;
      }

      let cancelled = false;
      setIsCheckingLiveFormulas(true);

      checkLiveImputationFormulaUpdates({
        spreadsheetId: activeSpreadsheetId,
        sheetId: activeSheetId,
        sheetTitle: activeSheetTitle,
        accessToken,
        rawRows,
        layout: columnLayout,
      })
        .then((res) => {
          if (cancelled) return;
          setLiveFormulaStatus(res.statusByVar);
          setLiveCompositeStatus(res.compositeScoreStatus);
          setLivePromoStatus(res.livePromoStatusByVar);
          setPromotableKeys(res.promotableLiveKeys);
          setLivePromoSelection(() => {
            const next: Partial<Record<ImputationVariableKey, boolean>> = {};
            for (const k of res.promotableLiveKeys) {
              next[k] = true;
            }
            return next;
          });
          if (!hasManualSelectionRef.current) {
            const changedSet = new Set<ImputationVariableKey>(res.changedKeys);
            setSelection((prev) => {
              const next = { ...prev };
              for (const spec of IMPUTATION_VARIABLE_SPECS) {
                next[spec.key] = {
                  enabled: changedSet.has(spec.key),
                  writeFormula: prev[spec.key]?.writeFormula ?? spec.defaultWriteFormula,
                };
              }
              return next;
            });
            const changedCompSet = new Set<CompositeScoreUpdateKey>(res.changedCompositeKeys);
            setCompositeSelection({
              finalScore: changedCompSet.has('finalScore'),
            });
          }
          const autoSyncCandidates = res.changedKeys.filter(
            (key) => res.statusByVar[key] === 'formula_changed'
          );
          const storedLastSync = readLastImpSyncTs(activeSpreadsheetId);
          const isWeeklyDue =
            storedLastSync === null ||
            Date.now() - storedLastSync >= WEEKLY_IMP_AUTO_SYNC_INTERVAL_MS;
          const shouldAutoSyncImp =
            weeklyAutoSyncEnabled &&
            isWeeklyDue &&
            autoSyncCandidates.length > 0 &&
            !hasManualSelectionRef.current &&
            autoSyncAttemptedForSheetRef.current !== activeSpreadsheetId &&
            !isExecuting &&
            !isPromotingLive;

          if (shouldAutoSyncImp) {
            autoSyncAttemptedForSheetRef.current = activeSpreadsheetId;
            setIsAutoSyncingImp(true);
            syncImpTestFormulasOnly({
              spreadsheetId: activeSpreadsheetId,
              sheetId: activeSheetId ?? MAIN_SHEET_GID,
              sheetTitle: activeSheetTitle,
              accessToken,
              keys: autoSyncCandidates,
            })
              .then(async (syncRes) => {
                if (cancelled) return;
                if (syncRes.updatedCount > 0) {
                  const nowTs = Date.now();
                  writeLastImpSyncTs(activeSpreadsheetId, nowTs);
                  setLastImpSyncTs(nowTs);
                  setLiveFormulaStatus((prev) => {
                    const next = { ...prev };
                    for (const k of syncRes.updatedKeys) {
                      next[k] = 'up_to_date';
                    }
                    return next;
                  });
                  setSelection((prev) => {
                    const next = { ...prev };
                    for (const k of syncRes.updatedKeys) {
                      next[k] = {
                        enabled: false,
                        writeFormula: prev[k]?.writeFormula ?? true,
                      };
                    }
                    return next;
                  });
                  onWriteSuccess(
                    lang === 'de'
                      ? `Wöchentlicher Auto-Sync: ${syncRes.updatedCount} Imp-Test-Formel(n) aktualisiert (${syncRes.updatedLabels.join(', ')}). Live-Spalten & Finale Punktzahl bleiben unverändert — Freigabe weiterhin manuell über „Test → Live“.`
                      : `Weekly auto-sync: updated ${syncRes.updatedCount} Imp test formula(s) (${syncRes.updatedLabels.join(', ')}). Live columns & Final Score stay untouched — promote manually via "Promote Live".`
                  );
                  await onRefreshFromSheets(activeSpreadsheetId);
                  if (!cancelled) {
                    setFormulaCheckVersion((v) => v + 1);
                  }
                }
              })
              .catch((err) => {
                if (cancelled) return;
                if (err instanceof GoogleSheetsApiError && err.isAuthError) {
                  onSheetsAuthExpired?.();
                }
              })
              .finally(() => {
                if (!cancelled) setIsAutoSyncingImp(false);
              });
          } else if (
            res.changedKeys.length > 0 ||
            res.changedCompositeKeys.length > 0 ||
            res.promotableLiveKeys.length > 0
          ) {
            setIsExpanded(true);
          }
        })
        .catch(() => {
          // Silently keep current selection if formula probe fails (e.g., offline or expired token)
        })
        .finally(() => {
          if (!cancelled) setIsCheckingLiveFormulas(false);
        });

      return () => {
        cancelled = true;
      };
    }, [
      isSheetsConnected,
      accessToken,
      activeSpreadsheetId,
      activeSheetId,
      activeSheetTitle,
      rawRows,
      columnLayout,
      formulaCheckVersion,
      weeklyAutoSyncEnabled,
    ]);

    const selectedPreviews = useMemo(
      () => plan.previews.filter((p) => selection[p.spec.key]?.enabled),
      [plan.previews, selection]
    );
    const selectedCompositeCount =
      compositeSelection.finalScore && Boolean(plan.finalScoreColLetter) ? 1 : 0;
    const totalSelectedFormulaCols = selectedPreviews.length + selectedCompositeCount;

    const canExecute = Boolean(
      isSheetsConnected && accessToken && totalSelectedFormulaCols > 0
    );
    const actionButtonLabel =
      plan.totalNewColumns > 0
        ? lang === 'de'
          ? `${totalSelectedFormulaCols} Spalten einrichten…`
          : `Setup ${totalSelectedFormulaCols} Columns…`
        : totalSelectedFormulaCols > 0
        ? lang === 'de'
          ? totalSelectedFormulaCols === 1
            ? '1 MAP-Formel aktualisieren…'
            : `${totalSelectedFormulaCols} MAP-Formeln aktualisieren…`
          : totalSelectedFormulaCols === 1
          ? 'Update 1 MAP Formula…'
          : `Update ${totalSelectedFormulaCols} MAP Formulas…`
        : lang === 'de'
        ? 'Alle Formeln aktuell'
        : 'All Formulas Up to Date';

    const promotablePreviews = useMemo(
      () => plan.previews.filter((p) => promotableKeys.includes(p.spec.key)),
      [plan.previews, promotableKeys]
    );
    const selectedPromoKeys = useMemo(
      () => promotableKeys.filter((k) => Boolean(livePromoSelection[k])),
      [promotableKeys, livePromoSelection]
    );
    const canPromoteLive = Boolean(
      isSheetsConnected && accessToken && promotableKeys.length > 0
    );

    useModalDialog(showConfirmDialog, () => !isExecuting && setShowConfirmDialog(false), {
      disableEscape: isExecuting,
      containerRef: confirmDialogRef,
    });

    useModalDialog(
      showPromoteConfirmDialog,
      () => !isPromotingLive && setShowPromoteConfirmDialog(false),
      {
        disableEscape: isPromotingLive,
        containerRef: promoteDialogRef,
      }
    );

    const togglePromoteKey = (key: ImputationVariableKey) => {
      setLivePromoSelection((prev) => ({
        ...prev,
        [key]: !prev[key],
      }));
    };

    const handleOpenPromoteDialog = () => {
      // Ensure at least all promotable keys are pre-checked when opening if none are currently selected
      if (selectedPromoKeys.length === 0 && promotableKeys.length > 0) {
        const next: Partial<Record<ImputationVariableKey, boolean>> = {};
        for (const k of promotableKeys) next[k] = true;
        setLivePromoSelection(next);
      }
      setShowPromoteConfirmDialog(true);
    };

    const handleConfirmPromoteLive = async () => {
      if (!accessToken || selectedPromoKeys.length === 0) return;
      setIsPromotingLive(true);
      try {
        const res = await promoteImpFormulasToLive({
          spreadsheetId: activeSpreadsheetId,
          sheetId: activeSheetId ?? MAIN_SHEET_GID,
          sheetTitle: activeSheetTitle || 'Sheet1',
          accessToken,
          keys: selectedPromoKeys,
        });

        setShowPromoteConfirmDialog(false);
        // Immediately mark promoted columns as synced so Test → Live grays out / clears without waiting for sheet refetch
        const promotedSet = new Set(selectedPromoKeys);
        setLivePromoStatus((prev) => {
          const next = { ...prev };
          for (const k of promotedSet) next[k] = 'synced';
          return next;
        });
        setLivePromoSelection((prev) => {
          const next = { ...prev };
          for (const k of promotedSet) next[k] = false;
          return next;
        });
        const backfillDe =
          res.backfilledRawCount > 0
            ? ` (${res.backfilledRawCount} Messwert(e) vorab nach Raw gesichert)`
            : '';
        const backfillEn =
          res.backfilledRawCount > 0
            ? ` (${res.backfilledRawCount} measurement(s) backed up to Raw first)`
            : '';
        onWriteSuccess(
          lang === 'de'
            ? `${res.promotedCount} Live-Spalte(n) auf die geprüfte Imp-Formel umgestellt: ${res.promotedLabels.join(', ')}${backfillDe}.`
            : `Promoted ${res.promotedCount} Live column(s) from verified Imp formulas: ${res.promotedLabels.join(', ')}${backfillEn}.`
        );
        await onRefreshFromSheets(activeSpreadsheetId);
        setFormulaCheckVersion((v) => v + 1);
      } catch (err) {
        setShowPromoteConfirmDialog(false);
        const isAuthExpired = err instanceof GoogleSheetsApiError && err.isAuthError;
        if (isAuthExpired) {
          onSheetsAuthExpired?.();
          onWriteError(
            lang === 'de'
              ? 'Google-Sheets-Sitzung abgelaufen. Bitte oben rechts erneut mit Google anmelden.'
              : 'Google Sheets session expired. Please sign in with Google again.'
          );
        } else {
          onWriteError(
            err instanceof Error
              ? err.message
              : lang === 'de'
              ? 'Konnte Imp-Formeln nicht live schalten.'
              : 'Failed to promote Imp formulas to Live.'
          );
        }
      } finally {
        setIsPromotingLive(false);
      }
    };

    const toggleVar = (key: ImputationVariableKey) => {
      hasManualSelectionRef.current = true;
      setSelection((prev) => ({
        ...prev,
        [key]: { ...prev[key], enabled: !prev[key].enabled },
      }));
    };

    const toggleComposite = (key: CompositeScoreUpdateKey) => {
      hasManualSelectionRef.current = true;
      setCompositeSelection((prev) => ({
        ...prev,
        [key]: !prev[key],
      }));
    };

    const toggleFormulaMode = (key: ImputationVariableKey) => {
      hasManualSelectionRef.current = true;
      setSelection((prev) => ({
        ...prev,
        [key]: { ...prev[key], writeFormula: !prev[key].writeFormula },
      }));
    };

    const handleConfirmExecute = async () => {
      if (!accessToken || totalSelectedFormulaCols === 0) return;
      setIsExecuting(true);
      try {
        const res = await executeImputationColumnsSetup({
          spreadsheetId: activeSpreadsheetId,
          sheetId: activeSheetId ?? MAIN_SHEET_GID,
          sheetTitle: activeSheetTitle || 'Sheet1',
          accessToken,
          selection,
          compositeScoreSelection: compositeSelection,
          reports: reportsBundle,
          repairCompositeScores: false,
        });

        setShowConfirmDialog(false);
        hasManualSelectionRef.current = false;
        const writtenVarKeys = IMPUTATION_VARIABLE_SPECS.filter(
          (spec) => selection[spec.key]?.enabled
        ).map((spec) => spec.key);
        if (writtenVarKeys.length > 0) {
          const nowTs = Date.now();
          writeLastImpSyncTs(activeSpreadsheetId, nowTs);
          setLastImpSyncTs(nowTs);
        }
        const wroteFinalScore = Boolean(compositeSelection.finalScore);
        setLiveFormulaStatus((prev) => {
          const next = { ...prev };
          for (const k of writtenVarKeys) {
            next[k] = 'up_to_date';
          }
          return next;
        });
        setLiveCompositeStatus((prev) => ({
          ...prev,
          ...(wroteFinalScore ? { finalScore: 'up_to_date' as const } : {}),
        }));
        setSelection((prev) => {
          const cleared = { ...prev };
          for (const spec of IMPUTATION_VARIABLE_SPECS) {
            cleared[spec.key] = {
              enabled: false,
              writeFormula: prev[spec.key]?.writeFormula ?? spec.defaultWriteFormula,
            };
          }
          return cleared;
        });
        setCompositeSelection({ finalScore: false });
        const newColsDe =
          res.insertedColumnsCount > 0 ? `${res.insertedColumnsCount} neue Spalte(n), ` : '';
        const newColsEn =
          res.insertedColumnsCount > 0 ? `${res.insertedColumnsCount} new column(s), ` : '';
        onWriteSuccess(
          lang === 'de'
            ? `Formeln aktualisiert: ${newColsDe}${res.formulaCellsWrittenCount} MAP-Array-Formel(n) in Z.${plan.anchorRow} geschrieben (Z.${plan.anchorRow}–${plan.lastHistoryRow} automatisch).`
            : `Formulas updated: ${newColsEn}${res.formulaCellsWrittenCount} MAP array formula(s) written at R${plan.anchorRow} (auto-spilling R${plan.anchorRow}–${plan.lastHistoryRow}).`
        );
        await onRefreshFromSheets(activeSpreadsheetId);
        setFormulaCheckVersion((v) => v + 1);
      } catch (err) {
        setShowConfirmDialog(false);
        const isAuthExpired = err instanceof GoogleSheetsApiError && err.isAuthError;
        if (isAuthExpired) {
          onSheetsAuthExpired?.();
          onWriteError(
            lang === 'de'
              ? 'Google-Sheets-Sitzung abgelaufen. Bitte oben rechts erneut mit Google anmelden.'
              : 'Google Sheets session expired. Please sign in with Google again.'
          );
        } else {
          onWriteError(
            err instanceof Error
              ? err.message
              : lang === 'de'
              ? 'Konnte Imputationsformeln nicht aktualisieren.'
              : 'Failed to update imputation formulas.'
          );
        }
      } finally {
        setIsExecuting(false);
      }
    };

    const qualityBadge = (tier: 'excellent' | 'good' | 'moderate') => {
      if (tier === 'excellent') {
        return 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300';
      }
      if (tier === 'good') {
        return 'bg-blue-100 dark:bg-blue-950/70 text-blue-800 dark:text-blue-300';
      }
      return 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300';
    };

    return (
      <div className="space-y-1.5">
        {/* Compact Header Bar */}
        <div
          className={`px-2.5 py-1.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
            formulaErrorCount > 0
              ? 'border-amber-400 dark:border-amber-700 bg-amber-50/80 dark:bg-amber-950/35'
              : allReady
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/25'
              : 'border-indigo-300 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/30'
          }`}
        >
          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            {formulaErrorCount > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            ) : allReady ? (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <Columns className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            )}
            <h3 className="text-xs font-bold text-slate-900 dark:text-white whitespace-nowrap">
              {lang === 'de'
                ? 'Imputations- & Final-Formeln'
                : 'Imputation & Final Formulas'}
            </h3>
            <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate">
              · {existingReadyCount}/{IMPUTATION_VARIABLE_SPECS.length}{' '}
              {lang === 'de' ? 'aktiv' : 'active'}
            </span>
            {isCheckingLiveFormulas && (
              <Loader2 className="w-3 h-3 text-indigo-500 shrink-0" />
            )}
            {formulaChangedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 font-mono text-[10px] font-bold whitespace-nowrap">
                {formulaChangedCount}{' '}
                {lang === 'de'
                  ? formulaChangedCount === 1
                    ? 'neue Formel'
                    : 'neue Formeln'
                  : formulaChangedCount === 1
                  ? 'new formula'
                  : 'new formulas'}
              </span>
            )}
            {promotableKeys.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 font-mono text-[10px] font-bold whitespace-nowrap">
                {promotableKeys.length}{' '}
                {lang === 'de' ? 'bereit für Live' : 'ready for Live'}
              </span>
            )}
            {formulaErrorCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 font-mono text-[10px] font-bold whitespace-nowrap">
                {formulaErrorCount} #ERROR!
              </span>
            )}
          </button>

          <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
            <button
              type="button"
              onClick={() => {
                setWeeklyAutoSyncEnabled((prev) => {
                  const next = !prev;
                  writeWeeklyAutoSyncEnabled(next);
                  if (next) {
                    autoSyncAttemptedForSheetRef.current = null;
                  }
                  return next;
                });
              }}
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border font-sans font-semibold text-[11px] cursor-pointer transition-colors ${
                weeklyAutoSyncEnabled
                  ? 'border-indigo-300 dark:border-indigo-700/80 bg-indigo-50/90 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200 hover:bg-indigo-100 dark:hover:bg-indigo-900/70'
                  : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
              title={(() => {
                const locale = lang === 'de' ? 'de-DE' : 'en-US';
                const lastStr = lastImpSyncTs
                  ? new Date(lastImpSyncTs).toLocaleDateString(locale)
                  : lang === 'de'
                  ? 'noch nie'
                  : 'never';
                const nextStr = lastImpSyncTs
                  ? new Date(lastImpSyncTs + WEEKLY_IMP_AUTO_SYNC_INTERVAL_MS).toLocaleDateString(
                      locale
                    )
                  : lang === 'de'
                  ? 'sofort bei Formeländerung'
                  : 'immediately on formula change';
                if (!weeklyAutoSyncEnabled) {
                  return lang === 'de'
                    ? `Wöchentlicher Imp-Auto-Sync pausiert (zuletzt: ${lastStr}). Klicken zum Aktivieren (nur Testspalten, Live bleibt manuell).`
                    : `Weekly Imp auto-sync paused (last: ${lastStr}). Click to enable (test columns only, Live stays manual).`;
                }
                return lang === 'de'
                  ? `Aktiv: Schreibt geänderte Imp-Test-Formeln alle 7 Tage automatisch beim Öffnen des Checkers. Live-Spalten & Finale Punktzahl bleiben manuell. Zuletzt: ${lastStr} · Nächster: ${nextStr}.`
                  : `Active: automatically updates changed Imp test formulas every 7 days when opening the Checker. Live columns & Final Score stay manual. Last: ${lastStr} · Next: ${nextStr}.`;
              })()}
            >
              {isAutoSyncingImp ? (
                <Loader2 className="w-3 h-3 animate-spin text-indigo-600 dark:text-indigo-400" />
              ) : (
                <CalendarClock
                  className={`w-3 h-3 ${
                    weeklyAutoSyncEnabled
                      ? 'text-indigo-600 dark:text-indigo-400'
                      : 'text-slate-400 dark:text-slate-500'
                  }`}
                />
              )}
              <span>
                {isAutoSyncingImp
                  ? lang === 'de'
                    ? 'Auto-Test…'
                    : 'Auto-Sync…'
                  : lang === 'de'
                  ? `Auto-Test 7T: ${weeklyAutoSyncEnabled ? 'An' : 'Aus'}`
                  : `Auto-Test 7d: ${weeklyAutoSyncEnabled ? 'On' : 'Off'}`}
              </span>
            </button>
            <button
              type="button"
              disabled={!isSheetsConnected || !accessToken || isExecuting || isPromotingLive || isAutoSyncingImp}
              onClick={() => setShowRawBackupModal(true)}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-sans font-semibold text-[11px] cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
              title={
                !accessToken
                  ? lang === 'de'
                    ? 'Bitte oben rechts mit Google anmelden'
                    : 'Please sign in with Google at the top right'
                  : lang === 'de'
                  ? 'Raw-Messwerte aus einer Google-Sheets-Backup-Kopie per Modellname wiederherstellen'
                  : 'Restore Raw measurements from a Google Sheets backup copy matched by model name'
              }
            >
              <DatabaseBackup className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
              <span>{lang === 'de' ? 'Raw-Backup…' : 'Raw Backup…'}</span>
            </button>
            {onOpenMethodology && (
              <button
                type="button"
                onClick={onOpenMethodology}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 font-sans font-semibold text-[11px] cursor-pointer"
                title={
                  lang === 'de'
                    ? 'Imputationslogik, Koeffizienten & Formeln im Detail erklären'
                    : 'Explain imputation logic, coefficients & formulas in detail'
                }
              >
                <Sigma className="w-3 h-3 text-indigo-600 dark:text-indigo-400" />
                <span>{lang === 'de' ? 'Formeln erklären' : 'Explain Formulas'}</span>
              </button>
            )}
            {plan.totalNewColumns > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 font-mono text-[11px] font-bold">
                +{plan.totalNewColumns} {lang === 'de' ? 'Spalten' : 'Cols'}
              </span>
            )}
            {promotableKeys.length > 0 && (
              <button
                type="button"
                disabled={isPromotingLive || isExecuting || isAutoSyncingImp || !canPromoteLive}
                onClick={handleOpenPromoteDialog}
                title={
                  !accessToken
                    ? lang === 'de'
                      ? 'Bitte oben rechts mit Google anmelden'
                      : 'Please sign in with Google at the top right'
                    : lang === 'de'
                    ? 'Geprüfte Imp-Test-Formeln sicher in die Live-Spalten übernehmen'
                    : 'Safely promote verified Imp test formulas into Live columns'
                }
                className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-sans font-bold text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed"
              >
                {isPromotingLive ? (
                  <Loader2 className="w-3 h-3" />
                ) : (
                  <ArrowRightLeft className="w-3 h-3" />
                )}
                <span>
                  {lang === 'de'
                    ? `Test → Live (${promotableKeys.length})…`
                    : `Promote Live (${promotableKeys.length})…`}
                </span>
              </button>
            )}
            <button
              type="button"
              disabled={isExecuting || isPromotingLive || isAutoSyncingImp || !canExecute}
              onClick={() => setShowConfirmDialog(true)}
              title={
                !accessToken
                  ? lang === 'de'
                    ? 'Bitte oben rechts mit Google anmelden'
                    : 'Please sign in with Google at the top right'
                  : totalSelectedFormulaCols === 0
                  ? lang === 'de'
                    ? 'Keine offenen Formel-Änderungen ausgewählt'
                    : 'No pending formula updates selected'
                  : undefined
              }
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md font-sans font-bold text-[11px] ${
                !canExecute
                  ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                  : formulaErrorCount > 0
                  ? 'bg-amber-600 hover:bg-amber-700 text-white cursor-pointer disabled:opacity-50'
                  : 'bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer disabled:opacity-50'
              }`}
            >
              {isExecuting ? (
                <Loader2 className="w-3 h-3" />
              ) : !canExecute && totalSelectedFormulaCols === 0 ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <Sparkles className="w-3 h-3" />
              )}
              <span>{actionButtonLabel}</span>
            </button>
          </div>
        </div>

        {/* Expanded Variable Table */}
        {isExpanded && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900/70">
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-50/80 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                    <th className="py-1 px-2 w-7"></th>
                    <th className="py-1 px-2">{lang === 'de' ? 'Spalte / Variable' : 'Col / Variable'}</th>
                    <th className="py-1 px-2">{lang === 'de' ? 'Status' : 'Status'}</th>
                    <th className="py-1 px-2">{lang === 'de' ? 'Raw-Messwerte' : 'Raw Measured'}</th>
                    <th className="py-1 px-2">{lang === 'de' ? 'Imp-Spalte' : 'Imp Column'}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                  {plan.previews.map((item) => {
                    const sel = selection[item.spec.key];
                    const enabled = Boolean(sel?.enabled);
                    const writeFormula = Boolean(sel?.writeFormula);
                    return (
                      <tr
                        key={item.spec.key}
                        className={
                          enabled
                            ? 'bg-white dark:bg-slate-900/60'
                            : 'bg-slate-50/60 dark:bg-slate-950/40 opacity-55'
                        }
                      >
                        <td className="py-1.5 px-2 align-middle">
                          <input
                            type="checkbox"
                            checked={enabled}
                            onChange={() => toggleVar(item.spec.key)}
                            className="rounded border-slate-300 text-indigo-600 cursor-pointer"
                          />
                        </td>
                        <td className="py-1.5 px-2 align-middle">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-mono text-[11px] font-bold px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200">
                              {item.primaryColLetter}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-white">
                              {lang === 'de' ? item.spec.labelDe : item.spec.labelEn}
                            </span>
                          </div>
                          <div className="mt-0.5 flex items-center gap-1.5 flex-wrap">
                            <span
                              className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold ${qualityBadge(
                                item.spec.qualityTier
                              )}`}
                            >
                              {lang === 'de'
                                ? item.spec.loocvSummaryDe
                                : item.spec.loocvSummaryEn}
                            </span>
                          </div>
                        </td>
                        <td className="py-1.5 px-2 align-middle font-mono text-[11px] whitespace-nowrap">
                          {item.hasImpCol && item.hasRawCol ? (
                            <div className="flex items-center gap-1.5">
                              <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                                ✓ {item.existingImpColLetter} / {item.existingRawColLetter}
                              </span>
                              {liveFormulaStatus[item.spec.key] === 'formula_changed' && (
                                <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                                  {lang === 'de' ? 'Neue Formel' : 'New formula'}
                                </span>
                              )}
                              {liveFormulaStatus[item.spec.key] === 'formula_error' && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                                  #ERROR!
                                </span>
                              )}
                              {livePromoStatus[item.spec.key] === 'ready_to_promote' && (
                                <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300 text-[10px] font-bold">
                                  {lang === 'de' ? 'Imp ≠ Live' : 'Imp ≠ Live'}
                                </span>
                              )}
                              {livePromoStatus[item.spec.key] === 'live_error' && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                                  {lang === 'de' ? 'Live #ERROR!' : 'Live #ERROR!'}
                                </span>
                              )}
                              {livePromoStatus[item.spec.key] === 'synced' && (
                                <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 text-[10px] font-semibold">
                                  {lang === 'de' ? 'Live synchron' : 'Live synced'}
                                </span>
                              )}
                            </div>
                          ) : (
                            <span className="text-indigo-700 dark:text-indigo-300 font-semibold">
                              +{item.newColumnsToInsert}{' '}
                              {lang === 'de' ? 'Spalten' : 'cols'}
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 px-2 align-middle font-mono text-[11px] tabular-nums whitespace-nowrap text-slate-700 dark:text-slate-300">
                          <span className="font-bold">{item.boldMeasuredCount}</span>
                          {item.liveMonitorExtraCount > 0 && (
                            <span className="text-emerald-600 dark:text-emerald-400">
                              {' '}
                              +{item.liveMonitorExtraCount} live
                            </span>
                          )}
                          <span className="text-slate-400"> / {item.totalHistoryModels}</span>
                        </td>
                        <td className="py-1.5 px-2 align-middle whitespace-nowrap">
                          <button
                            type="button"
                            disabled={!enabled}
                            onClick={() => toggleFormulaMode(item.spec.key)}
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold border cursor-pointer disabled:cursor-not-allowed ${
                              writeFormula
                                ? 'border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200'
                                : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                            }`}
                            title={
                              lang === 'de'
                                ? 'Umschalten zwischen Imputationsformel und reiner Raw-Spiegelung'
                                : 'Toggle between Imputation formula and Raw-only mirror'
                            }
                          >
                            {writeFormula
                              ? lang === 'de'
                                ? 'Imputationsformel'
                                : 'Imputation Formula'
                              : lang === 'de'
                              ? 'Nur Raw-Spiegelung'
                              : 'Raw Mirror Only'}
                          </button>
                        </td>
                      </tr>
                    );
                  })}

                  {/* Composite Final Score MAP-Array update row */}
                  {plan.finalScoreColLetter && (
                    <tr className="bg-indigo-50/70 dark:bg-indigo-950/35">
                      <td
                        colSpan={5}
                        className="py-1 px-2 text-[10px] font-mono font-bold uppercase tracking-wide text-indigo-800 dark:text-indigo-300"
                      >
                        {lang === 'de'
                          ? 'Gesamtpunktzahl (9 Benchmarks: 0,5× IQ/Excel/Vals · 1,0× übrige 6 inkl. MMMU²/100 · /7,5)'
                          : 'Composite Score (9 benchmarks: 0.5× IQ/Excel/Vals · 1.0× other 6 incl. MMMU²/100 · /7.5)'}
                      </td>
                    </tr>
                  )}
                  {plan.finalScoreColLetter && (
                    <tr
                      className={
                        compositeSelection.finalScore
                          ? 'bg-white dark:bg-slate-900/60'
                          : 'bg-slate-50/60 dark:bg-slate-950/40 opacity-55'
                      }
                    >
                      <td className="py-1.5 px-2 align-middle">
                        <input
                          type="checkbox"
                          checked={compositeSelection.finalScore}
                          onChange={() => toggleComposite('finalScore')}
                          className="rounded border-slate-300 text-indigo-600 cursor-pointer"
                        />
                      </td>
                      <td className="py-1.5 px-2 align-middle">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="font-mono text-[11px] font-bold px-1 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/70 text-indigo-800 dark:text-indigo-200">
                            {plan.finalScoreColLetter}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {lang === 'de' ? 'Finale Punktzahl' : 'Final Score'}
                          </span>
                        </div>
                        <div className="mt-0.5">
                          <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300">
                            {lang === 'de'
                              ? '(0,5×IQ + NH + Sci + Int + Diag + 0,5×DA + GDPx + 0,5×Vals + MMMU²/100) / 7,5'
                              : '(0.5×IQ + NH + Sci + Int + Diag + 0.5×DA + GDPx + 0.5×Vals + MMMU²/100) / 7.5'}
                          </span>
                        </div>
                      </td>
                      <td className="py-1.5 px-2 align-middle font-mono text-[11px] whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
                            ✓ {plan.finalScoreColLetter}
                          </span>
                          {liveCompositeStatus.finalScore === 'formula_changed' && (
                            <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-950/80 text-indigo-700 dark:text-indigo-300 text-[10px] font-bold">
                              {lang === 'de' ? 'Neue Formel' : 'New formula'}
                            </span>
                          )}
                          {liveCompositeStatus.finalScore === 'formula_error' && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                              #ERROR!
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-1.5 px-2 align-middle font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {lang === 'de' ? '9 aktive Spalten' : '9 live cols'}
                      </td>
                      <td className="py-1.5 px-2 align-middle whitespace-nowrap">
                        <span className="px-2 py-0.5 rounded text-[11px] font-semibold border border-indigo-300 dark:border-indigo-700 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-800 dark:text-indigo-200">
                          {lang === 'de' ? 'MAP-Array (9 Benchmarks /7,5)' : 'MAP Array (9 benchmarks /7.5)'}
                        </span>
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
                {totalSelectedFormulaCols > 0
                  ? `${totalSelectedFormulaCols} ${lang === 'de' ? 'gewählt' : 'selected'}`
                  : promotableKeys.length > 0
                  ? `${promotableKeys.length} → Live`
                  : lang === 'de'
                  ? 'Synchron'
                  : 'Synced'}
              </span>

              <div className="flex items-center gap-2 shrink-0 flex-wrap">
                {promotableKeys.length > 0 && (
                  <button
                    type="button"
                    disabled={isPromotingLive || isExecuting || !canPromoteLive}
                    onClick={handleOpenPromoteDialog}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded-md font-sans font-bold text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed"
                  >
                    {isPromotingLive ? (
                      <Loader2 className="w-3 h-3" />
                    ) : (
                      <ArrowRightLeft className="w-3 h-3" />
                    )}
                    <span>
                      {lang === 'de'
                        ? `Test → Live schalten (${promotableKeys.length})…`
                        : `Promote Test → Live (${promotableKeys.length})…`}
                    </span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isExecuting || isPromotingLive || !canExecute}
                  onClick={() => setShowConfirmDialog(true)}
                  title={
                    !accessToken
                      ? lang === 'de'
                        ? 'Bitte oben rechts mit Google anmelden'
                        : 'Please sign in with Google at the top right'
                      : totalSelectedFormulaCols === 0
                      ? lang === 'de'
                        ? 'Keine offenen Formel-Änderungen ausgewählt'
                        : 'No pending formula updates selected'
                      : undefined
                  }
                  className={`inline-flex items-center gap-1 px-3 py-1 rounded-md font-sans font-bold text-[11px] shrink-0 ${
                    !canExecute
                      ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                      : formulaErrorCount > 0
                      ? 'bg-amber-600 hover:bg-amber-700 text-white cursor-pointer disabled:opacity-50'
                      : 'bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer disabled:opacity-50'
                  }`}
                >
                  {isExecuting ? (
                    <Loader2 className="w-3 h-3" />
                  ) : !canExecute && totalSelectedFormulaCols === 0 ? (
                    <CheckCircle2 className="w-3 h-3" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  <span>{actionButtonLabel}</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Mandatory Explicit Confirmation Modal before mutating Google Sheets */}
        {showConfirmDialog && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-2 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isExecuting) setShowConfirmDialog(false);
            }}
          >
            <div
              ref={confirmDialogRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-labelledby="imp-setup-confirm-title"
              className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-2xl overflow-hidden flex flex-col max-h-[90vh] outline-none"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-amber-50/80 dark:bg-amber-950/30 flex items-start gap-3 shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <h3
                    id="imp-setup-confirm-title"
                    className="text-sm font-bold text-slate-900 dark:text-white"
                  >
                    {plan.totalNewColumns > 0
                      ? lang === 'de'
                        ? `Imputation- & Raw-Spalten für ${totalSelectedFormulaCols} Spalte(n) anlegen? `
                        : `Create Imputation & Raw columns for ${totalSelectedFormulaCols} column(s)? `
                      : lang === 'de'
                      ? `${totalSelectedFormulaCols} MAP-Formel(n) aktualisieren? `
                      : `Update ${totalSelectedFormulaCols} MAP formula(s)? `}
                  </h3>
                </div>
              </div>

              <div className="flex-1 min-h-0 p-4 overflow-y-auto space-y-2.5 text-xs">
                <div className="grid grid-cols-3 gap-2 font-mono">
                  <div className="p-2.5 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/60 dark:bg-indigo-950/30">
                    <div className="text-[10px] text-slate-600 dark:text-slate-400">
                      {lang === 'de' ? 'Neue Spalten' : 'New Columns'}
                    </div>
                    <div className="text-base font-bold text-indigo-700 dark:text-indigo-300">
                      +{plan.totalNewColumns}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-emerald-200 dark:border-emerald-900 bg-emerald-50/60 dark:bg-emerald-950/30">
                    <div className="text-[10px] text-slate-600 dark:text-slate-400">
                      {lang === 'de' ? 'Raw-Messwerte' : 'Raw Measured'}
                    </div>
                    <div className="text-base font-bold text-emerald-700 dark:text-emerald-300">
                      {plan.totalRawCellsToWrite}
                    </div>
                  </div>
                  <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/50">
                    <div className="text-[10px] text-slate-600 dark:text-slate-400">
                      {lang === 'de' ? 'MAP-Formeln' : 'MAP Formulas'}
                    </div>
                    <div className="text-base font-bold text-slate-900 dark:text-white">
                      {plan.totalFormulaCellsToWrite}
                    </div>
                  </div>
                </div>

                <div className="space-y-1.5">
                  {selectedPreviews.map((item) => {
                    const writeFormula = selection[item.spec.key]?.writeFormula;
                    return (
                      <div
                        key={item.spec.key}
                        className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-950/60 flex items-center justify-between gap-2 flex-wrap"
                      >
                        <div>
                          <span className="font-mono font-bold text-slate-700 dark:text-slate-200 mr-1.5">
                            {item.primaryColLetter}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {lang === 'de' ? item.spec.labelDe : item.spec.labelEn}
                          </span>
                          <span className="ml-2 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            → [{item.spec.impHeader}] · [{item.spec.rawHeader}]
                          </span>
                        </div>
                        <div className="font-mono text-[11px] text-slate-700 dark:text-slate-300">
                          {item.boldMeasuredCount + item.liveMonitorExtraCount} Raw ·{' '}
                          {writeFormula
                            ? lang === 'de'
                              ? 'MAP-Imputation'
                              : 'MAP Imputation'
                            : lang === 'de'
                            ? 'MAP Raw-Spiegelung'
                            : 'MAP Raw mirror'}
                        </div>
                      </div>
                    );
                  })}
                  {compositeSelection.finalScore && plan.finalScoreColLetter && (
                    <div className="px-3 py-2 rounded-lg border border-indigo-200 dark:border-indigo-900 bg-indigo-50/50 dark:bg-indigo-950/30 flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <span className="font-mono font-bold text-indigo-700 dark:text-indigo-300 mr-1.5">
                          {plan.finalScoreColLetter}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {lang === 'de' ? 'Finale Punktzahl' : 'Final Score'}
                        </span>
                      </div>
                      <div className="font-mono text-[11px] text-indigo-700 dark:text-indigo-300">
                        {lang === 'de'
                          ? 'MAP-Array · 0,5× IQ/Excel/Vals + MMMU²/100 (/7,5)'
                          : 'MAP Array · 0.5× IQ/Excel/Vals + MMMU²/100 (/7.5)'}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={isExecuting}
                  onClick={() => setShowConfirmDialog(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                >
                  {lang === 'de' ? 'Abbrechen' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={isExecuting}
                  onClick={() => void handleConfirmExecute()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isExecuting ? (
                    <Loader2 className="w-3.5 h-3.5" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isExecuting
                      ? lang === 'de'
                        ? 'Aktualisiere Formeln…'
                        : 'Updating formulas…'
                      : lang === 'de'
                      ? 'Bestätigen & in Google Sheets schreiben'
                      : 'Confirm & Write to Google Sheets'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Dedicated Confirmation Modal for 1-Click Test (Imp) → Live Promotion */}
        {showPromoteConfirmDialog && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/80 p-2 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isPromotingLive) {
                setShowPromoteConfirmDialog(false);
              }
            }}
          >
            <div
              ref={promoteDialogRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-labelledby="imp-promote-live-title"
              className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-2xl overflow-hidden flex flex-col max-h-[90vh] outline-none"
            >
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 bg-emerald-50/80 dark:bg-emerald-950/35 flex items-start gap-3 shrink-0">
                <ArrowRightLeft className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div>
                  <h3
                    id="imp-promote-live-title"
                    className="text-sm font-bold text-slate-900 dark:text-white"
                  >
                    {lang === 'de'
                      ? `${selectedPromoKeys.length} Imp-Formel(n) live schalten? `
                      : `Promote ${selectedPromoKeys.length} Imp formula(s) to Live? `}
                  </h3>
                </div>
              </div>

              <div className="flex-1 min-h-0 p-4 overflow-y-auto space-y-2.5 text-xs">
                <div className="space-y-1.5">
                  {promotablePreviews.map((item) => {
                    const checked = Boolean(livePromoSelection[item.spec.key]);
                    const isLiveErr = livePromoStatus[item.spec.key] === 'live_error';
                    return (
                      <label
                        key={item.spec.key}
                        className={`px-3 py-2 rounded-lg border flex items-center justify-between gap-2 cursor-pointer ${
                          checked
                            ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                            : 'border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 opacity-60'
                        }`}
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => togglePromoteKey(item.spec.key)}
                            className="rounded border-slate-300 text-emerald-600 cursor-pointer shrink-0"
                          />
                          <span className="font-mono font-bold text-emerald-700 dark:text-emerald-300 shrink-0">
                            {item.existingImpColLetter} → {item.primaryColLetter}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white truncate">
                            {lang === 'de' ? item.spec.labelDe : item.spec.labelEn}
                          </span>
                        </div>
                        <span
                          className={`font-mono text-[10px] font-bold px-1.5 py-0.5 rounded shrink-0 ${
                            isLiveErr
                              ? 'bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300'
                              : 'bg-emerald-100 dark:bg-emerald-950/80 text-emerald-800 dark:text-emerald-300'
                          }`}
                        >
                          {isLiveErr
                            ? lang === 'de'
                              ? 'Live #ERROR! reparieren'
                              : 'Fix Live #ERROR!'
                            : lang === 'de'
                            ? `Raw: ${item.existingRawColLetter}`
                            : `Raw: ${item.existingRawColLetter}`}
                        </span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={isPromotingLive}
                  onClick={() => setShowPromoteConfirmDialog(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                >
                  {lang === 'de' ? 'Abbrechen' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={isPromotingLive || selectedPromoKeys.length === 0}
                  onClick={() => void handleConfirmPromoteLive()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isPromotingLive ? (
                    <Loader2 className="w-3.5 h-3.5" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isPromotingLive
                      ? lang === 'de'
                        ? 'Schalte live…'
                        : 'Promoting to Live…'
                      : lang === 'de'
                      ? `${selectedPromoKeys.length} Spalte(n) jetzt live schalten`
                      : `Promote ${selectedPromoKeys.length} Column(s) to Live`}
                  </span>
                </button>
              </div>
            </div>
          </div>
        )}

        <RawBackupRestoreModal
          isOpen={showRawBackupModal}
          onClose={() => setShowRawBackupModal(false)}
          lang={lang}
          activeSpreadsheetId={activeSpreadsheetId}
          activeSheetId={activeSheetId}
          activeSheetTitle={activeSheetTitle}
          accessToken={accessToken}
          aaReport={aaReport}
          integrityReport={integrityReport}
          gdpxReport={gdpxReport}
          valsReport={valsReport}
          onRefreshFromSheets={onRefreshFromSheets}
          onSheetsAuthExpired={onSheetsAuthExpired}
          onWriteSuccess={onWriteSuccess}
          onWriteError={onWriteError}
          onRestoreComplete={() => setFormulaCheckVersion((v) => v + 1)}
        />
      </div>
    );
  }
);
