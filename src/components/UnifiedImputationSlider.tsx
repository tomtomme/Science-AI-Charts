import React from 'react';
import { Minus, Plus, Sigma } from 'lucide-react';
import { Tooltip } from './Tooltip';
import {
  CONTROL_SHELL_CLASS,
  STEPPER_BTN_CLASS,
  STEPPER_ICON_CLASS,
  STEPPER_INFO_BTN_CLASS,
  STEPPER_VALUE_CLASS,
} from './controlBarStyles';

/**
 * maxImputed ranges cleanly from 0 to 9:
 * - 0    = "0 imputiert (Roh)"  (strictly measured raw values, 9/9 measured for composites, future models hidden)
 * - 1..9 = "Bis k imputiert"    (at most k of 9 benchmarks imputed, i.e., >= (9 - k)/9 measured)
 */
export function getImputationStepLabel(maxImputed: number, lang: 'de' | 'en'): string {
  const k = Math.max(0, Math.min(9, Math.round(maxImputed)));
  if (k === 0) {
    return lang === 'de' ? '0 imputiert (Roh)' : '0 imputed (Raw)';
  }
  return lang === 'de' ? `Bis ${k} imputiert` : `Up to ${k} imputed`;
}

export function getImputationStepDeltas(
  maxImputed: number,
  currentCount: number,
  countsByStep: Record<number, number>
): { strictCount: number; stepDelta: number; totalDelta: number } {
  const k = Math.max(0, Math.min(9, Math.round(maxImputed)));
  const strictCount = countsByStep[0] ?? 0;
  const stricterCount = k > 0 ? (countsByStep[k - 1] ?? strictCount) : strictCount;
  const stepDelta = k === 0 ? 0 : Math.max(0, currentCount - stricterCount);
  const totalDelta = k === 0 ? 0 : Math.max(0, currentCount - strictCount);
  return { strictCount, stepDelta, totalDelta };
}

