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

export type ImputationSliderMode = 'composite' | 'single';

/**
 * maxImputed ranges cleanly from 0 to 9 across all views:
 * - 0:    "Nur gemessen"    / "Measured only"
 * - 1..9: "Max. k/9 gesch." / "Max k/9 est."
 * Future forecast models are always kept visible when the "Future" era filter is active.
 */
export function getImputationStepLabel(
  maxImputed: number,
  lang: 'de' | 'en',
  _mode: ImputationSliderMode = 'composite'
): string {
  const k = Math.max(0, Math.min(9, Math.round(maxImputed)));
  if (k === 0) {
    return lang === 'de' ? 'Nur gemessen' : 'Measured only';
  }
  return lang === 'de' ? `Max. ${k}/9 gesch.` : `Max ${k}/9 est.`;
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
  mode?: ImputationSliderMode;
}

export const SampleSizeDeltaBadge: React.FC<SampleSizeDeltaBadgeProps> = ({
  step,
  currentCount,
  countsByStep,
  lang,
  align = 'left',
  scopeSuffix = '',
  mode = 'composite',
}) => {
  const k = Math.max(0, Math.min(9, Math.round(step)));
  const minMeasured = 9 - k;
  const activeStepLabel = getImputationStepLabel(k, lang, mode);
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
            {mode === 'single'
              ? k === 0
                ? lang === 'de'
                  ? `Nur direkt gemessene Rohwerte dieses Benchmarks (Zukunftsprognosen bleiben sichtbar, sofern Zukunft aktiv ist${scopeSuffix}): n = ${strictCount} Modelle.`
                  : `Directly measured raw values for this benchmark only (future forecasts stay visible when Future is active${scopeSuffix}): n = ${strictCount} models.`
                : lang === 'de'
                ? `Direkt gemessene Werte dieses Benchmarks immer sichtbar; geschätzte (imputierte) Werte nur bei mind. ${minMeasured}/9 insgesamt gemessenen Benchmarks${scopeSuffix}: +${stepDelta} Modelle in dieser Stufe (+${totalDelta} vs. nur gemessen).`
                : `Directly measured values always shown; imputed estimates require at least ${minMeasured}/9 overall benchmarks measured${scopeSuffix}: +${stepDelta} models at this step (+${totalDelta} vs. measured only).`
              : k === 0
              ? lang === 'de'
                ? `Nur gemessene Rohwerte ohne Schätzung (9/9 direkt gemessen; Zukunftsprognosen bleiben sichtbar, sofern Zukunft aktiv ist${scopeSuffix}): n = ${strictCount} Modelle.`
                : `Measured raw values only without estimates (9/9 directly measured; future forecasts stay visible when Future is active${scopeSuffix}): n = ${strictCount} models.`
              : lang === 'de'
              ? `Maximal ${k} von 9 Benchmarks geschätzt/imputiert (mind. ${minMeasured}/9 direkt gemessen${scopeSuffix}): +${stepDelta} Modelle durch diese Stufe (+${totalDelta} vs. nur gemessen).`
              : `At most ${k} of 9 benchmarks estimated/imputed (≥ ${minMeasured}/9 directly measured${scopeSuffix}): +${stepDelta} models at this step (+${totalDelta} vs. measured only).`}
          </p>
          <div className="pt-1 border-t border-slate-700/70 font-mono text-[11px] text-slate-300 space-y-0.5">
            <div className="flex justify-between">
              <span>
                {lang === 'de' ? 'Basis (Nur gemessen):' : 'Baseline (Measured only):'}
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
                      ? 'Zuwachs gesamt vs. Basis:'
                      : 'Total added vs. baseline:'}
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
  mode?: ImputationSliderMode;
}

