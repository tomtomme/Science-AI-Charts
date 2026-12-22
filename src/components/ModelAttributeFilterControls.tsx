import React from 'react';
import { BookOpen, Brain, Lock, LockOpen } from 'lucide-react';
import { ReasoningFilter, WeightsFilter } from '../types';
import { Language } from '../utils/i18n';
import { Tooltip } from './Tooltip';

export interface ModelAttributeFilterControlsProps {
  lang: Language;
  reasoningFilter: ReasoningFilter;
  onReasoningFilterChange: (next: ReasoningFilter) => void;
  weightsFilter: WeightsFilter;
  onWeightsFilterChange: (next: WeightsFilter) => void;
  onNavigateToGlossaryTerm?: (termId?: string) => void;
  compact?: boolean;
  className?: string;
}

export const ModelAttributeFilterControls: React.FC<ModelAttributeFilterControlsProps> = React.memo(({
  lang,
  reasoningFilter,
  onReasoningFilterChange,
  weightsFilter,
  onWeightsFilterChange,
  onNavigateToGlossaryTerm,
  compact = false,
  className = '',
}) => {
  const isDe = lang === 'de';
  const groupShellClass =
    'inline-flex items-center gap-0.5 p-1 min-[560px]:p-0.5 min-h-[36px] min-[560px]:min-h-[32px] rounded-lg bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 font-mono text-xs min-[560px]:text-[11px] xl:text-xs shadow-2xs shrink-0';

  const btnBaseClass = compact
    ? 'inline-flex items-center justify-center gap-1 h-7 min-[560px]:h-6 px-1.5 xl:px-2 rounded-md font-bold transition-all cursor-pointer whitespace-nowrap shrink-0'
    : 'inline-flex items-center justify-center gap-1 h-7 min-[560px]:h-6 px-2.5 min-[560px]:px-2 rounded-md font-bold transition-all cursor-pointer whitespace-nowrap shrink-0';

  const idleBtnClass =
    'text-slate-700 dark:text-slate-300 hover:bg-white/80 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white';

  const labelClass =
    'text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-semibold text-slate-600 dark:text-slate-400 inline-flex items-center gap-1 pl-1 pr-0.5 shrink-0 select-none';

  const renderGlossaryLink = (termId: string, labelDe: string, labelEn: string) => {
    if (!onNavigateToGlossaryTerm) return null;
    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          onNavigateToGlossaryTerm(termId);
        }}
        className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-400 hover:text-blue-300 hover:underline pt-1.5 border-t border-slate-800/90 w-full cursor-pointer transition-colors"
      >
        <BookOpen className="w-3.5 h-3.5 text-blue-400 shrink-0" />
        <span>{isDe ? labelDe : labelEn}</span>
      </button>
    );
  };

  const reasoningOptions: Array<{
    value: Exclude<ReasoningFilter, 'all'>;
    label: string;
    activeClass: string;
  }> = [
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
    value: Exclude<WeightsFilter, 'all'>;
    label: string;
    activeClass: string;
    icon: React.ReactNode;
    tooltipTitle: string;
    tooltipContent: React.ReactNode;
  }> = [
    {
      value: 'open',
      label: 'Open',
      activeClass: 'bg-emerald-600 text-white shadow-2xs',
      icon: <LockOpen className="w-3 h-3 shrink-0" />,
      tooltipTitle: isDe ? 'Offene Gewichte (Open Weights)' : 'Open Weights',
      tooltipContent: (
        <div>
          <div className={onNavigateToGlossaryTerm ? 'mb-2' : ''}>
            {isDe
              ? 'Filtert nach Modellen mit frei herunterladbaren Gewichten (lokal oder auf eigenen Servern ausführbar). Erneuter Klick hebt den Filter auf (alle Modelle).'
              : 'Filters for models with downloadable weights (can be run or fine-tuned on your own hardware). Click again to clear filter (all models).'}
          </div>
          {renderGlossaryLink(
            'weights-open',
            'Open Weights im Glossar erklären →',
            'Read about Open Weights in Glossary →'
          )}
        </div>
      ),
    },
    {
      value: 'closed',
      label: 'Closed',
      activeClass: 'bg-slate-600 text-white shadow-2xs',
      icon: <Lock className="w-3 h-3 shrink-0" />,
      tooltipTitle: isDe ? 'Geschlossene Gewichte (Closed Weights)' : 'Closed Weights',
      tooltipContent: (
        <div>
          <div className={onNavigateToGlossaryTerm ? 'mb-2' : ''}>
            {isDe
              ? 'Filtert nach proprietären Modellen, deren Parameter auf Anbieter-Servern verbleiben (nur Webchat/API). Erneuter Klick hebt den Filter auf (alle Modelle).'
              : 'Filters for proprietary models whose parameters remain on vendor servers (web chat/API only). Click again to clear filter (all models).'}
          </div>
          {renderGlossaryLink(
            'weights-closed',
            'Closed Weights im Glossar erklären →',
            'Read about Closed Weights in Glossary →'
          )}
        </div>
      ),
    },
  ];

  return (
    <div className={`flex flex-wrap items-center gap-1 sm:gap-2 ${className}`}>
      {/* Reasoning Model Filter: compact toggle without 'All' (neither active = all) */}
      <Tooltip
        title={isDe ? 'Reasoning-Modell' : 'Reasoning model'}
        content={
          <div>
            <div className={onNavigateToGlossaryTerm ? 'mb-2' : ''}>
              {isDe
                ? 'Filtert Modelle mit (Ja) oder ohne (Nein) explizitem Denkprozess (Reasoning). Erneuter Klick auf den aktiven Knopf zeigt wieder alle Modelle.'
                : 'Filters models with (Yes) or without (No) an explicit reasoning phase. Click the active button again to show all models.'}
            </div>
            {renderGlossaryLink(
              'term-reasoning-level',
              'Reasoning im Glossar erklären →',
              'Read about Reasoning in Glossary →'
            )}
          </div>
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
                onClick={() => onReasoningFilterChange(isActive ? 'all' : opt.value)}
                className={`${btnBaseClass} ${isActive ? opt.activeClass : idleBtnClass}`}
              >
                {opt.label}
              </button>
            );
          })}
        </div>
      </Tooltip>

      {/* Weights Filter: compact Open | Closed toggle without 'All' (neither active = all; individual glossary-linked tooltips) */}
      <div
        className={groupShellClass}
        role="group"
        aria-label={isDe ? 'Nach Open oder Closed Weights filtern' : 'Filter by open or closed weights'}
      >
        {weightsOptions.map((opt) => {
          const isActive = weightsFilter === opt.value;
          return (
            <Tooltip
              key={opt.value}
              title={opt.tooltipTitle}
              content={opt.tooltipContent}
              align="left"
              width="w-64"
            >
              <button
                type="button"
                aria-pressed={isActive}
                onClick={() => onWeightsFilterChange(isActive ? 'all' : opt.value)}
                className={`${btnBaseClass} ${isActive ? opt.activeClass : idleBtnClass}`}
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            </Tooltip>
          );
        })}
      </div>
    </div>
  );
});
