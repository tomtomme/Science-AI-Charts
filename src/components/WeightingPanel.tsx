import React from 'react';
import { Sliders } from 'lucide-react';
import { BENCHMARK_COMPONENTS, getBenchmarkCategoryLabel } from '../data/benchmarks';
import { ActiveBenchmarkKey, BenchmarkWeights } from '../types';
import { Language } from '../utils/i18n';
import { BENCHMARK_ANCHOR_MAP } from '../utils/compareHelpers';
import { Tooltip } from './Tooltip';
import {
  DEFAULT_BENCHMARK_WEIGHTS,
  WEIGHT_PRESETS,
  getNormalizedWeights,
  getTotalBenchmarkWeight,
  isCustomWeighted,
} from '../utils/weighting';

interface WeightingPanelProps {
  weights: BenchmarkWeights;
  onWeightChange: (key: ActiveBenchmarkKey, value: number) => void;
  onApplyWeights: (weights: BenchmarkWeights) => void;
  categoryNames?: string[];
  isPreTranslatedCategoryNames?: boolean;
  lang: Language;
  onClose?: () => void;
  onScrollToParagraph?: (targetId: string) => void;
}

export const WeightingPanel: React.FC<WeightingPanelProps> = React.memo(({
  weights,
  onWeightChange,
  onApplyWeights,
  categoryNames,
  isPreTranslatedCategoryNames = false,
  lang,
  onClose,
  onScrollToParagraph,
}) => {
  const isDe = lang === 'de';
  const totalWeight = getTotalBenchmarkWeight(weights);
  const customActive = isCustomWeighted(weights);
  const normalized = getNormalizedWeights(weights);

  const isPresetActive = (presetWeights: BenchmarkWeights) =>
    BENCHMARK_COMPONENTS.every((comp) => {
      const key = comp.key as ActiveBenchmarkKey;
      return Math.round(weights[key] ?? 0) === Math.round(presetWeights[key] ?? 0);
    });

  return (
    <section
      aria-label={isDe ? 'Personalisierte Benchmark-Gewichtung' : 'Personalized Benchmark Weighting'}
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-4 shadow-2xs transition-colors"
    >
      {/* Top Bar: Title, Formula Note & Presets */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5 pb-3 border-b border-slate-100 dark:border-slate-800">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Sliders className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <h2 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
              {isDe ? 'Personalisierter Benchmark' : 'Personalized Benchmark'}
            </h2>
            {customActive && (
              <span className="text-xs font-mono text-slate-600 dark:text-slate-400 tabular-nums">
                {isDe ? '· Aktiv auf Finaler Punktzahl' : '· Active on Final Score'}
              </span>
            )}
          </div>
          <p className="text-xs text-slate-600 dark:text-slate-400 mt-0.5 leading-snug">
            {isDe
              ? 'Gewichten Sie die 9 Faktoren von 0 % bis 100 %. Die Finale Punktzahl berechnet sich in Echtzeit neu und sortiert die Rangliste automatisch um.'
              : 'Weight each of the 9 factors from 0% to 100%. The Final Score recalculates in real time and smoothly re-sorts the ranking.'}
          </p>
        </div>

        {/* Presets & Reset */}
        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {WEIGHT_PRESETS.map((preset) => {
            const active =
              preset.id === 'standard'
                ? !customActive
                : isPresetActive(preset.weights);
            const presetLabel = isDe ? preset.labelDe : preset.labelEn;
            const presetBadge = isDe ? preset.badgeDe : preset.badgeEn;
            const presetDesc = isDe ? preset.descriptionDe : preset.descriptionEn;
            return (
              <Tooltip
                key={preset.id}
                title={presetLabel}
                badge={presetBadge}
                position="bottom"
                align="center"
                width="w-[360px]"
                content={
                  <div className="space-y-1.5">
                    <p className="leading-snug">{presetDesc}</p>
                    {preset.scrollTargetId && onScrollToParagraph && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onScrollToParagraph(preset.scrollTargetId!);
                        }}
                        className="w-full pt-1.5 border-t border-slate-700/60 text-xs text-slate-200 hover:text-emerald-300 flex items-center gap-1.5 cursor-pointer text-left transition-colors group"
                      >
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0 group-hover:scale-125 transition-transform" />
                        <span className="group-hover:underline font-medium">
                          {isDe
                            ? 'Klicken, um zur Erklärung zu springen'
                            : 'Click to jump to explanation'}
                        </span>
                      </button>
                    )}
                  </div>
                }
              >
                <button
                  type="button"
                  onClick={() => onApplyWeights({ ...preset.weights })}
                  className={`px-2.5 py-1 rounded-md text-xs font-mono font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                    active
                      ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                      : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                  }`}
                >
                  {presetLabel}
                </button>
              </Tooltip>
            );
          })}

          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="px-2 py-1 rounded-md text-xs font-mono text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer whitespace-nowrap shrink-0"
              aria-label={isDe ? 'Gewichtungsleiste schließen' : 'Close weighting panel'}
            >
              {isDe ? 'Ausblenden' : 'Hide'}
            </button>
          )}
        </div>
      </div>

      {/* Zero-weight guard banner */}
      {totalWeight <= 0 && (
        <div className="mt-3 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-200 flex items-center justify-between gap-2">
          <span>
            {isDe
              ? 'Alle 9 Faktoren stehen auf 0 %. Erhöhen Sie mindestens einen Regler über 0 %, um eine gewichtete Punktzahl zu berechnen.'
              : 'All 9 factors are at 0%. Increase at least one slider above 0% to compute a weighted score.'}
          </span>
          <button
            type="button"
            onClick={() => onApplyWeights({ ...DEFAULT_BENCHMARK_WEIGHTS })}
            className="font-mono font-bold underline cursor-pointer shrink-0"
          >
            {isDe ? 'Standard' : 'Default'}
          </button>
        </div>
      )}

      {/* 9 Criterion Sliders Grid (flat 3×3 layout, no nested card borders) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4 pt-3">
        {BENCHMARK_COMPONENTS.map((comp, idx) => {
          const key = comp.key as ActiveBenchmarkKey;
          const weightVal = Math.round(weights[key] ?? 100);
          const effectivePct = normalized[key] * 100;
          const label = getBenchmarkCategoryLabel(
            categoryNames?.[idx],
            lang,
            comp,
            isPreTranslatedCategoryNames
          );
          const descText = isDe ? comp.descriptionDe : comp.descriptionEn;
          const targetId = BENCHMARK_ANCHOR_MAP[key] || 'note-col-d';
          const isZero = weightVal === 0;

          return (
            <div key={comp.id} className="flex flex-col gap-1 min-w-0">
              {/* Row 1: Criterion Label & Tabular Weights */}
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor={`weight-slider-${comp.id}`}
                  className={`flex items-center gap-1.5 text-xs font-semibold truncate cursor-pointer ${
                    isZero
                      ? 'text-slate-500 dark:text-slate-500 line-through'
                      : 'text-slate-900 dark:text-slate-100'
                  }`}
                >
                  <span
                    className="w-2.5 h-2.5 rounded-xs shrink-0"
                    style={{
                      backgroundColor: comp.color,
                      opacity: isZero ? 0.35 : 1,
                    }}
                  />
                  <span className="truncate">{label}</span>
                </label>

                <div className="flex items-center gap-1.5 font-mono text-xs tabular-nums shrink-0">
                  <span
                    className={`font-bold ${
                      isZero
                        ? 'text-slate-500 dark:text-slate-500'
                        : 'text-slate-950 dark:text-white'
                    }`}
                  >
                    {weightVal}%
                  </span>
                  <span className="text-xs text-slate-600 dark:text-slate-400">
                    ({isDe ? effectivePct.toFixed(1).replace('.', ',') : effectivePct.toFixed(1)}%)
                  </span>
                </div>
              </div>

              {/* Row 2: Short explanation from label pop-up + jump link to detailed explanation below */}
              <p className="text-[11px] text-slate-600 dark:text-slate-400 leading-snug">
                {descText}{' '}
                {onScrollToParagraph && (
                  <button
                    type="button"
                    onClick={() => onScrollToParagraph(targetId)}
                    className="inline-flex items-center font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer whitespace-nowrap"
                  >
                    {isDe ? 'Erklärung ↓' : 'Details ↓'}
                  </button>
                )}
              </p>

              {/* Row 3: 0% to 100% Slider */}
              <div className="flex items-center gap-2 pt-0.5 mt-auto">
                <button
                  type="button"
                  onClick={() => onWeightChange(key, weightVal === 0 ? 100 : 0)}
                  className="text-xs font-mono text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer shrink-0 tabular-nums"
                  title={
                    weightVal === 0
                      ? isDe
                        ? 'Auf 100 % setzen'
                        : 'Set to 100%'
                      : isDe
                      ? 'Auf 0 % stummschalten'
                      : 'Mute to 0%'
                  }
                >
                  0%
                </button>
                <input
                  id={`weight-slider-${comp.id}`}
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={weightVal}
                  onChange={(e) => onWeightChange(key, Number(e.target.value))}
                  aria-label={`${label}: ${descText}`}
                  style={{ accentColor: comp.color }}
                  className="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer"
                />
                <button
                  type="button"
                  onClick={() => onWeightChange(key, 100)}
                  className="text-xs font-mono text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer shrink-0 tabular-nums"
                  title={isDe ? 'Auf 100 % setzen' : 'Set to 100%'}
                >
                  100%
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
});