export const UnifiedImputationSlider: React.FC<UnifiedImputationSliderProps> = ({
  step,
  onChange,
  lang,
  onOpenImputationMethodology,
  tooltipAlign = 'left',
  compact = false,
  mode = 'composite',
}) => {
  const k = Math.max(0, Math.min(9, Math.round(step)));
  const minMeasured = 9 - k;
  const activeStepLabel = getImputationStepLabel(k, lang, mode);

  return (
    <div
      className={`${CONTROL_SHELL_CLASS} flex items-center gap-1.5 min-[560px]:gap-1 w-full min-[560px]:w-auto shrink-0 select-none`}
      role="group"
      aria-label={
        mode === 'single'
          ? lang === 'de'
            ? 'Schätzqualität für fehlende Einzelwerte (Mindest-Messabdeckung)'
            : 'Estimate quality filter for missing single-score values (minimum measured coverage)'
          : lang === 'de'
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
          mode === 'single'
            ? lang === 'de'
              ? 'Strenger (−1): höhere Mindest-Messabdeckung für Schätzwerte'
              : 'Stricter (−1): require higher overall measurement coverage for estimates'
            : lang === 'de'
              ? 'Strenger (−1): weniger Imputation erlauben (Richtung Rohwerte)'
              : 'Stricter (−1): allow fewer imputed benchmarks (toward raw)'
        }
        aria-label={
          mode === 'single'
            ? lang === 'de'
              ? 'Höhere Mindest-Messabdeckung für Schätzwerte fordern'
              : 'Require higher measurement coverage for estimates'
            : lang === 'de'
              ? 'Weniger imputierte Benchmarks erlauben'
              : 'Allow fewer imputed benchmarks'
        }
      >
        <Minus className={STEPPER_ICON_CLASS} />
      </button>

      <Tooltip
        title={
          mode === 'single'
            ? lang === 'de'
              ? `Einzelscore-Imputation: ${activeStepLabel}`
              : `Single-Score Imputation: ${activeStepLabel}`
            : lang === 'de'
              ? `Imputations-Filter: ${activeStepLabel}`
              : `Imputation Filter: ${activeStepLabel}`
        }
        align={tooltipAlign}
        width="w-80"
        className="flex-1 min-[560px]:flex-none min-w-0"
        content={
          <div className="space-y-1.5 text-xs">
            <p className="leading-snug">
              {mode === 'single'
                ? k === 0
                  ? lang === 'de'
                    ? 'Nur gemessen: Zeigt für diesen Einzelscore ausschließlich direkt gemessene Rohwerte. (Zukunftsprognosen bleiben unabhängig vom Regler sichtbar, sofern „Zukunft“ aktiv ist.)'
                    : 'Measured only: Shows strictly directly measured raw values for this benchmark. (Future forecasts stay visible regardless of this filter whenever "Future" is active.)'
                  : lang === 'de'
                  ? `Direkt gemessene Werte dieses Benchmarks werden immer gezeigt. Geschätzte (imputierte) Werte erscheinen nur, wenn mind. ${minMeasured} von insgesamt 9 Benchmarks echt gemessen wurden – je höher der Anteil, desto zuverlässiger die Schätzung. (Zukunftsprognosen bleiben immer sichtbar, sofern „Zukunft“ aktiv ist.)`
                  : `Directly measured values for this benchmark are always shown. Imputed estimates are included only when at least ${minMeasured} of all 9 benchmarks are directly measured — higher coverage means more reliable estimates. (Future forecasts stay visible whenever "Future" is active.)`
                : k === 0
                ? lang === 'de'
                  ? 'Nur gemessen: Zeigt ausschließlich direkt gemessene Rohwerte ohne Schätzung (für die Finale Punktzahl alle 9/9 Benchmarks gemessen). Zukunftsprognosen bleiben sichtbar, sofern „Zukunft“ aktiv ist.'
                  : 'Measured only: Shows strictly measured raw data without estimates (all 9/9 benchmarks measured for Final Score). Future forecasts stay visible whenever "Future" is active.'
                : lang === 'de'
                ? `Max. ${k} von 9 Benchmarks geschätzt (imputiert) — entspricht mind. ${minMeasured} von 9 direkt gemessenen Benchmarks. Fehlende Tests werden per Regression geschätzt, damit fehlende schwere Benchmarks den Gesamtschnitt nicht verzerren. (Zukunftsprognosen bleiben sichtbar, sofern „Zukunft“ aktiv ist.)`
                : `At most ${k} of 9 benchmarks estimated (imputed) — equivalent to at least ${minMeasured} of 9 directly measured benchmarks. Missing tests are estimated via regression so omitted hard benchmarks do not bias the composite score. (Future forecasts stay visible whenever "Future" is active.)`}
            </p>
            <p className="text-[11px] text-slate-400">
              {mode === 'single'
                ? lang === 'de'
                  ? '− fordert mehr gemessene Benchmarks als Basis (bis „Nur gemessen“), + erlaubt Schätzwerte auch bei geringerer Abdeckung.'
                  : '− requires more measured benchmarks as basis (down to "Measured only"), + allows estimates with lower coverage.'
                : lang === 'de'
                  ? 'Steuerung schrittweise über − (strenger bis „Nur gemessen“) und + (bis „Max. 9/9 gesch.“).'
                  : 'Step cleanly via − (stricter down to "Measured only") and + (up to "Max 9/9 est.").'}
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
          mode === 'single'
            ? lang === 'de'
              ? 'Lockerer (+1): Schätzwerte auch bei geringerer Messabdeckung erlauben'
              : 'Relax (+1): allow estimates with lower overall measurement coverage'
            : lang === 'de'
              ? 'Lockerer (+1): eine weitere imputierte Teil-Punktzahl erlauben'
              : 'Relax (+1): allow one more imputed sub-score'
        }
        aria-label={
          mode === 'single'
            ? lang === 'de'
              ? 'Schätzwerte bei geringerer Messabdeckung erlauben'
              : 'Allow estimates with lower measurement coverage'
            : lang === 'de'
              ? 'Mehr imputierte Benchmarks erlauben'
              : 'Allow more imputed benchmarks'
        }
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
            <Sigma className="w-3.5 h-3.5" />
          </button>
        </Tooltip>
      )}
    </div>
  );
};
