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
  Info,
} from 'lucide-react';
import { ModelRecord, SheetColumnLayout } from '../../types';
import {
  FutureRumorConfidence,
  FutureRumorModel,
  FutureRumorsReport,
} from '../../types/futureRumors';
import { Language } from '../../utils/i18n';
import { toSafeHttpUrl } from '../../utils/urlSafety';
import {
  computeEstimatedNewScore,
  findExistingFutureRowRange,
  requestFutureRumorsResearch,
  writeFutureRumorsToSheet,
} from '../../services/futureRumorsService';
import { GoogleSheetsApiError } from '../../services/googleSheetsService';
import type { FutureEstimatedScores } from '../../types/futureRumors';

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
    const [showSources, setShowSources] = useState(false);
    const [isResearching, setIsResearching] = useState(false);
    const [researchError, setResearchError] = useState<string | null>(null);
    const [report, setReport] = useState<FutureRumorsReport | null>(null);
    const [editableModels, setEditableModels] = useState<FutureRumorModel[]>([]);
    const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
    const [replaceExisting, setReplaceExisting] = useState(true);
    const [confirmingWrite, setConfirmingWrite] = useState(false);
    const [isWriting, setIsWriting] = useState(false);

    const existingFutureRange = useMemo(
      () => findExistingFutureRowRange(models, firstReleasedHistoryRow),
      [models, firstReleasedHistoryRow]
    );

    const existingFutureModels = useMemo(
      () =>
        models
          .filter((m) => Boolean(m.isFuture))
          .sort((a, b) => (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999)),
      [models]
    );

    const selectedModels = useMemo(
      () => editableModels.filter((m) => selectedIds[m.id] && m.modelName.trim() && m.companyName.trim()),
      [editableModels, selectedIds]
    );

    const handleRunResearch = async () => {
      setIsExpanded(true);
      setIsResearching(true);
      setResearchError(null);
      setConfirmingWrite(false);
      try {
        const nextReport = await requestFutureRumorsResearch(models, rawRows, columnLayout, 10);
        setReport(nextReport);
        setEditableModels(nextReport.models);
        const initialSel: Record<string, boolean> = {};
        for (const m of nextReport.models) {
          initialSel[m.id] = true;
        }
        setSelectedIds(initialSel);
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
        'modelName' | 'companyName' | 'expectedWindow' | 'estimatedReleaseDate' | 'storyline' | 'sourceUrl'
      >,
      value: string
    ) => {
      setEditableModels((prev) =>
        prev.map((item) => (item.id === id ? { ...item, [field]: value } : item))
      );
    };

    const handleEstimatedScoreChange = (
      id: string,
      key: keyof FutureEstimatedScores,
      rawVal: string
    ) => {
      const cleaned = rawVal.trim().replace(',', '.');
      const parsed = cleaned === '' ? null : Number(cleaned);
      setEditableModels((prev) =>
        prev.map((item) => {
          if (item.id !== id) return item;
          const nextScores: FutureEstimatedScores = {
            ...item.estimatedScores,
            [key]: parsed !== null && Number.isFinite(parsed) ? parsed : null,
          };
          return {
            ...item,
            estimatedScores: nextScores,
            estimatedNewScore: computeEstimatedNewScore(nextScores),
          };
        })
      );
    };

    const handleConfirmInsert = async () => {
      if (!accessToken || !isSheetsConnected || activeSheetId === undefined || !columnLayout) {
        onWriteError(
          isDe
            ? 'Bitte zuerst oben mit Google Sheets verbinden.'
            : 'Please connect to Google Sheets first.'
        );
        return;
      }
      if (selectedModels.length === 0) return;

      setIsWriting(true);
      setResearchError(null);
      try {
        const res = await writeFutureRumorsToSheet({
          spreadsheetId: activeSpreadsheetId,
          sheetId: activeSheetId,
          sheetTitle: activeSheetTitle || 'Sheet1',
          layout: columnLayout,
          firstReleasedHistoryRow,
          existingFutureRange,
          replaceExisting,
          rumors: selectedModels,
          accessToken,
        });
        setConfirmingWrite(false);
        onWriteSuccess(
          isDe
            ? `${selectedModels.length} Zukunfts-Prognosen (inkl. geschätztem Datum, 8 Punktzahlen & Lavendel-Markierung) in Zeilen ${res.insertedStartRow}–${res.insertedEndRow} eingefügt.`
            : `Inserted ${selectedModels.length} future forecasts (estimated date, 8 scores & lavender highlight) into rows ${res.insertedStartRow}–${res.insertedEndRow}.`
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
                  {isDe
                    ? 'Zukunfts-Modelle & Prognosen (Gerüchteküche · Top 10 · Manuell auf Klick)'
                    : 'Future Models & Forecasts (Rumor Mill · Top 10 · Manual on Click)'}
                </span>
                <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-900/50 text-violet-700 dark:text-violet-300">
                  {existingFutureModels.length}{' '}
                  {isDe ? 'im Sheet' : 'in Sheet'}
                </span>
              </div>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                {isDe
                  ? `Nur erwartete Sprachmodelle / LLMs (+Vision/Bildeingabe, keine Video-/Bild-/Agenten-Apps) → Schreibt kollisionsfrei in Raw-Spalten ab Zeile ${firstReleasedHistoryRow}`
                  : `Expected LLMs (+vision/image input only, no video/image/agent apps) → Writes collision-free to Raw columns above row ${firstReleasedHistoryRow}`}
              </p>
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
                  ? 'Neu recherchieren'
                  : 'Re-research'
                : isDe
                ? 'Gerüchte & Prognosen'
                : 'Research Forecasts'}
            </span>
          </button>
        </div>

        {/* Expanded Body */}
        {isExpanded && (
          <div className="px-3 pb-3 pt-1.5 border-t border-violet-200/70 dark:border-violet-900/50 space-y-2.5">
            {/* Existing future models summary in Sheet */}
            {existingFutureModels.length > 0 && (
              <div className="text-[11px] text-slate-600 dark:text-slate-400 bg-white/70 dark:bg-slate-900/50 rounded-md px-2.5 py-1.5 border border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center gap-1.5">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {isDe ? 'Aktuell im Sheet (Zukunft):' : 'Currently in Sheet (Future):'}
                </span>
                {existingFutureModels.map((m) => (
                  <span
                    key={m.id}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-violet-100/80 dark:bg-violet-950/60 text-violet-800 dark:text-violet-200 font-mono text-[10px]"
                  >
                    {m.flag} {m.displayName}
                    {m.scoreNew !== null && m.scoreNew > 0 ? ` (~${m.scoreNew.toFixed(1)})` : ''}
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

            {/* Top 10 Rumor Sources Overview */}
            {report && (
              <div className="rounded-md border border-slate-200/90 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 overflow-hidden">
                <button
                  type="button"
                  onClick={() => setShowSources((p) => !p)}
                  className="w-full flex items-center justify-between px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Globe className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400" />
                    {isDe
                      ? `Durchsuchte Top-${report.sources.length} LLM-Gerüchteküche-Quellen & Web-Grounding (${report.groundingSources.length} Treffer)`
                      : `Searched Top-${report.sources.length} LLM Rumor Sources & Web Grounding (${report.groundingSources.length} citations)`}
                  </span>
                  {showSources ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                </button>
                {showSources && (
                  <div className="px-2.5 pb-2.5 pt-1 border-t border-slate-100 dark:border-slate-800 grid grid-cols-1 md:grid-cols-2 gap-1.5">
                    {report.sources.map((src, idx) => {
                      const safeUrl = toSafeHttpUrl(src.url);
                      return (
                        <div
                          key={src.id}
                          className="text-[11px] rounded border border-slate-200/70 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 px-2 py-1.5 flex items-start justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-800 dark:text-slate-200 flex items-center gap-1">
                              <span className="font-mono text-[10px] text-slate-400">
                                {idx + 1}.
                              </span>
                              {safeUrl ? (
                                <a
                                  href={safeUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="hover:text-violet-600 dark:hover:text-violet-400 inline-flex items-center gap-1 truncate"
                                >
                                  <span className="truncate">{src.name}</span>
                                  <ExternalLink className="w-2.5 h-2.5 shrink-0 opacity-70" />
                                </a>
                              ) : (
                                <span className="truncate">{src.name}</span>
                              )}
                            </div>
                            <p className="text-[10px] text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                              {isDe ? src.descriptionDe : src.descriptionEn}
                            </p>
                          </div>
                          {typeof src.signalCount === 'number' && src.signalCount > 0 && (
                            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 shrink-0">
                              {src.signalCount} live
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            )}

            {/* Researched Future Models Editable Table */}
            {report && editableModels.length > 0 && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                  <span>
                    {selectedModels.length} / {editableModels.length}{' '}
                    {isDe ? 'Modelle zum Einfügen ausgewählt' : 'models selected for Sheet insert'}
                  </span>
                  <div className="flex items-center gap-3">
                    {existingFutureRange && (
                      <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                        <input
                          type="checkbox"
                          checked={replaceExisting}
                          onChange={(e) => setReplaceExisting(e.target.checked)}
                          className="rounded border-slate-300 accent-violet-600"
                        />
                        <span>
                          {isDe
                            ? `Bestehende ${existingFutureRange.count} Zukunfts-Zeile(n) (#${existingFutureRange.startRow1Based}–${existingFutureRange.endRow1BasedInclusive}) ersetzen`
                            : `Replace existing ${existingFutureRange.count} future row(s) (#${existingFutureRange.startRow1Based}–${existingFutureRange.endRow1BasedInclusive})`}
                        </span>
                      </label>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected = selectedModels.length === editableModels.length;
                        const next: Record<string, boolean> = {};
                        for (const m of editableModels) next[m.id] = !allSelected;
                        setSelectedIds(next);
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
                  </div>
                </div>

                <div className="space-y-2 max-h-[460px] overflow-y-auto pr-0.5">
                  {editableModels.map((item, idx) => {
                    const checked = Boolean(selectedIds[item.id]);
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
                            onChange={(e) =>
                              setSelectedIds((prev) => ({ ...prev, [item.id]: e.target.checked }))
                            }
                            className="mt-1 rounded border-slate-300 accent-violet-600 cursor-pointer shrink-0"
                            aria-label={item.modelName}
                          />

                          <div className="flex-1 min-w-0 space-y-1.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[10px] text-slate-400">
                                #{idx + 1}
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

                            {/* Editable 8 estimated benchmark scores */}
                            <div className="grid grid-cols-4 sm:grid-cols-8 gap-1 pt-0.5">
                              {FORECAST_BENCH_FIELDS.map((bf) => {
                                const val = item.estimatedScores?.[bf.key];
                                return (
                                  <label
                                    key={bf.key}
                                    className="flex flex-col gap-0.5 bg-violet-50/50 dark:bg-violet-950/25 border border-violet-200/70 dark:border-violet-800/50 rounded px-1 py-0.5"
                                  >
                                    <span className="text-[9px] font-mono font-bold text-violet-700 dark:text-violet-300 leading-none truncate">
                                      {isDe ? bf.shortDe : bf.shortEn}
                                    </span>
                                    <input
                                      type="number"
                                      step="0.5"
                                      value={val ?? ''}
                                      onChange={(e) =>
                                        handleEstimatedScoreChange(item.id, bf.key, e.target.value)
                                      }
                                      className="w-full text-[11px] font-mono italic bg-transparent text-slate-800 dark:text-slate-100 focus:outline-hidden tabular-nums"
                                      aria-label={`${item.modelName} ${bf.shortEn}`}
                                    />
                                  </label>
                                );
                              })}
                            </div>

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

                {/* Explicit Confirmation & Write to Sheet Bar */}
                {isSheetsConnected && accessToken ? (
                  confirmingWrite ? (
                    <div className="rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/30 p-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-xs text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
                        <Info className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600 dark:text-emerald-400" />
                        <div>
                          <div className="font-bold">
                            {isDe
                              ? `${selectedModels.length} Zukunfts-Prognosen oberhalb der jüngsten Veröffentlichung (Zeile ${firstReleasedHistoryRow}) schreiben?`
                              : `Write ${selectedModels.length} future forecasts above newest release (row ${firstReleasedHistoryRow})?`}
                          </div>
                          <div className="text-[11px] opacity-85">
                            {isDe
                              ? 'Schreibt geschätztes Datum, 8 geschätzte Punktzahlen (kursiv, nicht fett), Logo-/Final-/Worst-Case-Formeln & hebt die Zeilen sanft lavendel-silber hervor. Chat-/API-Links bleiben leer (Top 30 bleibt geschützt); Quellen-Link steht in der Storyline.'
                              : 'Writes estimated date, 8 estimated scores (italic, non-bold), Logo/Final/Worst-Case formulas & tints rows soft lavender-silver. Chat/API links stay blank (Top 30 stays protected); source link is stored in Storyline.'}
                          </div>
                        </div>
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
                          disabled={isWriting}
                          onClick={() => void handleConfirmInsert()}
                          className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs cursor-pointer disabled:opacity-55"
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
                        disabled={selectedModels.length === 0 || isWriting}
                        onClick={() => setConfirmingWrite(true)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-2xs transition-colors cursor-pointer disabled:opacity-45"
                      >
                        <Save className="w-3.5 h-3.5" />
                        <span>
                          {isDe
                            ? `${selectedModels.length} Zukunfts-Prognosen oberhalb der jüngsten Veröffentlichung einfügen`
                            : `Insert ${selectedModels.length} Future Forecasts Above Newest Release`}
                        </span>
                      </button>
                    </div>
                  )
                ) : (
                  <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded px-2.5 py-1.5">
                    {isDe
                      ? 'Zum Einfügen der Zeilen oben im Prüfer mit Google Sheets verbinden.'
                      : 'Connect to Google Sheets at the top of the Checker to insert these rows.'}
                  </div>
                )}
              </div>
            )}

            {!report && !isResearching && !researchError && (
              <div className="text-[11px] text-slate-600 dark:text-slate-400">
                {isDe
                  ? 'Klicke auf „Gerüchte recherchieren“, um die Top 10 unveröffentlichten Spitzenmodelle aus TestingCatalog, Hacker News, Reddit (r/LocalLLaMA, r/singularity), LMArena, GitHub-PRs (vLLM/LiteLLM/transformers), The Information, Bloomberg, SemiAnalysis, Hugging Face & KI-YouTube-Quellen zu sammeln.'
                  : 'Click "Research Rumors" to gather the Top 10 unreleased frontier models across TestingCatalog, Hacker News, Reddit, LMArena, GitHub PRs, insider press, SemiAnalysis, Hugging Face & AI YouTube.'}
              </div>
            )}
          </div>
        )}
      </div>
    );
  }
);

FutureRumorsSection.displayName = 'FutureRumorsSection';
