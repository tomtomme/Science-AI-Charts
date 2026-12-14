import React, { useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Globe,
  RefreshCw,
  Save,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  PlusCircle,
  GitCompareArrows,
} from 'lucide-react';
import { ModelRecord, SheetColumnLayout } from '../../types';
import {
  FutureRumorConfidence,
  FutureRumorDiffUpdate,
  FutureRumorModel,
  FutureRumorsReport,
} from '../../types/futureRumors';
import { Language } from '../../utils/i18n';
import { toSafeHttpUrl } from '../../utils/urlSafety';
import {
  applyFutureRumorDiffUpdatesToSheet,
  applyLiveImputationToFutureRumor,
  findExistingFutureRowRange,
  requestFutureRumorsResearch,
  resolveLabDefaultsForRumor,
  syncFutureModelRename,
  writeFutureRumorsToSheet,
} from '../../services/futureRumorsService';
import {
  DEFAULT_FUTURE_CORE_ANCHOR_KEYS,
  fitLiveImputationsFromRows,
} from '../../services/imputationSetupService';
import { GoogleSheetsApiError } from '../../services/googleSheetsService';
import type { FutureEstimatedScores } from '../../types/futureRumors';
import { TOP_LLM_RUMOR_SOURCES } from '../../data/futureRumorSources';

const CORE_ANCHOR_SET = new Set<keyof FutureEstimatedScores>(DEFAULT_FUTURE_CORE_ANCHOR_KEYS);

const FORECAST_BENCH_FIELDS: Array<{
  key: keyof FutureEstimatedScores;
  shortDe: string;
  shortEn: string;
}> = [
  { key: 'iq', shortDe: 'IQ', shortEn: 'IQ' },
  { key: 'nonHallucination', shortDe: 'Fakt.', shortEn: 'NonH' },
  { key: 'scienceKnowledge', shortDe: 'Wiss.', shortEn: 'Sci' },
  { key: 'integrity', shortDe: 'Integ.', shortEn: 'Integ' },
  { key: 'diagnostics', shortDe: 'Diag.', shortEn: 'Diag' },
  { key: 'excelAnalyst', shortDe: 'Excel', shortEn: 'Excel' },
  { key: 'gdpx', shortDe: 'GDPx', shortEn: 'GDPx' },
  { key: 'vals', shortDe: 'Vals', shortEn: 'Vals' },
];

interface FutureRumorsSectionProps {
  lang: Language;
  models: ModelRecord[];
  rawRows?: string[][];
  columnLayout?: SheetColumnLayout;
  firstReleasedHistoryRow: number;
  activeSpreadsheetId: string;
  activeSheetId?: number;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  onRefreshFromSheets?: () => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
}

