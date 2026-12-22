import React from 'react';
import { Minus, Plus } from 'lucide-react';
import { RegressionOption } from '../data/regressionOptions';
import { Language } from '../utils/i18n';
import { Tooltip } from './Tooltip';
import {
  CONTROL_SHELL_CLASS,
  STEPPER_BTN_CLASS,
  STEPPER_ICON_CLASS,
  STEPPER_VALUE_CLASS,
} from './controlBarStyles';

export interface RegressionModelControlsProps {
  lang: Language;
  options: RegressionOption[];
  regressionIndex: number;
  onRegressionIndexChange: React.Dispatch<React.SetStateAction<number>>;
  polyDegree: number;
  onPolyDegreeChange: (deg: number) => void;
  loessSpan: number;
  onLoessSpanChange: (span: number) => void;
  iconColorClass?: string;
  sliderAccentClass?: string;
  formula?: string;
}

export const RegressionModelControls: React.FC<RegressionModelControlsProps> = ({
  lang,
  options,
  regressionIndex,
  onRegressionIndexChange,
  polyDegree,
  onPolyDegreeChange,
  loessSpan,
  onLoessSpanChange,
  formula,
}) => {
  const activeRegression = options[regressionIndex] || options[0];

  return (
    <div className="flex items-center gap-2 min-[560px]:gap-1.5 lg:gap-1 xl:gap-1.5 w-full min-[560px]:w-auto min-w-0 max-w-full">
      <Tooltip
        title={lang === 'de' ? activeRegression.labelDe : activeRegression.labelEn}
        badge={lang === 'de' ? 'Modell' : 'Model'}
        position="bottom"
        align="center"
        width="w-96"
        className="flex-1 min-[560px]:flex-none min-[560px]:w-auto max-w-full min-w-0"
        content={
          <div className="space-y-2">
            <p className="leading-relaxed text-slate-200">
              {lang === 'de' ? activeRegression.descDe : activeRegression.descEn}
            </p>
            {formula && (
              <div className="pt-1.5 border-t border-slate-700/60 font-mono text-xs text-amber-300">
                {formula}
              </div>
            )}
            {activeRegression.id === 'polynomial' && (
              <div className="pt-1.5 border-t border-slate-700/60 flex items-center justify-between font-mono text-xs text-amber-300">
                <span className="text-slate-300">
                  {lang === 'de' ? 'Aktiver Parameter:' : 'Active parameter:'}
                </span>
                <span className="font-bold">
                  {lang === 'de'
                    ? `Grad ${polyDegree} (${
                        polyDegree === 2
                          ? 'Parabel'
                          : polyDegree === 3
                          ? 'Wendepunkt'
                          : 'Höhere Ordnung'
                      })`
                    : `Degree ${polyDegree} (${
                        polyDegree === 2
                          ? 'Parabola'
                          : polyDegree === 3
                          ? 'Inflection'
                          : 'Higher order'
                      })`}
                </span>
              </div>
            )}
            {activeRegression.id === 'loess' && (
              <div className="pt-1.5 border-t border-slate-700/60 flex items-center justify-between font-mono text-xs text-amber-300">
                <span className="text-slate-300">
                  {lang === 'de' ? 'Aktiver Parameter:' : 'Active parameter:'}
                </span>
                <span className="font-bold">
                  {lang === 'de'
                    ? `Spannweite = ${loessSpan}% (Fensterbreite)`
                    : `Span = ${loessSpan}% (Window width)`}
                </span>
              </div>
            )}
            {activeRegression.id !== 'frontier' && (
              <div className="pt-1.5 border-t border-slate-700/60 text-xs text-slate-300 leading-snug">
                <div className="flex items-center gap-1.5 font-semibold text-emerald-400 mb-0.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0" />
                  <span>{lang === 'de' ? '95%-Konfidenzband' : '95% Confidence Band'}</span>
                </div>
                <p className="text-xs text-slate-300 leading-normal">
                  {lang === 'de'
                    ? 'Das schattierte Band zeigt den statistischen Unsicherheitsbereich der Schätzung: Bei dichter Datenlage ist es schmal, bei wenigen oder streuenden Punkten weitet es sich.'
                    : 'The shaded ribbon reflects estimation uncertainty: narrow where data is abundant, wider where observations are scarce or dispersed.'}
                </p>
              </div>
            )}
          </div>
        }
      >
        <div
          className={`${CONTROL_SHELL_CLASS} flex items-center gap-1.5 min-[560px]:gap-1 w-full min-[560px]:w-auto min-w-0 max-w-full cursor-pointer`}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRegressionIndexChange((prev) => Math.max(0, prev - 1));
            }}
            disabled={regressionIndex <= 0}
            aria-label={lang === 'de' ? 'Vorheriges Regressionsmodell' : 'Previous regression model'}
            className={STEPPER_BTN_CLASS}
            title="-1"
          >
            <Minus className={STEPPER_ICON_CLASS} />
          </button>

          <div className="min-w-0 flex-1 min-[560px]:flex-none min-[560px]:w-[104px] md:w-[116px] xl:w-[132px] flex items-center">
            <span
              className={`${STEPPER_VALUE_CLASS} text-white shadow-2xs truncate w-full hover:opacity-95 transition-opacity`}
              style={{ backgroundColor: activeRegression.color }}
            >
              <span className="truncate">
                {lang === 'de' ? activeRegression.shortDe : activeRegression.shortEn}
              </span>
            </span>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onRegressionIndexChange((prev) => Math.min(options.length - 1, prev + 1));
            }}
            disabled={regressionIndex >= options.length - 1}
            aria-label={lang === 'de' ? 'Nächstes Regressionsmodell' : 'Next regression model'}
            className={STEPPER_BTN_CLASS}
            title="+1"
          >
            <Plus className={STEPPER_ICON_CLASS} />
          </button>
        </div>
      </Tooltip>

      <div
        title={
          activeRegression.id === 'polynomial'
            ? lang === 'de'
              ? 'Polynom-Grad (2–4)'
              : 'Polynomial degree (2–4)'
            : activeRegression.id === 'loess'
            ? lang === 'de'
              ? 'LOESS-Spannweite in % (10–100)'
              : 'LOESS span in % (10–100)'
            : lang === 'de'
            ? 'Kein Parameter für dieses Modell'
            : 'No parameter for this model'
        }
        className={`${CONTROL_SHELL_CLASS} flex items-center justify-center shrink-0 ${
          activeRegression.id !== 'polynomial' && activeRegression.id !== 'loess'
            ? 'opacity-45 cursor-not-allowed'
            : ''
        }`}
      >
        {activeRegression.id === 'polynomial' ? (
          <div className="w-[76px] min-[560px]:w-[68px] xl:w-[76px] h-7 min-[560px]:h-6 flex items-center bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-md px-1.5 min-[560px]:px-1 xl:px-1.5 shadow-2xs">
            <input
              type="number"
              min={2}
              max={4}
              step={1}
              value={polyDegree}
              aria-label={lang === 'de' ? 'Polynom-Grad' : 'Polynomial degree'}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10);
                if (!isNaN(val)) onPolyDegreeChange(Math.min(4, Math.max(2, val)));
              }}
              className="w-full bg-transparent font-mono text-xs min-[560px]:text-[11px] xl:text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-hidden text-right pr-1"
            />
            <span className="text-xs min-[560px]:text-[11px] xl:text-xs font-mono text-slate-600 dark:text-slate-400 select-none">
              {lang === 'de' ? 'Grad' : 'deg'}
            </span>
          </div>
        ) : activeRegression.id === 'loess' ? (
          <div className="w-[76px] min-[560px]:w-[68px] xl:w-[76px] h-7 min-[560px]:h-6 flex items-center bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-600 rounded-md px-1.5 min-[560px]:px-1 xl:px-1.5 shadow-2xs">
            <input
              type="number"
              min={10}
              max={100}
              step={5}
              value={loessSpan}
              aria-label={lang === 'de' ? 'LOESS-Spannweite (%)' : 'LOESS span (%)'}
              onChange={(e) => {
                const val = parseInt(e.target.value, 10);
                if (!isNaN(val)) onLoessSpanChange(Math.min(100, Math.max(10, val)));
              }}
              className="w-full bg-transparent font-mono text-xs min-[560px]:text-[11px] xl:text-xs font-bold text-slate-800 dark:text-slate-100 focus:outline-hidden text-right pr-1"
            />
            <span className="text-xs min-[560px]:text-[11px] xl:text-xs font-mono text-slate-600 dark:text-slate-400 select-none">
              %
            </span>
          </div>
        ) : (
          <div className="w-[76px] min-[560px]:w-[68px] xl:w-[76px] h-7 min-[560px]:h-6 flex items-center justify-center font-mono text-xs min-[560px]:text-[11px] xl:text-xs text-slate-500 dark:text-slate-400 bg-white/50 dark:bg-slate-700/40 rounded-md border border-transparent select-none">
            —
          </div>
        )}
      </div>
    </div>
  );
};
