import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Loader2,
  Lock,
  LockOpen,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ModelRecord, SheetColumnLayout } from '../../types';
import type {
  OpenWeightsAuditInputRow,
  OpenWeightsAuditItem,
  OpenWeightsAuditResponse,
  OpenWeightsSource,
  OpenWeightsValue,
} from '../../types/openWeightsAudit';
import { Language } from '../../utils/i18n';
import { resolveTargetOpenWeightsColumn } from '../../utils/csvParser';
import { requestOpenWeightsAudit } from '../../services/openWeightsAuditService';
import {
  batchUpdateSheetCells,
  CellUpdateSpec,
  columnIndexToA1,
  GoogleSheetsApiError,
  quoteSheetTitle,
} from '../../services/googleSheetsService';

interface OpenWeightsAuditSectionProps {
  lang: Language;
  models: ModelRecord[];
  rawRows?: string[][];
  columnLayout?: SheetColumnLayout;
  activeSpreadsheetId: string;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  apiAvailable?: boolean;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
}

type FilterTab = 'pending' | 'all' | 'open' | 'closed';

function formatCellRange(sheetTitle: string | undefined, cellA1: string): string {
  const trimmed = (sheetTitle || '').trim();
  if (!trimmed) return cellA1;
  return `${quoteSheetTitle(trimmed)}!${cellA1}`;
}

function normalizeCurrentWeightValue(raw: string): '' | OpenWeightsValue {
  const s = raw.trim().toLowerCase();
  if (!s) return '';
  if (s === 'open' || s === 'open weights' || s === 'open-weights' || s === 'yes' || s === 'true' || s === 'ja') {
    return 'Open';
  }
  if (s === 'closed' || s === 'closed weights' || s === 'closed-weights' || s === 'no' || s === 'false' || s === 'nein') {
    return 'Closed';
  }
  return '';
}

function getSourceBadgeMeta(
  source: OpenWeightsSource,
  isDe: boolean
): { label: string; className: string } {
  switch (source) {
    case 'aa_leaderboard':
      return {
        label: 'AA',
        className: 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-300',
      };
    case 'gdpx':
      return {
        label: 'GDPx',
        className: 'bg-cyan-100 dark:bg-cyan-900/50 text-cyan-800 dark:text-cyan-300',
      };
    case 'openrouter_hf':
      return {
        label: 'HuggingFace',
        className: 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300',
      };
    case 'models_dev':
      return {
        label: 'models.dev',
        className: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300',
      };
    case 'sheet_signal':
      return {
        label: isDe ? 'Tabelle' : 'Sheet',
        className: 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300',
      };
    case 'lab_policy':
      return {
        label: isDe ? 'Labor-Regel' : 'Lab policy',
        className: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
      };
    case 'gemini_llm':
      return {
        label: isDe ? 'KI-Check' : 'AI check',
        className: 'bg-violet-100 dark:bg-violet-900/50 text-violet-800 dark:text-violet-300',
      };
  }
}

