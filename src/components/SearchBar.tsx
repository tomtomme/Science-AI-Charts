import React from 'react';
import { Search, X } from 'lucide-react';
import { Language, TRANSLATIONS } from '../utils/i18n';
import { ModelEra, ModelScope, ReasoningFilter, WeightsFilter } from '../types';
import { TIMELINE_MAIN_LAB_LEVELS, getBrandColorForEntity } from '../data/labLevels';
import { Tooltip } from './Tooltip';
import { ModelAttributeFilterControls } from './ModelAttributeFilterControls';
import { ModelEraFilterControls } from './ModelEraFilterControls';
import { UnifiedImputationSlider } from './UnifiedImputationSlider';

interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  selectedFamilies: string[];
  onToggleFamily: (family: string) => void;
  onClearFamilies: () => void;
  lang: Language;
  showAdvanced?: boolean;
  selectedCompany?: string | null;
  onSelectCompany?: (company: string | null) => void;
  modelScope?: ModelScope;
  onToggleModelEra?: (era: ModelEra) => void;
  eraCounts?: { past: number; present: number; future: number };
  isSearchOverridingScope?: boolean;
  isScopeCustomized?: boolean;
  onResetScope?: () => void;
  reasoningFilter?: ReasoningFilter;
  onReasoningFilterChange?: (next: ReasoningFilter) => void;
  weightsFilter?: WeightsFilter;
  onWeightsFilterChange?: (next: WeightsFilter) => void;
  imputationStep?: number;
  onImputationStepChange?: (step: number) => void;
  onOpenImputationMethodology?: () => void;
}

