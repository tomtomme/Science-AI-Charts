import React from 'react';
import { Minus, Plus, Sigma } from 'lucide-react';
import { Tooltip } from './Tooltip';

export function getImputationStepLabel(step: number, lang: 'de' | 'en'): string {
  if (step < 0) {
    return lang === 'de'
      ? `Bis ${Math.abs(step)} imputiert`
      : `Up to ${Math.abs(step)} imputed`;
  }
  if (step === 0) {
    return lang === 'de' ? '8/8 gemessen (0 imp.)' : '8/8 measured (0 imp.)';
  }
  return lang === 'de'
    ? `≥ ${8 - step}/8 gemessen (Roh)`
    : `≥ ${8 - step}/8 measured (Raw)`;
}

export function getImputationStepDeltas(
  step: number,
  currentCount: number,
  countsByStep: Record<number, number>
): { strictCount: number; stepDelta: number; totalDelta: number } {
  const strictCount = countsByStep[0] ?? 0;
  const stricterStep = step > 0 ? step - 1 : step < 0 ? step + 1 : 0;
  const stricterCount = countsByStep[stricterStep] ?? strictCount;
  const stepDelta = step === 0 ? 0 : Math.max(0, currentCount - stricterCount);
  const totalDelta = step === 0 ? 0 : Math.max(0, currentCount - strictCount);
  return { strictCount, stepDelta, totalDelta };
}

interface SampleSizeDeltaBadgeProps {
  step: number;
  currentCount: number;
  countsByStep: Record<number, number>;
  lang: 'de' | 'en';
  align?: 'left' | 'right' | 'center';
  scopeSuffix?: string;
}

export const SampleSizeDeltaBadge: React.FC<SampleSizeDeltaBadgeProps> = ({
  step,
  currentCount,
  countsByStep,
  lang,
  align = 'left',
  scopeSuffix = '',
}) => {
  const activeStepLabel = getImputationStepLabel(step, lang);
  const { strictCount, stepDelta, totalDelta } = getImputationStepDeltas(
    step,
    currentCount,
    countsByStep
  );

  return (
    <Tooltip
      title={
        lang === 'de'
          ? `Stichprobe n = ${currentCount} (${activeStepLabel})`
          : `Sample size n = ${currentCount} (${activeStepLabel})`
      }
      align={align}
      width="w-80"
      content={
        <div className="space-y-1.5 text-xs">
          <p className="leading-snug">
            {step === 0
              ? lang === 'de'
                ? `Strengste Rohdaten-Bedingung (8/8 Benchmarks direkt gemessen, 0 imputiert${scopeSuffix}): n = ${strictCount} Modelle.`
                : `Strictest raw condition (8/8 benchmarks directly measured, 0 imputed${scopeSuffix}): n = ${strictCount} models.`
              : step > 0
              ? lang === 'de'
                ? `Reine Rohwerte ohne Imputation (mind. ${8 - step} von 8 Teil-Punktzahlen gemessen${scopeSuffix}): +${stepDelta} Modelle im Vergleich zu ≥ ${8 - step + 1}/8 (insgesamt +${totalDelta} gegenüber 8/8).`
                : `Pure raw values without imputation (at least ${8 - step} of 8 sub-scores measured${scopeSuffix}): +${stepDelta} models vs. ≥ ${8 - step + 1}/8 (+${totalDelta} total vs. 8/8).`
              : lang === 'de'
              ? `Inklusive imputierter Schätzwerte (max. ${Math.abs(step)} von 8 Teil-Punktzahlen imputiert, mind. ${8 - Math.abs(step)}/8 gemessen${scopeSuffix}): +${stepDelta} Modelle durch diese Stufe (insgesamt +${totalDelta} gegenüber 0 imputiert / 8/8 gemessen).`
              : `Including imputed estimates (at most ${Math.abs(step)} of 8 sub-scores imputed, ≥ ${8 - Math.abs(step)}/8 measured${scopeSuffix}): +${stepDelta} models added at this step (+${totalDelta} total vs. 0 imputed / 8/8 measured).`}
          </p>
          <div className="pt-1 border-t border-slate-700/70 font-mono text-[11px] text-slate-300 space-y-0.5">
            <div className="flex justify-between">
              <span>
                {lang === 'de'
                  ? 'Basis (8/8 gemessen · 0 imp.):'
                  : 'Baseline (8/8 measured · 0 imp.):'}
              </span>
              <span className="font-bold text-white">n = {strictCount}</span>
            </div>
            {step !== 0 && (
              <>
                <div className="flex justify-between">
                  <span>
                    {lang === 'de' ? 'Zuwachs letzte Stufe:' : 'Added by current step:'}
                  </span>
                  <span className="font-bold text-emerald-300">+{stepDelta}</span>
                </div>
                <div className="flex justify-between">
                  <span>
                    {lang === 'de' ? 'Zuwachs gesamt vs. 8/8:' : 'Total added vs. 8/8:'}
                  </span>
                  <span className="font-bold text-amber-300">+{totalDelta}</span>
                </div>
              </>
            )}
          </div>
        </div>
      }
    >
      <span className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 rounded-lg border font-mono text-[11px] sm:text-xs font-bold tabular-nums whitespace-nowrap shrink-0 bg-slate-100/90 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200">
        <span>n = {currentCount}</span>
        {step !== 0 && (
          <span
            className={`text-[10px] sm:text-[11px] font-extrabold px-1 py-0.2 rounded ${
              stepDelta > 0
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-200/70 dark:bg-slate-700/70 text-slate-600 dark:text-slate-300'
            }`}
          >
            +{stepDelta}
            {Math.abs(step) > 1 && totalDelta !== stepDelta ? ` (Σ+${totalDelta})` : ''}
          </span>
        )}
      </span>
    </Tooltip>
  );
};

