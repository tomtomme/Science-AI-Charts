import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Cpu,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ModelRecord, SheetColumnLayout } from '../../types';
import {
  ArchitectureAuditInputRow,
  ArchitectureAuditResponse,
  ArchitectureAuditSource,
  MODEL_ARCHITECTURE_OPTIONS,
  ModelArchitecture,
} from '../../types/architectureAudit';
import { Language } from '../../utils/i18n';
import {
  normalizeModelArchitecture,
  resolveTargetArchitectureColumn,
} from '../../utils/csvParser';
import { requestArchitectureAudit } from '../../services/architectureAuditService';
import {
  batchUpdateSheetCells,
  CellUpdateSpec,
  columnIndexToA1,
  fetchSpreadsheetMetadata,
  GoogleSheetsApiError,
  insertColumnsBatch,
  quoteSheetTitle,
} from '../../services/googleSheetsService';

interface ArchitectureAuditSectionProps {
  lang: Language;
  models: ModelRecord[];
  rawRows?: string[][];
  columnLayout?: SheetColumnLayout;
  activeSpreadsheetId: string;
  activeSheetId?: number;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  apiAvailable?: boolean;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
}

type FilterTab =
  | 'pending'
  | 'all'
  | 'Dense'
  | 'Dense-Looped'
  | 'MoE'
  | 'MoE-Looped'
  | 'unknown';

function formatCellRange(sheetTitle: string | undefined, cellA1: string): string {
  const trimmed = (sheetTitle || '').trim();
  if (!trimmed) return cellA1;
  return `${quoteSheetTitle(trimmed)}!${cellA1}`;
}

function getArchitectureBadgeClass(val: '' | ModelArchitecture): string {
  switch (val) {
    case 'MoE-Looped':
      return 'bg-fuchsia-100 dark:bg-fuchsia-900/45 text-fuchsia-800 dark:text-fuchsia-200 border-fuchsia-200 dark:border-fuchsia-800';
    case 'Dense-Looped':
      return 'bg-violet-100 dark:bg-violet-900/45 text-violet-800 dark:text-violet-200 border-violet-200 dark:border-violet-800';
    case 'MoE':
      return 'bg-indigo-100 dark:bg-indigo-900/45 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800';
    case 'Dense':
      return 'bg-sky-100 dark:bg-sky-900/45 text-sky-800 dark:text-sky-200 border-sky-200 dark:border-sky-800';
    default:
      return 'bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700';
  }
}

function getSourceBadgeMeta(
  source: ArchitectureAuditSource,
  isDe: boolean
): { label: string; className: string } {
  switch (source) {
    case 'hf_config':
      return {
        label: 'HF config',
        className: 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300',
      };
    case 'name_signal':
      return {
        label: isDe ? 'Name' : 'Name',
        className: 'bg-cyan-100 dark:bg-cyan-900/50 text-cyan-800 dark:text-cyan-300',
      };
    case 'known_family':
      return {
        label: isDe ? 'Familie' : 'Family',
        className: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300',
      };
    case 'existing_looped':
      return {
        label: 'Looped',
        className: 'bg-fuchsia-100 dark:bg-fuchsia-900/50 text-fuchsia-800 dark:text-fuchsia-300',
      };
    case 'gemini_llm':
      return {
        label: isDe ? 'KI-Check' : 'AI check',
        className: 'bg-violet-100 dark:bg-violet-900/50 text-violet-800 dark:text-violet-300',
      };
    case 'unknown':
    default:
      return {
        label: isDe ? 'Offen' : 'Manual',
        className: 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400',
      };
  }
}

