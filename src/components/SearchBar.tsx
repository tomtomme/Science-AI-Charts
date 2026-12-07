import React from 'react';
import { Search, X } from 'lucide-react';
import { Language, TRANSLATIONS } from '../utils/i18n';
import { ExplosionMode } from '../types';
import { TIMELINE_MAIN_LAB_LEVELS, getBrandColorForEntity } from '../data/labLevels';
import { Tooltip } from './Tooltip';

interface SearchBarProps {
  value: string;
  onChange: (value: string) => void;
  selectedFamilies: string[];
  onToggleFamily: (family: string) => void;
  onClearFamilies: () => void;
  lang: Language;
  showAdvanced?: boolean;
  explosionMode?: ExplosionMode;
  onExplosionModeChange?: (mode: ExplosionMode) => void;
  showAverageLine?: boolean;
  onToggleAverageLine?: () => void;
  barAverageMetrics?: {
    avg: number;
    aboveCount: number;
    belowCount: number;
    totalCount: number;
    isCategory: boolean;
  } | null;
  selectedCompany?: string | null;
  onSelectCompany?: (company: string | null) => void;
}

export const SearchBar: React.FC<SearchBarProps> = React.memo(({
  value,
  onChange,
  selectedFamilies,
  onToggleFamily,
  onClearFamilies,
  lang,
  showAdvanced = false,
  explosionMode,
  onExplosionModeChange,
  showAverageLine = false,
  onToggleAverageLine,
  barAverageMetrics = null,
  selectedCompany,
  onSelectCompany,
}) => {
  const t = TRANSLATIONS[lang];

  if (!showAdvanced) return null;

  const isAllActive = selectedFamilies.length === 0 && !selectedCompany;
  const companyBadgeColor = getBrandColorForEntity(selectedCompany) || '#2563eb';

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 sm:p-2.5 lg:p-3 shadow-2xs flex flex-col gap-2.5 w-full min-w-0">
      {/* ZEILE 1: Freitextfilter (links) + Explosions-Schalter & Ø Schnitt (rechts) */}
      <div className="flex flex-wrap items-center justify-between gap-1.5 lg:gap-2 min-w-0 max-w-full">
        {/* Linke Kontroll-Gruppe: Freitextfilter */}
        <div className="relative w-full md:w-[300px] lg:w-[340px] flex items-center shrink-0 min-w-0">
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

        {/* 2. Explosions-Schalter: an / teils / aus + Ø Schnitt */}
        <div className="flex flex-wrap items-center justify-between md:justify-start gap-1.5 lg:gap-2 w-full md:w-auto min-w-0 max-w-full">
          {explosionMode && onExplosionModeChange && (
            <div className="flex items-center gap-1 lg:gap-1.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-lg px-1.5 lg:px-2 py-1 w-auto min-w-0 max-w-full font-mono text-xs self-center">
              <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 whitespace-nowrap shrink-0">
                {t.explosionToggle}
              </span>
              <div className="flex items-center bg-slate-200/60 dark:bg-slate-800/60 rounded p-0.5 gap-0.5 min-w-0 max-w-full">
                {/* an */}
                <Tooltip
                  title={<span className="text-emerald-400">{lang === 'de' ? 'Explosion: an' : 'Explosion: on'}</span>}
                  align="center"
                  width="w-60"
                  content={
                    lang === 'de'
                      ? 'Alle Balken werden permanent voll in 8 Kriterien aufgefächert dargestellt.'
                      : 'All bars are permanently expanded into their 8 benchmark criteria.'
                  }
                >
                  <button
                    type="button"
                    onClick={() => onExplosionModeChange('on')}
                    aria-pressed={explosionMode === 'on'}
                    className={`px-1.5 lg:px-2 py-1 sm:py-0.5 rounded text-xs font-mono font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      explosionMode === 'on'
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {t.explosionOn}
                  </button>
                </Tooltip>

                {/* teils */}
                <Tooltip
                  title={<span className="text-blue-400">{lang === 'de' ? 'Explosion: teils (Mauszeiger)' : 'Explosion: hover'}</span>}
                  align="center"
                  width="w-60"
                  content={
                    lang === 'de'
                      ? 'Nur der Balken unter dem Mauszeiger und seine direkten Nachbarn fächern auf.'
                      : 'Only the bar under the mouse cursor and adjacent neighbors expand.'
                  }
                >
                  <button
                    type="button"
                    onClick={() => onExplosionModeChange('hover')}
                    aria-pressed={explosionMode === 'hover'}
                    className={`px-1.5 lg:px-2 py-1 sm:py-0.5 rounded text-xs font-mono font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      explosionMode === 'hover'
                        ? 'bg-blue-600 text-white shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {t.explosionHover}
                  </button>
                </Tooltip>

                {/* aus */}
                <Tooltip
                  title={<span className="text-slate-300">{lang === 'de' ? 'Explosion: aus' : 'Explosion: off'}</span>}
                  align="center"
                  width="w-56"
                  content={
                    lang === 'de'
                      ? 'Balken bleiben immer kompakt und fächern auch bei Mausberührung nicht auf.'
                      : 'Bars stay compact as single bars and never expand on hover.'
                  }
                >
                  <button
                    type="button"
                    onClick={() => onExplosionModeChange('off')}
                    aria-pressed={explosionMode === 'off'}
                    className={`px-1.5 lg:px-2 py-1 sm:py-0.5 rounded text-xs font-mono font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      explosionMode === 'off'
                        ? 'bg-slate-600 text-white shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {t.explosionOff}
                  </button>
                </Tooltip>
              </div>
            </div>
          )}

          {/* Global Average Trendline Toggle (fixed width to prevent layout jumping when toggled) */}
          {barAverageMetrics !== null && onToggleAverageLine && (
            <Tooltip
              align="right"
              position="bottom"
              width="w-64"
              title={lang === 'de' ? 'Globaler Durchschnitt (Ø)' : 'Global Average Trendline'}
              content={
                lang === 'de'
                  ? `Mittelwert über alle ${barAverageMetrics.totalCount} angezeigten Modelle: ${barAverageMetrics.avg.toFixed(1).replace('.', ',')}${barAverageMetrics.isCategory ? '%' : ' Pkt.'} (↑ ${barAverageMetrics.aboveCount} darüber · ↓ ${barAverageMetrics.belowCount} darunter).`
                  : `Mean across all ${barAverageMetrics.totalCount} visible models: ${barAverageMetrics.avg.toFixed(1)}${barAverageMetrics.isCategory ? '%' : ' pts'} (↑ ${barAverageMetrics.aboveCount} above · ↓ ${barAverageMetrics.belowCount} below).`
              }
            >
              <button
                type="button"
                onClick={onToggleAverageLine}
                aria-pressed={showAverageLine}
                className={`w-[96px] lg:w-[104px] shrink-0 inline-flex items-center justify-center gap-1 lg:gap-1.5 px-1.5 lg:px-2 py-1.5 sm:py-1 rounded-lg border text-xs font-mono font-bold transition-colors cursor-pointer tabular-nums whitespace-nowrap ${
                  showAverageLine
                    ? 'bg-amber-500 text-white border-amber-600 shadow-2xs hover:bg-amber-600'
                    : 'bg-slate-50 dark:bg-slate-950 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-800 hover:border-amber-400 hover:text-amber-600 dark:hover:text-amber-400'
                }`}
              >
                <span
                  className={`w-2.5 lg:w-3 h-0 border-t-2 border-dashed shrink-0 ${
                    showAverageLine ? 'border-white' : 'border-amber-500'
                  }`}
                />
                <span className="truncate">
                  {showAverageLine
                    ? `Ø ${lang === 'de' ? barAverageMetrics.avg.toFixed(1).replace('.', ',') : barAverageMetrics.avg.toFixed(1)}${barAverageMetrics.isCategory ? '%' : ''}`
                    : lang === 'de'
                    ? 'Ø Schnitt'
                    : 'Ø Avg'}
                </span>
              </button>
            </Tooltip>
          )}
        </div>
      </div>

      {/* ZEILE 2: Modell-Familien */}
      <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-1.5 pt-2 border-t border-slate-100 dark:border-slate-800/80 min-w-0 max-w-full">
        {/* Flexible grid on mobile (no horizontal overflow), wrapping strip on sm+ */}
        <div className="grid grid-cols-3 min-[420px]:grid-cols-4 sm:flex sm:flex-wrap sm:items-center gap-1.5 w-full sm:w-auto sm:flex-1 min-w-0">
          {/* 'Alle' Button */}
          <button
            type="button"
            onClick={onClearFamilies}
            aria-pressed={isAllActive}
            className={`text-xs px-2 sm:px-2.5 py-1.5 sm:py-0.5 rounded font-mono transition-colors cursor-pointer truncate text-center whitespace-nowrap border ${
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
                className={`text-xs px-2 sm:px-2.5 py-1.5 sm:py-0.5 rounded font-mono transition-all cursor-pointer truncate inline-flex items-center justify-center gap-1.5 whitespace-nowrap border ${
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
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: isSelected ? '#ffffff' : lab.color }}
                />
                <span className="truncate">{lab.label}</span>
              </button>
            );
          })}

          {/* Aktiver Hersteller-Filter per Klick auf Firmen-Logo */}
          {selectedCompany && (
            <span
              className="col-span-full sm:w-auto inline-flex items-center justify-between sm:justify-start gap-1 text-xs px-2.5 py-1 sm:py-0.5 rounded font-mono text-white font-bold shadow-2xs max-w-full border"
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
  );
});
