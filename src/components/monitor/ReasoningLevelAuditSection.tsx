import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Brain,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Pencil,
  Save,
  ShieldCheck,
} from 'lucide-react';
import {
  CheckerRunButton,
  CheckerSourcesBar,
  getCheckerSourceBadgeMeta,
} from './CheckerRowPrimitives';
import { ModelRecord, SheetColumnLayout } from '../../types';
import {
  REASONING_LEVEL_OPTIONS,
  ReasoningLevel,
  ReasoningResolveResponse,
  ReasoningResolveRowInput,
} from '../../types/aaMonitor';
import { Language } from '../../utils/i18n';
import { resolveReasoningFlagsApi } from '../../services/aaMonitorService';
import {
  batchUpdateSheetCells,
  CellUpdateSpec,
  columnIndexToA1,
  formatCellRange,
  GoogleSheetsApiError,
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
    const [editedAaNames, setEditedAaNames] = useState<Record<number, string>>({});
    const [editingAaRows, setEditingAaRows] = useState<Record<number, boolean>>({});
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
          const hasManualAaEdit = Object.prototype.hasOwnProperty.call(
            editedAaNames,
            hit.sheetRowNumber
          );
          const effectiveAaName = hasManualAaEdit
            ? editedAaNames[hit.sheetRowNumber].trim()
            : hit.aaNameNeedsUpdate && hit.suggestedAaModelName
            ? hit.suggestedAaModelName.trim()
            : '';
          const aaNameChanged =
            aaNameColIndex !== null &&
            Boolean(effectiveAaName) &&
            live.aaName !== effectiveAaName;
          const isDuplicateAa = (hit.aaDuplicateCount ?? 0) > 1;
          return {
            hit,
            liveReasoning: live.reasoning,
            liveAaName: live.aaName,
            effectiveLevel,
            effectiveAaName,
            levelChanged,
            aaNameChanged,
            isDuplicateAa,
            isPending: levelChanged || aaNameChanged,
          };
        });
    }, [auditReport, liveStateByRow, editedLevels, editedAaNames, aaNameColIndex]);

    const pendingLevelCount = useMemo(
      () => itemsWithLiveState.filter((e) => e.levelChanged).length,
      [itemsWithLiveState]
    );
    const pendingAaNameCount = useMemo(
      () => itemsWithLiveState.filter((e) => e.aaNameChanged).length,
      [itemsWithLiveState]
    );
    const duplicateAaCount = useMemo(
      () => itemsWithLiveState.filter((e) => e.isDuplicateAa).length,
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
          return itemsWithLiveState.filter((e) => e.aaNameChanged || e.isDuplicateAa);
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
        setEditedAaNames({});
        setEditingAaRows({});
        const nextSel: Record<number, boolean> = {};
        const nextAaSel: Record<number, boolean> = {};
        for (const hit of result.resolved) {
          const live = liveStateByRow.get(hit.sheetRowNumber);
          if (!live) continue;
          if (live.reasoning !== hit.reasoningLevel) {
            nextSel[hit.sheetRowNumber] = true;
          }
          // Auto-select only exact/normalized AA matches; fuzzy matches require manual review
          if (
            hit.aaNameNeedsUpdate &&
            hit.suggestedAaModelName &&
            hit.aaNameMatchType !== 'fuzzy' &&
            live.aaName !== hit.suggestedAaModelName
          ) {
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

    const handleAaNameChange = (rowNum: number, nextName: string) => {
      setEditedAaNames((prev) => ({ ...prev, [rowNum]: nextName }));
      const live = liveStateByRow.get(rowNum);
      const trimmed = nextName.trim();
      const changed = Boolean(trimmed) && (live?.aaName || '') !== trimmed;
      setSelectedAaNameRows((prev) => ({ ...prev, [rowNum]: changed }));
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

        // Optionally write safe or manually edited AA model names into colAaModelName
        if (aaNameColLetter && selectedAaUpdates.length > 0) {
          for (const entry of selectedAaUpdates) {
            if (!entry.effectiveAaName) continue;
            updates.push({
              range: formatCellRange(
                activeSheetTitle,
                `${aaNameColLetter}${entry.hit.sheetRowNumber}`
              ),
              value: entry.effectiveAaName,
            });
          }
        }

        await batchUpdateSheetCells(activeSpreadsheetId, updates, accessToken, 'RAW');
        await onRefreshFromSheets(activeSpreadsheetId);

        const partsDe: string[] = [];
        const partsEn: string[] = [];
        if (headerRowsNeedingRename.length > 0) {
          partsDe.push(`Header → "Reasoning Level"`);
          partsEn.push(`header → "Reasoning Level"`);
        }
        if (selectedLevelUpdates.length > 0) {
          partsDe.push(`${selectedLevelUpdates.length} Reasoning Levels`);
          partsEn.push(`${selectedLevelUpdates.length} reasoning levels`);
        }
        if (selectedAaUpdates.length > 0 && aaNameColLetter) {
          partsDe.push(`${selectedAaUpdates.length} AA-Namen`);
          partsEn.push(`${selectedAaUpdates.length} AA names`);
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
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden w-full min-w-0 max-w-full">
        <div className="px-2.5 py-2 bg-slate-50/90 dark:bg-slate-900/90 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 sm:gap-2 min-w-0 max-w-full">
          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
            <Brain
              className={`w-3.5 h-3.5 shrink-0 ${
                isFullyUpgraded
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-indigo-600 dark:text-indigo-400'
              }`}
            />
            <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug truncate">
              {isDe ? 'Reasoning Level & AA-Namen' : 'Reasoning Level & AA Names'}
            </span>
          </button>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] min-w-0 max-w-full shrink-0">
            {headerRowsNeedingRename.length > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 font-bold whitespace-nowrap">
                Header → Reasoning Level
              </span>
            )}
            {legacyOrMissingCount > 0 && (
              <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap">
                {isDe ? `${legacyOrMissingCount} offen` : `${legacyOrMissingCount} open`}
              </span>
            )}
            <span
              className={`px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${
                isFullyUpgraded
                  ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                  : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
              }`}
            >
              {detailedCount}/{allRows.length} OK
            </span>
            <CheckerRunButton
              lang={lang}
              isRunning={isAuditing}
              disabled={!apiAvailable || !accessToken || allRows.length === 0}
              title={
                !accessToken
                  ? isDe
                    ? 'Bitte zuerst mit Google anmelden'
                    : 'Sign in with Google first'
                  : undefined
              }
              onClick={handleRunAudit}
            />
          </div>
        </div>

        {isExpanded && (
          <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 min-w-0 max-w-full overflow-hidden">
            <CheckerSourcesBar
              lang={lang}
              sources={[
                { label: 'Artificial Analysis', url: 'https://artificialanalysis.ai/' },
                { label: 'GDPx', url: 'https://artificialanalysis.ai/' },
                { label: 'models.dev', url: 'https://models.dev/' },
                { label: 'OpenRouter API', url: 'https://openrouter.ai/models' },
                { label: 'LiteLLM (GitHub)', url: 'https://github.com/BerriAI/litellm' },
              ]}
            />
            <div className="p-2.5 space-y-2.5 min-w-0 max-w-full overflow-hidden">
            {auditError && (
              <div className="flex items-start gap-2 rounded-lg border border-rose-200 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-2 text-[11px] text-rose-800 dark:text-rose-200">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{auditError}</span>
              </div>
            )}

            {auditReport && (
              <>
                {/* Source breakdown & optional AA-Name sync toggle */}
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {Object.entries(auditReport.sourceCounts).map(([src, count]) => {
                      const meta = getCheckerSourceBadgeMeta(src, isDe);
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
                          ? `+ ${pendingAaNameCount} Live-AA-Namen angleichen`
                          : `+ align ${pendingAaNameCount} live AA names`}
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
                        ...(pendingAaNameCount > 0 || duplicateAaCount > 0
                          ? [
                              {
                                key: 'aa_name' as FilterTab,
                                label: isDe
                                  ? `AA-Name (${pendingAaNameCount}${duplicateAaCount > 0 ? ` · ${duplicateAaCount}× doppelt` : ''})`
                                  : `AA Name (${pendingAaNameCount}${duplicateAaCount > 0 ? ` · ${duplicateAaCount} dup` : ''})`,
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
                      const srcMeta = getCheckerSourceBadgeMeta(entry.hit.source, isDe);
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
                                {entry.isDuplicateAa && (
                                  <span
                                    title={
                                      isDe
                                        ? `AA-Name „${entry.liveAaName}“ ist ${entry.hit.aaDuplicateCount}× im Sheet vergeben.`
                                        : `AA name "${entry.liveAaName}" is used ${entry.hit.aaDuplicateCount}× in the Sheet.`
                                    }
                                    className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300"
                                  >
                                    {isDe
                                      ? `AA doppelt (${entry.hit.aaDuplicateCount}×)`
                                      : `AA dup (${entry.hit.aaDuplicateCount}×)`}
                                  </span>
                                )}
                                {aaNameColLetter && (
                                  <button
                                    type="button"
                                    title={
                                      isDe
                                        ? `AA-Name (${aaNameColLetter}${rowNum}) manuell bearbeiten`
                                        : `Edit AA name (${aaNameColLetter}${rowNum})`
                                    }
                                    onClick={() => {
                                      setEditingAaRows((prev) => ({
                                        ...prev,
                                        [rowNum]: !prev[rowNum],
                                      }));
                                      if (!Object.prototype.hasOwnProperty.call(editedAaNames, rowNum)) {
                                        setEditedAaNames((prev) => ({
                                          ...prev,
                                          [rowNum]:
                                            entry.hit.suggestedAaModelName || entry.liveAaName,
                                        }));
                                      }
                                    }}
                                    className="inline-flex items-center gap-0.5 text-[10px] text-slate-400 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                {entry.hit.evidence}
                              </div>

                              {entry.hit.aaContextHint && !entry.aaNameChanged && (
                                <div className="text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 flex items-center gap-1 truncate">
                                  {entry.hit.aaContextUrl ? (
                                    <a
                                      href={entry.hit.aaContextUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="inline-flex items-center gap-0.5 hover:text-indigo-500 hover:underline truncate"
                                    >
                                      <span className="truncate">{entry.hit.aaContextHint}</span>
                                      <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                                    </a>
                                  ) : (
                                    <span className="truncate">{entry.hit.aaContextHint}</span>
                                  )}
                                </div>
                              )}

                              {editingAaRows[rowNum] && aaNameColLetter && (
                                <div className="mt-1 flex items-center gap-1.5">
                                  <span className="text-[10px] font-semibold text-indigo-700 dark:text-indigo-300 shrink-0">
                                    {aaNameColLetter}:
                                  </span>
                                  <input
                                    type="text"
                                    value={editedAaNames[rowNum] ?? ''}
                                    onChange={(e) => handleAaNameChange(rowNum, e.target.value)}
                                    placeholder={isDe ? 'AA-Modellname eingeben…' : 'Enter AA model name…'}
                                    className="flex-1 min-w-0 max-w-xs text-[11px] px-1.5 py-0.5 rounded border border-indigo-300 dark:border-indigo-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-1 focus:ring-indigo-500"
                                  />
                                </div>
                              )}

                              {entry.aaNameChanged && entry.effectiveAaName && !editingAaRows[rowNum] && (
                                <label
                                  className={`mt-1 inline-flex flex-wrap items-center gap-1.5 text-[10px] border rounded px-1.5 py-0.5 cursor-pointer ${
                                    entry.hit.aaNameMatchType === 'fuzzy'
                                      ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/60 text-amber-900 dark:text-amber-200'
                                      : 'bg-indigo-50 dark:bg-indigo-950/40 border-indigo-200 dark:border-indigo-800/60 text-indigo-900 dark:text-indigo-200'
                                  }`}
                                >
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
                                    {entry.effectiveAaName}
                                  </span>
                                  {entry.hit.aaNameMatchType === 'fuzzy' &&
                                    typeof entry.hit.aaNameSimilarity === 'number' && (
                                      <span className="px-1 rounded bg-amber-200/80 dark:bg-amber-900/60 font-bold">
                                        {isDe
                                          ? `~${entry.hit.aaNameSimilarity}% prüfen`
                                          : `~${entry.hit.aaNameSimilarity}% verify`}
                                      </span>
                                    )}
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
          </div>
        )}
      </div>
    );
  }
);

ReasoningLevelAuditSection.displayName = 'ReasoningLevelAuditSection';
