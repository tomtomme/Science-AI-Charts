import React from 'react';
import { Clock } from 'lucide-react';
import { ModelEra, ModelScope } from '../types';
import { Language, TRANSLATIONS } from '../utils/i18n';
import { Tooltip } from './Tooltip';

export interface ModelEraFilterControlsProps {
  lang: Language;
  modelScope: ModelScope;
  onToggleModelEra: (era: ModelEra) => void;
  eraCounts: { past: number; present: number; future: number };
  isSearchOverridingScope?: boolean;
  compact?: boolean;
  className?: string;
}

export const ModelEraFilterControls: React.FC<ModelEraFilterControlsProps> = React.memo(({
  lang,
  modelScope,
  onToggleModelEra,
  eraCounts,
  isSearchOverridingScope = false,
  compact = false,
  className = '',
}) => {
  const t = TRANSLATIONS[lang];
  const isDe = lang === 'de';

  const groupShellClass = compact
    ? 'flex sm:inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 font-mono text-[11px] w-full sm:w-auto max-w-full min-w-0 shrink-0'
    : 'flex sm:inline-flex items-center gap-0.5 p-1 min-[560px]:p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 font-mono text-[11px] xl:text-xs shadow-2xs w-full sm:w-auto max-w-full min-w-0 shrink-0';

  const btnBaseClass = compact
    ? 'inline-flex items-center justify-center gap-1 w-full sm:w-auto h-8 sm:h-6 px-1.5 rounded-md font-bold transition-all whitespace-nowrap min-w-0'
    : 'inline-flex items-center justify-center gap-1 w-full sm:w-auto h-8 min-[560px]:h-6 px-2 rounded-md font-bold transition-all whitespace-nowrap min-w-0';

  const idleBtnClass =
    'text-slate-700 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white cursor-pointer';

  const labelClass = compact
    ? 'hidden sm:inline-flex text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-400 items-center gap-1 pl-1 pr-0.5 shrink-0 select-none'
    : 'hidden sm:inline-flex text-xs min-[560px]:text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-400 items-center gap-1 pl-1.5 pr-0.5 shrink-0 select-none';

  const eraButtons: Array<{
    era: ModelEra;
    label: string;
    desc: string;
    count: number;
    activeClass: string;
  }> = [
    {
      era: 'past',
      label: t.eraPast,
      desc: t.eraPastDesc,
      count: eraCounts.past,
      activeClass: 'bg-slate-700 dark:bg-slate-200 text-white dark:text-slate-900 shadow-2xs',
    },
    {
      era: 'present',
      label: t.eraPresent,
      desc: t.eraPresentDesc,
      count: eraCounts.present,
      activeClass: 'bg-blue-600 text-white shadow-2xs',
    },
    {
      era: 'future',
      label: t.eraFuture,
      desc: t.eraFutureDesc,
      count: eraCounts.future,
      activeClass: 'bg-violet-600 text-white shadow-2xs',
    },
  ];

  return (
    <div
      className={`${groupShellClass} ${className}`}
      role="group"
      aria-label={t.scopeLabel}
      aria-disabled={isSearchOverridingScope}
    >
      <span className={labelClass}>
        <Clock className="w-3 h-3 text-blue-500 shrink-0" />
        <span>{isDe ? 'Zeitraum' : 'Era'}</span>
      </span>

      {eraButtons.map(({ era, label, desc, count, activeClass }) => {
        const isDisabled = isSearchOverridingScope;
        const isActive = isSearchOverridingScope || modelScope.includes(era);
        const isOnlyActive = !isDisabled && isActive && modelScope.length === 1;
        return (
          <Tooltip
            key={era}
            title={`${label} (${count})`}
            content={
              isSearchOverridingScope
                ? isDe
                  ? 'Bei aktivem Freitextfilter werden automatisch Vergangenheit, Gegenwart & Zukunft durchsucht.'
                  : 'While a text search is active, Past, Present & Future are all searched automatically.'
                : `${desc}${
                    isDe
                      ? ' (Mehrfachauswahl möglich · steuert Rangliste, Vergleich, Zeitreihe & Analyse)'
                      : ' (multi-select enabled · controls Ranking, Compare, Timeline & Analysis)'
                  }`
            }
            align="center"
            width="w-64"
            className="flex-auto sm:flex-none min-w-0"
          >
            <button
              type="button"
              disabled={isDisabled}
              onClick={() => !isDisabled && onToggleModelEra(era)}
              aria-pressed={isActive}
              className={`${btnBaseClass} ${
                isSearchOverridingScope
                  ? 'opacity-65 cursor-not-allowed bg-indigo-600/80 text-white'
                  : isActive
                  ? `${activeClass} ${isOnlyActive ? 'cursor-default' : 'cursor-pointer'}`
                  : idleBtnClass
              }`}
            >
              <span className="truncate">{label}</span>
              <span
                className={`hidden sm:inline text-[10px] tabular-nums ${
                  isActive ? 'opacity-85' : 'text-slate-500 dark:text-slate-400'
                }`}
              >
                ({count})
              </span>
            </button>
          </Tooltip>
        );
      })}
    </div>
  );
});