interface SampleSizeDeltaBadgeProps {
  step: number; // maxImputed in 0..9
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
  const k = Math.max(0, Math.min(9, Math.round(step)));
  const minMeasured = 9 - k;
  const activeStepLabel = getImputationStepLabel(k, lang);
  const { strictCount, stepDelta, totalDelta } = getImputationStepDeltas(
    k,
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
            {k === 0
              ? lang === 'de'
                ? `Reine Rohwerte ohne Imputation (0 imputiert · für die Finale Punktzahl 9/9 direkt gemessen, Zukunftsmodelle ausgeblendet${scopeSuffix}): n = ${strictCount} Modelle.`
                : `Pure raw measurements without imputation (0 imputed · 9/9 directly measured for Final Score, future models hidden${scopeSuffix}): n = ${strictCount} models.`
              : lang === 'de'
              ? `Maximal ${k} von 9 Benchmarks imputiert (entspricht mind. ${minMeasured}/9 direkt gemessen${scopeSuffix}): +${stepDelta} Modelle durch diese Stufe (insgesamt +${totalDelta} gegenüber 0 imputiert).`
              : `At most ${k} of 9 benchmarks imputed (equivalent to ≥ ${minMeasured}/9 directly measured${scopeSuffix}): +${stepDelta} models added at this step (+${totalDelta} total vs. 0 imputed).`}
          </p>
          <div className="pt-1 border-t border-slate-700/70 font-mono text-[11px] text-slate-300 space-y-0.5">
            <div className="flex justify-between">
              <span>
                {lang === 'de'
                  ? 'Basis (0 imputiert · Roh):'
                  : 'Baseline (0 imputed · Raw):'}
              </span>
              <span className="font-bold text-white">n = {strictCount}</span>
            </div>
            {k > 0 && (
              <>
                <div className="flex justify-between">
                  <span>
                    {lang === 'de'
                      ? `Zuwachs Stufe ${k - 1} → ${k}:`
                      : `Added step ${k - 1} → ${k}:`}
                  </span>
                  <span className="font-bold text-emerald-300">+{stepDelta}</span>
                </div>
                <div className="flex justify-between">
                  <span>
                    {lang === 'de'
                      ? 'Zuwachs gesamt vs. Roh:'
                      : 'Total added vs. Raw:'}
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
        {k > 0 && (
          <span
            className={`text-[10px] sm:text-[11px] font-extrabold px-1 py-0.2 rounded ${
              stepDelta > 0
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-slate-200/70 dark:bg-slate-700/70 text-slate-600 dark:text-slate-300'
            }`}
          >
            +{stepDelta}
            {k > 1 && totalDelta !== stepDelta ? ` (Σ+${totalDelta})` : ''}
          </span>
        )}
      </span>
    </Tooltip>
  );
};

interface UnifiedImputationSliderProps {
  step: number; // maxImputed in 0..9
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
  const k = Math.max(0, Math.min(9, Math.round(step)));
  const minMeasured = 9 - k;
  const activeStepLabel = getImputationStepLabel(k, lang);

  return (
    <div
      className={`${CONTROL_SHELL_CLASS} flex items-center gap-1.5 min-[560px]:gap-1 w-full min-[560px]:w-auto shrink-0 select-none`}
      role="group"
      aria-label={
        lang === 'de'
          ? 'Maximal erlaubte imputierte Benchmarks (0 bis 9)'
          : 'Maximum allowed imputed benchmarks (0 to 9)'
      }
    >
      <button
        type="button"
        onClick={() => onChange(Math.max(0, k - 1))}
        disabled={k <= 0}
        className={STEPPER_BTN_CLASS}
        title={
          lang === 'de'
            ? 'Strenger (−1): weniger Imputation erlauben (Richtung Rohwerte)'
            : 'Stricter (−1): allow fewer imputed benchmarks (toward raw)'
        }
        aria-label={lang === 'de' ? 'Weniger imputierte Benchmarks erlauben' : 'Allow fewer imputed benchmarks'}
      >
        <Minus className={STEPPER_ICON_CLASS} />
      </button>

      <Tooltip
        title={
          lang === 'de'
            ? `Imputations-Filter: ${activeStepLabel}`
            : `Imputation Filter: ${activeStepLabel}`
        }
        align={tooltipAlign}
        width="w-76"
        className="flex-1 min-[560px]:flex-none min-w-0"
        content={
          <div className="space-y-1.5 text-xs">
            <p className="leading-snug">
              {k === 0
                ? lang === 'de'
                  ? '0 imputiert (nur Rohwerte): Zeigt ausschließlich direkt gemessene Daten ohne geschätzte Werte (für die Finale Punktzahl alle 9/9 Benchmarks gemessen; Zukunftsmodelle ausgeblendet).'
                  : '0 imputed (raw only): Shows strictly measured raw data without estimated values (all 9/9 benchmarks measured for Final Score; future models hidden).'
                : lang === 'de'
                ? `Bis ${k} von 9 Benchmarks imputiert — entspricht mind. ${minMeasured} von 9 direkt gemessenen Benchmarks. Fehlende Tests werden per Regression geschätzt, damit fehlende schwere Benchmarks den Gesamtschnitt nicht verzerren.`
                : `Up to ${k} of 9 benchmarks imputed — equivalent to at least ${minMeasured} of 9 directly measured benchmarks. Missing tests are estimated via regression so omitted hard benchmarks do not bias the composite score.`}
            </p>
            <p className="text-[11px] text-slate-400">
              {lang === 'de'
                ? 'Steuerung schrittweise über − (strenger bis 0 imputiert) und + (bis 9 imputiert).'
                : 'Step cleanly via − (stricter down to 0 imputed) and + (up to 9 imputed).'}
            </p>
          </div>
        }
      >
        <span
          className={`${STEPPER_VALUE_CLASS} w-full ${
            compact ? 'min-[560px]:w-[126px]' : 'min-[560px]:w-[138px]'
          } shadow-2xs text-center transition-colors ${
            k === 0
              ? 'bg-emerald-600 text-white'
              : 'bg-indigo-600 text-white'
          }`}
        >
          <span className="truncate">{activeStepLabel}</span>
        </span>
      </Tooltip>

      <button
        type="button"
        onClick={() => onChange(Math.min(9, k + 1))}
        disabled={k >= 9}
        className={STEPPER_BTN_CLASS}
        title={
          lang === 'de'
            ? 'Lockerer (+1): eine weitere imputierte Teil-Punktzahl erlauben'
            : 'Relax (+1): allow one more imputed sub-score'
        }
        aria-label={lang === 'de' ? 'Mehr imputierte Benchmarks erlauben' : 'Allow more imputed benchmarks'}
      >
        <Plus className={STEPPER_ICON_CLASS} />
      </button>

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
          className="shrink-0"
        >
          <button
            type="button"
            onClick={onOpenImputationMethodology}
            aria-label={
              lang === 'de'
                ? 'Imputationslogik und Formeln erklären'
                : 'Explain imputation logic and formulas'
            }
            className={STEPPER_INFO_BTN_CLASS}
          >
            <Sigma className="w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5" />
          </button>
        </Tooltip>
      )}
    </div>
  );
};