export const SearchBar: React.FC<SearchBarProps> = React.memo(({
  value,
  onChange,
  selectedFamilies,
  onToggleFamily,
  onClearFamilies,
  lang,
  showAdvanced = false,
  selectedCompany,
  onSelectCompany,
  modelScope,
  onToggleModelEra,
  eraCounts,
  isSearchOverridingScope = false,
  isScopeCustomized = false,
  onResetScope,
  reasoningFilter = 'all',
  onReasoningFilterChange,
  weightsFilter = 'all',
  onWeightsFilterChange,
  imputationStep = 9,
  onImputationStepChange,
  onOpenImputationMethodology,
}) => {
  const t = TRANSLATIONS[lang];

  if (!showAdvanced) return null;

  const isAllActive = selectedFamilies.length === 0 && !selectedCompany;
  const companyBadgeColor = getBrandColorForEntity(selectedCompany) || '#2563eb';

  const hasTopFilterRow = Boolean(
    (modelScope && onToggleModelEra && eraCounts) ||
      (onReasoningFilterChange && onWeightsFilterChange) ||
      onImputationStepChange,
  );

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 sm:p-2.5 xl:px-2.5 xl:py-1.5 shadow-2xs flex flex-col gap-2 w-full min-w-0">
      {/* 1. Obere Reihe: Zeitraum-, Reasoning-, Weights- & Imputations-Filterzeile */}
      {hasTopFilterRow && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full sm:w-auto min-w-0">
            {modelScope && onToggleModelEra && eraCounts && (
              <ModelEraFilterControls
                lang={lang}
                modelScope={modelScope}
                onToggleModelEra={onToggleModelEra}
                eraCounts={eraCounts}
                isSearchOverridingScope={isSearchOverridingScope}
                compact={true}
              />
            )}
            {modelScope &&
              onToggleModelEra &&
              eraCounts &&
              onReasoningFilterChange &&
              onWeightsFilterChange && (
                <span
                  className="hidden xl:block w-px h-5 bg-slate-200 dark:bg-slate-700/80 shrink-0"
                  aria-hidden="true"
                />
              )}
            {onReasoningFilterChange && onWeightsFilterChange && (
              <ModelAttributeFilterControls
                lang={lang}
                reasoningFilter={reasoningFilter}
                onReasoningFilterChange={onReasoningFilterChange}
                weightsFilter={weightsFilter}
                onWeightsFilterChange={onWeightsFilterChange}
                compact={true}
              />
            )}
            {onImputationStepChange && (
              <>
                <span
                  className="hidden xl:block w-px h-5 bg-slate-200 dark:bg-slate-700/80 shrink-0"
                  aria-hidden="true"
                />
                <UnifiedImputationSlider
                  step={imputationStep}
                  onChange={onImputationStepChange}
                  lang={lang}
                  onOpenImputationMethodology={onOpenImputationMethodology}
                  tooltipAlign="left"
                  compact={true}
                />
              </>
            )}
          </div>
          {(isScopeCustomized ||
            reasoningFilter !== 'all' ||
            weightsFilter !== 'all' ||
            imputationStep !== 9) && (
            <button
              type="button"
              onClick={() => {
                onResetScope?.();
                onReasoningFilterChange?.('all');
                onWeightsFilterChange?.('all');
                onImputationStepChange?.(9);
              }}
              className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0 ml-auto"
            >
              {lang === 'de' ? 'Zurücksetzen' : 'Reset'}
            </button>
          )}
        </div>
      )}

      {/* 2. Untere Reihe: Freitextfilter + Modell-Familien (Lab-Badges) */}
      <div
        className={`flex flex-wrap xl:flex-nowrap items-center justify-between gap-2 w-full min-w-0 ${
          hasTopFilterRow ? 'pt-2 border-t border-slate-100 dark:border-slate-800/80' : ''
        }`}
      >
        {/* Freitextfilter (links) */}
        <div className="order-1 relative w-full md:w-[300px] xl:w-[165px] 2xl:w-[220px] flex items-center shrink-0 min-w-0">
          <Tooltip
            title={lang === 'de' ? 'Freitextfilter' : 'Free-text Search'}
            content={t.searchPlaceholder}
            align="left"
            width="w-72 sm:w-80"
            className="w-full min-w-0"
          >
            <div className="relative w-full flex items-center">
              <Search className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400 absolute left-2.5 pointer-events-none z-10" />
              <input
                type="text"
                value={value}
                onChange={(e) => onChange(e.target.value)}
                placeholder={t.searchPlaceholder}
                aria-label={lang === 'de' ? 'Chatbots filtern (Freitext)' : 'Filter chatbots (free-text)'}
                className="w-full pl-8 pr-7 py-1.5 sm:py-1 text-xs bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg text-slate-900 dark:text-white placeholder-slate-500 focus:outline-hidden focus:border-emerald-500 transition-colors"
              />
              {value && (
                <button
                  type="button"
                  onClick={() => onChange('')}
                  aria-label={t.reset}
                  className="absolute right-2 p-0.5 rounded text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 cursor-pointer z-10"
                  title={t.reset}
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </div>
          </Tooltip>
        </div>

        {/* Modell-Familien / Lab-Badges (auf Desktop rechts daneben in derselben Zeile, auf Mobil/Tablet darunter) */}
        <div className="order-3 xl:order-2 w-full xl:w-auto xl:flex-1 flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-1.5 xl:gap-1 pt-2 xl:pt-0 border-t xl:border-t-0 xl:border-l border-slate-100 dark:border-slate-800/80 xl:border-slate-200 dark:xl:border-slate-800 xl:pl-2 min-w-0 max-w-full">
          <div className="grid grid-cols-3 min-[420px]:grid-cols-4 sm:flex sm:flex-wrap sm:items-center gap-1.5 xl:gap-1 w-full sm:w-auto sm:flex-1 min-w-0">
            {/* 'Alle' Button */}
            <button
              type="button"
              onClick={onClearFamilies}
              aria-pressed={isAllActive}
              className={`text-xs xl:text-[11px] px-2 sm:px-2.5 xl:px-1.5 2xl:px-2 py-1.5 sm:py-0.5 rounded font-mono transition-colors cursor-pointer truncate text-center whitespace-nowrap border ${
                isAllActive
                  ? 'bg-slate-800 dark:bg-slate-200 border-slate-800 dark:border-slate-200 text-white dark:text-slate-900 font-bold shadow-2xs'
                  : 'bg-slate-100 dark:bg-slate-800/80 border-transparent text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {t.all}
            </button>

            {/* Die 12 alphabetischen Modellfamilien-Buttons mit einheitlichem Firmen-Farbschema */}
            {TIMELINE_MAIN_LAB_LEVELS.map((lab) => {
              const isSelected = selectedFamilies.includes(lab.label);
              return (
                <button
                  key={lab.id}
                  type="button"
                  onClick={() => onToggleFamily(lab.label)}
                  aria-pressed={isSelected}
                  title={`${lab.label} (${lab.companyLabel})`}
                  className={`text-xs xl:text-[11px] px-2 sm:px-2.5 xl:px-1.5 2xl:px-2 py-1.5 sm:py-0.5 rounded font-mono transition-all cursor-pointer truncate inline-flex items-center justify-center gap-1.5 xl:gap-1 whitespace-nowrap border ${
                    isSelected
                      ? 'text-white font-bold shadow-2xs'
                      : 'bg-slate-100 dark:bg-slate-800/80 border-transparent text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  }`}
                  style={
                    isSelected
                      ? { backgroundColor: lab.color, borderColor: lab.color }
                      : undefined
                  }
                >
                  <span
                    className="w-2 h-2 xl:w-1.5 xl:h-1.5 rounded-full shrink-0"
                    style={{ backgroundColor: isSelected ? '#ffffff' : lab.color }}
                  />
                  <span className="truncate">{lab.label}</span>
                </button>
              );
            })}

            {/* Aktiver Hersteller-Filter per Klick auf Firmen-Logo */}
            {selectedCompany && (
              <span
                className="col-span-full sm:w-auto inline-flex items-center justify-between sm:justify-start gap-1 text-xs xl:text-[11px] px-2.5 xl:px-2 py-1 sm:py-0.5 rounded font-mono text-white font-bold shadow-2xs max-w-full border"
                style={{ backgroundColor: companyBadgeColor, borderColor: companyBadgeColor }}
              >
                <span className="truncate">
                  {lang === 'de' ? 'Hersteller' : 'Company'}: {selectedCompany}
                </span>
                <button
                  type="button"
                  onClick={() => onSelectCompany?.(null)}
                  aria-label={lang === 'de' ? 'Hersteller-Filter aufheben' : 'Clear company filter'}
                  className="hover:opacity-80 cursor-pointer ml-0.5 p-0.5 rounded hover:bg-black/20 shrink-0"
                  title={lang === 'de' ? 'Hersteller-Filter aufheben' : 'Clear company filter'}
                >
                  <X className="w-3 h-3" />
                </button>
              </span>
            )}
          </div>
        </div>
      </div>
    </div>
  );
});
