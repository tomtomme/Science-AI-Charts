import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  Sparkles,
  X,
} from 'lucide-react';
import { NewModelRowDraft } from '../../types/aaMonitor';
import { useModalDialog } from '../../hooks/useModalDialog';
import { Language } from '../../utils/i18n';
import { syncStorylineFreeJaspTag } from '../../utils/storylineUtils';
import { hasPaidChatPrice } from '../../utils/priceFormat';
import {
  formatCreatorColC,
  formatExactScore,
  formatImputedComparison,
} from './monitorTypes';

interface NewModelRowDraftDialogProps {
  lang: Language;
  draft: NewModelRowDraft;
  insertRowNumber: number;
  resolveInsertRow?: (releaseDate: string) => number;
  isWriting: boolean;
  onCancel: () => void;
  onConfirmWrite: (editedDraft: NewModelRowDraft) => Promise<void>;
}

const BENCHMARK_FIELDS: Array<{
  key: keyof NewModelRowDraft['benchmarks'];
  labelDe: string;
  labelEn: string;
}> = [
  { key: 'iq', labelDe: 'IQ (AA)', labelEn: 'IQ (AA)' },
  {
    key: 'nonHallucination',
    labelDe: 'Faktentreue (AA)',
    labelEn: 'Non-Hallu (AA)',
  },
  { key: 'accuracy', labelDe: 'Faktenwissen (AA)', labelEn: 'Accuracy (AA)' },
  { key: 'integrity', labelDe: 'Integrity (-300..100)', labelEn: 'Integrity (-300..100)' },
  { key: 'mlcr', labelDe: 'MLCR-AA', labelEn: 'MLCR-AA' },
  { key: 'excelAgent', labelDe: 'Excel-Analyst', labelEn: 'ExcelAgent' },
  { key: 'gdpx', labelDe: 'GDPx', labelEn: 'GDPx' },
  { key: 'vals', labelDe: 'Vals Index', labelEn: 'Vals Index' },
  { key: 'simpleBench', labelDe: 'SimpleBench (alt)', labelEn: 'SimpleBench (old)' },
  { key: 'mmmuPro', labelDe: 'MMMU-Pro (alt)', labelEn: 'MMMU-Pro (old)' },
];