export const ArchitectureAuditSection: React.FC<ArchitectureAuditSectionProps> = React.memo(
  ({
    lang,
    models,
    rawRows,
    columnLayout,
    activeSpreadsheetId,
    activeSheetId,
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
      () => resolveTargetArchitectureColumn(rawRows || [], columnLayout),
      [rawRows, columnLayout]
    );
    const targetColLetter = columnIndexToA1(targetColumn.colIndex);
    const reasoningColLetter =
      typeof columnLayout?.colReasoning === 'number' && columnLayout.colReasoning >= 0
        ? columnIndexToA1(columnLayout.colReasoning)
        : null;

    const { allRows, missingRows } = useMemo(() => {
      const list: ArchitectureAuditInputRow[] = [];
      const missing: ArchitectureAuditInputRow[] = [];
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
        const currentValue = normalizeModelArchitecture(rawCell) || m.architecture || '';

        const aaModelName =
          typeof columnLayout?.colAaModelName === 'number' && columnLayout.colAaModelName >= 0
            ? (rawRows?.[rowNum - 1]?.[columnLayout.colAaModelName] || '').trim()
            : '';

        const row: ArchitectureAuditInputRow = {
          sheetRowNumber: rowNum,
          displayName,
          companyName: m.companyName || '',
          releaseDate: m.releaseDate || '',
          aaModelName,
          apiModelName: m.apiModelName || '',
          chatLink: m.chatLink || '',
          apiLink: m.apiLink || '',
          storyline: m.storyline || '',
          openWeights: m.openWeights,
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
    }, [models, rawRows, targetColumn, columnLayout]);

    const filledCount = allRows.length - missingRows.length;

    const [isExpanded, setIsExpanded] = useState(false);
    const [isAuditing, setIsAuditing] = useState(false);
    const [auditError, setAuditError] = useState<string | null>(null);
    const [auditReport, setAuditReport] = useState<ArchitectureAuditResponse | null>(null);
    const [selectedRows, setSelectedRows] = useState<Record<number, boolean>>({});
    const [editedValues, setEditedValues] = useState<Record<number, '' | ModelArchitecture>>({});
    const [filterTab, setFilterTab] = useState<FilterTab>('pending');
    const [isWriting, setIsWriting] = useState(false);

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
          const effectiveValue: '' | ModelArchitecture =
            item.sheetRowNumber in editedValues
              ? editedValues[item.sheetRowNumber]
              : item.proposedValue;
          const isChanged = liveCurrent.toLowerCase() !== effectiveValue.toLowerCase();
          return {
            item,
            liveCurrent,
            effectiveValue,
            isChanged,
          };
        });
    }, [auditReport, liveCurrentByRow, editedValues]);

    const filteredEntries = useMemo(() => {
      switch (filterTab) {
        case 'pending':
          return itemsWithLiveState.filter((e) => e.isChanged);
        case 'Dense':
        case 'Dense-Looped':
        case 'MoE':
        case 'MoE-Looped':
          return itemsWithLiveState.filter((e) => e.effectiveValue === filterTab);
        case 'unknown':
          return itemsWithLiveState.filter((e) => !e.effectiveValue);
        case 'all':
        default:
          return itemsWithLiveState;
      }
    }, [itemsWithLiveState, filterTab]);

    const counts = useMemo(() => {
      let pending = 0;
      let dense = 0;
      let denseLooped = 0;
      let moe = 0;
      let moeLooped = 0;
      let unknown = 0;
      for (const e of itemsWithLiveState) {
        if (e.isChanged) pending++;
        if (e.effectiveValue === 'Dense') dense++;
        else if (e.effectiveValue === 'Dense-Looped') denseLooped++;
        else if (e.effectiveValue === 'MoE') moe++;
        else if (e.effectiveValue === 'MoE-Looped') moeLooped++;
        else unknown++;
      }
      return { pending, dense, denseLooped, moe, moeLooped, unknown };
    }, [itemsWithLiveState]);

    const selectedUpdates = useMemo(() => {
      return itemsWithLiveState.filter(
        (e) => Boolean(selectedRows[e.item.sheetRowNumber]) && e.isChanged
      );
    }, [itemsWithLiveState, selectedRows]);

    const handleRunAudit = async (mode: 'missing' | 'all') => {
      const targetRows = mode === 'missing' && missingRows.length > 0 ? missingRows : allRows;
      if (targetRows.length === 0 || isAuditing) return;

      setIsExpanded(true);
      setIsAuditing(true);
      setAuditError(null);
      try {
        const result = await requestArchitectureAudit(targetRows);
        setAuditReport(result);

        const nextSelected: Record<number, boolean> = {};
        const nextValues: Record<number, '' | ModelArchitecture> = {};
        for (const item of result.items) {
          nextValues[item.sheetRowNumber] = item.proposedValue;
          const liveCurr = liveCurrentByRow.get(item.sheetRowNumber) || '';
          if (item.proposedValue && liveCurr.toLowerCase() !== item.proposedValue.toLowerCase()) {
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
            ? 'Architektur-Recherche fehlgeschlagen.'
            : 'Architecture audit failed.';
        setAuditError(msg);
      } finally {
        setIsAuditing(false);
      }
    };

    const handleToggleRow = (rowNum: number) => {
      setSelectedRows((prev) => ({ ...prev, [rowNum]: !prev[rowNum] }));
    };

    const handleChangeValue = (rowNum: number, nextVal: '' | ModelArchitecture) => {
      setEditedValues((prev) => ({ ...prev, [rowNum]: nextVal }));
      const liveCurr = liveCurrentByRow.get(rowNum) || '';
      setSelectedRows((prev) => ({
        ...prev,
        [rowNum]: liveCurr.toLowerCase() !== nextVal.toLowerCase(),
      }));
    };

    const handleSelectVisible = (checked: boolean) => {
      setSelectedRows((prev) => {
        const next = { ...prev };
        for (const entry of filteredEntries) {
          if (!entry.isChanged) continue;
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
        // Insert a fresh column directly next to Reasoning Level when the column does not exist yet
        if (!targetColumn.alreadyHasHeader && targetColumn.needsInsert) {
          let resolvedSheetId = activeSheetId;
          if (typeof resolvedSheetId !== 'number') {
            const meta = await fetchSpreadsheetMetadata(activeSpreadsheetId, accessToken);
            const matched =
              meta.sheets.find((s) => s.title === activeSheetTitle) || meta.sheets[0];
            if (!matched) {
              throw new Error(
                isDe
                  ? 'Aktives Tabellenblatt konnte nicht ermittelt werden.'
                  : 'Could not resolve active sheet tab ID.'
              );
            }
            resolvedSheetId = matched.sheetId;
          }

          await insertColumnsBatch(
            activeSpreadsheetId,
            resolvedSheetId,
            [{ insertAtCol0Based: targetColumn.colIndex, count: 1 }],
            accessToken
          );
        }

        const updates: CellUpdateSpec[] = [];

        if (!targetColumn.alreadyHasHeader) {
          updates.push({
            range: formatCellRange(activeSheetTitle, `${targetColLetter}2`),
            value: 'Architecture',
          });
          const histHeaderRow1Based = Math.max(0, (columnLayout?.historyStartRow ?? 36) - 1);
          if (histHeaderRow1Based > 2) {
            updates.push({
              range: formatCellRange(activeSheetTitle, `${targetColLetter}${histHeaderRow1Based}`),
              value: 'Architecture',
            });
          }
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
          ? targetColumn.needsInsert
            ? ` (neue Spalte „Architecture“ in ${targetColLetter} neben Reasoning Level eingefügt)`
            : ` (inkl. Spaltenkopf „Architecture“ in ${targetColLetter}2)`
          : '';
        const headerNoteEn = !targetColumn.alreadyHasHeader
          ? targetColumn.needsInsert
            ? ` (inserted new "Architecture" column at ${targetColLetter} next to Reasoning Level)`
            : ` (incl. "Architecture" header in ${targetColLetter}2)`
          : '';

        onWriteSuccess(
          isDe
            ? `${selectedUpdates.length} Architektur-Einträge in Spalte ${targetColLetter} geschrieben${headerNoteDe}.`
            : `Wrote ${selectedUpdates.length} Architecture entries to column ${targetColLetter}${headerNoteEn}.`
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
            ? 'Fehler beim Schreiben der Architecture-Spalte ins Google Sheet.'
            : 'Failed to write Architecture column to Google Sheet.';
        onWriteError(msg);
      } finally {
        setIsWriting(false);
      }
    };

    const hasColumn = targetColumn.alreadyHasHeader;
    const allFilled = hasColumn && missingRows.length === 0;

    return (
      <div className="space-y-1.5">
        <div
          className={`px-2.5 py-1.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
            allFilled
              ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/25'
              : 'border-indigo-300 dark:border-indigo-800 bg-indigo-50/70 dark:bg-indigo-950/25'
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
              <Cpu className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            )}
            <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug sm:whitespace-nowrap">
              {isDe
                ? `Architektur: Dense / MoE / Looped (Spalte ${targetColLetter}${
                    hasColumn
                      ? ''
                      : reasoningColLetter
                      ? ` · neu neben ${reasoningColLetter}`
                      : ' · neu'
                  })`
                : `Architecture: Dense / MoE / Looped (Col ${targetColLetter}${
                    hasColumn
                      ? ''
                      : reasoningColLetter
                      ? ` · new next to ${reasoningColLetter}`
                      : ' · new'
                  })`}
            </span>
          </button>

          <div className="flex items-center gap-1.5 font-mono tabular-nums text-[11px] shrink-0 flex-wrap">
            {hasColumn ? (
              <span
                className={`px-1.5 py-0.5 rounded font-bold ${
                  allFilled
                    ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                    : 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-300'
                }`}
              >
                {filledCount}/{allRows.length} {isDe ? 'gesetzt' : 'set'}
              </span>
            ) : (
              <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-300 font-bold">
                {isDe ? 'Spalte anlegen' : 'New column'} · {allRows.length}
              </span>
            )}

            {apiAvailable && (
              <>
                {missingRows.length > 0 && filledCount > 0 && (
                  <button
                    type="button"
                    disabled={isAuditing || isWriting}
                    onClick={() => void handleRunAudit('missing')}
                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-600 hover:bg-indigo-700 text-white font-sans font-semibold text-[11px] cursor-pointer disabled:opacity-50"
                  >
                    {isAuditing ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Sparkles className="w-3 h-3" />
                    )}
                    <span>
                      {isDe
                        ? `${missingRows.length} fehlende prüfen`
                        : `Check ${missingRows.length} missing`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={isAuditing || isWriting || allRows.length === 0}
                  onClick={() => void handleRunAudit('all')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md font-sans font-semibold text-[11px] cursor-pointer disabled:opacity-50 ${
                    filledCount === 0
                      ? 'bg-indigo-600 hover:bg-indigo-700 text-white'
                      : 'border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {isAuditing ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <RefreshCw className="w-3 h-3" />
                  )}
                  <span>
                    {filledCount === 0
                      ? isDe
                        ? `Alle ${allRows.length} vorausfüllen`
                        : `Pre-fill all ${allRows.length}`
                      : isDe
                      ? `Alle ${allRows.length} prüfen`
                      : `Audit all ${allRows.length}`}
                  </span>
                </button>
              </>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 space-y-2.5 text-xs">
            <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
              {isDe
                ? `Prüft automatisch MoE vs. Dense über HuggingFace config.json, Modellnamen und bestätigte Modellfamilien (Werte: Dense · Dense-Looped · MoE · MoE-Looped). Nicht veröffentlichte Closed-Weights-Modelle bleiben bewusst leer; Looped-Varianten kannst du pro Zeile direkt im Dropdown setzen. Bestehende Looped-Einträge werden nie überschrieben.`
                : `Automatically resolves MoE vs. Dense via HuggingFace config.json, model naming patterns, and verified model families (values: Dense · Dense-Looped · MoE · MoE-Looped). Undisclosed closed-weights models stay empty; you can set Looped variants manually per row via the dropdown. Existing Looped entries are always preserved.`}
              {!hasColumn && targetColumn.needsInsert && (
                <span className="block mt-1 text-indigo-700 dark:text-indigo-300 font-medium">
                  {isDe
                    ? `Beim Schreiben wird automatisch eine neue Spalte „Architecture“ an Position ${targetColLetter} (direkt rechts neben Reasoning Level${
                        reasoningColLetter ? ` ${reasoningColLetter}` : ''
                      }) eingefügt — Google Sheets verschiebt bestehende Formeln dabei automatisch mit.`
                    : `Writing will automatically insert a new "Architecture" column at ${targetColLetter} (directly right of Reasoning Level${
                        reasoningColLetter ? ` ${reasoningColLetter}` : ''
                      }) — Google Sheets shifts existing formulas automatically.`}
                </span>
              )}
            </p>

            {auditError && (
              <div className="p-2 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 text-[11px] flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{auditError}</span>
              </div>
            )}

            {isAuditing && (
              <div className="py-5 flex flex-col items-center justify-center gap-2 text-slate-500 dark:text-slate-400">
                <Loader2 className="w-5 h-5 animate-spin text-indigo-600 dark:text-indigo-400" />
                <span className="text-[11px]">
                  {isDe
                    ? 'Prüfe HuggingFace-Configs und Modellfamilien (MoE / Dense / Looped)…'
                    : 'Checking HuggingFace configs and model families (MoE / Dense / Looped)…'}
                </span>
              </div>
            )}

            {!isAuditing && auditReport && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1 text-[11px]">
                    {(
                      [
                        { id: 'pending', label: isDe ? `Änderungen (${counts.pending})` : `Changes (${counts.pending})` },
                        { id: 'all', label: isDe ? `Alle (${itemsWithLiveState.length})` : `All (${itemsWithLiveState.length})` },
                        { id: 'MoE', label: `MoE (${counts.moe})` },
                        { id: 'Dense', label: `Dense (${counts.dense})` },
                        { id: 'MoE-Looped', label: `MoE-Looped (${counts.moeLooped})` },
                        { id: 'Dense-Looped', label: `Dense-Looped (${counts.denseLooped})` },
                        { id: 'unknown', label: isDe ? `Offen (${counts.unknown})` : `Unknown (${counts.unknown})` },
                      ] as Array<{ id: FilterTab; label: string }>
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFilterTab(tab.id)}
                        className={`px-2 py-0.5 rounded-md border font-medium cursor-pointer transition-colors ${
                          filterTab === tab.id
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => handleSelectVisible(true)}
                      className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {isDe ? 'Sichtbare an' : 'Select visible'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectVisible(false)}
                      className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      {isDe ? 'Abwählen' : 'Clear'}
                    </button>
                    {isSheetsConnected && accessToken && (
                      <button
                        type="button"
                        disabled={
                          isWriting ||
                          (selectedUpdates.length === 0 && hasColumn)
                        }
                        onClick={() => void handleWriteSelected()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
                      >
                        {isWriting ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Save className="w-3 h-3" />
                        )}
                        <span>
                          {!hasColumn
                            ? isDe
                              ? `Spalte ${targetColLetter} anlegen & ${selectedUpdates.length} schreiben`
                              : `Create Col ${targetColLetter} & write ${selectedUpdates.length}`
                            : isDe
                            ? `${selectedUpdates.length} in Spalte ${targetColLetter} schreiben`
                            : `Write ${selectedUpdates.length} to Col ${targetColLetter}`}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                <div className="max-h-80 overflow-y-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800/95 text-slate-600 dark:text-slate-300 z-10">
                      <tr>
                        <th className="py-1.5 px-2 w-7"></th>
                        <th className="py-1.5 px-2">{isDe ? 'Zeile / Modell' : 'Row / Model'}</th>
                        <th className="py-1.5 px-2">{isDe ? 'Aktuell' : 'Current'}</th>
                        <th className="py-1.5 px-2">{isDe ? 'Architektur' : 'Architecture'}</th>
                        <th className="py-1.5 px-2">{isDe ? 'Quelle & Hinweis' : 'Source & Note'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                      {filteredEntries.length === 0 ? (
                        <tr>
                          <td
                            colSpan={5}
                            className="py-4 px-3 text-center text-slate-500 dark:text-slate-400"
                          >
                            {isDe
                              ? 'Keine Einträge in diesem Filter.'
                              : 'No entries in this filter.'}
                          </td>
                        </tr>
                      ) : (
                        filteredEntries.map(({ item, liveCurrent, effectiveValue, isChanged }) => {
                          const badge = getSourceBadgeMeta(item.source, isDe);
                          const isChecked = Boolean(selectedRows[item.sheetRowNumber]) && isChanged;
                          return (
                            <tr
                              key={item.sheetRowNumber}
                              className={
                                isChanged
                                  ? 'bg-indigo-50/35 dark:bg-indigo-950/15'
                                  : 'bg-white dark:bg-slate-900/40'
                              }
                            >
                              <td className="py-1.5 px-2 align-middle">
                                <input
                                  type="checkbox"
                                  disabled={!isChanged}
                                  checked={isChecked}
                                  onChange={() => handleToggleRow(item.sheetRowNumber)}
                                  className="rounded border-slate-300 text-indigo-600 cursor-pointer disabled:opacity-30"
                                />
                              </td>
                              <td className="py-1.5 px-2 align-middle">
                                <div className="flex items-center gap-1.5">
                                  <span className="font-mono text-[10px] text-slate-400">
                                    #{item.sheetRowNumber}
                                  </span>
                                  <span className="font-semibold text-slate-900 dark:text-slate-100">
                                    {item.displayName}
                                  </span>
                                  {item.companyName && (
                                    <span className="text-[10px] text-slate-500 dark:text-slate-400">
                                      · {item.companyName}
                                    </span>
                                  )}
                                </div>
                              </td>
                              <td className="py-1.5 px-2 align-middle font-mono">
                                {liveCurrent ? (
                                  <span
                                    className={`inline-block px-1.5 py-0.5 rounded border text-[10px] font-semibold ${getArchitectureBadgeClass(
                                      normalizeModelArchitecture(liveCurrent)
                                    )}`}
                                  >
                                    {liveCurrent}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </td>
                              <td className="py-1.5 px-2 align-middle">
                                <select
                                  value={effectiveValue}
                                  onChange={(e) =>
                                    handleChangeValue(
                                      item.sheetRowNumber,
                                      e.target.value as '' | ModelArchitecture
                                    )
                                  }
                                  className={`px-1.5 py-0.5 rounded border text-[11px] font-mono font-semibold cursor-pointer outline-none ${getArchitectureBadgeClass(
                                    effectiveValue
                                  )}`}
                                >
                                  <option value="">
                                    {isDe ? '— (leer)' : '— (empty)'}
                                  </option>
                                  {MODEL_ARCHITECTURE_OPTIONS.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1.5 px-2 align-middle">
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span
                                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold ${badge.className}`}
                                  >
                                    {badge.label}
                                  </span>
                                  <span className="text-slate-600 dark:text-slate-400">
                                    {isDe ? item.reasonDe : item.reasonEn}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    );
  }
);

ArchitectureAuditSection.displayName = 'ArchitectureAuditSection';
