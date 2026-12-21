import React from 'react';
import { Brain, Lock, LockOpen } from 'lucide-react';
import { ReasoningFilter, WeightsFilter } from '../types';
import { Language } from '../utils/i18n';
import { Tooltip } from './Tooltip';

export interface ModelAttributeFilterControlsProps {
  lang: Language;
  reasoningFilter: ReasoningFilter;
  onReasoningFilterChange: (next: ReasoningFilter) => void;
  weightsFilter: WeightsFilter;
  onWeightsFilterChange: (next: WeightsFilter) => void;
  compact?: boolean;
  className?: string;
}

export const ModelAttributeFilterControls: React.FC<ModelAttributeFilterControlsProps> = React.memo(({
  lang,
  reasoningFilter,
  onReasoningFilterChange,
  weightsFilter,
  onWeightsFilterChange,
  compact = false,
  className = '',
}) => {
  const isDe = lang === 'de';
  const groupShellClass = compact
    ? 'inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 font-mono text-xs xl:text-[11px] shrink-0'
    : 'inline-flex items-center gap-0.5 p-1 min-[560px]:p-0.5 rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 font-mono text-xs min-[560px]:text-[11px] xl:text-xs shadow-2xs shrink-0';

  const btnBaseClass = compact
    ? 'inline-flex items-center justify-center gap-1 h-7 sm:h-6 px-2 sm:px-1.5 rounded-md font-bold transition-all cursor-pointer whitespace-nowrap shrink-0'
    : 'inline-flex items-center justify-center gap-1 h-8 min-[560px]:h-6 px-2.5 min-[560px]:px-2 rounded-md font-bold transition-all cursor-pointer whitespace-nowrap shrink-0';

  const idleBtnClass =
    'text-slate-700 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white';

  const labelClass = compact
    ? 'text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-400 inline-flex items-center gap-1 pl-1 pr-0.5 shrink-0 select-none'
    : 'text-xs min-[560px]:text-[11px] font-mono font-semibold text-slate-600 dark:text-slate-400 inline-flex items-center gap-1 pl-1.5 pr-0.5 shrink-0 select-none';

  const reasoningOptions: Array<{
    value: ReasoningFilter;
    label: string;
    activeClass: string;
  }> = [
    {
      value: 'all',
      label: isDe ? 'Alle' : 'All',
      activeClass: 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 shadow-2xs',
    },
    {
      value: 'yes',
      label: isDe ? 'Ja' : 'Yes',
      activeClass: 'bg-indigo-600 text-white shadow-2xs',
    },
    {
      value: 'no',
      label: isDe ? 'Nein' : 'No',
      activeClass: 'bg-slate-600 text-white shadow-2xs',
    },
  ];

  const weightsOptions: Array<{
    value: WeightsFilter;
    label: string;
    activeClass: string;
    icon?: React.ReactNode;
  }> = [
    {
      value: 'all',
      label: isDe ? 'Alle' : 'All',
      activeClass: 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 shadow-2xs',
    },
    {
      value: 'open',
      label: 'Open',
      activeClass: 'bg-emerald-600 text-white shadow-2xs',
      icon: <LockOpen className="w-3 h-3 shrink-0" />,
    },
    {
      value: 'closed',
      label: 'Closed',
      activeClass: 'bg-slate-600 text-white shadow-2xs',
      icon: <Lock className="w-3 h-3 shrink-0" />,
    },
  ];

  return (
    <div className={`flex flex-wrap items-center gap-1.5 sm:gap-2 ${className}`}>
      {/* Reasoning Model Filter: All | Yes | No */}
      <Tooltip
        title={isDe ? 'Reasoning-Modell' : 'Reasoning model'}
        content={
          isDe
            ? 'Filtert Modelle mit (Ja) oder ohne (Nein) explizitem Denkprozess (Reasoning). Zukunfts-Modelle ohne bestätigten Status erscheinen nur bei „Alle“.'
            : 'Filters models with (Yes) or without (No) an explicit reasoning phase. Unreleased models without confirmed status appear only under "All".'
        }
        align="left"
        width="w-64"
      >
        <div
          className={groupShellClass}
          role="group"
          aria-label={isDe ? 'Reasoning-Modell filtern' : 'Filter by reasoning model'}
        >
          <span className={labelClass}>
            <Brain className="w-3 h-3 text-indigo-500 shrink-0" />
            <span>Reasoning</span>
          </span>
          {reasoningOptions.map((opt) => {
            const isActive = reasoningFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={isActive}
                onClick={() => onReasoningFilterChange(opt.value)}
                className={`${btnBaseClass} ${isActive ? opt.activeClass : idleBtnClass}`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </Tooltip>

      {/* Weights Filter: All | Open | Closed */}
      <Tooltip
        title={isDe ? 'Modellgewichte (Weights)' : 'Model weights'}
        content={
          isDe
            ? 'Filtert nach offenen (Open Weights, lokal ausführbar) oder geschlossenen (Closed Weights, nur Cloud/API) Modellen. Zukunfts-Modelle ohne bestätigten Status erscheinen nur bei „Alle“.'
            : 'Filters by open-weight (self-hostable) or closed-weight (cloud/API only) models. Unreleased models without confirmed status appear only under "All".'
        }
        align="left"
        width="w-64"
      >
        <div
          className={groupShellClass}
          role="group"
          aria-label={isDe ? 'Nach Open oder Closed Weights filtern' : 'Filter by open or closed weights'}
        >
          <span className={labelClass}>
            <LockOpen className="w-3 h-3 text-emerald-600 dark:text-emerald-400 shrink-0" />
            <span>Weights</span>
          </span>
          {weightsOptions.map((opt) => {
            const isActive = weightsFilter === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                aria-pressed={isActive}
                onClick={() => onWeightsFilterChange(opt.value)}
                className={`${btnBaseClass} ${isActive ? opt.activeClass : idleBtnClass}`}
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            );
          })}
        </div>
      </Tooltip>
    </div>
  );
});
