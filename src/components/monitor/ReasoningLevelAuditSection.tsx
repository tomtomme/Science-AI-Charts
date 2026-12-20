import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  ChevronDown,
  ChevronRight,
  Loader2,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ModelRecord, SheetColumnLayout } from '../../types';
import {
  REASONING_LEVEL_OPTIONS,
  ReasoningLevel,
  ReasoningResolveResponse,
  ReasoningResolveRowInput,
  ReasoningResolveSource,
} from '../../types/aaMonitor';
import { Language } from '../../utils/i18n';
import { resolveReasoningFlagsApi } from '../../services/aaMonitorService';
import {
  batchUpdateSheetCells,
  CellUpdateSpec,
  columnIndexToA1,
  GoogleSheetsApiError,
  quoteSheetTitle,
} from '../../services/googleSheetsService';

interface ReasoningLevelAuditSectionProps {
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

type FilterTab = 'pending' | 'all' | 'reasoning' | 'none' | 'aa_name';

function formatCellRange(sheetTitle: string | undefined, cellA1: string): string {
  const trimmed = (sheetTitle || '').trim();
  if (!trimmed) return cellA1;
  return `${quoteSheetTitle(trimmed)}!${cellA1}`;
}

function normalizeCanonicalLevel(raw: string): '' | ReasoningLevel {
  const s = (raw || '').trim().toLowerCase();
  if (!s) return '';
  if (s === 'none') return 'None';
  if (s === 'minimal') return 'Minimal';
  if (s === 'low') return 'Low';
  if (s === 'medium') return 'Medium';
  if (s === 'high') return 'High';
  if (s === 'xhigh') return 'Xhigh';
  if (s === 'max') return 'Max';
  if (s === 'reasoning') return 'Reasoning';
  return '';
}

function getLevelBadgeClass(level: ReasoningLevel): string {
  switch (level) {
    case 'Max':
      return 'bg-purple-100 dark:bg-purple-900/45 text-purple-800 dark:text-purple-200 border-purple-200 dark:border-purple-800';
    case 'Xhigh':
      return 'bg-fuchsia-100 dark:bg-fuchsia-900/45 text-fuchsia-800 dark:text-fuchsia-200 border-fuchsia-200 dark:border-fuchsia-800';
    case 'High':
      return 'bg-indigo-100 dark:bg-indigo-900/45 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800';
    case 'Medium':
      return 'bg-sky-100 dark:bg-sky-900/45 text-sky-800 dark:text-sky-200 border-sky-200 dark:border-sky-800';
    case 'Low':
    case 'Minimal':
      return 'bg-cyan-100 dark:bg-cyan-900/45 text-cyan-800 dark:text-cyan-200 border-cyan-200 dark:border-cyan-800';
    case 'Reasoning':
      return 'bg-violet-100 dark:bg-violet-900/45 text-violet-800 dark:text-violet-200 border-violet-200 dark:border-violet-800';
    case 'None':
    default:
      return 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-300 dark:border-slate-700';
  }
}

function getSourceBadgeMeta(
  source: ReasoningResolveSource,
  isDe: boolean
): { label: string; className: string } {
  switch (source) {
    case 'aa_leaderboard':
      return {
        label: 'AA',
        className: 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-300',
      };
    case 'sheet_aa_tag':
      return {
        label: isDe ? 'AA-Tag' : 'AA Tag',
        className: 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300',
      };
    case 'gdpx':
      return {
        label: 'GDPx',
        className: 'bg-cyan-100 dark:bg-cyan-900/50 text-cyan-800 dark:text-cyan-300',
      };
    case 'aa_page':
      return {
        label: isDe ? 'AA-Seite' : 'AA Page',
        className: 'bg-violet-100 dark:bg-violet-900/50 text-violet-800 dark:text-violet-300',
      };
    case 'models_dev':
      return {
        label: 'models.dev',
        className: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300',
      };
    case 'openrouter':
      return {
        label: 'OpenRouter',
        className: 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300',
      };
    case 'litellm':
      return {
        label: 'LiteLLM',
        className: 'bg-teal-100 dark:bg-teal-900/50 text-teal-800 dark:text-teal-300',
      };
    case 'pre_o1_era':
      return {
        label: '< 09/2024',
        className: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
      };
    case 'sheet_fallback':
    default:
      return {
        label: isDe ? 'Bestand' : 'Sheet',
        className: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
      };
  }
}

export const ReasoningLevelAuditSection: React.FC<ReasoningLevelAuditSectionProps> = React.memo(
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

    const reasoningColIndex =
      typeof columnLayout?.colReasoning === 'number' && columnLayout.colReasoning >= 0
        ? columnLayout.colReasoning
        : null;
    const aaNameColIndex =
      typeof columnLayout?.colAaModelName === 'number' && columnLayout.colAaModelName >= 0
        ? columnLayout.colAaModelName
        : null;
    const reasoningColLetter = reasoningColIndex !== null ? columnIndexToA1(reasoningColIndex) : null;
    const aaNameColLetter = aaNameColIndex !== null ? columnIndexToA1(aaNameColIndex) : null;

    // Detect header rows in colReasoning that still say "Reasoning" instead of "Reasoning Level"
    const headerRowsNeedingRename = useMemo(() => {
      if (reasoningColIndex === null || !rawRows || rawRows.length < 2) return [] as number[];
      const candidates = new Set<number>([1]); // Row 2 (0-based idx 1)
      const histHeaderIdx = Math.max(0, (columnLayout?.historyStartRow ?? 36) - 2);
      if (histHeaderIdx > 1 && histHeaderIdx < rawRows.length) {
        candidates.add(histHeaderIdx);
      }
      const needs: number[] = [];
      for (const idx of candidates) {
        const val = String(rawRows[idx]?.[reasoningColIndex] ?? '').trim();
        if (val.toLowerCase() !== 'reasoning level') {
          needs.push(idx + 1); // 1-based row number
        }
      }
      return needs.sort((a, b) => a - b);
    }, [rawRows, reasoningColIndex, columnLayout?.historyStartRow]);

    // Collect every unique released model row in the Sheet (Future rumor rows stay untouched)
    const { allRows, legacyOrMissingCount, detailedCount } = useMemo(() => {
      const list: ReasoningResolveRowInput[] = [];
      let legacyOrEmpty = 0;
      let detailed = 0;
      const seen = new Set<number>();

      for (const m of models) {
        if (m.isFuture) continue;
        const rowNum = m.sheetRowNumber;
        if (typeof rowNum !== 'number' || rowNum < 3 || seen.has(rowNum)) continue;
        const displayName = (m.displayName || m.name || '').trim();
        if (!displayName) continue;
        seen.add(rowNum);

        const rawReasoning =
          reasoningColIndex !== null
            ? String(rawRows?.[rowNum - 1]?.[reasoningColIndex] ?? '').trim()
            : '';
        const rawAaName =
          aaNameColIndex !== null
            ? String(rawRows?.[rowNum - 1]?.[aaNameColIndex] ?? '').trim()
            : '';

        if (normalizeCanonicalLevel(rawReasoning)) {
          detailed += 1;
        } else {
          legacyOrEmpty += 1;
        }

        list.push({
          sheetRowNumber: rowNum,
          displayName,
          name: m.name || '',
          aaModelName: rawAaName,
          companyName: m.companyName || '',
          releaseDate: m.releaseDate || '',
          currentReasoningCell: rawReasoning,
        });
      }

      list.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
      return { allRows: list, legacyOrMissingCount: legacyOrEmpty, detailedCount: detailed };
    }, [models, rawRows, reasoningColIndex, aaNameColIndex]);

    const [isExpanded, setIsExpanded] = useState(false);
    const [isAuditing, setIsAuditing] = useState(false);
    const [auditError, setAuditError] = useState<string | null>(null);
    const [auditReport, setAuditReport] = useState<ReasoningResolveResponse | null>(null);
    const [selectedRows, setSelectedRows] = useState<Record<number, boolean>>({});
    const [selectedAaNameRows, setSelectedAaNameRows] = useState<Record<number, boolean>>({});
    const [includeAaNameSync, setIncludeAaNameSync] = useState(true);
    const [editedLevels, setEditedLevels] = useState<Record<number, ReasoningLevel>>({});
    const [filterTab, setFilterTab] = useState<FilterTab>('pending');
    const [isWriting, setIsWriting] = useState(false);

    const liveStateByRow = useMemo(() => {
      const map = new Map<number, { reasoning: string; aaName: string }>();
      for (const r of allRows) {
        map.set(r.sheetRowNumber, {
          reasoning: (r.currentReasoningCell || '').trim(),
          aaName: (r.aaModelName || '').trim(),
        });
      }
      return map;
    }, [allRows]);

    const itemsWithLiveState = useMemo(() => {
      if (!auditReport) return [];
      return auditReport.resolved
        .filter((hit) => liveStateByRow.has(hit.sheetRowNumber))
        .map((hit) => {
          const live = liveStateByRow.get(hit.sheetRowNumber)!;
          const effectiveLevel = editedLevels[hit.sheetRowNumber] ?? hit.reasoningLevel;
          const levelChanged = live.reasoning !== effectiveLevel;
          const aaNameChanged =
            aaNameColIndex !== null &&
            Boolean(hit.aaNameNeedsUpdate && hit.suggestedAaModelName) &&
            live.aaName !== hit.suggestedAaModelName;
          return {
            hit,
            liveReasoning: live.reasoning,
            liveAaName: live.aaName,
            effectiveLevel,
            levelChanged,
            aaNameChanged,
            isPending: levelChanged || aaNameChanged,
          };
        });
    }, [auditReport, liveStateByRow, editedLevels, aaNameColIndex]);

    const pendingLevelCount = useMemo(
      () => itemsWithLiveState.filter((e) => e.levelChanged).length,
      [itemsWithLiveState]
    );
    const pendingAaNameCount = useMemo(
      () => itemsWithLiveState.filter((e) => e.aaNameChanged).length,
      [itemsWithLiveState]
    );
    const reasoningCount = useMemo(
      () => itemsWithLiveState.filter((e) => e.effectiveLevel !== 'None').length,
      [itemsWithLiveState]
    );
    const noneCount = useMemo(
      () => itemsWithLiveState.filter((e) => e.effectiveLevel === 'None').length,
      [itemsWithLiveState]
    );

    const filteredEntries = useMemo(() => {
      switch (filterTab) {
        case 'pending':
          return itemsWithLiveState.filter((e) => e.isPending);
        case 'reasoning':
          return itemsWithLiveState.filter((e) => e.effectiveLevel !== 'None');
        case 'none':
          return itemsWithLiveState.filter((e) => e.effectiveLevel === 'None');
        case 'aa_name':
          return itemsWithLiveState.filter((e) => e.aaNameChanged);
        case 'all':
        default:
          return itemsWithLiveState;
      }
    }, [itemsWithLiveState, filterTab]);

    const selectedLevelUpdates = useMemo(() => {
      return itemsWithLiveState.filter(
        (e) => e.levelChanged && Boolean(selectedRows[e.hit.sheetRowNumber])
      );
    }, [itemsWithLiveState, selectedRows]);

    const selectedAaUpdates = useMemo(() => {
      if (!includeAaNameSync) return [];
      return itemsWithLiveState.filter(
        (e) => e.aaNameChanged && Boolean(selectedAaNameRows[e.hit.sheetRowNumber])
      );
    }, [itemsWithLiveState, includeAaNameSync, selectedAaNameRows]);

    const totalCellWrites =
      selectedLevelUpdates.length +
      selectedAaUpdates.length +
      (selectedLevelUpdates.length > 0 || headerRowsNeedingRename.length > 0
        ? headerRowsNeedingRename.length
        : 0);

    const handleRunAudit = async () => {
      if (isAuditing || allRows.length === 0) return;
      setIsAuditing(true);
      setAuditError(null);
      try {
        const result = await resolveReasoningFlagsApi(allRows);
        setAuditReport(result);
        setEditedLevels({});
        const nextSel: Record<number, boolean> = {};
        const nextAaSel: Record<number, boolean> = {};
        for (const hit of result.resolved) {
          const live = liveStateByRow.get(hit.sheetRowNumber);
          if (!live) continue;
          if (live.reasoning !== hit.reasoningLevel) {
            nextSel[hit.sheetRowNumber] = true;
          }
          if (hit.aaNameNeedsUpdate && hit.suggestedAaModelName && live.aaName !== hit.suggestedAaModelName) {
            nextAaSel[hit.sheetRowNumber] = true;
          }
        }
        setSelectedRows(nextSel);
        setSelectedAaNameRows(nextAaSel);
        setFilterTab('pending');
        setIsExpanded(true);
      } catch (err) {
        setAuditError(
          err instanceof Error
            ? err.message
            : isDe
            ? 'Reasoning-Level-Audit fehlgeschlagen.'
            : 'Reasoning Level audit failed.'
        );
      } finally {
        setIsAuditing(false);
      }
    };

    const handleToggleAllFiltered = () => {
      const actionable = filteredEntries.filter((e) => e.levelChanged);
      const allSelected =
        actionable.length > 0 && actionable.every((e) => selectedRows[e.hit.sheetRowNumber]);
      setSelectedRows((prev) => {
        const next = { ...prev };
        for (const e of actionable) {
          next[e.hit.sheetRowNumber] = !allSelected;
        }
        return next;
      });
    };

    const handleLevelChange = (rowNum: number, nextLevel: ReasoningLevel) => {
      setEditedLevels((prev) => ({ ...prev, [rowNum]: nextLevel }));
      const live = liveStateByRow.get(rowNum);
      const changed = (live?.reasoning || '') !== nextLevel;
      setSelectedRows((prev) => ({ ...prev, [rowNum]: changed }));
    };

    const handleWriteToSheet = async () => {
      if (!accessToken || !activeSpreadsheetId || reasoningColIndex === null || !reasoningColLetter) {
        return;
      }
      if (totalCellWrites === 0) return;

      setIsWriting(true);
      setAuditError(null);
      try {
        const updates: CellUpdateSpec[] = [];

        // Rename header Row 2 & Row 35 ("Reasoning" -> "Reasoning Level") in-place
        for (const headerRowNum of headerRowsNeedingRename) {
          updates.push({
            range: formatCellRange(activeSheetTitle, `${reasoningColLetter}${headerRowNum}`),
            value: 'Reasoning Level',
          });
        }

        // Write canonical Reasoning Level cells
        for (const entry of selectedLevelUpdates) {
          updates.push({
            range: formatCellRange(
              activeSheetTitle,
              `${reasoningColLetter}${entry.hit.sheetRowNumber}`
            ),
            value: entry.effectiveLevel,
          });
        }

        // Optionally write safe exact live-AA model names into colAaModelName
        if (aaNameColLetter && selectedAaUpdates.length > 0) {
          for (const entry of selectedAaUpdates) {
            if (!entry.hit.suggestedAaModelName) continue;
            updates.push({
              range: formatCellRange(
                activeSheetTitle,
                `${aaNameColLetter}${entry.hit.sheetRowNumber}`
              ),
              value: entry.hit.suggestedAaModelName,
            });
          }
        }

        await batchUpdateSheetCells(activeSpreadsheetId, updates, accessToken, 'USER_ENTERED');
        await onRefreshFromSheets(activeSpreadsheetId);

        const partsDe: string[] = [];
        const partsEn: string[] = [];
        if (headerRowsNeedingRename.length > 0) {
          partsDe.push(`Header → "Reasoning Level"`);
          partsEn.push(`header → "Reasoning Level"`);
        }
        if (selectedLevelUpdates.length > 0) {
          partsDe.push(`${selectedLevelUpdates.length} Reasoning Levels in Spalte ${reasoningColLetter}`);
          partsEn.push(`${selectedLevelUpdates.length} reasoning levels in col ${reasoningColLetter}`);
        }
        if (selectedAaUpdates.length > 0 && aaNameColLetter) {
          partsDe.push(`${selectedAaUpdates.length} AA-Namen in Spalte ${aaNameColLetter}`);
          partsEn.push(`${selectedAaUpdates.length} AA names in col ${aaNameColLetter}`);
        }

        onWriteSuccess(
          isDe
            ? `Erfolgreich aktualisiert: ${partsDe.join(' · ')}.`
            : `Successfully updated: ${partsEn.join(' · ')}.`
        );
      } catch (err) {
        if (err instanceof GoogleSheetsApiError && err.status === 401) {
          onSheetsAuthExpired?.();
        }
        const msg =
          err instanceof Error
            ? err.message
            : isDe
            ? 'Fehler beim Schreiben der Reasoning Levels.'
            : 'Failed to write Reasoning Levels.';
        setAuditError(msg);
        onWriteError(msg);
      } finally {
        setIsWriting(false);
      }
    };

    if (reasoningColIndex === null || !reasoningColLetter) {
      return null;
    }

    const isFullyUpgraded = legacyOrMissingCount === 0 && headerRowsNeedingRename.length === 0;

    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden">
        <div
          role="button"
          tabIndex={0}
          onClick={() => setIsExpanded((v) => !v)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setIsExpanded((v) => !v);
            }
          }}
          className="w-full flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 bg-slate-50/90 dark:bg-slate-900/90 hover:bg-slate-100/80 dark:hover:bg-slate-800/70 transition-colors cursor-pointer select-none"
        >
          <div className="flex items-center gap-2 min-w-0">
            {isExpanded ? (
              <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
            )}
            <Brain className="w-4 h-4 text-purple-600 dark:text-purple-400 shrink-0" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-slate-900 dark:text-white">
                  {isDe ? 'Reasoning Level & AA-Namen Audit' : 'Reasoning Level & AA Name Audit'}
                </span>
                <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-900/40 text-purple-800 dark:text-purple-200">
                  {isDe ? `Spalte ${reasoningColLetter}` : `Col ${reasoningColLetter}`}
                </span>
                {headerRowsNeedingRename.length > 0 && (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300">
                    {isDe ? 'Header → Reasoning Level' : 'Header → Reasoning Level'}
                  </span>
                )}
                {isFullyUpgraded ? (
                  <span className="inline-flex items-center gap-1 text-[10px] font-semibold px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300">
                    <ShieldCheck className="w-3 h-3" />
                    {detailedCount}/{allRows.length}
                  </span>
                ) : (
                  <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300">
                    {isDe
                      ? `${legacyOrMissingCount} Legacy/Offen`
                      : `${legacyOrMissingCount} legacy/open`}
                  </span>
                )}
              </div>
              <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                {isDe
                  ? `Ersetzt Yes/No in Spalte ${reasoningColLetter} durch genaue AA-Stufen (None, Reasoning, Low, Medium, High, Xhigh, Max) und prüft optional exakte Live-AA-Namen${aaNameColLetter ? ` in Spalte ${aaNameColLetter}` : ''}.`
                  : `Upgrades Yes/No in col ${reasoningColLetter} to granular AA levels (None, Reasoning, Low, Medium, High, Xhigh, Max) and optionally aligns live AA names${aaNameColLetter ? ` in col ${aaNameColLetter}` : ''}.`}
              </p>
            </div>
          </div>

          <div
            className="flex items-center gap-2 shrink-0"
            onClick={(e) => e.stopPropagation()}
          >
            {apiAvailable && (
              <button
                type="button"
                disabled={isAuditing || allRows.length === 0}
                onClick={handleRunAudit}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50"
              >
                {isAuditing ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>
                  {isAuditing
                    ? isDe
                      ? 'Prüfe AA…'
                      : 'Checking AA…'
                    : auditReport
                    ? isDe
                      ? 'Neu prüfen'
                      : 'Re-check'
                    : isDe
                    ? 'Levels prüfen'
                    : 'Audit Levels'}
                </span>
              </button>
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="p-3 space-y-3 border-t border-slate-200 dark:border-slate-800">
            {auditError && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-2 text-[11px] text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{auditError}</span>
              </div>
            )}

            {!auditReport && !isAuditing && (
              <div className="text-xs text-slate-600 dark:text-slate-400 space-y-1.5">
                <p>
                  {isDe
                    ? `Klicke auf „Levels prüfen“, um für alle ${allRows.length} veröffentlichten Modelle das exakte Reasoning-Level (AA.ai Live-API → AA-Spalten-Tags → GDPx → models.dev/OpenRouter/LiteLLM) zu bestimmen. Spalte ${aaNameColLetter || 'AW'} bleibt für das exakte Matching erhalten.`
                    : `Click "Audit Levels" to determine the exact Reasoning Level for all ${allRows.length} released models (AA.ai Live API → AA column tags → GDPx → models.dev/OpenRouter/LiteLLM). Column ${aaNameColLetter || 'AW'} stays intact for exact matching.`}
                </p>
              </div>
            )}

            {auditReport && (
              <>
                {/* Source breakdown & optional AA-Name sync toggle */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {Object.entries(auditReport.sourceCounts).map(([src, count]) => {
                      const meta = getSourceBadgeMeta(src as ReasoningResolveSource, isDe);
                      return (
                        <span
                          key={src}
                          className={`px-1.5 py-0.5 rounded font-semibold ${meta.className}`}
                        >
                          {meta.label}: {count}
                        </span>
                      );
                    })}
                    {auditReport.unresolved.length > 0 && (
                      <span className="px-1.5 py-0.5 rounded font-semibold bg-rose-100 dark:bg-rose-900/40 text-rose-700 dark:text-rose-300">
                        {isDe ? 'Offen' : 'Unresolved'}: {auditReport.unresolved.length}
                      </span>
                    )}
                  </div>

                  {pendingAaNameCount > 0 && aaNameColLetter && (
                    <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={includeAaNameSync}
                        onChange={(e) => setIncludeAaNameSync(e.target.checked)}
                        className="rounded border-slate-300 dark:border-slate-600 text-purple-600 focus:ring-purple-500"
                      />
                      <span>
                        {isDe
                          ? `+ ${pendingAaNameCount} exakte Live-AA-Namen in Spalte ${aaNameColLetter} angleichen`
                          : `+ align ${pendingAaNameCount} exact live AA names in col ${aaNameColLetter}`}
                      </span>
                    </label>
                  )}
                </div>

                {/* Filter tabs + Select All + Write CTA */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        {
                          key: 'pending',
                          label: isDe
                            ? `Ausstehend (${pendingLevelCount + (includeAaNameSync ? pendingAaNameCount : 0)})`
                            : `Pending (${pendingLevelCount + (includeAaNameSync ? pendingAaNameCount : 0)})`,
                        },
                        {
                          key: 'all',
                          label: isDe
                            ? `Alle (${itemsWithLiveState.length})`
                            : `All (${itemsWithLiveState.length})`,
                        },
                        {
                          key: 'reasoning',
                          label: `Reasoning (${reasoningCount})`,
                        },
                        {
                          key: 'none',
                          label: `None (${noneCount})`,
                        },
                        ...(pendingAaNameCount > 0
                          ? [
                              {
                                key: 'aa_name' as FilterTab,
                                label: isDe
                                  ? `AA-Name (${pendingAaNameCount})`
                                  : `AA Name (${pendingAaNameCount})`,
                              },
                            ]
                          : []),
                      ] as Array<{ key: FilterTab; label: string }>
                    ).map((tab) => (
                      <button
                        key={tab.key}
                        type="button"
                        onClick={() => setFilterTab(tab.key)}
                        className={`px-2 py-1 rounded-md text-[11px] font-semibold cursor-pointer transition-colors ${
                          filterTab === tab.key
                            ? 'bg-purple-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleToggleAllFiltered}
                      className="text-[11px] font-semibold text-purple-600 dark:text-purple-400 hover:underline cursor-pointer"
                    >
                      {isDe ? 'Alle umschalten' : 'Toggle all'}
                    </button>

                    {isSheetsConnected && accessToken && (
                      <button
                        type="button"
                        disabled={totalCellWrites === 0 || isWriting}
                        onClick={handleWriteToSheet}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:bg-slate-300 dark:disabled:bg-slate-700 disabled:text-slate-500 disabled:cursor-not-allowed"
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
                            ? `${totalCellWrites} Zelle(n) schreiben`
                            : `Write ${totalCellWrites} cell(s)`}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Review list */}
                {filteredEntries.length === 0 ? (
                  <div className="flex items-center gap-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 px-3 py-2 text-xs text-emerald-800 dark:text-emerald-300">
                    <ShieldCheck className="w-4 h-4 shrink-0" />
                    <span>
                      {isDe
                        ? 'Keine ausstehenden Änderungen in dieser Ansicht.'
                        : 'No pending changes in this view.'}
                    </span>
                  </div>
                ) : (
                  <div className="max-h-80 overflow-y-auto overscroll-contain divide-y divide-slate-100 dark:divide-slate-800 rounded-lg border border-slate-200 dark:border-slate-800">
                    {filteredEntries.map((entry) => {
                      const rowNum = entry.hit.sheetRowNumber;
                      const srcMeta = getSourceBadgeMeta(entry.hit.source, isDe);
                      const isChecked = Boolean(selectedRows[rowNum]);
                      const isAaChecked = Boolean(selectedAaNameRows[rowNum]);
                      return (
                        <div
                          key={rowNum}
                          className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 px-2.5 py-2 bg-white dark:bg-slate-900/40 hover:bg-slate-50 dark:hover:bg-slate-800/40 text-xs"
                        >
                          <div className="flex items-start gap-2 min-w-0 flex-1">
                            <input
                              type="checkbox"
                              disabled={!entry.levelChanged}
                              checked={entry.levelChanged && isChecked}
                              onChange={(e) =>
                                setSelectedRows((prev) => ({
                                  ...prev,
                                  [rowNum]: e.target.checked,
                                }))
                              }
                              className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-purple-600 focus:ring-purple-500 disabled:opacity-40"
                            />
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[10px] text-slate-400">
                                  #{rowNum}
                                </span>
                                <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {entry.hit.displayName}
                                </span>
                                <span
                                  className={`text-[10px] font-semibold px-1.5 py-0.5 rounded ${srcMeta.className}`}
                                >
                                  {srcMeta.label}
                                </span>
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {entry.hit.evidence}
                              </div>

                              {entry.aaNameChanged && entry.hit.suggestedAaModelName && (
                                <label className="mt-1 inline-flex flex-wrap items-center gap-1.5 text-[10px] bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 rounded px-1.5 py-0.5 text-indigo-900 dark:text-indigo-200 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    disabled={!includeAaNameSync}
                                    checked={includeAaNameSync && isAaChecked}
                                    onChange={(e) =>
                                      setSelectedAaNameRows((prev) => ({
                                        ...prev,
                                        [rowNum]: e.target.checked,
                                      }))
                                    }
                                    className="rounded border-indigo-300 dark:border-indigo-600 text-indigo-600"
                                  />
                                  <span className="font-semibold">
                                    {aaNameColLetter}:
                                  </span>
                                  <span className="line-through opacity-70 break-all">
                                    {entry.liveAaName || '—'}
                                  </span>
                                  <span>→</span>
                                  <span className="font-semibold break-all">
                                    {entry.hit.suggestedAaModelName}
                                  </span>
                                </label>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0 pl-6 sm:pl-0">
                            {entry.liveReasoning && entry.levelChanged && (
                              <span className="text-[10px] font-mono text-slate-400 line-through">
                                {entry.liveReasoning}
                              </span>
                            )}
                            <select
                              aria-label={`Reasoning Level for ${entry.hit.displayName}`}
                              value={entry.effectiveLevel}
                              onChange={(e) =>
                                handleLevelChange(rowNum, e.target.value as ReasoningLevel)
                              }
                              className={`text-[11px] font-bold px-2 py-1 rounded-md border cursor-pointer focus:outline-none focus:ring-2 focus:ring-purple-500 ${getLevelBadgeClass(
                                entry.effectiveLevel
                              )}`}
                            >
                              {REASONING_LEVEL_OPTIONS.map((opt) => (
                                <option
                                  key={opt}
                                  value={opt}
                                  className="bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
                                >
                                  {opt}
                                </option>
                              ))}
                            </select>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {auditReport.unresolved.length > 0 && (
                  <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900/60 rounded-lg px-2.5 py-2">
                    <span className="font-semibold">
                      {isDe ? 'Nicht eindeutig ermittelt:' : 'Unresolved:'}{' '}
                    </span>
                    {auditReport.unresolved
                      .slice(0, 8)
                      .map((u) => `${u.displayName} (#${u.sheetRowNumber})`)
                      .join(', ')}
                    {auditReport.unresolved.length > 8
                      ? ` (+${auditReport.unresolved.length - 8})`
                      : ''}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  }
);

ReasoningLevelAuditSection.displayName = 'ReasoningLevelAuditSection';