interface UnifiedImputationSliderProps {
  step: number;
  onChange: (nextStep: number) => void;
  lang: 'de' | 'en';
  onOpenImputationMethodology?: () => void;
  tooltipAlign?: 'left' | 'right' | 'center';
  compact?: boolean;
}

export const UnifiedImputationSlider: React.FC<UnifiedImputationSliderProps> = ({
  step,
  onChange,
  lang,
  onOpenImputationMethodology,
  tooltipAlign = 'left',
  compact = false,
}) => {
  const activeStepLabel = getImputationStepLabel(step, lang);

  return (
    <div
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-lg border bg-white dark:bg-slate-800/90 border-slate-200 dark:border-slate-700/80 font-mono text-[11px] sm:text-xs shrink-0 shadow-2xs ${
        compact ? 'max-w-full' : ''
      }`}
    >
      <button
        type="button"
        onClick={() => onChange(Math.max(-8, step - 1))}
        disabled={step <= -8}
        className="w-5 h-5 flex items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-30 cursor-pointer shrink-0 transition-colors"
        title={
          lang === 'de'
            ? 'Nach links: mehr Imputation erlauben / strengere Rohwert-Schwelle'
            : 'Step left: allow more imputation / stricter raw threshold'
        }
        aria-label={lang === 'de' ? 'Stufe nach links' : 'Step left'}
      >
        <Minus className="w-3 h-3" />
      </button>

      <input
        type="range"
        min={-8}
        max={7}
        step={1}
        value={step}
        onChange={(e) => onChange(Number(e.target.value))}
        aria-label={
          lang === 'de'
            ? 'Imputations- und Rohwert-Schwelle anpassen'
            : 'Adjust imputation and raw measurement threshold'
        }
        className={`${compact ? 'w-14 sm:w-20' : 'w-16 sm:w-24'} h-1.5 rounded-lg appearance-none cursor-pointer bg-slate-200 dark:bg-slate-700 ${
          step < 0
            ? 'accent-indigo-600'
            : step === 0
            ? 'accent-emerald-600'
            : 'accent-amber-600'
        }`}
      />

      <button
        type="button"
        onClick={() => onChange(Math.min(7, step + 1))}
        disabled={step >= 7}
        className="w-5 h-5 flex items-center justify-center rounded hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 disabled:opacity-30 cursor-pointer shrink-0 transition-colors"
        title={
          lang === 'de'
            ? 'Nach rechts: weniger Imputation / Rohwerte ab 7/8, 6/8 … Messungen'
            : 'Step right: fewer imputed / pure raw from 7/8, 6/8 … measurements'
        }
        aria-label={lang === 'de' ? 'Stufe nach rechts' : 'Step right'}
      >
        <Plus className="w-3 h-3" />
      </button>

      <Tooltip
        title={
          lang === 'de'
            ? 'Vereinigter Imputations- & Rohwert-Regler'
            : 'Unified Imputation & Raw Measurement Slider'
        }
        align={tooltipAlign}
        width="w-80"
        content={
          <div className="space-y-1.5 text-xs">
            <p className="leading-snug">
              {lang === 'de'
                ? 'Vereint Imputations- und Rohwert-Filter in einem Regler: Links („Bis 8…1 imputiert“) werden fehlende Teil-Benchmarks per Imputation ergänzt; in der Mitte („8/8 gemessen“) zählen nur vollständige Rohdaten; rechts („≥ 7/8…1/8 gemessen (Roh)“) wird ohne Imputation nur aus den tatsächlich gemessenen Rohwerten gemittelt. Klick auf das Label wechselt schnell zwischen den drei Ankerpunkten.'
                : 'Unifies imputation and raw filters in one slider: Left ("Up to 8…1 imputed") fills missing sub-benchmarks via imputation; center ("8/8 measured") shows complete raw cases only; right ("≥ 7/8…1/8 measured (Raw)") averages purely over measured raw values without imputation. Click the label to cycle between the three anchor points.'}
            </p>
          </div>
        }
      >
        <button
          type="button"
          onClick={() => {
            if (step < 0) {
              onChange(0);
            } else if (step === 0) {
              onChange(1);
            } else {
              onChange(-8);
            }
          }}
          className={`px-1.5 py-0.5 rounded font-bold whitespace-nowrap cursor-pointer transition-colors ${
            step < 0
              ? 'bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/70'
              : step === 0
              ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800/70'
              : 'bg-amber-50 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border border-amber-300 dark:border-amber-800/70'
          }`}
        >
          {activeStepLabel}
        </button>
      </Tooltip>

      {onOpenImputationMethodology && (
        <Tooltip
          title={lang === 'de' ? 'Imputationslogik & Formeln' : 'Imputation Logic & Formulas'}
          content={
            lang === 'de'
              ? 'Alle 10 Imputationsformeln, LOOCV-Kennzahlen, Labor-Zuschläge & Punktzahl-Gewichtung im Detail anzeigen.'
              : 'Inspect all 10 imputation formulas, LOOCV metrics, lab offsets & composite score weighting.'
          }
          align={tooltipAlign}
          width="w-64"
        >
          <button
            type="button"
            onClick={onOpenImputationMethodology}
            aria-label={
              lang === 'de'
                ? 'Imputationslogik und Formeln erklären'
                : 'Explain imputation logic and formulas'
            }
            className="inline-flex items-center justify-center p-1 rounded text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100/80 dark:hover:bg-indigo-950/70 transition-colors cursor-pointer"
          >
            <Sigma className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      )}
    </div>
  );
};