export const FutureRumorsSection: React.FC<FutureRumorsSectionProps> = React.memo(
  ({
    lang,
    models,
    rawRows,
    columnLayout,
    firstReleasedHistoryRow,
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
    const isDe = lang === 'de';
    const [isExpanded, setIsExpanded] = useState(false);
    const [isResearching, setIsResearching] = useState(false);
    const [researchError, setResearchError] = useState<string | null>(null);
    const [report, setReport] = useState<FutureRumorsReport | null>(null);
    const [editableModels, setEditableModels] = useState<FutureRumorModel[]>([]);
    const [selectedModelIds, setSelectedModelIds] = useState<Record<string, boolean>>({});
    const [editableUpdates, setEditableUpdates] = useState<FutureRumorDiffUpdate[]>([]);
    const [selectedUpdateIds, setSelectedUpdateIds] = useState<Record<string, boolean>>({});
    const [confirmingWrite, setConfirmingWrite] = useState(false);
    const [isWriting, setIsWriting] = useState(false);
    const [hasWrittenCurrentReport, setHasWrittenCurrentReport] = useState(false);

    const existingFutureRange = useMemo(
      () =>
        findExistingFutureRowRange(
          models,
          firstReleasedHistoryRow,
          Math.max(36, columnLayout?.historyStartRow || 36)
        ),
      [models, firstReleasedHistoryRow, columnLayout?.historyStartRow]
    );

    const existingFutureModels = useMemo(
      () =>
        models
          .filter((m) => Boolean(m.isFuture))
          .sort((a, b) => (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999)),
      [models]
    );

    const selectedModels = useMemo(
      () =>
        editableModels.filter(
          (m) => selectedModelIds[m.id] && m.modelName.trim() && m.companyName.trim()
        ),
      [editableModels, selectedModelIds]
    );

    const selectedUpdates = useMemo(
      () => editableUpdates.filter((u) => selectedUpdateIds[u.id]),
      [editableUpdates, selectedUpdateIds]
    );

    const totalActionCount = selectedModels.length + selectedUpdates.length;

    const liveImputationCtx = useMemo(
      () => (rawRows && rawRows.length > 0 ? fitLiveImputationsFromRows(rawRows, columnLayout) : null),
      [rawRows, columnLayout]
    );

    const handleRunResearch = async () => {
      setIsExpanded(true);
      setIsResearching(true);
      setResearchError(null);
      setConfirmingWrite(false);
      setHasWrittenCurrentReport(false);
      try {
        const nextReport = await requestFutureRumorsResearch(models, rawRows, columnLayout, 10);
        const releasedOnly = models.filter((m) => !m.isFuture);
        const hydratedModels = nextReport.models.map((m) => {
          const defaults = resolveLabDefaultsForRumor(m, releasedOnly);
          return applyLiveImputationToFutureRumor(
            {
              ...m,
              dePrice: m.dePrice ?? defaults.dePrice,
              usPrice: m.usPrice ?? defaults.usPrice,
            },
            liveImputationCtx
          );
        });
        setReport(nextReport);
        setEditableModels(hydratedModels);
        setEditableUpdates(nextReport.updates || []);

        const initialModelSel: Record<string, boolean> = {};
        for (const m of hydratedModels) {
          initialModelSel[m.id] = true;
        }
        setSelectedModelIds(initialModelSel);

        const initialUpdateSel: Record<string, boolean> = {};
        for (const u of nextReport.updates || []) {
          initialUpdateSel[u.id] = true;
        }
        setSelectedUpdateIds(initialUpdateSel);
      } catch (err) {
        setResearchError(
          err instanceof Error
            ? err.message
            : isDe
            ? 'Recherche der Gerüchteküche fehlgeschlagen.'
            : 'Future rumors research failed.'
        );
      } finally {
        setIsResearching(false);
      }
    };

    const handleFieldChange = (
      id: string,
      field: keyof Pick<
        FutureRumorModel,
        | 'modelName'
        | 'companyName'
        | 'expectedWindow'
        | 'estimatedReleaseDate'
        | 'storyline'
        | 'sourceUrl'
        | 'dePrice'
        | 'usPrice'
        | 'chatUrl'
        | 'apiUrl'
      >,
      value: string
    ) => {
      setHasWrittenCurrentReport(false);
      setEditableModels((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          if (field === 'modelName') {
            return syncFutureModelRename(item, value);
          }
          const updated: FutureRumorModel = { ...item, [field]: value };
          if (field === 'companyName') {
            return applyLiveImputationToFutureRumor(updated, liveImputationCtx);
          }
          return updated;
        })
      );
    };

    const handleUpdateFieldChange = (
      id: string,
      field: keyof Pick<
        FutureRumorDiffUpdate,
        | 'proposedModelName'
        | 'proposedCompanyName'
        | 'proposedReleaseDate'
        | 'proposedStoryline'
        | 'proposedDePrice'
        | 'proposedUsPrice'
        | 'proposedChatUrl'
        | 'proposedApiUrl'
      >,
      value: string
    ) => {
      setHasWrittenCurrentReport(false);
      setEditableUpdates((prev) =>
        prev.map((item) => (item.id === id ? { ...item, [field]: value } : item))
      );
    };

    const handleEstimatedScoreChange = (
      id: string,
      key: keyof FutureEstimatedScores,
      rawVal: string
    ) => {
      setHasWrittenCurrentReport(false);
      const cleaned = rawVal.trim().replace(',', '.');
      const parsed = cleaned === '' ? null : Number(cleaned);
      const validVal = parsed !== null && Number.isFinite(parsed) ? parsed : null;
      setEditableModels((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          const anchorSet = new Set<keyof FutureEstimatedScores>(
            item.rawAnchorKeys && item.rawAnchorKeys.length > 0
              ? item.rawAnchorKeys
              : DEFAULT_FUTURE_CORE_ANCHOR_KEYS
          );
          if (CORE_ANCHOR_SET.has(key)) {
            anchorSet.add(key);
          } else if (validVal !== null) {
            anchorSet.add(key);
          } else {
            anchorSet.delete(key);
          }
          const nextItem: FutureRumorModel = {
            ...item,
            rawAnchorKeys: Array.from(anchorSet),
            estimatedScores: {
              ...item.estimatedScores,
              [key]: validVal,
            },
          };
          return applyLiveImputationToFutureRumor(nextItem, liveImputationCtx);
        })
      );
    };

    const handleConfirmApply = async () => {
      if (!accessToken || !isSheetsConnected || activeSheetId === undefined || !columnLayout) {
        onWriteError(
          isDe
            ? 'Bitte zuerst oben mit Google Sheets verbinden.'
            : 'Please connect to Google Sheets first.'
        );
        return;
      }
      if (totalActionCount === 0) return;

      setIsWriting(true);
      setResearchError(null);
      try {
        const sheetTitle = activeSheetTitle || 'Sheet1';
        const summaryParts: string[] = [];

        // 1. Apply checked diff updates in-place on existing future rows (0 rows deleted!)
        if (selectedUpdates.length > 0) {
          const updRes = await applyFutureRumorDiffUpdatesToSheet({
            spreadsheetId: activeSpreadsheetId,
            sheetTitle,
            layout: columnLayout,
            updates: selectedUpdates,
            accessToken,
            rawRows,
          });
          if (updRes.updatedRowCount > 0) {
            summaryParts.push(
              isDe
                ? `${updRes.updatedRowCount} bestehende Zukunfts-Zeile(n) aktualisiert (${updRes.totalUpdatedCells} Zellen)`
                : `updated ${updRes.updatedRowCount} existing future row(s) (${updRes.totalUpdatedCells} cells)`
            );
          }
        }

        // 2. Insert checked NEW future models chronologically by date (newer higher up, non-destructive!)
        if (selectedModels.length > 0) {
          const updatedDateByRow = new Map<number, string>();
          for (const upd of selectedUpdates) {
            if (/^\d{4}-\d{2}-\d{2}$/.test((upd.proposedReleaseDate || '').trim())) {
              updatedDateByRow.set(upd.sheetRowNumber, upd.proposedReleaseDate.trim());
            }
          }
          const existingFutureRows = existingFutureModels
            .filter((m) => typeof m.sheetRowNumber === 'number')
            .map((m) => ({
              sheetRowNumber: m.sheetRowNumber as number,
              releaseDate: updatedDateByRow.get(m.sheetRowNumber as number) || m.releaseDate || m.expectedRelease || null,
            }));

          const addRes = await writeFutureRumorsToSheet({
            spreadsheetId: activeSpreadsheetId,
            sheetId: activeSheetId,
            sheetTitle,
            layout: columnLayout,
            firstReleasedHistoryRow,
            existingFutureRange,
            existingFutureRows,
            replaceExisting: false,
            rumors: selectedModels,
            releasedModels: models.filter((m) => !m.isFuture),
            accessToken,
          });
          const rowsLabel =
            addRes.insertedRows.length <= 4
              ? addRes.insertedRows.join(', ')
              : `${addRes.insertedStartRow}–${addRes.insertedEndRow}`;
          summaryParts.push(
            isDe
              ? `${selectedModels.length} neue Zukunfts-Prognose(n) chronologisch in Zeile(n) ${rowsLabel} einsortiert`
              : `inserted ${selectedModels.length} new future forecast(s) chronologically at row(s) ${rowsLabel}`
          );
        }

        setConfirmingWrite(false);
        setHasWrittenCurrentReport(true);
        onWriteSuccess(
          summaryParts.length > 0
            ? isDe
              ? `Zukunfts-Modelle ergänzt (nichts gelöscht): ${summaryParts.join(' · ')}.`
              : `Future models updated (non-destructive): ${summaryParts.join(' · ')}.`
            : isDe
            ? 'Keine Änderungen zum Schreiben vorhanden.'
            : 'No changes to write.'
        );
        if (onRefreshFromSheets) {
          await onRefreshFromSheets();
        }
      } catch (err) {
        if (err instanceof GoogleSheetsApiError && err.isAuthError) {
          onSheetsAuthExpired?.();
        }
        const msg =
          err instanceof Error
            ? err.message
            : isDe
            ? 'Schreiben der Zukunfts-Modelle ins Sheet fehlgeschlagen.'
            : 'Failed to write future models to Sheet.';
        setResearchError(msg);
        onWriteError(msg);
      } finally {
        setIsWriting(false);
      }
    };

    const renderConfidenceBadge = (conf: FutureRumorConfidence) => {
      if (conf === 'high') {
        return (
          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
            {isDe ? 'Starkes Indiz' : 'High Signal'}
          </span>
        );
      }
      if (conf === 'medium') {
        return (
          <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
            {isDe ? 'Plausibel' : 'Medium'}
          </span>
        );
      }
      return (
        <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800/70">
          {isDe ? 'Spekulativ' : 'Speculative'}
        </span>
      );
    };


    return (
      <div className="rounded-lg border border-violet-200/80 dark:border-violet-900/60 bg-violet-50/40 dark:bg-violet-950/15 overflow-hidden">
        {/* Section Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="flex items-center gap-2 text-left min-w-0 flex-1 cursor-pointer group"
          >
            {isExpanded ? (
              <ChevronDown className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
            ) : (
              <ChevronRight className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
            )}
            <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-400 shrink-0" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-bold text-slate-900 dark:text-white group-hover:text-violet-700 dark:group-hover:text-violet-300 transition-colors">
                  {isDe ? 'Zukunfts-Modelle & Prognosen' : 'Future Models & Forecasts'}
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300">
                  {existingFutureModels.length}
                </span>
              </div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => void handleRunResearch()}
            disabled={isResearching || isWriting}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-violet-600 hover:bg-violet-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer disabled:opacity-55 shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${isResearching ? 'animate-spin' : ''}`} />
            <span>
              {isResearching
                ? isDe
                  ? 'Recherchiere…'
                  : 'Researching…'
                : report
                ? isDe
                  ? 'Neu prüfen'
                  : 'Re-check'
                : isDe
                ? 'Prüfen'
                : 'Check'}
            </span>
          </button>
        </div>

        {/* Expanded Body */}
        {isExpanded && (
          <div className="px-3 pb-3 pt-1.5 border-t border-violet-200/70 dark:border-violet-900/50 space-y-2.5">
            {/* Existing future models summary in Sheet */}
            {existingFutureModels.length > 0 && (
              <div className="text-[11px] text-slate-600 dark:text-slate-400 bg-white/70 dark:bg-slate-900/50 rounded-md px-2 py-1 border border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {isDe ? 'Im Sheet:' : 'In Sheet:'}
                </span>
                {existingFutureModels.map((m) => (
                  <span
                    key={m.id}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-100/80 dark:bg-violet-950/60 text-violet-800 dark:text-violet-200 font-mono text-[10px]"
                  >
                    {m.flag} {m.displayName}
                    {m.releaseDate ? ` ${m.releaseDate}` : ''}
                    {m.sheetRowNumber ? ` #${m.sheetRowNumber}` : ''}
                  </span>
                ))}
              </div>
            )}

            {researchError && (
              <div className="flex items-start gap-2 rounded-md border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-2 text-xs text-rose-700 dark:text-rose-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{researchError}</span>
              </div>
            )}

            {/* Compact Linked Sources Bar */}
            <div className="rounded-md border border-slate-200/90 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 px-2.5 py-2">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="inline-flex items-center gap-1 font-semibold text-slate-600 dark:text-slate-300 mr-1 shrink-0">
                  <Globe className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                  {isDe ? 'Quellen:' : 'Sources:'}
                </span>
                {(report?.sources || TOP_LLM_RUMOR_SOURCES).map((src) => {
                  const safeUrl = toSafeHttpUrl(src.url);
                  const hasLive = typeof src.signalCount === 'number' && src.signalCount > 0;
                  return safeUrl ? (
                    <a
                      key={src.id}
                      href={safeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      title={isDe ? src.descriptionDe : src.descriptionEn}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-violet-400 hover:text-violet-700 dark:hover:text-violet-300 transition-colors"
                    >
                      <span>{src.name}</span>
                      {hasLive && (
                        <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold">
                          ({src.signalCount})
                        </span>
                      )}
                      <ExternalLink className="w-2.5 h-2.5 opacity-60 shrink-0" />
                    </a>
                  ) : (
                    <span
                      key={src.id}
                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200"
                    >
                      {src.name}
                    </span>
                  );
                })}
              </div>
            </div>

            {/* Section 1: Concrete Diff Updates for EXISTING Future Models */}
            {report && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="inline-flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-300">
                    <GitCompareArrows className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isDe
                        ? `Diffs für bestehende Zukunfts-Modelle (${selectedUpdates.length}/${editableUpdates.length})`
                        : `Diffs for Existing Future Models (${selectedUpdates.length}/${editableUpdates.length})`}
                    </span>
                  </div>
                  {editableUpdates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected = selectedUpdates.length === editableUpdates.length;
                        const next: Record<string, boolean> = {};
                        for (const u of editableUpdates) next[u.id] = !allSelected;
                        setHasWrittenCurrentReport(false);
                        setSelectedUpdateIds(next);
                      }}
                      className="text-amber-700 dark:text-amber-300 font-semibold hover:underline cursor-pointer"
                    >
                      {selectedUpdates.length === editableUpdates.length
                        ? isDe
                          ? 'Keine'
                          : 'None'
                        : isDe
                        ? 'Alle'
                        : 'All'}
                    </button>
                  )}
                </div>

                {editableUpdates.length === 0 ? (
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 bg-white/70 dark:bg-slate-900/50 rounded-md px-2.5 py-1.5 border border-slate-200/80 dark:border-slate-800">
                    {existingFutureModels.length > 0
                      ? isDe
                        ? `Alle ${existingFutureModels.length} bestehenden Zukunfts-Modelle im Sheet sind aktuell — keine neuen Änderungen bei Datum, Codename oder Gerüchtelage gefunden.`
                        : `All ${existingFutureModels.length} existing future models in the Sheet are up to date — no new date, codename, or rumor changes detected.`
                      : isDe
                      ? 'Noch keine bestehenden Zukunfts-Modelle im Sheet vorhanden.'
                      : 'No existing future models in the Sheet yet.'}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {editableUpdates.map((upd) => {
                      const checked = Boolean(selectedUpdateIds[upd.id]);
                      const safeUrl = toSafeHttpUrl(upd.sourceUrl);
                      return (
                        <div
                          key={upd.id}
                          className={`rounded-md border p-2 transition-colors ${
                            checked
                              ? 'bg-amber-50/50 dark:bg-amber-950/20 border-amber-300/90 dark:border-amber-800/70'
                              : 'bg-slate-50/70 dark:bg-slate-950/40 border-slate-200 dark:border-slate-800 opacity-60'
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setHasWrittenCurrentReport(false);
                                setSelectedUpdateIds((prev) => ({
                                  ...prev,
                                  [upd.id]: e.target.checked,
                                }));
                              }}
                              className="mt-1 rounded border-slate-300 accent-amber-600 cursor-pointer shrink-0"
                              aria-label={upd.existingModelName}
                            />
                            <div className="flex-1 min-w-0 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                                <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 font-bold">
                                  #{upd.sheetRowNumber}
                                </span>
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {upd.existingModelName}
                                </span>
                                {renderConfidenceBadge(upd.confidence)}
                                <span className="text-[11px] text-amber-800 dark:text-amber-300">
                                  {upd.changeSummary}
                                </span>
                                {safeUrl && (
                                  <a
                                    href={safeUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                                  >
                                    <span>{upd.sourceName}</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>

                              <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px]">
                                <label className="flex flex-col gap-0.5">
                                  <span className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                                    <span>{isDe ? 'Name / Codename:' : 'Name / Codename:'}</span>
                                    {upd.changedFields.includes('modelName') && (
                                      <span className="text-amber-700 dark:text-amber-300 font-mono truncate">
                                        {upd.existingModelName} <ArrowRight className="inline w-2.5 h-2.5" />
                                      </span>
                                    )}
                                  </span>
                                  <input
                                    type="text"
                                    value={upd.proposedModelName}
                                    onChange={(e) =>
                                      handleUpdateFieldChange(upd.id, 'proposedModelName', e.target.value)
                                    }
                                    className="px-1.5 py-0.5 text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                                  />
                                </label>

                                <label className="flex flex-col gap-0.5">
                                  <span className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                                    <span>{isDe ? 'Hersteller:' : 'Company:'}</span>
                                    {upd.changedFields.includes('companyName') && (
                                      <span className="text-amber-700 dark:text-amber-300 font-mono truncate">
                                        {upd.existingCompanyName || '—'} <ArrowRight className="inline w-2.5 h-2.5" />
                                      </span>
                                    )}
                                  </span>
                                  <input
                                    type="text"
                                    value={upd.proposedCompanyName}
                                    onChange={(e) =>
                                      handleUpdateFieldChange(upd.id, 'proposedCompanyName', e.target.value)
                                    }
                                    className="px-1.5 py-0.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                                  />
                                </label>

                                <label className="flex flex-col gap-0.5">
                                  <span className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                                    <span>{isDe ? 'Datum:' : 'Date:'}</span>
                                    {upd.changedFields.includes('estimatedReleaseDate') && (
                                      <span className="text-amber-700 dark:text-amber-300 font-mono">
                                        {upd.existingReleaseDate || '—'} <ArrowRight className="inline w-2.5 h-2.5" />
                                      </span>
                                    )}
                                  </span>
                                  <input
                                    type="date"
                                    value={upd.proposedReleaseDate}
                                    onChange={(e) =>
                                      handleUpdateFieldChange(upd.id, 'proposedReleaseDate', e.target.value)
                                    }
                                    className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                                  />
                                </label>
                              </div>

                              <input
                                type="text"
                                value={upd.proposedStoryline}
                                onChange={(e) =>
                                  handleUpdateFieldChange(upd.id, 'proposedStoryline', e.target.value)
                                }
                                className="w-full px-1.5 py-0.5 text-[11px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200"
                                aria-label="Updated storyline"
                              />

                              {(upd.changedFields.includes('dePrice') ||
                                upd.changedFields.includes('usPrice') ||
                                upd.proposedDePrice ||
                                upd.proposedUsPrice) && (
                                <div className="grid grid-cols-2 gap-1.5">
                                  <label className="flex flex-col gap-0.5">
                                    <span className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                                      <span>{isDe ? 'Preis DE:' : 'DE Price:'}</span>
                                      {upd.changedFields.includes('dePrice') && (
                                        <span className="text-amber-700 dark:text-amber-300 font-mono">
                                          {upd.existingDePrice || '—'} <ArrowRight className="inline w-2.5 h-2.5" />
                                        </span>
                                      )}
                                    </span>
                                    <input
                                      type="text"
                                      value={upd.proposedDePrice ?? ''}
                                      placeholder={isDe ? 'z. B. 14-22€ (leer = frei)' : 'e.g. 14-22€ (blank = free)'}
                                      onChange={(e) =>
                                        handleUpdateFieldChange(upd.id, 'proposedDePrice', e.target.value)
                                      }
                                      className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                                    />
                                  </label>
                                  <label className="flex flex-col gap-0.5">
                                    <span className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                                      <span>{isDe ? 'Preis US:' : 'US Price:'}</span>
                                      {upd.changedFields.includes('usPrice') && (
                                        <span className="text-amber-700 dark:text-amber-300 font-mono">
                                          {upd.existingUsPrice || '—'} <ArrowRight className="inline w-2.5 h-2.5" />
                                        </span>
                                      )}
                                    </span>
                                    <input
                                      type="text"
                                      value={upd.proposedUsPrice ?? ''}
                                      placeholder={isDe ? 'z. B. $17-20 (leer = frei)' : 'e.g. $17-20 (blank = free)'}
                                      onChange={(e) =>
                                        handleUpdateFieldChange(upd.id, 'proposedUsPrice', e.target.value)
                                      }
                                      className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                                    />
                                  </label>
                                </div>
                              )}

                              {(upd.changedFields.includes('chatUrl') ||
                                upd.changedFields.includes('apiUrl') ||
                                upd.proposedChatUrl ||
                                upd.proposedApiUrl) && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                  <input
                                    type="url"
                                    value={upd.proposedChatUrl ?? ''}
                                    placeholder="Chat URL (AF)"
                                    onChange={(e) =>
                                      handleUpdateFieldChange(upd.id, 'proposedChatUrl', e.target.value)
                                    }
                                    className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                                  />
                                  <input
                                    type="url"
                                    value={upd.proposedApiUrl ?? ''}
                                    placeholder="API URL (AG)"
                                    onChange={(e) =>
                                      handleUpdateFieldChange(upd.id, 'proposedApiUrl', e.target.value)
                                    }
                                    className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                                  />
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Section 2: Strictly NEW Future Models to Append */}
            {report && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="inline-flex items-center gap-1.5 font-bold text-violet-800 dark:text-violet-300">
                    <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isDe
                        ? `Neue Zukunfts-Modelle zum Ergänzen (${selectedModels.length}/${editableModels.length})`
                        : `New Future Models to Append (${selectedModels.length}/${editableModels.length})`}
                    </span>
                  </div>
                  {editableModels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected = selectedModels.length === editableModels.length;
                        const next: Record<string, boolean> = {};
                        for (const m of editableModels) next[m.id] = !allSelected;
                        setHasWrittenCurrentReport(false);
                        setSelectedModelIds(next);
                      }}
                      className="text-violet-700 dark:text-violet-300 font-semibold hover:underline cursor-pointer"
                    >
                      {selectedModels.length === editableModels.length
                        ? isDe
                          ? 'Keine'
                          : 'None'
                        : isDe
                        ? 'Alle'
                        : 'All'}
                    </button>
                  )}
                </div>

                {editableModels.length === 0 ? (
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 bg-white/70 dark:bg-slate-900/50 rounded-md px-2.5 py-1.5 border border-slate-200/80 dark:border-slate-800">
                    {isDe
                      ? `Keine weiteren neuen Zukunfts-Modelle über die bestehenden ${existingFutureModels.length} hinaus gefunden.`
                      : `No additional new future models found beyond the ${existingFutureModels.length} already in the Sheet.`}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[420px] overflow-y-auto pr-0.5">
                    {editableModels.map((item, idx) => {
                      const checked = Boolean(selectedModelIds[item.id]);
                      const safeSourceUrl = toSafeHttpUrl(item.sourceUrl);
                      return (
                        <div
                          key={item.id}
                          className={`rounded-md border p-2 transition-colors ${
                            checked
                              ? 'bg-white dark:bg-slate-900 border-violet-300/80 dark:border-violet-800/70'
                              : 'bg-slate-50/70 dark:bg-slate-950/40 border-slate-200 dark:border-slate-800 opacity-60'
                          }`}
                        >
                          <div className="flex items-start gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setHasWrittenCurrentReport(false);
                                setSelectedModelIds((prev) => ({
                                  ...prev,
                                  [item.id]: e.target.checked,
                                }));
                              }}
                              className="mt-1 rounded border-slate-300 accent-violet-600 cursor-pointer shrink-0"
                              aria-label={item.modelName}
                            />

                            <div className="flex-1 min-w-0 space-y-1.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-[10px] text-slate-400">
                                  +{idx + 1}
                                </span>
                                <span className="text-sm">{item.flag}</span>
                                <input
                                  type="text"
                                  value={item.modelName}
                                  onChange={(e) =>
                                    handleFieldChange(item.id, 'modelName', e.target.value)
                                  }
                                  className="px-1.5 py-0.5 text-xs font-bold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white w-36 sm:w-44"
                                  aria-label={isDe ? 'Modellname' : 'Model name'}
                                />
                                <input
                                  type="text"
                                  value={item.companyName}
                                  onChange={(e) =>
                                    handleFieldChange(item.id, 'companyName', e.target.value)
                                  }
                                  className="px-1.5 py-0.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200 w-24 sm:w-28"
                                  aria-label={isDe ? 'Hersteller' : 'Company'}
                                />
                                <input
                                  type="date"
                                  value={item.estimatedReleaseDate}
                                  onChange={(e) =>
                                    handleFieldChange(item.id, 'estimatedReleaseDate', e.target.value)
                                  }
                                  title={isDe ? 'Geschätztes Erscheinungsdatum' : 'Estimated release date'}
                                  className="px-1.5 py-0.5 text-[11px] font-mono bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 rounded text-violet-800 dark:text-violet-200"
                                  aria-label={isDe ? 'Geschätztes Erscheinungsdatum' : 'Estimated release date'}
                                />
                                <input
                                  type="text"
                                  value={item.expectedWindow}
                                  onChange={(e) =>
                                    handleFieldChange(item.id, 'expectedWindow', e.target.value)
                                  }
                                  className="px-1.5 py-0.5 text-[11px] font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-600 dark:text-slate-300 w-20"
                                  aria-label={isDe ? 'Zeitfenster' : 'Window'}
                                />
                                <input
                                  type="text"
                                  value={item.dePrice ?? ''}
                                  onChange={(e) =>
                                    handleFieldChange(item.id, 'dePrice', e.target.value)
                                  }
                                  placeholder={isDe ? 'DE € (frei)' : 'DE € (free)'}
                                  title={isDe ? 'Geschätzter DE-Monatspreis (Spalte AJ, leer = kostenlos)' : 'Estimated DE monthly price (Col AJ, blank = free)'}
                                  className="px-1.5 py-0.5 text-[11px] font-mono bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 rounded text-emerald-800 dark:text-emerald-200 w-24"
                                  aria-label={isDe ? 'Geschätzter DE-Preis' : 'Estimated DE price'}
                                />
                                <input
                                  type="text"
                                  value={item.usPrice ?? ''}
                                  onChange={(e) =>
                                    handleFieldChange(item.id, 'usPrice', e.target.value)
                                  }
                                  placeholder={isDe ? 'US $ (frei)' : 'US $ (free)'}
                                  title={isDe ? 'Geschätzter US-Monatspreis (Spalte AK, leer = kostenlos)' : 'Estimated US monthly price (Col AK, blank = free)'}
                                  className="px-1.5 py-0.5 text-[11px] font-mono bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 rounded text-emerald-800 dark:text-emerald-200 w-24"
                                  aria-label={isDe ? 'Geschätzter US-Preis' : 'Estimated US price'}
                                />
                                {item.estimatedNewScore !== null && (
                                  <span
                                    className="px-1.5 py-0.5 rounded font-mono text-[11px] font-bold bg-slate-900 dark:bg-slate-200 text-slate-100 dark:text-slate-900 border border-slate-400/60 shadow-2xs tabular-nums"
                                    title={
                                      item.forecastBasis
                                        ? `${isDe ? 'Prognose-Basis' : 'Forecast basis'}: ${item.forecastBasis}`
                                        : isDe
                                        ? 'Prognostizierte Finale Punktzahl'
                                        : 'Projected Final Score'
                                    }
                                  >
                                    ~{item.estimatedNewScore.toFixed(1)} Final
                                  </span>
                                )}
                                {renderConfidenceBadge(item.confidence)}
                                {safeSourceUrl && (
                                  <a
                                    href={safeSourceUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                                  >
                                    <span>{item.sourceName}</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                )}
                              </div>

                              {/* Core anchors (bold Raw) + live-imputed dependent scores (italic Imp, manually overridable) */}
                              <div className="grid grid-cols-4 sm:grid-cols-8 gap-1 pt-0.5">
                                {FORECAST_BENCH_FIELDS.map((bf) => {
                                  const val = item.estimatedScores?.[bf.key];
                                  const isCoreAnchor = CORE_ANCHOR_SET.has(bf.key);
                                  const isAnchoredRaw =
                                    isCoreAnchor || Boolean(item.rawAnchorKeys?.includes(bf.key));
                                  return (
                                    <label
                                      key={bf.key}
                                      className={`flex flex-col gap-0.5 rounded px-1 py-0.5 border ${
                                        isCoreAnchor
                                          ? 'bg-violet-100/70 dark:bg-violet-950/45 border-violet-300 dark:border-violet-700'
                                          : isAnchoredRaw
                                          ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300/80 dark:border-amber-700/70'
                                          : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/80 dark:border-slate-800'
                                      }`}
                                    >
                                      <span className="flex items-center justify-between gap-0.5 text-[9px] font-mono leading-none truncate">
                                        <span
                                          className={
                                            isCoreAnchor
                                              ? 'font-bold text-violet-800 dark:text-violet-200'
                                              : 'font-semibold text-slate-600 dark:text-slate-400'
                                          }
                                        >
                                          {isDe ? bf.shortDe : bf.shortEn}
                                        </span>
                                        {!isAnchoredRaw && (
                                          <span className="text-[8px] text-slate-400 dark:text-slate-500">
                                            Imp
                                          </span>
                                        )}
                                      </span>
                                      <input
                                        type="number"
                                        step="0.5"
                                        value={val ?? ''}
                                        onChange={(e) =>
                                          handleEstimatedScoreChange(item.id, bf.key, e.target.value)
                                        }
                                        className={`w-full text-[11px] font-mono bg-transparent focus:outline-hidden tabular-nums ${
                                          isAnchoredRaw
                                            ? 'font-semibold text-slate-900 dark:text-white'
                                            : 'italic text-slate-600 dark:text-slate-300'
                                        }`}
                                        aria-label={`${item.modelName} ${bf.shortEn}`}
                                      />
                                    </label>
                                  );
                                })}
                              </div>

                              {(item.isLiveStealth ||
                                item.chatUrl ||
                                item.apiUrl ||
                                /stealth|unknown/i.test(item.companyName)) && (
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                                  <input
                                    type="url"
                                    value={item.chatUrl ?? ''}
                                    placeholder="Chat URL (AF)"
                                    onChange={(e) =>
                                      handleFieldChange(item.id, 'chatUrl', e.target.value)
                                    }
                                    className="px-1.5 py-0.5 text-[11px] font-mono bg-cyan-50/50 dark:bg-cyan-950/25 border border-cyan-200/80 dark:border-cyan-800/60 rounded text-slate-800 dark:text-slate-100"
                                    aria-label="Live Stealth Chat URL"
                                  />
                                  <input
                                    type="url"
                                    value={item.apiUrl ?? ''}
                                    placeholder="API URL (AG)"
                                    onChange={(e) =>
                                      handleFieldChange(item.id, 'apiUrl', e.target.value)
                                    }
                                    className="px-1.5 py-0.5 text-[11px] font-mono bg-cyan-50/50 dark:bg-cyan-950/25 border border-cyan-200/80 dark:border-cyan-800/60 rounded text-slate-800 dark:text-slate-100"
                                    aria-label="Live Stealth API URL"
                                  />
                                </div>
                              )}

                              <input
                                type="text"
                                value={item.storyline}
                                onChange={(e) =>
                                  handleFieldChange(item.id, 'storyline', e.target.value)
                                }
                                className="w-full px-1.5 py-0.5 text-[11px] bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200"
                                aria-label="Storyline"
                              />

                              {(item.forecastBasis || item.signals.length > 0) && (
                                <div className="flex flex-wrap gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                                  {item.forecastBasis && (
                                    <span className="px-1.5 py-0.5 rounded bg-violet-100/70 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 font-medium">
                                      📈 {item.forecastBasis}
                                    </span>
                                  )}
                                  {item.signals.map((sig, sIdx) => (
                                    <span
                                      key={sIdx}
                                      className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/90"
                                    >
                                      · {sig}
                                    </span>
                                  ))}
                                </div>
                              )}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Unified Non-Destructive Write Confirmation Bar */}
                {(totalActionCount > 0 || hasWrittenCurrentReport) && (
                  isSheetsConnected && accessToken ? (
                    confirmingWrite && !hasWrittenCurrentReport ? (
                      <div className="rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/30 p-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                          {isDe
                            ? [
                                selectedUpdates.length > 0
                                  ? `${selectedUpdates.length} Diff(s)`
                                  : null,
                                selectedModels.length > 0
                                  ? `${selectedModels.length} neue Prognose(n)`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' + ') + ' schreiben?'
                            : [
                                selectedUpdates.length > 0
                                  ? `${selectedUpdates.length} diff(s)`
                                  : null,
                                selectedModels.length > 0
                                  ? `${selectedModels.length} new forecast(s)`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' + ') + '?'}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isWriting}
                            onClick={() => setConfirmingWrite(false)}
                            className="px-2.5 py-1 rounded text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {isDe ? 'Abbrechen' : 'Cancel'}
                          </button>
                          <button
                            type="button"
                            disabled={isWriting || hasWrittenCurrentReport}
                            onClick={() => void handleConfirmApply()}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                          >
                            {isWriting ? (
                              <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isWriting
                                ? isDe
                                  ? 'Schreibe…'
                                  : 'Writing…'
                                : isDe
                                ? 'Jetzt ins Sheet schreiben'
                                : 'Confirm & Write to Sheet'}
                            </span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end">
                        <button
                          type="button"
                          disabled={totalActionCount === 0 || isWriting || hasWrittenCurrentReport}
                          onClick={() => setConfirmingWrite(true)}
                          className={
                            hasWrittenCurrentReport
                              ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-300 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold shadow-2xs cursor-not-allowed opacity-75'
                              : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed'
                          }
                        >
                          {hasWrittenCurrentReport ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {hasWrittenCurrentReport
                              ? isDe
                                ? 'Ins Sheet geschrieben'
                                : 'Written to Sheet'
                              : isDe
                              ? [
                                  selectedUpdates.length > 0
                                    ? `${selectedUpdates.length} Diff(s) anwenden`
                                    : null,
                                  selectedModels.length > 0
                                    ? `${selectedModels.length} neue ergänzen`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' & ')
                              : [
                                  selectedUpdates.length > 0
                                    ? `Apply ${selectedUpdates.length} Diff(s)`
                                    : null,
                                  selectedModels.length > 0
                                    ? `Append ${selectedModels.length} New`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' & ')}
                          </span>
                        </button>
                      </div>
                    )
                  ) : (
                    <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded px-2.5 py-1.5">
                      {isDe
                        ? 'Google Sheets oben verbinden.'
                        : 'Connect Google Sheets above.'}
                    </div>
                  )
                )}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);

FutureRumorsSection.displayName = 'FutureRumorsSection';
