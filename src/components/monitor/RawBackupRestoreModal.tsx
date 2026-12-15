import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  DatabaseBackup,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import { useModalDialog } from '../../hooks/useModalDialog';
import { AaCheckReport } from '../../types/aaMonitor';
import { GdpxCheckReport } from '../../types/gdpxMonitor';
import { IntegrityCheckReport } from '../../types/integrityMonitor';
import { ValsCheckReport } from '../../types/valsMonitor';
import { Language } from '../../utils/i18n';
import { GoogleSheetsApiError, MAIN_SHEET_GID } from '../../services/googleSheetsService';
import {
  IMPUTATION_VARIABLE_SPECS,
  ImputationVariableKey,
} from '../../services/imputationSetupService';
import {
  DEFAULT_RESTORE_VAR_KEYS,
  deriveRestoreChanges,
  executeRawBackupRestore,
  loadRawBackupRestorePlan,
  RawBackupRestorePlan,
  RawRestoreActionType,
} from '../../services/rawBackupRestoreService';

interface RawBackupRestoreModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  activeSpreadsheetId: string;
  activeSheetId?: number;
  activeSheetTitle?: string;
  accessToken: string | null;
  aaReport?: AaCheckReport | null;
  integrityReport?: IntegrityCheckReport | null;
  gdpxReport?: GdpxCheckReport | null;
  valsReport?: ValsCheckReport | null;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
  onRestoreComplete?: () => void;
}

const formatCellNum = (val: number | null, lang: Language): string => {
  if (val === null) return '— (leer)';
  const s = Number.isInteger(val) ? String(val) : String(Math.round(val * 100) / 100);
  return lang === 'de' ? s.replace('.', ',') : s;
};