export const NewModelRowDraftDialog: React.FC<NewModelRowDraftDialogProps> = React.memo(({
  lang,
  draft,
  insertRowNumber,
  resolveInsertRow,
  isWriting,
  onCancel,
  onConfirmWrite,
}) => {
  const [form, setForm] = useState<NewModelRowDraft>(draft);
  const effectiveInsertRow = useMemo(
    () => (resolveInsertRow ? resolveInsertRow(form.releaseDate) : insertRowNumber),
    [resolveInsertRow, form.releaseDate, insertRowNumber]
  );
  const [benchText, setBenchText] = useState<Record<string, string>>({});
  const [showMobileDetails, setShowMobileDetails] = useState(false);
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalDialog(true, onCancel, { disableEscape: isWriting, containerRef: dialogRef });

  useEffect(() => {
    setForm(draft);
    setShowMobileDetails(false);
    const initialText: Record<string, string> = {};
    for (const f of BENCHMARK_FIELDS) {
      const val = draft.benchmarks[f.key].value;
      initialText[f.key] = val !== null ? String(val) : '';
    }
    setBenchText(initialText);
  }, [draft]);

  const previewColC = useMemo(
    () => formatCreatorColC(form.companyName, form.releaseDate),
    [form.companyName, form.releaseDate]
  );

  const handleBenchmarkValueChange = (
    key: keyof NewModelRowDraft['benchmarks'],
    rawText: string
  ) => {
    setBenchText((prev) => ({ ...prev, [key]: rawText }));
    const cleaned = rawText.trim().replace(',', '.');
    const parsed = cleaned === '' ? null : Number(cleaned);
    setForm((prev) => ({
      ...prev,
      benchmarks: {
        ...prev.benchmarks,
        [key]: {
          ...prev.benchmarks[key],
          value: parsed !== null && Number.isFinite(parsed) ? parsed : null,
        },
      },
    }));
  };

  const handleToggleOfficial = (key: keyof NewModelRowDraft['benchmarks']) => {
    setForm((prev) => ({
      ...prev,
      benchmarks: {
        ...prev.benchmarks,
        [key]: {
          ...prev.benchmarks[key],
          isOfficial: !prev.benchmarks[key].isOfficial,
        },
      },
    }));
  };

  const populatedBenchCount = BENCHMARK_FIELDS.filter(
    (f) => form.benchmarks[f.key].value !== null
  ).length;

  const tierLabel =
    form.researchTier === 'gemini_grounded'
      ? lang === 'de'
        ? 'Aktuelle Webdaten (AA/NVIDIA/OpenRouter) + Gemini'
        : 'Live Web Data (AA/NVIDIA/OpenRouter) + Gemini'
      : form.researchTier === 'gemini_free'
      ? lang === 'de'
        ? 'Aktuelle Benchmarks + Gemini (Gratis-Tarif)'
        : 'Live Benchmarks + Gemini (Free-tier)'
      : lang === 'de'
      ? 'Nur aktuelle Daten (ohne LLM)'
      : 'Live Data only (no LLM)';

  const filledLinksCount =
    (form.chatLink.trim() ? 1 : 0) +
    (form.apiLink.trim() ? 1 : 0) +
    (form.apiEndpointUrl?.trim() ? 1 : 0);
  const hasApiId = Boolean(form.apiModelId?.trim());

  const dialogNode = (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/80 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isWriting) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="new-model-row-draft-title"
        className="w-full max-w-4xl h-[100dvh] sm:h-auto sm:max-h-[92dvh] bg-white dark:bg-slate-900 border-0 sm:border border-slate-300 dark:border-slate-700 rounded-none sm:rounded-2xl overflow-hidden flex flex-col outline-none"
      >
        {/* Header */}
        <div className="px-3 sm:px-5 py-2 sm:py-3 border-b border-slate-200 dark:border-slate-800 bg-violet-50/80 dark:bg-violet-950/30 flex items-center sm:items-start justify-between gap-2 shrink-0">
          <div className="flex items-start gap-2 min-w-0">
            <div className="hidden sm:block p-1.5 rounded-lg bg-violet-100 dark:bg-violet-900/60 text-violet-700 dark:text-violet-300 shrink-0 mt-0.5">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3
                id="new-model-row-draft-title"
                className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-tight truncate sm:whitespace-normal sm:break-words"
              >
                <span className="sm:hidden">
                  {form.graduatingFutureRowNumber
                    ? `🔮→🚀 ${form.graduatingFutureDisplayName || form.canonicalName} (Z.${effectiveInsertRow})`
                    : `${form.canonicalName} (Z.${effectiveInsertRow})`}
                </span>
                <span className="hidden sm:inline">
                  {form.graduatingFutureRowNumber
                    ? lang === 'de'
                      ? `Zukunftsmodell „${form.graduatingFutureDisplayName || form.canonicalName}“ als Release migrieren (Zeile ${effectiveInsertRow})`
                      : `Migrate Future model "${form.graduatingFutureDisplayName || form.canonicalName}" to Released (Row ${effectiveInsertRow})`
                    : lang === 'de'
                    ? `Komplette Zeile für „${form.canonicalName}“ anlegen (Zeile ${effectiveInsertRow})`
                    : `Create complete Sheet row for "${form.canonicalName}" (Row ${effectiveInsertRow})`}
                </span>
              </h3>
              <p className="text-[11px] sm:text-xs text-slate-600 dark:text-slate-300 mt-0.5 truncate">
                <span className="hidden sm:inline">{tierLabel} · </span>
                {populatedBenchCount}/10 Benchmarks
                {form.graduatingFutureRowNumber && (
                  <span className="sm:hidden text-violet-700 dark:text-violet-300 font-medium">
                    {' '}
                    · {lang === 'de' ? `ersetzt #${form.graduatingFutureRowNumber}` : `replaces #${form.graduatingFutureRowNumber}`}
                  </span>
                )}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isWriting}
            onClick={onCancel}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0"
            aria-label={lang === 'de' ? 'Schließen' : 'Close'}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 p-2.5 sm:p-5 overflow-y-auto overscroll-contain space-y-2.5 sm:space-y-4 text-xs">
          {form.graduatingFutureRowNumber && (
            <div className="hidden sm:block px-3 py-2 rounded-lg border border-violet-300 dark:border-violet-700 bg-violet-50/80 dark:bg-violet-950/40 text-violet-900 dark:text-violet-200">
              {lang === 'de'
                ? `🔮→🚀 Migration: Zukunftszeile #${form.graduatingFutureRowNumber} („${form.graduatingFutureDisplayName || form.canonicalName}“) wird beim Speichern durch diese neu recherchierte Release-Zeile (Name, Scores, Links, Preise, Storyline & API-Infos) ersetzt.`
                : `🔮→🚀 Migration: Future row #${form.graduatingFutureRowNumber} ("${form.graduatingFutureDisplayName || form.canonicalName}") will be replaced by this newly researched release row (name, scores, links, prices, storyline & API info).`}
            </div>
          )}
          {form.researchNote && (
            <div className="px-2.5 sm:px-3 py-1.5 sm:py-2 rounded-lg border border-amber-200 dark:border-amber-800 bg-amber-50/70 dark:bg-amber-950/30 text-[11px] sm:text-xs text-amber-800 dark:text-amber-200">
              {form.researchNote}
            </div>
          )}

          {/* Live Formula / Creator-Year preview (desktop only to save mobile portrait space) */}
          <div className="hidden sm:flex px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex-wrap items-center justify-between gap-2">
            <div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mr-2">
                {lang === 'de' ? 'Anzeigename:' : 'Display Name:'}
              </span>
              <span className="text-slate-600 dark:text-slate-300 italic">
                {lang === 'de'
                  ? 'Formel wird aus Vorlage-Zeile kopiert'
                  : 'Formula cloned from template row'}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mr-2">
                {lang === 'de' ? 'Hersteller & Datum:' : 'Creator & Date:'}
              </span>
              <span className="font-mono text-slate-800 dark:text-slate-200">{previewColC}</span>
            </div>
          </div>

          {/* Core Identity (compact 2-col on mobile so Benchmarks start immediately above the fold) */}
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-2 sm:gap-3">
            <label className="col-span-2 lg:col-span-1 space-y-0.5 sm:space-y-1">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300">
                {lang === 'de' ? 'Modellname' : 'Model Name'}
              </span>
              <input
                type="text"
                value={form.canonicalName}
                onChange={(e) => setForm((p) => ({ ...p, canonicalName: e.target.value }))}
                className="w-full px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white font-semibold sm:font-normal"
              />
            </label>

            <label className="space-y-0.5 sm:space-y-1">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300">
                {lang === 'de' ? 'Hersteller' : 'Creator'}
              </span>
              <input
                type="text"
                value={form.companyName}
                onChange={(e) => setForm((p) => ({ ...p, companyName: e.target.value }))}
                className="w-full px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </label>

            <label className="space-y-0.5 sm:space-y-1">
              <div className="flex items-center justify-between gap-1">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {lang === 'de' ? 'Datum' : 'Release Date'}
                </span>
                {form.releaseDateSource && (
                  <span className="hidden sm:inline text-[10px] font-mono text-emerald-700 dark:text-emerald-400 truncate max-w-[125px]">
                    {form.releaseDateSource}
                  </span>
                )}
              </div>
              <input
                type="text"
                value={form.releaseDate}
                onChange={(e) => setForm((p) => ({ ...p, releaseDate: e.target.value }))}
                placeholder="YYYY-MM-DD"
                className="w-full px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
              />
            </label>
          </div>

          {/* 10 Benchmark Columns (prominently placed directly below core identity) */}
          <div className="space-y-1.5 sm:space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold text-slate-900 dark:text-white">
                {lang === 'de' ? 'Benchmarks' : 'Benchmarks'}
                <span className="hidden sm:inline font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                  {lang === 'de'
                    ? '(Fett = Offiziell, Normal = Schätzwert)'
                    : '(Bold = Official, Regular = Estimate)'}
                </span>
              </span>
              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 sm:hidden">
                {populatedBenchCount}/10
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-1.5 sm:gap-2.5">
              {BENCHMARK_FIELDS.map((field) => {
                const cell = form.benchmarks[field.key];
                const hasVal = cell.value !== null;
                const baseline = form.graduatingFutureBaselines?.[field.key];
                const decimals = field.key === 'vals' ? 2 : 1;
                const baselineCmp =
                  baseline && hasVal && typeof cell.value === 'number'
                    ? formatImputedComparison(baseline.value, cell.value, lang, {
                        rescaleLiveIntegrityRaw: Boolean(baseline.isIntegrityRawScale),
                        decimals: baseline.isIntegrityRawScale ? 1 : decimals,
                      })
                    : null;
                const baselineTag = baseline?.isImputed
                  ? 'Imp'
                  : lang === 'de'
                  ? 'Prog'
                  : 'Fcst';
                const baselineTooltip = baselineCmp
                  ? baselineCmp.isIntegrityRescaled
                    ? lang === 'de'
                      ? `Bisher imputiert (0–100): ${formatExactScore(
                          baselineCmp.imputedScore,
                          lang,
                          baselineCmp.displayDecimals
                        )} → neu umgerechnet ${formatExactScore(
                          baselineCmp.comparableLiveScore,
                          lang,
                          baselineCmp.displayDecimals
                        )} (Δ ${baselineCmp.pointFormatted} Pkt. / ${baselineCmp.pctFormatted})`
                      : `Previously imputed (0–100): ${formatExactScore(
                          baselineCmp.imputedScore,
                          lang,
                          baselineCmp.displayDecimals
                        )} → new rescaled ${formatExactScore(
                          baselineCmp.comparableLiveScore,
                          lang,
                          baselineCmp.displayDecimals
                        )} (Δ ${baselineCmp.pointFormatted} pts / ${baselineCmp.pctFormatted})`
                    : lang === 'de'
                    ? `${baseline?.isImputed ? 'Bisher imputiert' : 'Bisherige Prognose'}: ${formatExactScore(
                        baselineCmp.imputedScore,
                        lang,
                        baselineCmp.displayDecimals
                      )} → neuer Raw-Wert ${formatExactScore(
                        baselineCmp.comparableLiveScore,
                        lang,
                        baselineCmp.displayDecimals
                      )} (Δ ${baselineCmp.pointFormatted} Pkt. / ${baselineCmp.pctFormatted})`
                    : `${baseline?.isImputed ? 'Previously imputed' : 'Previous forecast'}: ${formatExactScore(
                        baselineCmp.imputedScore,
                        lang,
                        baselineCmp.displayDecimals
                      )} → new Raw value ${formatExactScore(
                        baselineCmp.comparableLiveScore,
                        lang,
                        baselineCmp.displayDecimals
                      )} (Δ ${baselineCmp.pointFormatted} pts / ${baselineCmp.pctFormatted})`
                  : undefined;

                return (
                  <div
                    key={field.key}
                    className={`p-1.5 sm:p-2 rounded-lg sm:rounded-xl border ${
                      hasVal && cell.isOfficial
                        ? 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/40 dark:bg-emerald-950/20'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/40'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 mb-0.5 sm:mb-1">
                      <span className="text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300 truncate">
                        {lang === 'de' ? field.labelDe : field.labelEn}
                      </span>
                    </div>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={benchText[field.key] ?? ''}
                      onChange={(e) => handleBenchmarkValueChange(field.key, e.target.value)}
                      placeholder="—"
                      className={`w-full px-1.5 sm:px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs text-slate-900 dark:text-white ${
                        cell.isOfficial ? 'font-bold' : 'font-normal'
                      }`}
                    />
                    {baseline && (
                      <div
                        className="mt-1 flex items-center justify-between gap-1 text-[10px] font-mono tabular-nums"
                        title={baselineTooltip}
                      >
                        {baselineCmp ? (
                          <>
                            <span className="text-indigo-600 dark:text-indigo-300 truncate">
                              {baselineTag}{' '}
                              {formatExactScore(
                                baselineCmp.imputedScore,
                                lang,
                                baselineCmp.displayDecimals
                              )}
                              {baselineCmp.isIntegrityRescaled
                                ? `→${formatExactScore(
                                    baselineCmp.comparableLiveScore,
                                    lang,
                                    baselineCmp.displayDecimals
                                  )}`
                                : ''}
                            </span>
                            <span className="inline-flex items-center gap-0.5 shrink-0">
                              <span
                                className={
                                  baselineCmp.isLargeDiff
                                    ? 'font-bold text-rose-700 dark:text-rose-300'
                                    : baselineCmp.pointDiff > 0
                                    ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                                    : baselineCmp.pointDiff < 0
                                    ? 'font-semibold text-amber-700 dark:text-amber-300'
                                    : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                ({baselineCmp.pointFormatted})
                              </span>
                              {baselineCmp.isLargeDiff && (
                                <span className="px-1 rounded text-[9px] font-bold bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300">
                                  !
                                </span>
                              )}
                            </span>
                          </>
                        ) : (
                          <span className="text-slate-500 dark:text-slate-400 truncate">
                            {lang === 'de' ? 'Bisher' : 'Prev'} {baselineTag}:{' '}
                            {formatExactScore(baseline.value, lang, decimals)}
                          </span>
                        )}
                      </div>
                    )}
                    <div className="flex items-center justify-between mt-1 gap-1">
                      <button
                        type="button"
                        disabled={!hasVal}
                        onClick={() => handleToggleOfficial(field.key)}
                        className={`text-[10px] font-mono px-1.5 py-0.5 rounded cursor-pointer disabled:opacity-40 ${
                          cell.isOfficial
                            ? 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300 font-bold'
                            : 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400'
                        }`}
                      >
                        <span className="sm:hidden">
                          {cell.isOfficial
                            ? lang === 'de'
                              ? 'Offiziell'
                              : 'Official'
                            : lang === 'de'
                            ? 'Schätz.'
                            : 'Est.'}
                        </span>
                        <span className="hidden sm:inline">
                          {cell.isOfficial
                            ? lang === 'de'
                              ? 'Fett (Offiziell)'
                              : 'Bold (Official)'
                            : lang === 'de'
                            ? 'Schätzwert'
                            : 'Estimate'}
                        </span>
                      </button>
                      {cell.source && (
                        <span className="hidden sm:inline text-[10px] text-slate-400 truncate max-w-[75px]">
                          {cell.source}
                        </span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
            {form.valsArchiveScores && Object.keys(form.valsArchiveScores).length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-cyan-200 dark:border-cyan-900 bg-cyan-50/60 dark:bg-cyan-950/30 text-[11px] text-cyan-900 dark:text-cyan-200">
                <span className="font-semibold">
                  {lang === 'de' ? 'Vals-Archiv:' : 'Vals archive:'}
                </span>
                {Object.entries(form.valsArchiveScores)
                  .filter(([, val]) => typeof val === 'number' && Number.isFinite(val))
                  .sort(([a], [b]) => {
                    const pa = a.replace(/^v/i, '').split('.').map(Number);
                    const pb = b.replace(/^v/i, '').split('.').map(Number);
                    for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
                      const diff = (pb[i] ?? 0) - (pa[i] ?? 0);
                      if (diff !== 0) return diff;
                    }
                    return b.localeCompare(a);
                  })
                  .map(([v, val]) => {
                    const fmt = lang === 'de' ? val.toFixed(2).replace('.', ',') : val.toFixed(2);
                    return (
                      <span
                        key={v}
                        className="px-1.5 py-0.5 rounded bg-cyan-100 dark:bg-cyan-900/60 font-mono font-bold"
                      >
                        {v}: {fmt}
                      </span>
                    );
                  })}
              </div>
            )}
          </div>

          {/* Storyline & Monthly Prices (compact 2-col prices on mobile) */}
          <div className="grid grid-cols-2 gap-2 sm:gap-3">
            <label className="col-span-2 space-y-0.5 sm:space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300">
                  {lang === 'de' ? 'Kurzkommentar' : 'Storyline'}
                </span>
                <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  {form.storyline.length} {lang === 'de' ? 'Zeichen' : 'chars'}
                </span>
              </div>
              <input
                type="text"
                value={form.storyline}
                onChange={(e) => setForm((p) => ({ ...p, storyline: e.target.value }))}
                placeholder={
                  lang === 'de'
                    ? 'Knappe Einordnung (3–8 Wörter, Englisch)…'
                    : 'Punchy micro-note (3–8 words)…'
                }
                className="w-full px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white"
              />
            </label>

            <label className="space-y-0.5 sm:space-y-1">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300">
                {lang === 'de' ? 'Preis DE/Monat' : 'Price DE/Mo'}
              </span>
              <input
                type="text"
                value={form.priceDeMonthly}
                onChange={(e) => setForm((p) => ({ ...p, priceDeMonthly: e.target.value }))}
                placeholder={lang === 'de' ? 'z. B. 0-8€ / 23€' : 'e.g. 0-8€ / 23€'}
                className="w-full px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
              />
            </label>

            <label className="space-y-0.5 sm:space-y-1">
              <span className="text-[11px] sm:text-xs font-semibold text-slate-700 dark:text-slate-300">
                {lang === 'de' ? 'Preis US/Monat' : 'Price US/Mo'}
              </span>
              <input
                type="text"
                value={form.priceUsMonthly}
                onChange={(e) => setForm((p) => ({ ...p, priceUsMonthly: e.target.value }))}
                placeholder={lang === 'de' ? 'z. B. $0-8 / $20' : 'e.g. $0-8 / $20'}
                className="w-full px-2 sm:px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
              />
            </label>
          </div>

          {/* Mobile collapsible toggle for secondary API / Links / Flags / Sources */}
          <div className="sm:hidden">
            <button
              type="button"
              onClick={() => setShowMobileDetails((v) => !v)}
              className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 text-left text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 truncate">
                {showMobileDetails ? (
                  <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                )}
                <span className="truncate">
                  {lang === 'de' ? 'API, Links & Flags' : 'API, Links & Flags'}
                </span>
              </span>
              <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 shrink-0">
                {[
                  hasApiId ? 'API' : null,
                  filledLinksCount > 0 ? `${filledLinksCount} Links` : null,
                  form.hasFreeApi ? 'Free API' : null,
                  form.isOpenWeights ? 'OW' : null,
                ]
                  .filter(Boolean)
                  .join(' · ') || (lang === 'de' ? 'Details' : 'Details')}
              </span>
            </button>
          </div>

          {/* Secondary Technical Details (always open on sm+, collapsible on mobile) */}
          <div className={`${showMobileDetails ? 'block' : 'hidden'} sm:block space-y-3`}>
            {/* Flags */}
            <div className="flex flex-wrap items-center gap-3 sm:gap-4">
              {(() => {
                const paidByPrice = hasPaidChatPrice(form.priceDeMonthly, form.priceUsMonthly);
                return (
                  <span
                    className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md font-semibold text-xs ${
                      paidByPrice
                        ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
                        : 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300'
                    }`}
                    title={
                      lang === 'de'
                        ? 'Wird automatisch aus den Preis-Spalten (DE/US) bestimmt – kein manuelles „paid“ im Chat-Link mehr nötig.'
                        : 'Automatically derived from DE/US price cells — no manual "paid" keyword in Chat Link needed.'
                    }
                  >
                    {paidByPrice
                      ? lang === 'de'
                        ? '💲 Bezahl-Abo (laut Preis DE/US)'
                        : '💲 Paid Plan (from DE/US price)'
                      : lang === 'de'
                      ? '🆓 Gratis-Chat (laut Preis DE/US)'
                      : '🆓 Free Chat (from DE/US price)'}
                  </span>
                );
              })()}

              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={form.hasFreeApi}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setForm((p) => ({
                      ...p,
                      hasFreeApi: checked,
                      storyline: syncStorylineFreeJaspTag(p.storyline, checked),
                    }));
                  }}
                  className="rounded border-slate-300 text-emerald-600"
                />
                <span className="text-slate-800 dark:text-slate-200">
                  🆓 Free-Tier API (+free JASP API use)
                </span>
              </label>

              <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={form.isOpenWeights}
                  onChange={(e) => setForm((p) => ({ ...p, isOpenWeights: e.target.checked }))}
                  className="rounded border-slate-300 text-emerald-600"
                />
                <span className="text-slate-800 dark:text-slate-200">Open Weights</span>
              </label>
            </div>

            {/* API & Links */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-3">
              <label className="space-y-1">
                <div className="flex items-center justify-between gap-1">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {lang === 'de' ? 'API-Modellname' : 'API Model Name'}
                  </span>
                  {form.apiModelIdSource && (
                    <span className="text-[10px] font-mono text-blue-700 dark:text-blue-400 truncate max-w-[115px]">
                      {form.apiModelIdSource}
                    </span>
                  )}
                </div>
                <input
                  type="text"
                  value={form.apiModelId ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, apiModelId: e.target.value }))}
                  placeholder={
                    lang === 'de' ? 'z. B. gemini-3.1-flash-lite' : 'e.g. gemini-3.1-flash-lite'
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {lang === 'de' ? 'API-Quelle' : 'API Source'}
                </span>
                <input
                  type="text"
                  value={form.apiModelIdSource ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, apiModelIdSource: e.target.value }))}
                  placeholder={
                    lang === 'de'
                      ? 'z. B. Official API / NVIDIA NIM / OpenRouter'
                      : 'e.g. Official API / NVIDIA NIM / OpenRouter'
                  }
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1 sm:col-span-2 lg:col-span-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {lang === 'de' ? 'API-Endpunkt-URL' : 'API Endpoint URL'}
                </span>
                <input
                  type="text"
                  value={form.apiEndpointUrl ?? ''}
                  onChange={(e) => setForm((p) => ({ ...p, apiEndpointUrl: e.target.value }))}
                  placeholder="https://…"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {lang === 'de' ? 'Link zu Chat oder App' : 'Link to Chat or App'}
                </span>
                <input
                  type="text"
                  value={form.chatLink}
                  onChange={(e) => setForm((p) => ({ ...p, chatLink: e.target.value }))}
                  placeholder="https://…"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
                />
              </label>

              <label className="space-y-1 sm:col-span-1 lg:col-span-2">
                <span className="font-semibold text-slate-700 dark:text-slate-300">
                  {lang === 'de' ? 'Link zu API-Key / Konsole' : 'Link to API Key / Console'}
                </span>
                <input
                  type="text"
                  value={form.apiLink}
                  onChange={(e) => setForm((p) => ({ ...p, apiLink: e.target.value }))}
                  placeholder="https://…"
                  className="w-full px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-slate-900 dark:text-white"
                />
              </label>
            </div>

            {/* Grounding Sources */}
            {form.sources.length > 0 && (
              <div className="pt-1 border-t border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-400 mr-2">
                  {lang === 'de' ? 'Recherche-Quellen:' : 'Research Sources:'}
                </span>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {form.sources.map((src, idx) => (
                    <a
                      key={`${src.uri}-${idx}`}
                      href={src.uri}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-slate-100 dark:bg-slate-800 text-[11px] text-blue-700 dark:text-blue-400 hover:underline max-w-[240px] truncate"
                    >
                      <span className="truncate">{src.title}</span>
                      <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer (compact single row on mobile portrait) */}
        <div className="px-3 sm:px-5 py-2 sm:py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-row items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={isWriting}
            onClick={onCancel}
            className="px-3 sm:px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50 shrink-0"
          >
            {lang === 'de' ? 'Abbrechen' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={isWriting || !form.canonicalName.trim()}
            onClick={() => void onConfirmWrite(form)}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            {isWriting ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="w-3.5 h-3.5" />
            )}
            <span className="sm:hidden">
              {isWriting
                ? lang === 'de'
                  ? 'Schreibe…'
                  : 'Writing…'
                : form.graduatingFutureRowNumber
                ? lang === 'de'
                  ? 'Migrieren & schreiben'
                  : 'Migrate & Write'
                : lang === 'de'
                ? 'Zeile schreiben'
                : 'Write Row'}
            </span>
            <span className="hidden sm:inline">
              {isWriting
                ? lang === 'de'
                  ? form.graduatingFutureRowNumber
                    ? 'Migriere & schreibe Zeile…'
                    : 'Schreibe komplette Zeile…'
                  : form.graduatingFutureRowNumber
                  ? 'Migrating & writing row…'
                  : 'Writing complete row…'
                : lang === 'de'
                ? form.graduatingFutureRowNumber
                  ? 'Zukunftsmodell migrieren & schreiben'
                  : 'Komplette Zeile in Tabelle schreiben'
                : form.graduatingFutureRowNumber
                ? 'Migrate Future Model & Write Row'
                : 'Write complete row to Sheet'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode;
});

NewModelRowDraftDialog.displayName = 'NewModelRowDraftDialog';
