import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Loader2,
  Sigma,
  Sparkles,
} from 'lucide-react';
import { CheckerRunButton, CheckerSourcesBar } from './CheckerRowPrimitives';
import { useModalDialog } from '../../hooks/useModalDialog';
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
} from '../../services/imputationSetupService';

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
  autoCheckTrigger?: number;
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
    autoCheckTrigger = 0,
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
    const [isExecuting, setIsExecuting] = useState(false);
    const [isPromotingLive, setIsPromotingLive] = useState(false);
    const confirmDialogRef = useRef<HTMLDivElement>(null);
    const promoteDialogRef = useRef<HTMLDivElement>(null);
    const hasManualSelectionRef = useRef(false);
    const lastAutoCheckTriggerRef = useRef(0);
    const autoFlowActiveRef = useRef(false);
    const autoPromptStageRef = useRef<'none' | 'after_score_write' | 'after_formula_write'>('none');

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

    // Automatically trigger live formula check after benchmark scores are written to the Sheet
    useEffect(() => {
      if (
        !autoCheckTrigger ||
        autoCheckTrigger <= lastAutoCheckTriggerRef.current ||
        !isSheetsConnected ||
        !accessToken ||
        !activeSpreadsheetId ||
        !activeSheetTitle ||
        !rawRows ||
        rawRows.length === 0
      ) {
        return;
      }
      lastAutoCheckTriggerRef.current = autoCheckTrigger;
      hasManualSelectionRef.current = false;
      autoFlowActiveRef.current = true;
      autoPromptStageRef.current = 'after_score_write';
      setFormulaCheckVersion((v) => v + 1);
    }, [
      autoCheckTrigger,
      isSheetsConnected,
      accessToken,
      activeSpreadsheetId,
      activeSheetTitle,
      rawRows,
    ]);

    // Check live Google Sheet formulas when triggered manually ("Prüfen") or after a score write
    useEffect(() => {
      if (
        formulaCheckVersion <= 0 ||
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
          if (
            res.changedKeys.length > 0 ||
            res.changedCompositeKeys.length > 0 ||
            res.promotableLiveKeys.length > 0
          ) {
            setIsExpanded(true);
          }

          const stage = autoPromptStageRef.current;
          autoPromptStageRef.current = 'none';
          if (stage === 'after_score_write') {
            const canAutoUpdateFormulas =
              res.changedKeys.length > 0 ||
              (res.changedCompositeKeys.includes('finalScore') &&
                typeof columnLayout?.colNewScore === 'number' &&
                columnLayout.colNewScore >= 0);
            if (canAutoUpdateFormulas) {
              setShowConfirmDialog(true);
            } else if (res.promotableLiveKeys.length > 0) {
              setShowPromoteConfirmDialog(true);
              autoFlowActiveRef.current = false;
            } else {
              autoFlowActiveRef.current = false;
            }
          } else if (stage === 'after_formula_write') {
            if (res.promotableLiveKeys.length > 0) {
              setShowPromoteConfirmDialog(true);
            }
            autoFlowActiveRef.current = false;
          }
        })
        .catch(() => {
          // Silently keep current selection if formula probe fails (e.g., offline or expired token)
          if (!cancelled) {
            autoPromptStageRef.current = 'none';
            autoFlowActiveRef.current = false;
          }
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

    useModalDialog(
      showConfirmDialog,
      () => {
        if (!isExecuting) {
          autoFlowActiveRef.current = false;
          setShowConfirmDialog(false);
        }
      },
      {
        disableEscape: isExecuting,
        containerRef: confirmDialogRef,
      }
    );

    useModalDialog(
      showPromoteConfirmDialog,
      () => {
        if (!isPromotingLive) {
          autoFlowActiveRef.current = false;
          setShowPromoteConfirmDialog(false);
        }
      },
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

        autoFlowActiveRef.current = false;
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
        autoFlowActiveRef.current = false;
        autoPromptStageRef.current = 'none';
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
        if (autoFlowActiveRef.current) {
          autoPromptStageRef.current = 'after_formula_write';
        }
        await onRefreshFromSheets(activeSpreadsheetId);
        setFormulaCheckVersion((v) => v + 1);
      } catch (err) {
        autoFlowActiveRef.current = false;
        autoPromptStageRef.current = 'none';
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
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden w-full min-w-0 max-w-full">
        {/* Unified Compact Header Bar */}
        <div className="px-2.5 py-2 bg-slate-50/90 dark:bg-slate-900/90 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 sm:gap-2 min-w-0 max-w-full">
          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left cursor-pointer"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
            <Sigma
              className={`w-3.5 h-3.5 shrink-0 ${
                formulaErrorCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : allReady
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-indigo-600 dark:text-indigo-400'
              }`}
            />
            <h3 className="text-xs font-bold text-slate-900 dark:text-white leading-snug truncate">
              {lang === 'de'
                ? 'Imputations- & Final-Formeln'
                : 'Imputation & Final Formulas'}
            </h3>
            {isCheckingLiveFormulas && (
              <Loader2 className="w-3 h-3 animate-spin text-indigo-500 shrink-0" />
            )}
          </button>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] min-w-0 max-w-full shrink-0">
            <span
              className={`px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${
                allReady && formulaErrorCount === 0
                  ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                  : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {existingReadyCount}/{IMPUTATION_VARIABLE_SPECS.length}{' '}
              {lang === 'de' ? 'aktiv' : 'active'}
            </span>
            {formulaChangedCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/50 text-indigo-700 dark:text-indigo-300 font-bold whitespace-nowrap">
                {formulaChangedCount}{' '}
                {lang === 'de'
                  ? formulaChangedCount === 1
                    ? 'neu'
                    : 'neu'
                  : formulaChangedCount === 1
                  ? 'new'
                  : 'new'}
              </span>
            )}
            {promotableKeys.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-bold whitespace-nowrap">
                {promotableKeys.length}{' '}
                {lang === 'de' ? 'bereit' : 'ready'}
              </span>
            )}
            {formulaErrorCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-900/50 text-rose-700 dark:text-rose-300 font-bold whitespace-nowrap">
                {formulaErrorCount} #ERROR!
              </span>
            )}
            {plan.totalNewColumns > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-200 font-bold whitespace-nowrap">
                +{plan.totalNewColumns} {lang === 'de' ? 'Spalten' : 'Cols'}
              </span>
            )}
            {promotableKeys.length > 0 && (
              <button
                type="button"
                disabled={isPromotingLive || isExecuting || !canPromoteLive}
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
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-sans font-semibold text-[11px] bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed whitespace-nowrap"
              >
                {isPromotingLive ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <ArrowRightLeft className="w-3 h-3" />
                )}
                <span>
                  {lang === 'de'
                    ? `Test → Live (${promotableKeys.length})`
                    : `Promote (${promotableKeys.length})`}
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
              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-sans font-semibold text-[11px] whitespace-nowrap ${
                !canExecute
                  ? 'bg-slate-200 dark:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-not-allowed'
                  : formulaErrorCount > 0
                  ? 'bg-amber-600 hover:bg-amber-700 text-white cursor-pointer disabled:opacity-50'
                  : 'bg-indigo-600 hover:bg-indigo-700 text-white cursor-pointer disabled:opacity-50'
              }`}
            >
              {isExecuting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : !canExecute && totalSelectedFormulaCols === 0 ? (
                <CheckCircle2 className="w-3 h-3" />
              ) : (
                <Sparkles className="w-3 h-3" />
              )}
              <span>{actionButtonLabel}</span>
            </button>
            <CheckerRunButton
              lang={lang}
              isRunning={isCheckingLiveFormulas}
              disabled={!isSheetsConnected || !accessToken || !activeSpreadsheetId}
              title={
                !accessToken
                  ? lang === 'de'
                    ? 'Bitte oben rechts mit Google anmelden'
                    : 'Please sign in with Google at the top right'
                  : lang === 'de'
                  ? 'Live-Formeln und #ERROR!-Zellen im Sheet erneut prüfen'
                  : 'Re-check live formulas and #ERROR! cells in the Sheet'
              }
              onClick={() => {
                autoFlowActiveRef.current = false;
                autoPromptStageRef.current = 'none';
                setIsExpanded(true);
                setFormulaCheckVersion((v) => v + 1);
              }}
            />
          </div>
        </div>

        {/* Expanded Variable Table */}
        {isExpanded && (
          <div className="border-t border-slate-200 dark:border-slate-800 overflow-hidden bg-white dark:bg-slate-900/70">
            <CheckerSourcesBar
              lang={lang}
              sources={[
                {
                  label:
                    lang === 'de'
                      ? 'Google Sheets (Live-Formeln & Messwerte — interner Check)'
                      : 'Google Sheets (live formulas & raw scores — internal check)',
                },
              ]}
            />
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
                          ? 'Gesamtpunktzahl (9 Benchmarks: 0,5× IQ/Int/Excel/Vals · 1,0× übrige 5 inkl. MMMU²/100 · /7,0)'
                          : 'Composite Score (9 benchmarks: 0.5× IQ/Int/Excel/Vals · 1.0× other 5 incl. MMMU²/100 · /7.0)'}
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
                              ? '(0,5×IQ + NH + Sci + 0,5×Int + Diag + 0,5×DA + GDPx + 0,5×Vals + MMMU²/100) / 7,0'
                              : '(0.5×IQ + NH + Sci + 0.5×Int + Diag + 0.5×DA + GDPx + 0.5×Vals + MMMU²/100) / 7.0'}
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
                          {lang === 'de' ? 'MAP-Array (9 Benchmarks /7,0)' : 'MAP Array (9 benchmarks /7.0)'}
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
        {showConfirmDialog && (() => {
          const dialogNode = (
          <div
            className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/80 p-2 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isExecuting) {
                autoFlowActiveRef.current = false;
                setShowConfirmDialog(false);
              }
            }}
          >
            <div
              ref={confirmDialogRef}
              tabIndex={-1}
              role="dialog"
              aria-modal="true"
              aria-labelledby="imp-setup-confirm-title"
              className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-2xl overflow-hidden flex flex-col max-h-[92dvh] outline-none"
            >
              <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-slate-200 dark:border-slate-800 bg-amber-50/80 dark:bg-amber-950/30 flex items-start gap-2.5 sm:gap-3 shrink-0">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <h3
                    id="imp-setup-confirm-title"
                    className="text-sm font-bold text-slate-900 dark:text-white leading-snug"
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

              <div className="flex-1 min-h-0 p-3.5 sm:p-4 overflow-y-auto overscroll-contain space-y-2.5 text-xs">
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
                          ? 'MAP-Array · 0,5× IQ/Int/Excel/Vals + MMMU²/100 (/7,0)'
                          : 'MAP Array · 0.5× IQ/Int/Excel/Vals + MMMU²/100 (/7.0)'}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isExecuting}
                  onClick={() => {
                    autoFlowActiveRef.current = false;
                    setShowConfirmDialog(false);
                  }}
                  className="w-full sm:w-auto px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                >
                  {lang === 'de' ? 'Abbrechen' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={isExecuting}
                  onClick={() => void handleConfirmExecute()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isExecuting ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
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
          );
          return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode;
        })()}

        {/* Dedicated Confirmation Modal for 1-Click Test (Imp) → Live Promotion */}
        {showPromoteConfirmDialog && (() => {
          const dialogNode = (
          <div
            className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/80 p-2 sm:p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget && !isPromotingLive) {
                autoFlowActiveRef.current = false;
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
              className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-2xl overflow-hidden flex flex-col max-h-[92dvh] outline-none"
            >
              <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-slate-200 dark:border-slate-800 bg-emerald-50/80 dark:bg-emerald-950/35 flex items-start gap-2.5 sm:gap-3 shrink-0">
                <ArrowRightLeft className="w-5 h-5 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <h3
                    id="imp-promote-live-title"
                    className="text-sm font-bold text-slate-900 dark:text-white leading-snug"
                  >
                    {lang === 'de'
                      ? `${selectedPromoKeys.length} Imp-Formel(n) live schalten? `
                      : `Promote ${selectedPromoKeys.length} Imp formula(s) to Live? `}
                  </h3>
                </div>
              </div>

              <div className="flex-1 min-h-0 p-3.5 sm:p-4 overflow-y-auto overscroll-contain space-y-2.5 text-xs">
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

              <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 shrink-0">
                <button
                  type="button"
                  disabled={isPromotingLive}
                  onClick={() => {
                    autoFlowActiveRef.current = false;
                    setShowPromoteConfirmDialog(false);
                  }}
                  className="w-full sm:w-auto px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
                >
                  {lang === 'de' ? 'Abbrechen' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={isPromotingLive || selectedPromoKeys.length === 0}
                  onClick={() => void handleConfirmPromoteLive()}
                  className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                >
                  {isPromotingLive ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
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
          );
          return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode;
        })()}
      </div>
    );
  }
);