export const OpenWeightsAuditSection: React.FC<OpenWeightsAuditSectionProps> = React.memo(
  ({
    lang,
    models,
    rawRows,
    columnLayout,
    activeSpreadsheetId,
    activeSheetTitle,
    accessToken,
    isSheetsConnected,
    apiAvailable = true,
    onRefreshFromSheets,
    onSheetsAuthExpired,
    onWriteSuccess,
    onWriteError,
  }) => {
    const isDe = lang === 'de';

    const targetColumn = useMemo(
      () => resolveTargetOpenWeightsColumn(rawRows || [], columnLayout),
      [rawRows, columnLayout]
    );
    const targetColLetter = columnIndexToA1(targetColumn.colIndex);

    // Collect every unique released model row in the Sheet (Future rumor rows stay empty until launch)
    const { allRows, missingRows } = useMemo(() => {
      const list: OpenWeightsAuditInputRow[] = [];
      const missing: OpenWeightsAuditInputRow[] = [];
      const seen = new Set<number>();

      for (const m of models) {
        if (m.isFuture) continue;
        const rowNum = m.sheetRowNumber;
        if (typeof rowNum !== 'number' || rowNum < 3 || seen.has(rowNum)) continue;
        const displayName = (m.displayName || m.name || '').trim();
        if (!displayName) continue;

        seen.add(rowNum);

        const rawCell = targetColumn.alreadyHasHeader
          ? (rawRows?.[rowNum - 1]?.[targetColumn.colIndex] || '').trim()
          : '';
        const currentValue =
          normalizeCurrentWeightValue(rawCell) ||
          (typeof m.openWeights === 'boolean' ? (m.openWeights ? 'Open' : 'Closed') : '');

        const aaModelName =
          typeof columnLayout?.colAaModelName === 'number' && columnLayout.colAaModelName >= 0
            ? (rawRows?.[rowNum - 1]?.[columnLayout.colAaModelName] || '').trim()
            : '';

        const row: OpenWeightsAuditInputRow = {
          sheetRowNumber: rowNum,
          displayName,
          companyName: m.companyName || '',
          releaseDate: m.releaseDate || '',
          aaModelName,
          apiModelName: m.apiModelName || '',
          chatLink: m.chatLink || '',
          apiLink: m.apiLink || '',
          storyline: m.storyline || '',
          currentValue,
        };
        list.push(row);
        if (!currentValue) {
          missing.push(row);
        }
      }

      list.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
      missing.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
      return { allRows: list, missingRows: missing };
    }, [models, rawRows, targetColumn]);

    const filledCount = allRows.length - missingRows.length;

    const [isExpanded, setIsExpanded] = useState(false);
    const [isAuditing, setIsAuditing] = useState(false);
    const [auditError, setAuditError] = useState<string | null>(null);
    const [auditReport, setAuditReport] = useState<OpenWeightsAuditResponse | null>(null);
    const [selectedRows, setSelectedRows] = useState<Record<number, boolean>>({});
    const [editedValues, setEditedValues] = useState<Record<number, OpenWeightsValue>>({});
    const [filterTab, setFilterTab] = useState<FilterTab>('pending');
    const [isWriting, setIsWriting] = useState(false);

    // Map live current values from the Sheet so after writing & refreshing, rows immediately reflect new state
    const liveCurrentByRow = useMemo(() => {
      const map = new Map<number, string>();
      for (const r of allRows) {
        map.set(r.sheetRowNumber, r.currentValue || '');
      }
      return map;
    }, [allRows]);

    const itemsWithLiveState = useMemo(() => {
      if (!auditReport) return [];
      return auditReport.items
        .filter((item) => liveCurrentByRow.has(item.sheetRowNumber))
        .map((item) => {
          const liveCurrent = liveCurrentByRow.get(item.sheetRowNumber) || '';
          const effectiveValue = editedValues[item.sheetRowNumber] ?? item.proposedValue;
          const isChangedOrMissing = liveCurrent.toLowerCase() !== effectiveValue.toLowerCase();
          return {
            item,
            liveCurrent,
            effectiveValue,
            isChangedOrMissing,
          };
        });
    }, [auditReport, liveCurrentByRow, editedValues]);

    const filteredEntries = useMemo(() => {
      switch (filterTab) {
        case 'pending':
          return itemsWithLiveState.filter((e) => e.isChangedOrMissing);
        case 'open':
          return itemsWithLiveState.filter((e) => e.effectiveValue === 'Open');
        case 'closed':
          return itemsWithLiveState.filter((e) => e.effectiveValue === 'Closed');
        case 'all':
        default:
          return itemsWithLiveState;
      }
    }, [itemsWithLiveState, filterTab]);

    const openTotal = useMemo(
      () => itemsWithLiveState.filter((e) => e.effectiveValue === 'Open').length,
      [itemsWithLiveState]
    );
    const closedTotal = useMemo(
      () => itemsWithLiveState.filter((e) => e.effectiveValue === 'Closed').length,
      [itemsWithLiveState]
    );
    const pendingTotal = useMemo(
      () => itemsWithLiveState.filter((e) => e.isChangedOrMissing).length,
      [itemsWithLiveState]
    );

    const selectedUpdates = useMemo(() => {
      return itemsWithLiveState.filter(
        (e) => Boolean(selectedRows[e.item.sheetRowNumber]) && e.isChangedOrMissing
      );
    }, [itemsWithLiveState, selectedRows]);

    const handleRunAudit = async (mode: 'missing' | 'all') => {
      const targetRows = mode === 'missing' && missingRows.length > 0 ? missingRows : allRows;
      if (targetRows.length === 0 || isAuditing) return;

      setIsExpanded(true);
      setIsAuditing(true);
      setAuditError(null);
      try {
        const result = await requestOpenWeightsAudit(targetRows);
        setAuditReport(result);

        const nextSelected: Record<number, boolean> = {};
        const nextValues: Record<number, OpenWeightsValue> = {};
        for (const item of result.items) {
          nextValues[item.sheetRowNumber] = item.proposedValue;
          const liveCurr = liveCurrentByRow.get(item.sheetRowNumber) || '';
          if (liveCurr.toLowerCase() !== item.proposedValue.toLowerCase()) {
            nextSelected[item.sheetRowNumber] = true;
          }
        }
        setEditedValues(nextValues);
        setSelectedRows(nextSelected);
        setFilterTab(result.changedOrMissingCount > 0 ? 'pending' : 'all');
      } catch (err) {
        const msg =
          err instanceof Error
            ? err.message
            : isDe
            ? 'Open/Closed-Weights-Recherche fehlgeschlagen.'
            : 'Open/Closed Weights audit failed.';
        setAuditError(msg);
      } finally {
        setIsAuditing(false);
      }
    };

    const handleToggleRow = (rowNum: number) => {
      setSelectedRows((prev) => ({ ...prev, [rowNum]: !prev[rowNum] }));
    };

    const handleFlipValue = (rowNum: number, currentEffective: OpenWeightsValue) => {
      const flipped: OpenWeightsValue = currentEffective === 'Open' ? 'Closed' : 'Open';
      setEditedValues((prev) => ({ ...prev, [rowNum]: flipped }));
      const liveCurr = liveCurrentByRow.get(rowNum) || '';
      setSelectedRows((prev) => ({
        ...prev,
        [rowNum]: liveCurr.toLowerCase() !== flipped.toLowerCase(),
      }));
    };

    const handleSelectVisible = (checked: boolean) => {
      setSelectedRows((prev) => {
        const next = { ...prev };
        for (const entry of filteredEntries) {
          if (!entry.isChangedOrMissing) continue;
          next[entry.item.sheetRowNumber] = checked;
        }
        return next;
      });
    };

    const handleWriteSelected = async () => {
      if (!accessToken || !activeSpreadsheetId) return;
      if (selectedUpdates.length === 0 && targetColumn.alreadyHasHeader) return;

      setIsWriting(true);
      setAuditError(null);
      try {
        const updates: CellUpdateSpec[] = [];

        // Create the column header "Weights" in Row 2 if writing into an empty interior column
        if (!targetColumn.alreadyHasHeader) {
          updates.push({
            range: formatCellRange(activeSheetTitle, `${targetColLetter}2`),
            value: 'Weights',
          });
        }

        for (const entry of selectedUpdates) {
          updates.push({
            range: formatCellRange(
              activeSheetTitle,
              `${targetColLetter}${entry.item.sheetRowNumber}`
            ),
            value: entry.effectiveValue,
          });
        }

        if (updates.length === 0) return;

        await batchUpdateSheetCells(activeSpreadsheetId, updates, accessToken, 'USER_ENTERED');

        const writtenRows = new Set(selectedUpdates.map((e) => e.item.sheetRowNumber));
        setSelectedRows((prev) => {
          const next = { ...prev };
          for (const rowNum of writtenRows) {
            next[rowNum] = false;
          }
          return next;
        });

        const headerNoteDe = !targetColumn.alreadyHasHeader
          ? ` (inkl. Spaltenkopf „Weights“ in ${targetColLetter}2)`
          : '';
        const headerNoteEn = !targetColumn.alreadyHasHeader
          ? ` (incl. "Weights" header in ${targetColLetter}2)`
          : '';

        onWriteSuccess(
          isDe
            ? `${selectedUpdates.length} Open/Closed-Weights-Einträge in Spalte ${targetColLetter} geschrieben${headerNoteDe}.`
            : `Wrote ${selectedUpdates.length} Open/Closed Weights entries to column ${targetColLetter}${headerNoteEn}.`
        );
        await onRefreshFromSheets(activeSpreadsheetId);
      } catch (err) {
        if (err instanceof GoogleSheetsApiError && err.isAuthError) {
          onSheetsAuthExpired?.();
        }
        const msg =
          err instanceof Error
            ? err.message
            : isDe
            ? 'Fehler beim Schreiben der Weights-Spalte ins Google Sheet.'
            : 'Failed to write Weights column to Google Sheet.';
        onWriteError(msg);
      } finally {
        setIsWriting(false);
      }
    };

    const allFilled = missingRows.length === 0 && targetColumn.alreadyHasHeader;

    return (
      <div className="space-y-1.5">
        <div
          className={`px-2.5 py-1.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
            allFilled
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/25'
              : 'border-teal-300 dark:border-teal-800 bg-teal-50/70 dark:bg-teal-950/25'
          }`}
        >
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            {allFilled ? (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            ) : (
              <LockOpen className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400 shrink-0" />
            )}
            <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug sm:whitespace-nowrap">
              {isDe
                ? `Open / Closed Weights (Spalte ${targetColLetter}${targetColumn.alreadyHasHeader ? '' : ' · neu'})`
                : `Open / Closed Weights (Col ${targetColLetter}${targetColumn.alreadyHasHeader ? '' : ' · new'})`}
            </span>
          </button>

          <div className="flex items-center gap-1.5 font-mono tabular-nums text-[11px] shrink-0 flex-wrap">
            {allFilled ? (
              <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-bold">
                OK · {filledCount}/{allRows.length}
              </span>
            ) : (
              <span className="px-1.5 py-0.5 rounded bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-300 font-bold">
                {missingRows.length} {isDe ? 'offen / fehlend' : 'missing'}
                {filledCount > 0 ? ` · ${filledCount} OK` : ''}
              </span>
            )}

            {auditReport && (
              <span className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-semibold">
                {openTotal} Open · {closedTotal} Closed
              </span>
            )}

            {apiAvailable && (
              <>
                {missingRows.length > 0 && (
                  <button
                    type="button"
                    disabled={isAuditing || !accessToken}
                    onClick={() => void handleRunAudit('missing')}
                    title={
                      !accessToken
                        ? isDe
                          ? 'Bitte zuerst mit Google anmelden'
                          : 'Sign in with Google first'
                        : isDe
                        ? `Recherchiert den Open/Closed-Weights-Status für ${missingRows.length} fehlende Modelle (AA, GDPx, models.dev, HuggingFace, Regeln + KI)`
                        : `Researches Open/Closed Weights status for ${missingRows.length} missing models`
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-teal-600 hover:bg-teal-700 disabled:bg-slate-400 dark:disabled:bg-slate-700 text-white font-sans text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                  >
                    {isAuditing ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>
                      {isAuditing
                        ? isDe
                          ? 'Recherchiere…'
                          : 'Researching…'
                        : filledCount > 0
                        ? isDe
                          ? `Fehlende prüfen (${missingRows.length})`
                          : `Check missing (${missingRows.length})`
                        : isDe
                        ? `Alle recherchieren (${allRows.length})`
                        : `Research all (${allRows.length})`}
                    </span>
                  </button>
                )}

                {filledCount > 0 && (
                  <button
                    type="button"
                    disabled={isAuditing || !accessToken}
                    onClick={() => void handleRunAudit('all')}
                    title={
                      !accessToken
                        ? isDe
                          ? 'Bitte zuerst mit Google anmelden'
                          : 'Sign in with Google first'
                        : isDe
                        ? `Alle ${allRows.length} Modelle komplett neu prüfen`
                        : `Re-audit all ${allRows.length} models`
                    }
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-50 text-slate-700 dark:text-slate-200 font-sans text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed"
                  >
                    <RefreshCw className={`w-3 h-3 ${isAuditing ? 'animate-spin' : ''}`} />
                    <span>{isDe ? 'Alle prüfen' : 'Re-check all'}</span>
                  </button>
                )}
              </>
            )}
          </div>
        </div>

        {auditError && (
          <div className="flex items-start gap-2 px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-xs">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{auditError}</span>
          </div>
        )}

        {isExpanded && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            {!auditReport && !isAuditing && (
              <div className="p-3 text-xs text-slate-600 dark:text-slate-300 space-y-1">
                <p>
                  {targetColumn.alreadyHasHeader
                    ? isDe
                      ? `Zielspalte: ${targetColLetter} („Weights“). ${filledCount} von ${allRows.length} Modellen haben bereits einen Open/Closed-Eintrag.`
                      : `Target column: ${targetColLetter} ("Weights"). ${filledCount} of ${allRows.length} models already have an Open/Closed value.`
                    : isDe
                    ? `Die freie Zwischenspalte ${targetColLetter} (direkt zwischen API-Link und Modellname) wird als neue Spalte „Weights“ (Header in ${targetColLetter}2) genutzt – keine neue Spalte ganz rechts nötig.`
                    : `The empty interior column ${targetColLetter} (right between API link and Model Name) will be used as the new "Weights" column (header in ${targetColLetter}2) — no far-right column appended.`}
                </p>
              </div>
            )}

            {isAuditing && (
              <div className="p-3 flex items-center gap-2 text-xs text-teal-700 dark:text-teal-300">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>
                  {isDe
                    ? 'Recherchiere Open/Closed Weights (Artificial Analysis, GDPx, OpenRouter/HuggingFace, models.dev, Labor-Regeln + KI-Prüfung für Restfälle)…'
                    : 'Researching Open/Closed Weights (Artificial Analysis, GDPx, OpenRouter/HuggingFace, models.dev, lab rules + AI check for edge cases)…'}
                </span>
              </div>
            )}

            {auditReport && !isAuditing && (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {/* Summary + Filter Bar */}
                <div className="px-3 py-2 bg-slate-50/80 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex items-center gap-1 flex-wrap">
                    {(
                      [
                        {
                          id: 'pending' as FilterTab,
                          label: isDe
                            ? `Fehlend / Geändert (${pendingTotal})`
                            : `Missing / Changed (${pendingTotal})`,
                        },
                        {
                          id: 'all' as FilterTab,
                          label: isDe
                            ? `Alle (${itemsWithLiveState.length})`
                            : `All (${itemsWithLiveState.length})`,
                        },
                        { id: 'open' as FilterTab, label: `Open (${openTotal})` },
                        { id: 'closed' as FilterTab, label: `Closed (${closedTotal})` },
                      ] as const
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFilterTab(tab.id)}
                        className={`px-2 py-0.5 rounded font-semibold cursor-pointer ${
                          filterTab === tab.id
                            ? 'bg-teal-600 text-white'
                            : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => handleSelectVisible(true)}
                      className="text-teal-700 dark:text-teal-400 hover:underline font-semibold cursor-pointer"
                    >
                      {isDe ? 'Sichtbare wählen' : 'Select visible'}
                    </button>
                    <span className="text-slate-300 dark:text-slate-700">·</span>
                    <button
                      type="button"
                      onClick={() => handleSelectVisible(false)}
                      className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                    >
                      {isDe ? 'Keine' : 'None'}
                    </button>
                  </div>
                </div>

                {/* Result List */}
                <div className="p-2.5">
                  {filteredEntries.length === 0 ? (
                    <div className="text-xs text-slate-500 dark:text-slate-400 py-2 text-center">
                      {isDe
                        ? 'Keine Einträge in dieser Ansicht.'
                        : 'No entries in this view.'}
                    </div>
                  ) : (
                    <div className="max-h-[55dvh] sm:max-h-[380px] overflow-y-auto overscroll-contain divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-md">
                      {filteredEntries.map(
                        ({ item, liveCurrent, effectiveValue, isChangedOrMissing }) => {
                          const rowNum = item.sheetRowNumber;
                          const checked = Boolean(selectedRows[rowNum]) && isChangedOrMissing;
                          const srcBadge = getSourceBadgeMeta(item.source, isDe);
                          const isOpen = effectiveValue === 'Open';

                          return (
                            <div
                              key={rowNum}
                              className={`px-2.5 py-2 text-xs space-y-1 ${
                                checked
                                  ? 'bg-teal-50/40 dark:bg-teal-950/15'
                                  : 'bg-white dark:bg-slate-900'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <label className="flex flex-1 flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-0.5 min-w-0 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={!isChangedOrMissing}
                                    onChange={() => handleToggleRow(rowNum)}
                                    className="rounded border-slate-300 text-teal-600 cursor-pointer disabled:opacity-40 shrink-0"
                                  />
                                  <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 shrink-0">
                                    Z.{rowNum}
                                  </span>
                                  <span className="font-bold text-slate-900 dark:text-white truncate">
                                    {item.displayName}
                                  </span>
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                                    {item.companyName}
                                    {item.releaseDate ? ` · ${item.releaseDate}` : ''}
                                  </span>
                                </label>

                                <div className="flex items-center gap-1.5 shrink-0">
                                  {liveCurrent && liveCurrent.toLowerCase() !== effectiveValue.toLowerCase() && (
                                    <span className="text-[10px] font-mono text-slate-400 line-through">
                                      {liveCurrent}
                                    </span>
                                  )}

                                  <button
                                    type="button"
                                    onClick={() => handleFlipValue(rowNum, effectiveValue)}
                                    title={
                                      isDe
                                        ? 'Klicken zum Umschalten zwischen Open und Closed'
                                        : 'Click to toggle between Open and Closed'
                                    }
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border font-mono text-[11px] font-bold cursor-pointer transition-colors ${
                                      isOpen
                                        ? 'bg-emerald-50 dark:bg-emerald-950/50 border-emerald-300 dark:border-emerald-700 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60'
                                        : 'bg-slate-100 dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                                    }`}
                                  >
                                    {isOpen ? (
                                      <LockOpen className="w-3 h-3 shrink-0" />
                                    ) : (
                                      <Lock className="w-3 h-3 shrink-0" />
                                    )}
                                    <span>{effectiveValue}</span>
                                  </button>

                                  <span
                                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold whitespace-nowrap ${srcBadge.className}`}
                                  >
                                    {srcBadge.label}
                                  </span>
                                </div>
                              </div>

                              <div className="pl-0 sm:pl-6 text-[11px] text-slate-600 dark:text-slate-400 flex flex-wrap items-center gap-x-2">
                                <span>{isDe ? item.reasonDe : item.reasonEn}</span>
                                {item.evidence && (
                                  <span className="font-mono text-[10px] text-slate-400 dark:text-slate-500 break-all">
                                    ({item.evidence})
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        }
                      )}
                    </div>
                  )}
                </div>

                {/* Footer Write Action */}
                <div className="px-3 py-2 bg-slate-50/90 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                    {!isSheetsConnected
                      ? isDe
                        ? 'Zum Schreiben bitte oben mit Google anmelden.'
                        : 'Sign in with Google above to write updates.'
                      : isDe
                      ? `${selectedUpdates.length} Modell(e) für Spalte ${targetColLetter} ausgewählt${
                          !targetColumn.alreadyHasHeader ? ` (+ Header „Weights“ in ${targetColLetter}2)` : ''
                        }`
                      : `${selectedUpdates.length} model(s) selected for column ${targetColLetter}${
                          !targetColumn.alreadyHasHeader ? ` (+ "Weights" header in ${targetColLetter}2)` : ''
                        }`}
                  </span>

                  <button
                    type="button"
                    disabled={
                      isWriting ||
                      !isSheetsConnected ||
                      !accessToken ||
                      !activeSpreadsheetId ||
                      (selectedUpdates.length === 0 && targetColumn.alreadyHasHeader)
                    }
                    onClick={() => void handleWriteSelected()}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-400 text-white text-xs font-bold cursor-pointer disabled:cursor-not-allowed"
                  >
                    {isWriting ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Save className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {isWriting
                        ? isDe
                          ? 'Schreibe…'
                          : 'Writing…'
                        : isDe
                        ? `${selectedUpdates.length} Weights-Werte in Spalte ${targetColLetter} schreiben`
                        : `Write ${selectedUpdates.length} Weights values to Col ${targetColLetter}`}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);

OpenWeightsAuditSection.displayName = 'OpenWeightsAuditSection';