export const RawBackupRestoreModal: React.FC<RawBackupRestoreModalProps> = ({
  isOpen,
  onClose,
  lang,
  activeSpreadsheetId,
  activeSheetId,
  activeSheetTitle,
  accessToken,
  aaReport,
  integrityReport,
  gdpxReport,
  valsReport,
  onRefreshFromSheets,
  onSheetsAuthExpired,
  onWriteSuccess,
  onWriteError,
  onRestoreComplete,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  const [backupInput, setBackupInput] = useState('');
  const [isLoadingPlan, setIsLoadingPlan] = useState(false);
  const [isExecuting, setIsExecuting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [plan, setPlan] = useState<RawBackupRestorePlan | null>(null);

  const [selectedVarKeys, setSelectedVarKeys] = useState<Set<ImputationVariableKey>>(
    () => new Set(DEFAULT_RESTORE_VAR_KEYS)
  );
  const [protectMmmuZeros, setProtectMmmuZeros] = useState(true);
  const [supplementWithLoadedAa, setSupplementWithLoadedAa] = useState(true);
  const [clearNewModelsWithoutAa, setClearNewModelsWithoutAa] = useState(false);
  const [excludedChangeIds, setExcludedChangeIds] = useState<Set<string>>(() => new Set());

  const [actionFilter, setActionFilter] = useState<'all' | RawRestoreActionType>('all');
  const [varFilter, setVarFilter] = useState<'all' | ImputationVariableKey>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showUnmatchedList, setShowUnmatchedList] = useState(false);

  useModalDialog(isOpen, () => {
    if (!isExecuting && !isLoadingPlan) onClose();
  }, {
    disableEscape: isExecuting || isLoadingPlan,
    containerRef: dialogRef,
  });

  const derived = useMemo(() => {
    if (!plan) return null;
    return deriveRestoreChanges(plan, {
      selectedVarKeys,
      protectMmmuZeros,
      supplementWithLoadedAa,
      clearNewModelsWithoutAa,
    });
  }, [plan, selectedVarKeys, protectMmmuZeros, supplementWithLoadedAa, clearNewModelsWithoutAa]);

  const activeChanges = useMemo(() => {
    if (!derived) return [];
    return derived.changes.filter((c) => !excludedChangeIds.has(c.id));
  }, [derived, excludedChangeIds]);

  const filteredChanges = useMemo(() => {
    if (!derived) return [];
    const q = searchQuery.trim().toLowerCase();
    return derived.changes.filter((c) => {
      if (actionFilter !== 'all' && c.action !== actionFilter) return false;
      if (varFilter !== 'all' && c.varKey !== varFilter) return false;
      if (q && !c.modelName.toLowerCase().includes(q) && !c.colLetter.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [derived, actionFilter, varFilter, searchQuery]);

  if (!isOpen) return null;

  const handleLoadPlan = async () => {
    if (!accessToken) {
      setErrorMsg(
        lang === 'de'
          ? 'Bitte oben rechts zuerst mit Google anmelden.'
          : 'Please sign in with Google at the top right first.'
      );
      return;
    }
    if (!activeSheetTitle) {
      setErrorMsg(
        lang === 'de'
          ? 'Aktuelles Tabellenblatt nicht erkannt. Bitte zuerst neu laden.'
          : 'Current sheet tab not detected. Please refresh first.'
      );
      return;
    }

    setErrorMsg(null);
    setIsLoadingPlan(true);
    try {
      const loaded = await loadRawBackupRestorePlan({
        backupInput,
        currentSpreadsheetId: activeSpreadsheetId,
        currentSheetTitle: activeSheetTitle,
        accessToken,
        aaReport,
        integrityReport,
        gdpxReport,
        valsReport,
      });
      setPlan(loaded);
      setExcludedChangeIds(new Set());
      setActionFilter('all');
      setVarFilter('all');
      setSearchQuery('');
      // Keep default 5 checked if supported by backup; otherwise keep supported subset
      setSelectedVarKeys(() => {
        const next = new Set<ImputationVariableKey>();
        for (const k of DEFAULT_RESTORE_VAR_KEYS) {
          const mode = loaded.columns[k]?.backupSourceMode;
          if (mode === 'backup_raw_col' || mode === 'backup_primary_bold') {
            next.add(k);
          }
        }
        return next;
      });
    } catch (err) {
      if (err instanceof GoogleSheetsApiError && err.isAuthError) {
        onSheetsAuthExpired?.();
      }
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setIsLoadingPlan(false);
    }
  };

  const toggleVarKey = (key: ImputationVariableKey) => {
    setSelectedVarKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleChangeId = (id: string) => {
    setExcludedChangeIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const setAllFilteredChecked = (checked: boolean) => {
    setExcludedChangeIds((prev) => {
      const next = new Set(prev);
      for (const ch of filteredChanges) {
        if (checked) next.delete(ch.id);
        else next.add(ch.id);
      }
      return next;
    });
  };

  const handleApplyRestore = async () => {
    if (!accessToken || !plan || activeChanges.length === 0) return;
    setIsExecuting(true);
    setErrorMsg(null);
    try {
      const result = await executeRawBackupRestore({
        spreadsheetId: activeSpreadsheetId,
        sheetId: activeSheetId ?? MAIN_SHEET_GID,
        accessToken,
        changes: activeChanges,
      });
      await onRefreshFromSheets(activeSpreadsheetId);
      onRestoreComplete?.();
      onWriteSuccess(
        lang === 'de'
          ? `Raw-Backup angewendet: ${result.clearedCells} Zellen geleert, ${result.restoredCells} Messwerte wiederhergestellt (gesamt ${result.totalUpdatedCells} Zellen).`
          : `Raw backup applied: ${result.clearedCells} cells cleared, ${result.restoredCells} measured values restored (${result.totalUpdatedCells} total).`
      );
      onClose();
    } catch (err) {
      if (err instanceof GoogleSheetsApiError && err.isAuthError) {
        onSheetsAuthExpired?.();
      }
      const msg = err instanceof Error ? err.message : String(err);
      setErrorMsg(msg);
      onWriteError(msg);
    } finally {
      setIsExecuting(false);
    }
  };

  const actionBadge = (action: RawRestoreActionType) => {
    if (action === 'clear') {
      return {
        label: lang === 'de' ? 'Leeren' : 'Clear',
        cls: 'bg-rose-100 dark:bg-rose-950/70 text-rose-700 dark:text-rose-300',
      };
    }
    if (action === 'clear_new_no_live') {
      return {
        label: lang === 'de' ? 'Neu / Leeren' : 'New / Clear',
        cls: 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300',
      };
    }
    if (action === 'restore_backup') {
      return {
        label: lang === 'de' ? 'Backup-Wert' : 'Backup Value',
        cls: 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300',
      };
    }
    return {
      label: lang === 'de' ? 'Live-AA' : 'Live AA',
      cls: 'bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300',
    };
  };

  const backupModeLabel = (mode: RawBackupRestorePlan['columns'][ImputationVariableKey]['backupSourceMode']) => {
    if (mode === 'backup_raw_col') return lang === 'de' ? 'Raw-Spalte' : 'Raw col';
    if (mode === 'backup_primary_bold') return lang === 'de' ? 'Fett-Werte' : 'Bold cells';
    if (mode === 'unsupported_array_formula') return lang === 'de' ? 'MAP-Formel' : 'MAP formula';
    return lang === 'de' ? 'Fehlt' : 'Missing';
  };

  return (
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/80 p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isExecuting && !isLoadingPlan) {
          onClose();
        }
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="raw-backup-restore-title"
        className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl overflow-hidden flex flex-col max-h-[92vh] outline-none"
      >
        {/* Header */}
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <DatabaseBackup className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <div className="min-w-0">
              <h3
                id="raw-backup-restore-title"
                className="text-sm font-bold text-slate-900 dark:text-white truncate"
              >
                {lang === 'de'
                  ? 'Raw-Spalten aus Backup-Sheet wiederherstellen'
                  : 'Restore Raw Columns from Backup Sheet'}
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                {lang === 'de'
                  ? 'Google Sheets → Datei → Versionsverlauf → Version vom 13. Dez. → Kopie erstellen → Link einfügen (Abgleich erfolgt über Modellnamen, unabhängig von Zeilennummern).'
                  : 'Google Sheets → File → Version history → Make a copy → paste link below (matched by model name, independent of row numbers).'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isExecuting || isLoadingPlan}
            onClick={onClose}
            className="p-1 rounded hover:bg-slate-200 dark:hover:bg-slate-800 text-slate-500 dark:text-slate-400 cursor-pointer disabled:opacity-40"
            aria-label={lang === 'de' ? 'Schließen' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4 space-y-3 text-xs">
          {/* Backup URL input row */}
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={backupInput}
              onChange={(e) => setBackupInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && backupInput.trim() && !isLoadingPlan && !isExecuting) {
                  void handleLoadPlan();
                }
              }}
              disabled={isLoadingPlan || isExecuting}
              placeholder={
                lang === 'de'
                  ? 'Google-Sheets-Link oder Spreadsheet-ID der Backup-Kopie einfügen…'
                  : 'Paste Google Sheets URL or Spreadsheet ID of backup copy…'
              }
              className="flex-1 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white font-mono text-xs focus:outline-none focus:border-indigo-500"
            />
            <button
              type="button"
              disabled={!backupInput.trim() || isLoadingPlan || isExecuting || !accessToken}
              onClick={() => void handleLoadPlan()}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold text-xs cursor-pointer disabled:opacity-50 shrink-0"
            >
              {isLoadingPlan ? (
                <Loader2 className="w-3.5 h-3.5" />
              ) : (
                <DatabaseBackup className="w-3.5 h-3.5" />
              )}
              <span>
                {isLoadingPlan
                  ? lang === 'de'
                    ? 'Lade Backup…'
                    : 'Loading…'
                  : lang === 'de'
                  ? 'Backup laden & vergleichen'
                  : 'Load & Compare Backup'}
              </span>
            </button>
          </div>

          {errorMsg && (
            <div className="px-3 py-2 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {plan && derived && (
            <>
              {/* Match summary bar */}
              <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  <span className="font-semibold text-slate-900 dark:text-white">
                    {plan.backupSpreadsheetTitle}
                  </span>
                  <span className="font-mono text-slate-500 dark:text-slate-400">
                    ({plan.backupSheetTitle})
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-mono font-bold">
                    {plan.matchedModelCount} / {plan.currentModelCount}{' '}
                    {lang === 'de' ? 'Modelle zugeordnet' : 'models matched'}
                  </span>
                  {plan.unmatchedNewModelCount > 0 && (
                    <button
                      type="button"
                      onClick={() => setShowUnmatchedList((v) => !v)}
                      className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-mono font-semibold hover:underline cursor-pointer"
                    >
                      {plan.unmatchedNewModelCount}{' '}
                      {lang === 'de' ? 'neu nach Backup (geschützt)' : 'post-backup (protected)'}
                    </button>
                  )}
                  {derived.protectedMmmuZeroCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-sky-100 dark:bg-sky-950/70 text-sky-800 dark:text-sky-300 font-mono">
                      {derived.protectedMmmuZeroCount} MMMU-0{' '}
                      {lang === 'de' ? 'geschützt' : 'protected'}
                    </span>
                  )}
                  {derived.keptFresherLiveCount > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-mono">
                      {derived.keptFresherLiveCount}{' '}
                      {lang === 'de' ? 'neuere Live-Werte behalten' : 'newer live kept'}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 font-mono text-[11px]">
                  <span className="text-rose-700 dark:text-rose-300 font-bold">
                    {derived.totalClear + derived.totalClearNewNoLive}{' '}
                    {lang === 'de' ? 'leeren' : 'clear'}
                  </span>
                  <span className="text-indigo-700 dark:text-indigo-300 font-bold">
                    {derived.totalRestoreBackup} {lang === 'de' ? 'Backup' : 'backup'}
                  </span>
                  <span className="text-emerald-700 dark:text-emerald-300 font-bold">
                    {derived.totalApplyLiveAa} {lang === 'de' ? 'Live-AA' : 'live AA'}
                  </span>
                </div>
              </div>

              {showUnmatchedList && plan.unmatchedNewModels.length > 0 && (
                <div className="px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950/40 max-h-28 overflow-y-auto">
                  <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    {lang === 'de'
                      ? 'Modelle im Live-Sheet, die im Backup noch nicht existieren (bleiben standardmäßig unangetastet):'
                      : 'Models in live sheet not present in backup (untouched by default):'}
                  </div>
                  <div className="flex flex-wrap gap-1.5 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                    {plan.unmatchedNewModels.map((m) => (
                      <span
                        key={m.row1Based}
                        className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800"
                      >
                        Z.{m.row1Based}: {m.modelName}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* Column selection grid */}
              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  {lang === 'de'
                    ? 'Raw-Spalten auswählen (die 5 betroffenen Spalten sind vorausgewählt):'
                    : 'Select Raw columns (the 5 affected columns are pre-selected):'}
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-1.5">
                  {IMPUTATION_VARIABLE_SPECS.map((spec) => {
                    const meta = plan.columns[spec.key];
                    const supported =
                      meta.backupSourceMode === 'backup_raw_col' ||
                      meta.backupSourceMode === 'backup_primary_bold';
                    const checked = selectedVarKeys.has(spec.key) && supported;
                    const stat = derived.byVar[spec.key];
                    return (
                      <label
                        key={spec.key}
                        className={`px-2 py-1.5 rounded-lg border flex flex-col gap-0.5 ${
                          !supported
                            ? 'border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-950/30 opacity-50 cursor-not-allowed'
                            : checked
                            ? 'border-indigo-400 dark:border-indigo-700 bg-indigo-50/50 dark:bg-indigo-950/30 cursor-pointer'
                            : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 cursor-pointer'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <input
                              type="checkbox"
                              disabled={!supported || isExecuting}
                              checked={checked}
                              onChange={() => toggleVarKey(spec.key)}
                              className="rounded border-slate-300 text-indigo-600 cursor-pointer shrink-0"
                            />
                            <span className="font-mono font-bold text-[11px] text-slate-900 dark:text-white shrink-0">
                              {meta.currentRawColLetter || '—'}
                            </span>
                            <span className="font-semibold text-[11px] text-slate-800 dark:text-slate-200 truncate">
                              {spec.rawHeader.replace(/\s+Raw$/i, '')}
                            </span>
                          </div>
                          {checked && stat.totalCount > 0 && (
                            <span className="font-mono text-[10px] font-bold text-rose-700 dark:text-rose-300 shrink-0">
                              {stat.totalCount}
                            </span>
                          )}
                        </div>
                        <div className="flex items-center justify-between text-[10px] font-mono text-slate-500 dark:text-slate-400 pl-5">
                          <span>
                            {meta.currentNonEmptyCount} → {meta.backupMeasuredCount}
                          </span>
                          <span>{backupModeLabel(meta.backupSourceMode)}</span>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </div>

              {/* Safety toggles */}
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-3 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[11px]">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800 dark:text-slate-200">
                  <input
                    type="checkbox"
                    checked={protectMmmuZeros}
                    disabled={isExecuting}
                    onChange={(e) => setProtectMmmuZeros(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 cursor-pointer"
                  />
                  <span>
                    {lang === 'de'
                      ? 'Manuelle 0-Werte in MMMU-Pro (AT) immer schützen'
                      : 'Always protect manual 0 values in MMMU-Pro (AT)'}
                  </span>
                </label>
                <label
                  className={`inline-flex items-center gap-1.5 text-slate-800 dark:text-slate-200 ${
                    plan.hasLoadedAaReport ? 'cursor-pointer' : 'opacity-50 cursor-not-allowed'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={supplementWithLoadedAa && plan.hasLoadedAaReport}
                    disabled={!plan.hasLoadedAaReport || isExecuting}
                    onChange={(e) => setSupplementWithLoadedAa(e.target.checked)}
                    className="rounded border-slate-300 text-indigo-600 cursor-pointer"
                  />
                  <span>
                    {lang === 'de'
                      ? plan.hasLoadedAaReport
                        ? 'Geladene Live-Monitor-Werte behalten / für leere Backup-Zellen übernehmen'
                        : 'Live-Monitor-Abgleich (noch kein AA-Bericht geladen)'
                      : plan.hasLoadedAaReport
                      ? 'Keep / apply loaded live monitor scores'
                      : 'Live monitor supplement (no AA report loaded yet)'}
                  </span>
                </label>
                {plan.hasLoadedAaReport && plan.unmatchedNewModelCount > 0 && (
                  <label className="inline-flex items-center gap-1.5 cursor-pointer text-slate-800 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={clearNewModelsWithoutAa}
                      disabled={isExecuting}
                      onChange={(e) => setClearNewModelsWithoutAa(e.target.checked)}
                      className="rounded border-slate-300 text-amber-600 cursor-pointer"
                    />
                    <span>
                      {lang === 'de'
                        ? 'Auch nach Backup neue Modelle leeren, falls laut Live-Monitor ohne Messwert'
                        : 'Also clear post-backup models that have no score in live monitor'}
                    </span>
                  </label>
                )}
              </div>

              {/* Filter & search controls */}
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      ['all', lang === 'de' ? `Alle (${derived.changes.length})` : `All (${derived.changes.length})`],
                      ['clear', lang === 'de' ? `Leeren (${derived.totalClear})` : `Clear (${derived.totalClear})`],
                      [
                        'restore_backup',
                        lang === 'de'
                          ? `Backup (${derived.totalRestoreBackup})`
                          : `Backup (${derived.totalRestoreBackup})`,
                      ],
                      [
                        'apply_live_aa',
                        lang === 'de'
                          ? `Live-AA (${derived.totalApplyLiveAa})`
                          : `Live AA (${derived.totalApplyLiveAa})`,
                      ],
                    ] as const
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      type="button"
                      onClick={() => setActionFilter(val)}
                      className={`px-2 py-0.5 rounded font-mono text-[11px] font-semibold border cursor-pointer ${
                        actionFilter === val
                          ? 'border-indigo-500 bg-indigo-600 text-white'
                          : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200'
                      }`}
                    >
                      {label}
                    </button>
                  ))}

                  <select
                    value={varFilter}
                    onChange={(e) =>
                      setVarFilter(e.target.value as 'all' | ImputationVariableKey)
                    }
                    className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 font-mono text-[11px]"
                  >
                    <option value="all">
                      {lang === 'de' ? 'Alle Spalten' : 'All columns'}
                    </option>
                    {IMPUTATION_VARIABLE_SPECS.filter((s) => selectedVarKeys.has(s.key)).map(
                      (s) => (
                        <option key={s.key} value={s.key}>
                          {plan.columns[s.key].currentRawColLetter} · {s.rawHeader}
                        </option>
                      )
                    )}
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={lang === 'de' ? 'Modell filtern…' : 'Filter model…'}
                      className="pl-7 pr-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-900 dark:text-white text-[11px] w-44 focus:outline-none focus:border-indigo-500"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setAllFilteredChecked(true)}
                    className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                  >
                    {lang === 'de' ? 'Alle an' : 'All on'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setAllFilteredChecked(false)}
                    className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                  >
                    {lang === 'de' ? 'Alle aus' : 'All off'}
                  </button>
                </div>
              </div>

              {/* Diff Preview Table */}
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="max-h-72 overflow-y-auto">
                  {filteredChanges.length === 0 ? (
                    <div className="py-8 text-center text-slate-500 dark:text-slate-400 text-xs">
                      {derived.changes.length === 0
                        ? lang === 'de'
                          ? 'Keine Abweichungen für die ausgewählten Raw-Spalten gefunden — alles stimmt bereits mit dem Backup überein.'
                          : 'No differences found for selected Raw columns — everything already matches the backup.'
                        : lang === 'de'
                        ? 'Keine Einträge für den aktuellen Filter.'
                        : 'No items match the current filter.'}
                    </div>
                  ) : (
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead className="sticky top-0 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 font-mono text-[10px] text-slate-600 dark:text-slate-400">
                        <tr>
                          <th className="py-1.5 px-2 w-7"></th>
                          <th className="py-1.5 px-2">{lang === 'de' ? 'Zelle' : 'Cell'}</th>
                          <th className="py-1.5 px-2">{lang === 'de' ? 'Modell' : 'Model'}</th>
                          <th className="py-1.5 px-2 text-right">
                            {lang === 'de' ? 'Aktuell' : 'Current'}
                          </th>
                          <th className="py-1.5 px-2 text-right">
                            {lang === 'de' ? 'Neu' : 'Target'}
                          </th>
                          <th className="py-1.5 px-2">{lang === 'de' ? 'Aktion' : 'Action'}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800/70">
                        {filteredChanges.map((ch) => {
                          const checked = !excludedChangeIds.has(ch.id);
                          const badge = actionBadge(ch.action);
                          return (
                            <tr
                              key={ch.id}
                              onClick={() => toggleChangeId(ch.id)}
                              className={`cursor-pointer ${
                                checked
                                  ? 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                                  : 'bg-slate-50/70 dark:bg-slate-950/40 opacity-50'
                              }`}
                            >
                              <td
                                className="py-1 px-2"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  disabled={isExecuting}
                                  onChange={() => toggleChangeId(ch.id)}
                                  className="rounded border-slate-300 text-indigo-600 cursor-pointer"
                                />
                              </td>
                              <td className="py-1 px-2 font-mono font-bold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                {ch.colLetter}
                                {ch.row1Based}
                              </td>
                              <td className="py-1 px-2 text-slate-900 dark:text-white font-medium">
                                <span className="truncate block max-w-[260px]" title={ch.modelName}>
                                  {ch.modelName}
                                </span>
                              </td>
                              <td className="py-1 px-2 font-mono text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                {formatCellNum(ch.currentValue, lang)}
                              </td>
                              <td className="py-1 px-2 font-mono text-right font-bold text-slate-900 dark:text-white whitespace-nowrap">
                                {formatCellNum(ch.targetValue, lang)}
                              </td>
                              <td className="py-1 px-2 whitespace-nowrap">
                                <span
                                  className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-bold ${badge.cls}`}
                                  title={lang === 'de' ? ch.sourceNoteDe : ch.sourceNoteEn}
                                >
                                  {badge.label}
                                </span>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] text-slate-600 dark:text-slate-400">
            {plan && derived
              ? lang === 'de'
                ? `${activeChanges.length} von ${derived.changes.length} Änderungen ausgewählt (nur Werte, Formatierung bleibt unverändert).`
                : `${activeChanges.length} of ${derived.changes.length} changes selected (values only, formatting preserved).`
              : lang === 'de'
              ? 'Das Backup-Sheet wird ausschließlich lesend geöffnet.'
              : 'The backup sheet is accessed strictly read-only.'}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={isExecuting || isLoadingPlan}
              onClick={onClose}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50"
            >
              {lang === 'de' ? 'Abbrechen' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={!plan || activeChanges.length === 0 || isExecuting || isLoadingPlan}
              onClick={() => void handleApplyRestore()}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
            >
              {isExecuting ? (
                <Loader2 className="w-3.5 h-3.5" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span>
                {isExecuting
                  ? lang === 'de'
                    ? 'Schreibe Raw-Zellen…'
                    : 'Writing Raw cells…'
                  : lang === 'de'
                  ? `${activeChanges.length} Raw-Zellen aktualisieren`
                  : `Update ${activeChanges.length} Raw Cells`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
