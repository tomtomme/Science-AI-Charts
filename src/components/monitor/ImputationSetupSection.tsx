import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Columns,
  Loader2,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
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
  executeImputationColumnsSetup,
  IMPUTATION_VARIABLE_SPECS,
  ImputationFormulaDiffStatus,
  ImputationSelectionMap,
  ImputationVariableKey,
  planImputationColumnsSetup,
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
  }) => {
    const [selection, setSelection] = useState<ImputationSelectionMap>(() =>
      buildDefaultSelection(columnLayout)
    );
    const [liveFormulaStatus, setLiveFormulaStatus] = useState<
      Partial<Record<ImputationVariableKey, ImputationFormulaDiffStatus>>
    >({});
    const [isCheckingLiveFormulas, setIsCheckingLiveFormulas] = useState(false);
    const [formulaCheckVersion, setFormulaCheckVersion] = useState(0);
    const [showConfirmDialog, setShowConfirmDialog] = useState(false);
    const [isExecuting, setIsExecuting] = useState(false);
    const confirmDialogRef = useRef<HTMLDivElement>(null);
    const hasManualSelectionRef = useRef(false);

    const reportsBundle = useMemo(
      () => ({ aaReport, integrityReport, gdpxReport, valsReport }),
      [aaReport, integrityReport, gdpxReport, valsReport]
    );

    const plan = useMemo(
      () =>
        planImputationColumnsSetup(rawRows, boldMask, columnLayout, selection, reportsBundle),
      [rawRows, boldMask, columnLayout, selection, reportsBundle]
    );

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
      if (columnLayout.colWorstCaseScore >= 0) checkCols.add(columnLayout.colWorstCaseScore);

      let errs = 0;
      const startIdx = Math.max(2, (plan.minHistoryRow || 36) - 1);
      const endIdx = Math.min(rawRows.length, plan.lastHistoryRow || rawRows.length);
      for (let r = startIdx; r < endIdx; r++) {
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
    }, [rawRows, columnLayout, plan.minHistoryRow, plan.lastHistoryRow]);

    const existingReadyCount = useMemo(
      () => plan.previews.filter((p) => p.hasImpCol && p.hasRawCol).length,
      [plan.previews]
    );
    const allReady = existingReadyCount === IMPUTATION_VARIABLE_SPECS.length;

    const formulaChangedCount = useMemo(
      () =>
        Object.values(liveFormulaStatus).filter((st) => st === 'formula_changed').length,
      [liveFormulaStatus]
    );

    const [repairCompositeScores, setRepairCompositeScores] = useState<boolean>(
      () => !allReady || formulaErrorCount > 0
    );
    const [isExpanded, setIsExpanded] = useState<boolean>(
      () => !allReady || formulaErrorCount > 0
    );

    // Compare live Google Sheet formulas against current checker formulas and auto-check ONLY changed rows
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
        sheetTitle: activeSheetTitle,
        accessToken,
        rawRows,
        layout: columnLayout,
      })
        .then((res) => {
          if (cancelled) return;
          setLiveFormulaStatus(res.statusByVar);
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
          }
          if (res.changedKeys.length > 0) {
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
      activeSheetTitle,
      rawRows,
      columnLayout,
      formulaCheckVersion,
    ]);

    const selectedPreviews = useMemo(
      () => plan.previews.filter((p) => selection[p.spec.key]?.enabled),
      [plan.previews, selection]
    );
    const canExecute = Boolean(
      isSheetsConnected && accessToken && (selectedPreviews.length > 0 || repairCompositeScores)
    );
    const actionButtonLabel =
      plan.totalNewColumns > 0
        ? lang === 'de'
          ? `${selectedPreviews.length} Variablen einrichten…`
          : `Setup ${selectedPreviews.length} Variables…`
        : selectedPreviews.length > 0
        ? lang === 'de'
          ? selectedPreviews.length === 1
            ? '1 Imp-Formel aktualisieren…'
            : `${selectedPreviews.length} Imp-Formeln aktualisieren…`
          : selectedPreviews.length === 1
          ? 'Update 1 Imp Formula…'
          : `Update ${selectedPreviews.length} Imp Formulas…`
        : lang === 'de'
        ? 'Imp-Formeln aktualisieren…'
        : 'Update Imp Formulas…';

    useModalDialog(showConfirmDialog, () => !isExecuting && setShowConfirmDialog(false), {
      disableEscape: isExecuting,
      containerRef: confirmDialogRef,
    });

    const toggleVar = (key: ImputationVariableKey) => {
      hasManualSelectionRef.current = true;
      setSelection((prev) => ({
        ...prev,
        [key]: { ...prev[key], enabled: !prev[key].enabled },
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
      if (!accessToken || (selectedPreviews.length === 0 && !repairCompositeScores)) return;
      setIsExecuting(true);
      try {
        const res = await executeImputationColumnsSetup({
          spreadsheetId: activeSpreadsheetId,
          sheetId: activeSheetId ?? MAIN_SHEET_GID,
          sheetTitle: activeSheetTitle || 'Sheet1',
          accessToken,
          selection,
          reports: reportsBundle,
          repairCompositeScores,
        });

        setShowConfirmDialog(false);
        hasManualSelectionRef.current = false;
        const scoreSuffixDe =
          res.repairedScoreFormulasCount > 0
            ? `, ${res.repairedScoreFormulasCount} Score-Formeln (OLD: ${res.repairedScoreBreakdown.old}, NEW: ${res.repairedScoreBreakdown.new}, Worst Case: ${res.repairedScoreBreakdown.worstCase}) bereinigt`
            : '';
        const scoreSuffixEn =
          res.repairedScoreFormulasCount > 0
            ? `, ${res.repairedScoreFormulasCount} score formulas cleaned (OLD: ${res.repairedScoreBreakdown.old}, NEW: ${res.repairedScoreBreakdown.new}, Worst Case: ${res.repairedScoreBreakdown.worstCase})`
            : '';
        const newColsDe =
          res.insertedColumnsCount > 0 ? `${res.insertedColumnsCount} neue Spalte(n), ` : '';
        const newColsEn =
          res.insertedColumnsCount > 0 ? `${res.insertedColumnsCount} new column(s), ` : '';
        onWriteSuccess(
          lang === 'de'
            ? `Imputation aktualisiert: ${newColsDe}${res.formulaCellsWrittenCount} Imp-Formelzellen geschrieben${scoreSuffixDe}.`
            : `Imputation updated: ${newColsEn}${res.formulaCellsWrittenCount} Imp formula cells written${scoreSuffixEn}.`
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
                ? 'Imputationsformeln (Imp-Spalten)'
                : 'Imputation Formulas (Imp Columns)'}
            </h3>
            <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate">
              · {existingReadyCount}/{IMPUTATION_VARIABLE_SPECS.length}{' '}
              {lang === 'de' ? 'aktiv' : 'active'}
            </span>
            {isCheckingLiveFormulas && (
              <Loader2 className="w-3 h-3 animate-spin text-indigo-500 shrink-0" />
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
            {formulaErrorCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/80 text-rose-700 dark:text-rose-300 font-mono text-[10px] font-bold whitespace-nowrap">
                {formulaErrorCount} #ERROR!
              </span>
            )}
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {plan.totalNewColumns > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-200 font-mono text-[11px] font-bold">
                +{plan.totalNewColumns} {lang === 'de' ? 'Spalten' : 'Cols'}
              </span>
            )}
            <button
              type="button"
              disabled={isExecuting || !canExecute}
              onClick={() => setShowConfirmDialog(true)}
              title={
                !accessToken
                  ? lang === 'de'
                    ? 'Bitte oben rechts mit Google anmelden'
                    : 'Please sign in with Google at the top right'
                  : undefined
              }
              className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-md text-white font-sans font-bold text-[11px] shadow-2xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed ${
                formulaErrorCount > 0
                  ? 'bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400'
                  : 'bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400'
              }`}
            >
              {isExecuting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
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
            <div className="px-2.5 py-1.5 bg-slate-50 dark:bg-slate-950/70 border-b border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
              {lang === 'de'
                ? 'Schreibt die aktuellen Imputationsformeln in die Imp-Testspalten (3-Spalten-Schema: [App-Spalte unverändert] · [Imp-Testformel] · [Raw-Messwerte unverändert]). So kannst du monatlich neue Imputationen vor dem Live-Kopieren prüfen.'
                : 'Writes current imputation formulas into the Imp test columns (3-column layout: [App column untouched] · [Imp test formula] · [Raw measured untouched]) so you can review monthly imputation updates before copying them live.'}
            </div>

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
                            className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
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
                            className={`px-2 py-0.5 rounded text-[11px] font-semibold border transition-colors cursor-pointer disabled:cursor-not-allowed ${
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
                </tbody>
              </table>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
              <label className="flex items-center gap-2 text-[11px] text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={repairCompositeScores}
                  onChange={(e) => setRepairCompositeScores(e.target.checked)}
                  className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500 cursor-pointer"
                />
                <span>
                  {lang === 'de'
                    ? 'Auch OLD-, NEW- & Worst-Case-Formeln prüfen (schließt Imp/Raw-Testspalten aus Summenbereichen aus)'
                    : 'Also check OLD, NEW & Worst Case formulas (excludes Imp/Raw test columns from aggregate ranges)'}
                </span>
              </label>

              <button
                type="button"
                disabled={isExecuting || !canExecute}
                onClick={() => setShowConfirmDialog(true)}
                title={
                  !accessToken
                    ? lang === 'de'
                      ? 'Bitte oben rechts mit Google anmelden'
                      : 'Please sign in with Google at the top right'
                    : undefined
                }
                className={`inline-flex items-center gap-1 px-3 py-1 rounded-md text-white font-sans font-bold text-[11px] shadow-2xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed shrink-0 ${
                  formulaErrorCount > 0
                    ? 'bg-amber-600 hover:bg-amber-700 disabled:bg-amber-400'
                    : 'bg-indigo-600 hover:bg-indigo-700 disabled:bg-indigo-400'
                }`}
              >
                {isExecuting ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Sparkles className="w-3 h-3" />
                )}
                <span>{actionButtonLabel}</span>
              </button>
            </div>
          </div>
        )}

        {/* Mandatory Explicit Confirmation Modal before mutating Google Sheets */}
        {showConfirmDialog && (
          <div
            className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-2 sm:p-4"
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
              className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh] outline-none"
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
                        ? `Imputation- & Raw-Spalten für ${selectedPreviews.length} Variable(n) in Google Sheets anlegen?`
                        : `Create Imputation & Raw columns for ${selectedPreviews.length} variable(s) in Google Sheets?`
                      : lang === 'de'
                      ? `Imp-Formeln für ${selectedPreviews.length} Variable(n) in Google Sheets aktualisieren?`
                      : `Update Imp formulas for ${selectedPreviews.length} variable(s) in Google Sheets?`}
                  </h3>
                  <p className="text-xs text-slate-700 dark:text-slate-300 mt-1">
                    {lang === 'de'
                      ? 'Deine App-Spalten und bestätigten Raw-Messwerte bleiben komplett unverändert. Es werden nur die Imp-Testspalten aktualisiert.'
                      : 'Your live App columns and confirmed Raw values remain completely untouched. Only the Imp test columns are updated.'}
                  </p>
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
                      {lang === 'de' ? 'Formelzellen' : 'Formula Cells'}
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
                              ? 'Imputationsformel'
                              : 'Imputation'
                            : lang === 'de'
                            ? 'Raw-Spiegelung'
                            : 'Raw mirror'}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <p className="text-[11px] text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? `Zeilenbereich: Z.${plan.minHistoryRow}–${plan.lastHistoryRow}. Alle Imp-Formeln werden locale-sicher (de_DE & en_US) geschrieben; bestehende Raw-Spalten bleiben unverändert.${
                        repairCompositeScores
                          ? ' Zusätzlich werden OLD-, NEW- und Worst-Case-Formeln auf eingeschlossene Imp/Raw-Spalten geprüft.'
                          : ''
                      }`
                    : `Row range: R${plan.minHistoryRow}–${plan.lastHistoryRow}. All Imp formulas are written locale-safely (de_DE & en_US); existing Raw columns stay untouched.${
                        repairCompositeScores
                          ? ' In addition, OLD, NEW, and Worst Case formulas are checked to exclude Imp/Raw columns.'
                          : ''
                      }`}
                </p>
              </div>

              <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-end gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={isExecuting}
                  onClick={() => setShowConfirmDialog(false)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50"
                >
                  {lang === 'de' ? 'Abbrechen' : 'Cancel'}
                </button>
                <button
                  type="button"
                  disabled={isExecuting}
                  onClick={() => void handleConfirmExecute()}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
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
        )}
      </div>
    );
  }
);
