import React from 'react';
import {
  BarChart2,
  BarChart3,
  BookOpen,
  Building2,
  Check,
  Columns2,
  ExternalLink,
  GitCompare,
  Radar,
  Share2,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import {
  BenchmarkComponent,
  PriceFilter,
  ScoreMode,
} from '../types';
import { CsvHeaderMetadata } from '../utils/csvParser';
import type { LabGroup } from './LabMatrixView';
import { ScoreSlider } from './ScoreSlider';
import { Tooltip } from './Tooltip';
import { Language, TRANSLATIONS } from '../utils/i18n';
import {
  CONTROL_SHELL_CLASS,
  SEGMENT_BTN_BASE,
  STANDALONE_BTN_ACTIVE_BLUE,
  STANDALONE_BTN_BASE,
  STANDALONE_BTN_IDLE,
} from './controlBarStyles';

interface TabControlBarProps {
  lang: Language;
  activeTab: 'benchmark' | 'labs';
  benchmarkView: 'barchart' | 'timeline' | 'correlations' | 'compare';
  onSelectBenchmarkView: (view: 'barchart' | 'timeline' | 'correlations' | 'compare') => void;
  onSelectLabsTab: () => void;
  headerMeta?: CsvHeaderMetadata;
  onHoverCategory: (comp: BenchmarkComponent | null) => void;
  onScrollToParagraph: (targetId: string) => void;
  onNavigateToGlossaryTerm: (termId?: string) => void;
  onCopyShareLink?: () => void;
  shareCopied?: boolean;
  compareQueuedCount?: number;

  // BarChart controls
  searchFilter: string;
  onClearSearchFilter: () => void;
  scoreMode: ScoreMode;
  onScoreModeChange: (mode: ScoreMode) => void;
  selectedCategoryIndex: number;
  onSelectCategoryIndex: (idx: number) => void;
  priceFilter: PriceFilter;
  onPriceFilterChange: (filter: PriceFilter) => void;
  showAdvanced: boolean;
  onToggleAdvanced: () => void;
  activeAdvancedFiltersCount?: number;

  // Timeline controls
  timelineScoreMode: ScoreMode;
  onTimelineScoreModeChange: (mode: ScoreMode) => void;
  timelineCategoryIndex: number;
  onTimelineCategoryIndexChange: (idx: number) => void;
  showTimelineAdvanced: boolean;
  onToggleTimelineAdvanced: () => void;
  timelineActiveAdvancedFiltersCount?: number;

  // Correlations controls
  showCorrelationsAdvanced: boolean;
  onToggleCorrelationsAdvanced: () => void;
  correlationsActiveAdvancedFiltersCount?: number;

  // Compare controls
  compareChartMode: 'bars' | 'radar';
  onCompareChartModeChange: (mode: 'bars' | 'radar') => void;
  showCompareAdvanced: boolean;
  onToggleCompareAdvanced: () => void;
  compareActiveAdvancedFiltersCount?: number;

  // Labs controls
  labActiveGroup: LabGroup;
  onLabActiveGroupChange: (group: LabGroup) => void;
  labCounts: {
    all: number;
    top10: number;
    contender: number;
    tweakers: number;
    small: number;
    harness: number;
  };
  showLabAdvanced: boolean;
  onToggleLabAdvanced: () => void;
  labActiveAdvancedFiltersCount?: number;
}

export const TabControlBar: React.FC<TabControlBarProps> = React.memo(({
  lang,
  activeTab,
  benchmarkView,
  onSelectBenchmarkView,
  onSelectLabsTab,
  headerMeta,
  onHoverCategory,
  onScrollToParagraph,
  onNavigateToGlossaryTerm,
  onCopyShareLink,
  shareCopied = false,
  compareQueuedCount = 0,
  searchFilter,
  onClearSearchFilter,
  scoreMode,
  onScoreModeChange,
  selectedCategoryIndex,
  onSelectCategoryIndex,
  priceFilter,
  onPriceFilterChange,
  showAdvanced,
  onToggleAdvanced,
  activeAdvancedFiltersCount = 0,
  timelineScoreMode,
  onTimelineScoreModeChange,
  timelineCategoryIndex,
  onTimelineCategoryIndexChange,
  showTimelineAdvanced,
  onToggleTimelineAdvanced,
  timelineActiveAdvancedFiltersCount = 0,
  showCorrelationsAdvanced,
  onToggleCorrelationsAdvanced,
  correlationsActiveAdvancedFiltersCount = 0,
  compareChartMode,
  onCompareChartModeChange,
  showCompareAdvanced,
  onToggleCompareAdvanced,
  compareActiveAdvancedFiltersCount = 0,
  labActiveGroup,
  onLabActiveGroupChange,
  labCounts,
  showLabAdvanced,
  onToggleLabAdvanced,
  labActiveAdvancedFiltersCount = 0,
}) => {
  const t = TRANSLATIONS[lang];

  const categoryNames =
    lang === 'de'
      ? headerMeta?.categoryNamesDe || headerMeta?.categoryNames
      : headerMeta?.categoryNames;
  const isPreTranslatedCategoryNames = Boolean(
    lang === 'de' && headerMeta?.categoryNamesDe?.length === 9
  );
  const compositeScoreNames =
    lang === 'de'
      ? headerMeta?.compositeScoreNamesDe || headerMeta?.compositeScoreNames
      : headerMeta?.compositeScoreNames;
  const isPreTranslatedCompositeScoreNames = Boolean(
    lang === 'de' && (headerMeta?.compositeScoreNamesDe?.length ?? 0) >= 1
  );
  const retiredCategoryNames =
    lang === 'de'
      ? headerMeta?.retiredCategoryNamesDe || headerMeta?.retiredCategoryNames
      : headerMeta?.retiredCategoryNames;
  const isPreTranslatedRetiredCategoryNames = Boolean(
    lang === 'de' &&
      headerMeta?.retiredCategoryNamesDe?.length &&
      headerMeta.retiredCategoryNamesDe.length >= (headerMeta.retiredCategoryNames?.length ?? 1)
  );

  return (
    <div className="border-b border-slate-200 dark:border-slate-800 bg-white/95 dark:bg-slate-900/95 relative md:sticky md:top-0 z-30 px-3 sm:px-4 xl:px-6 shadow-2xs">
      <div
        className={`w-full max-w-[1720px] mx-auto flex flex-col ${
          activeTab === 'labs'
            ? 'min-[560px]:flex-row min-[560px]:flex-wrap min-[560px]:items-center min-[560px]:justify-start'
            : 'lg:flex-row lg:flex-wrap lg:items-center justify-between'
        } gap-2 sm:gap-2.5 min-[560px]:gap-x-1.5 min-[560px]:gap-y-2 xl:gap-2.5 py-2`}
      >
        {/* Segmented Tab Controls: responsive grid on mobile, non-shrinking strip on 560px+ so labels never overlap */}
        <div
          role="tablist"
          aria-label={lang === 'de' ? 'Hauptansichten' : 'Main views'}
          className="flex flex-col min-[560px]:flex-row min-[560px]:flex-wrap min-[560px]:items-center gap-1.5 min-[560px]:gap-0.5 md:gap-1.5 lg:gap-1 xl:gap-1.5 p-1 min-[560px]:p-0.5 md:p-1 lg:p-0.5 xl:p-1 bg-slate-100 dark:bg-slate-800/80 rounded-xl w-full min-[560px]:w-fit min-[560px]:shrink-0 max-w-full"
        >
          <div className="grid grid-cols-2 min-[500px]:grid-cols-4 min-[560px]:flex min-[560px]:flex-wrap min-[560px]:items-center gap-1 min-[560px]:gap-0.5 bg-slate-200/70 dark:bg-slate-700/60 rounded-lg p-1 min-[560px]:p-0.5 min-[560px]:shrink-0 max-w-full">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'benchmark' && benchmarkView === 'barchart'}
              onClick={() => onSelectBenchmarkView('barchart')}
              className={`flex items-center justify-center min-[560px]:justify-start gap-1.5 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 min-h-[40px] min-[560px]:min-h-0 px-2.5 min-[560px]:px-1 sm:px-1.5 md:px-2 lg:px-1.5 xl:px-3 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'benchmark' && benchmarkView === 'barchart'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <BarChart2 className="w-4 h-4 min-[560px]:w-3 min-[560px]:h-3 md:w-3.5 md:h-3.5 shrink-0" />
              <span>{lang === 'de' ? 'Rangliste' : 'Ranking'}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'benchmark' && benchmarkView === 'compare'}
              onClick={() => onSelectBenchmarkView('compare')}
              className={`flex items-center justify-center min-[560px]:justify-start gap-1.5 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 min-h-[40px] min-[560px]:min-h-0 px-2.5 min-[560px]:px-1 sm:px-1.5 md:px-2 lg:px-1.5 xl:px-3 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'benchmark' && benchmarkView === 'compare'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <Columns2 className="w-4 h-4 min-[560px]:w-3 min-[560px]:h-3 md:w-3.5 md:h-3.5 text-emerald-500 shrink-0" />
              <span>{lang === 'de' ? 'Vergleich' : 'Compare'}</span>
              {compareQueuedCount > 0 && !(activeTab === 'benchmark' && benchmarkView === 'compare') && (
                <span className="ml-0.5 min-w-[16px] h-[16px] px-1 rounded-full bg-emerald-600 text-white text-[10px] leading-[16px] text-center font-mono font-bold tabular-nums">
                  {compareQueuedCount}
                </span>
              )}
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'benchmark' && benchmarkView === 'timeline'}
              onClick={() => onSelectBenchmarkView('timeline')}
              className={`flex items-center justify-center min-[560px]:justify-start gap-1.5 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 min-h-[40px] min-[560px]:min-h-0 px-2.5 min-[560px]:px-1 sm:px-1.5 md:px-2 lg:px-1.5 xl:px-3 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'benchmark' && benchmarkView === 'timeline'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <TrendingUp className="w-4 h-4 min-[560px]:w-3 min-[560px]:h-3 md:w-3.5 md:h-3.5 text-rose-500 shrink-0" />
              <span>{lang === 'de' ? 'Zeitreihe' : 'Timeline'}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'benchmark' && benchmarkView === 'correlations'}
              onClick={() => onSelectBenchmarkView('correlations')}
              className={`flex items-center justify-center min-[560px]:justify-start gap-1.5 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 min-h-[40px] min-[560px]:min-h-0 px-2.5 min-[560px]:px-1 sm:px-1.5 md:px-2 lg:px-1.5 xl:px-3 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'benchmark' && benchmarkView === 'correlations'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <GitCompare className="w-4 h-4 min-[560px]:w-3 min-[560px]:h-3 md:w-3.5 md:h-3.5 text-indigo-500 shrink-0" />
              <span>{lang === 'de' ? 'Analyse' : 'Analysis'}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 w-full min-[560px]:contents">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'labs'}
              onClick={onSelectLabsTab}
              className={`flex items-center justify-center min-[560px]:justify-start gap-1.5 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 min-h-[40px] min-[560px]:min-h-0 px-3 min-[560px]:px-1 sm:px-1.5 md:px-2 lg:px-1.5 xl:px-3 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 flex-1 min-[560px]:flex-none ${
                activeTab === 'labs'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <Building2 className="w-4 h-4 min-[560px]:w-3 min-[560px]:h-3 md:w-3.5 md:h-3.5 shrink-0" />
              <span>{lang === 'de' ? 'Ökosystem' : 'Ecosystem'}</span>
            </button>

            {onCopyShareLink && (
              <Tooltip
                title={lang === 'de' ? 'Ansicht teilen' : 'Share current view'}
                content={
                  lang === 'de'
                    ? 'Kopiert einen direkten Link mit allen aktuell aktiven Filtern, Kategorien, Vergleichsmodellen und Gewichtungen.'
                    : 'Copies a direct link preserving all active filters, categories, compared models, and custom weights.'
                }
                align="right"
                width="w-64"
                className="shrink-0"
              >
                <button
                  type="button"
                  onClick={onCopyShareLink}
                  className={`flex items-center justify-center gap-1.5 min-h-[40px] min-w-[44px] px-3 min-[560px]:min-h-0 min-[560px]:min-w-0 min-[560px]:px-2 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] font-mono font-semibold rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    shareCopied
                      ? 'bg-emerald-600 text-white border-emerald-500 shadow-xs'
                      : 'bg-white/80 dark:bg-slate-700/70 min-[560px]:bg-transparent border-slate-200/90 dark:border-slate-600/80 min-[560px]:border-transparent text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-white dark:hover:bg-slate-700'
                  }`}
                  aria-label={lang === 'de' ? 'Link zur aktuellen Ansicht kopieren' : 'Copy link to current view'}
                >
                  {shareCopied ? (
                    <>
                      <Check className="w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 shrink-0" />
                      <span>{lang === 'de' ? 'Kopiert' : 'Copied'}</span>
                    </>
                  ) : (
                    <Share2 className="w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 shrink-0" />
                  )}
                </button>
              </Tooltip>
            )}
          </div>
        </div>

        {/* Right section: Active filter reset notice + View-specific header controls */}
        <div
          className={`flex flex-wrap items-center gap-2 sm:gap-2.5 lg:gap-1.5 xl:gap-2.5 w-full lg:w-auto lg:ml-auto min-w-0 max-w-full py-0.5 ${
            activeTab === 'labs' ? 'min-[560px]:contents' : ''
          }`}
        >
          {searchFilter && activeTab === 'benchmark' && benchmarkView === 'barchart' && (
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs w-full sm:w-auto min-w-0 max-w-full">
              <span className="text-slate-600 dark:text-slate-400 text-xs flex items-center gap-1 min-w-0">
                <span className="shrink-0">{lang === 'de' ? 'Aktiver Hersteller-/Modell-Filter:' : 'Active Lab/Model filter:'}</span>
                <strong className="text-slate-800 dark:text-slate-200 font-semibold truncate max-w-[160px] sm:max-w-[240px]">
                  {searchFilter}
                </strong>
              </span>
              <button
                type="button"
                onClick={onClearSearchFilter}
                className="text-xs text-blue-600 dark:text-blue-400 hover:underline cursor-pointer font-medium whitespace-nowrap shrink-0"
              >
                {lang === 'de' ? 'Filter aufheben' : 'Reset filter'}
              </button>
            </div>
          )}

          {/* Bar Chart Controls */}
          {activeTab === 'benchmark' && benchmarkView === 'barchart' && (
            <div className="flex flex-wrap items-center gap-2 min-[560px]:gap-1 md:gap-1.5 lg:gap-1 xl:gap-2 w-full lg:w-auto min-w-0 max-w-full">
              <ScoreSlider
                scoreMode={scoreMode}
                onScoreModeChange={onScoreModeChange}
                selectedCategoryIndex={selectedCategoryIndex}
                onSelectCategoryIndex={onSelectCategoryIndex}
                categoryNames={categoryNames}
                isPreTranslatedCategoryNames={isPreTranslatedCategoryNames}
                compositeScoreNames={compositeScoreNames}
                isPreTranslatedCompositeScoreNames={isPreTranslatedCompositeScoreNames}
                retiredCategoryNames={retiredCategoryNames}
                isPreTranslatedRetiredCategoryNames={isPreTranslatedRetiredCategoryNames}
                row33Meta={headerMeta?.row33}
                onHoverCategory={onHoverCategory}
                onScrollToParagraph={onScrollToParagraph}
                lang={lang}
                allowRetiredScores={true}
              />

              {/* Price Filter Switcher: Free(API|Chat)Paid|All */}
              <div
                className={`${CONTROL_SHELL_CLASS} flex items-center justify-between min-[560px]:justify-start gap-1 min-[560px]:gap-0.5 font-bold w-full min-[560px]:w-auto min-w-0 max-w-full`}
                role="group"
                aria-label={t.priceFilterDesc}
              >
                <div className="flex items-center gap-0.5 min-[560px]:gap-0 pl-1 min-[560px]:pl-0.5 pr-0.5 shrink-0 whitespace-nowrap">
                  <Tooltip
                    title={
                      <span className="text-emerald-400">
                        {lang === 'de' ? 'Gratis (Kostenlos)' : 'Free'}
                      </span>
                    }
                    align="left"
                    width="w-60"
                    content={
                      lang === 'de'
                        ? 'Kostenlose Modelle: Zwischen Gratis-API und Gratis-Chat ODER API umschalten.'
                        : 'Free models: Toggle between Free API and Free Chat OR API.'
                    }
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onPriceFilterChange(priceFilter === 'free_api' ? 'free_chat' : 'free_api')
                      }
                      className={`h-8 min-[560px]:h-6 inline-flex items-center px-1 min-[560px]:px-0.5 font-bold text-xs min-[560px]:text-[11px] xl:text-xs select-none cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
                        priceFilter === 'free_api' || priceFilter === 'free_chat'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {lang === 'de' ? 'Gratis(' : 'Free('}
                    </button>
                  </Tooltip>

                  <Tooltip
                    title={
                      <span className="text-emerald-400">
                        {lang === 'de' ? '🌐 Gratis-API' : '🌐 Free API'}
                      </span>
                    }
                    badge={lang === 'de' ? 'Schnittstelle' : 'Interface'}
                    align="left"
                    width="w-72"
                    content={
                      <div>
                        <div className="mb-2">
                          {lang === 'de'
                            ? 'Nur Modelle mit kostenlosem API-Zugriff (🌐). Ermöglicht den direkten programmatischen Zugriff über Netzwerk-Endpunkte – z. B. für JASP, Python-Skripte oder automatisierte KI-Agenten ohne monatliche Grundgebühr.'
                            : 'Only models offering free API access (🌐). Provides direct programmatic access over network endpoints – e.g. for JASP, Python scripts, or automated AI agent workflows without monthly subscription fees.'}
                        </div>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onNavigateToGlossaryTerm('term-api');
                          }}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-400 hover:text-blue-300 hover:underline pt-1.5 border-t border-slate-800/90 w-full cursor-pointer transition-colors"
                        >
                          <BookOpen className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                          <span>
                            {lang === 'de'
                              ? 'Ausführliche Erklärung im Glossar öffnen →'
                              : 'Read full explanation in Glossary →'}
                          </span>
                        </button>
                      </div>
                    }
                  >
                    <button
                      type="button"
                      onClick={() => onPriceFilterChange('free_api')}
                      className={`h-8 min-[560px]:h-6 inline-flex items-center justify-center px-2 min-[560px]:px-1 xl:px-1.5 rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        priceFilter === 'free_api'
                          ? 'bg-emerald-600 text-white shadow-2xs font-extrabold'
                          : 'text-slate-800 dark:text-slate-200 hover:bg-white/80 dark:hover:bg-slate-700/70'
                      }`}
                      aria-pressed={priceFilter === 'free_api'}
                    >
                      API🌐
                    </button>
                  </Tooltip>

                  <span className="text-slate-400 dark:text-slate-500 text-xs px-0.5 select-none">
                    |
                  </span>

                  <Tooltip
                    title={
                      <span className="text-emerald-400">
                        {lang === 'de' ? 'Gratis-Chat ODER API' : 'Free Chat OR API'}
                      </span>
                    }
                    align="center"
                    width="w-64"
                    content={
                      lang === 'de'
                        ? 'Kostenlos im Web-Chat nutzbar ODER mit kostenloser API verfügbar.'
                        : 'Free to use in web chat OR available with a free API tier.'
                    }
                  >
                    <button
                      type="button"
                      onClick={() => onPriceFilterChange('free_chat')}
                      className={`h-8 min-[560px]:h-6 inline-flex items-center justify-center px-2 min-[560px]:px-1 xl:px-1.5 rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        priceFilter === 'free_chat'
                          ? 'bg-emerald-600 text-white shadow-2xs font-extrabold'
                          : 'text-slate-800 dark:text-slate-200 hover:bg-white/80 dark:hover:bg-slate-700/70'
                      }`}
                      aria-pressed={priceFilter === 'free_chat'}
                    >
                      Chat
                    </button>
                  </Tooltip>

                  <span
                    className={`px-0.5 font-bold text-xs select-none ${
                      priceFilter === 'free_api' || priceFilter === 'free_chat'
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    )
                  </span>
                </div>

                <div className="flex items-center gap-0.5 shrink-0">
                  <Tooltip
                    title={
                      <span className="text-amber-400">
                        {lang === 'de' ? 'Kostenpflichtig (€)' : 'Paid ($)'}
                      </span>
                    }
                    align="center"
                    width="w-64"
                    content={
                      lang === 'de'
                        ? 'Nur kostenpflichtige Chatbots mit hinterlegtem Abo-Preis in den Preis-Spalten (DE/US).'
                        : 'Paid chatbots only (models with an active subscription price in the DE/US price columns).'
                    }
                  >
                    <button
                      type="button"
                      onClick={() => onPriceFilterChange('paid')}
                      className={`h-8 min-[560px]:h-6 inline-flex items-center justify-center min-w-[34px] min-[560px]:min-w-0 px-2.5 min-[560px]:px-1.5 xl:px-2 rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        priceFilter === 'paid'
                          ? 'bg-amber-600 text-white shadow-2xs font-extrabold'
                          : 'text-slate-800 dark:text-slate-200 hover:bg-white/80 dark:hover:bg-slate-700/70'
                      }`}
                      aria-pressed={priceFilter === 'paid'}
                    >
                      {lang === 'de' ? '€' : '$'}
                    </button>
                  </Tooltip>

                  <span className="text-slate-400 dark:text-slate-500 text-xs px-0.5 select-none">
                    |
                  </span>

                  <Tooltip
                    title={
                      <span className="text-blue-400">
                        {lang === 'de' ? 'Alle Modelle' : 'All Models'}
                      </span>
                    }
                    align="right"
                    width="w-56"
                    content={
                      lang === 'de'
                        ? 'Alle Chatbots anzeigen (kostenlos & bezahlt).'
                        : 'Show all chatbots (free & paid).'
                    }
                  >
                    <button
                      type="button"
                      onClick={() => onPriceFilterChange('all')}
                      className={`h-8 min-[560px]:h-6 inline-flex items-center justify-center px-2.5 min-[560px]:px-1.5 xl:px-2 rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        priceFilter === 'all'
                          ? 'bg-blue-600 text-white shadow-2xs font-extrabold'
                          : 'text-slate-800 dark:text-slate-200 hover:bg-white/80 dark:hover:bg-slate-700/70'
                      }`}
                      aria-pressed={priceFilter === 'all'}
                    >
                      {t.priceAll}
                    </button>
                  </Tooltip>
                </div>
              </div>

              {/* Advanced Toggle */}
              <button
                type="button"
                onClick={onToggleAdvanced}
                aria-expanded={showAdvanced}
                className={`relative w-full min-[560px]:w-auto ${STANDALONE_BTN_BASE} ${
                  showAdvanced ? STANDALONE_BTN_ACTIVE_BLUE : STANDALONE_BTN_IDLE
                }`}
              >
                <SlidersHorizontal
                  className={`w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 ${showAdvanced ? 'text-white' : 'text-blue-500'}`}
                />
                <span>{t.advanced}</span>
                {activeAdvancedFiltersCount > 0 && (
                  <span
                    className={`absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 flex items-center justify-center text-[10px] leading-none rounded-full font-bold shadow-xs pointer-events-none ${
                      showAdvanced
                        ? 'bg-white text-blue-700 ring-1 ring-blue-600'
                        : 'bg-blue-600 text-white ring-1 ring-white dark:ring-slate-900'
                    }`}
                  >
                    {activeAdvancedFiltersCount}
                  </span>
                )}
                <span
                  className={`text-xs min-[560px]:text-[10px] xl:text-xs ${
                    showAdvanced ? 'text-blue-100' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {showAdvanced ? '▲' : '▼'}
                </span>
              </button>
            </div>
          )}

          {/* Timeline View Header Controls */}
          {activeTab === 'benchmark' && benchmarkView === 'timeline' && (
            <div className="flex flex-wrap items-center gap-2 min-[560px]:gap-1.5 lg:gap-1 xl:gap-2 w-full lg:w-auto min-w-0 max-w-full">
              <ScoreSlider
                scoreMode={timelineScoreMode}
                onScoreModeChange={onTimelineScoreModeChange}
                selectedCategoryIndex={timelineCategoryIndex}
                onSelectCategoryIndex={onTimelineCategoryIndexChange}
                categoryNames={categoryNames}
                isPreTranslatedCategoryNames={isPreTranslatedCategoryNames}
                compositeScoreNames={compositeScoreNames}
                isPreTranslatedCompositeScoreNames={isPreTranslatedCompositeScoreNames}
                retiredCategoryNames={retiredCategoryNames}
                isPreTranslatedRetiredCategoryNames={isPreTranslatedRetiredCategoryNames}
                row33Meta={headerMeta?.row33}
                onScrollToParagraph={onScrollToParagraph}
                lang={lang}
                allowRetiredScores={true}
              />

              {/* Advanced Toggle (Reasoning, Weights, Imputation & Regression Model) */}
              <button
                type="button"
                onClick={onToggleTimelineAdvanced}
                aria-expanded={showTimelineAdvanced}
                className={`relative w-full min-[560px]:w-auto ${STANDALONE_BTN_BASE} ${
                  showTimelineAdvanced ? STANDALONE_BTN_ACTIVE_BLUE : STANDALONE_BTN_IDLE
                }`}
              >
                <SlidersHorizontal
                  className={`w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 ${
                    showTimelineAdvanced ? 'text-white' : 'text-blue-500'
                  }`}
                />
                <span>{t.advanced}</span>
                {timelineActiveAdvancedFiltersCount > 0 && (
                  <span
                    className={`absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 flex items-center justify-center text-[10px] leading-none rounded-full font-bold shadow-xs pointer-events-none tabular-nums ${
                      showTimelineAdvanced
                        ? 'bg-white text-blue-700 ring-1 ring-blue-600'
                        : 'bg-blue-600 text-white ring-1 ring-white dark:ring-slate-900'
                    }`}
                  >
                    {timelineActiveAdvancedFiltersCount}
                  </span>
                )}
                <span
                  className={`text-xs min-[560px]:text-[10px] xl:text-xs ${
                    showTimelineAdvanced ? 'text-blue-100' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {showTimelineAdvanced ? '▲' : '▼'}
                </span>
              </button>
            </div>
          )}

          {/* Correlations View Header Controls */}
          {activeTab === 'benchmark' && benchmarkView === 'correlations' && (
            <div className="flex flex-wrap items-center gap-2 min-[560px]:gap-1.5 lg:gap-1 xl:gap-2 w-full lg:w-auto min-w-0 max-w-full">
              {/* Advanced Toggle (Reasoning, Weights, Imputation & Regression Model) */}
              <button
                type="button"
                onClick={onToggleCorrelationsAdvanced}
                aria-expanded={showCorrelationsAdvanced}
                className={`relative w-full min-[560px]:w-auto ${STANDALONE_BTN_BASE} ${
                  showCorrelationsAdvanced ? STANDALONE_BTN_ACTIVE_BLUE : STANDALONE_BTN_IDLE
                }`}
              >
                <SlidersHorizontal
                  className={`w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 ${
                    showCorrelationsAdvanced ? 'text-white' : 'text-blue-500'
                  }`}
                />
                <span>{t.advanced}</span>
                {correlationsActiveAdvancedFiltersCount > 0 && (
                  <span
                    className={`absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 flex items-center justify-center text-[10px] leading-none rounded-full font-bold shadow-xs pointer-events-none tabular-nums ${
                      showCorrelationsAdvanced
                        ? 'bg-white text-blue-700 ring-1 ring-blue-600'
                        : 'bg-blue-600 text-white ring-1 ring-white dark:ring-slate-900'
                    }`}
                  >
                    {correlationsActiveAdvancedFiltersCount}
                  </span>
                )}
                <span
                  className={`text-xs min-[560px]:text-[10px] xl:text-xs ${
                    showCorrelationsAdvanced ? 'text-blue-100' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {showCorrelationsAdvanced ? '▲' : '▼'}
                </span>
              </button>
            </div>
          )}

          {/* Compare View Header Controls */}
          {activeTab === 'benchmark' && benchmarkView === 'compare' && (
            <div className="flex flex-wrap items-center gap-2 min-[560px]:gap-1.5 lg:gap-1 xl:gap-2 w-full lg:w-auto min-w-0 max-w-full">
              <div
                className={`${CONTROL_SHELL_CLASS} grid grid-cols-2 min-[560px]:flex min-[560px]:items-center gap-1 min-[560px]:gap-0.5 w-full min-[560px]:w-auto shrink-0`}
                role="group"
                aria-label={lang === 'de' ? 'Darstellungsform im Vergleich' : 'Comparison chart view'}
              >
                <button
                  type="button"
                  onClick={() => onCompareChartModeChange('bars')}
                  aria-pressed={compareChartMode === 'bars'}
                  className={`${SEGMENT_BTN_BASE} ${
                    compareChartMode === 'bars'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <BarChart3 className="w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 shrink-0" />
                  <span>{lang === 'de' ? 'Balken' : 'Bars'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onCompareChartModeChange('radar')}
                  aria-pressed={compareChartMode === 'radar'}
                  className={`${SEGMENT_BTN_BASE} ${
                    compareChartMode === 'radar'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <Radar className="w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 shrink-0" />
                  <span>{lang === 'de' ? 'Spinnennetz' : 'Radar'}</span>
                </button>
              </div>

              {/* Advanced Toggle (Past/Present/Future & Imputation) */}
              <button
                type="button"
                onClick={onToggleCompareAdvanced}
                aria-expanded={showCompareAdvanced}
                className={`relative w-full min-[560px]:w-auto ${STANDALONE_BTN_BASE} ${
                  showCompareAdvanced ? STANDALONE_BTN_ACTIVE_BLUE : STANDALONE_BTN_IDLE
                }`}
              >
                <SlidersHorizontal
                  className={`w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 ${
                    showCompareAdvanced ? 'text-white' : 'text-blue-500'
                  }`}
                />
                <span>{t.advanced}</span>
                {compareActiveAdvancedFiltersCount > 0 && (
                  <span
                    className={`absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 flex items-center justify-center text-[10px] leading-none rounded-full font-bold shadow-xs pointer-events-none tabular-nums ${
                      showCompareAdvanced
                        ? 'bg-white text-blue-700 ring-1 ring-blue-600'
                        : 'bg-blue-600 text-white ring-1 ring-white dark:ring-slate-900'
                    }`}
                  >
                    {compareActiveAdvancedFiltersCount}
                  </span>
                )}
                <span
                  className={`text-xs min-[560px]:text-[10px] xl:text-xs ${
                    showCompareAdvanced ? 'text-blue-100' : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  {showCompareAdvanced ? '▲' : '▼'}
                </span>
              </button>
            </div>
          )}

          {/* Ecosystem / Lab Matrix View Header Controls */}
          {activeTab === 'labs' && (
            <div className="flex flex-wrap items-center gap-2 min-[560px]:gap-1.5 xl:gap-2 w-full min-[560px]:contents min-w-0 max-w-full">
              <div className="grid grid-cols-2 min-[440px]:grid-cols-3 sm:flex sm:flex-wrap sm:items-center gap-1 sm:gap-0.5 bg-slate-100 dark:bg-slate-800/90 p-1 min-[560px]:p-0.5 rounded-lg border border-slate-200 dark:border-slate-700/80 shadow-2xs w-full sm:w-auto min-w-0 max-w-full min-[560px]:order-2 md:order-3 min-[1580px]:order-2">
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('all')}
                  className={`min-h-[38px] min-[560px]:min-h-[26px] px-2 xl:px-2.5 py-1.5 min-[560px]:py-0.5 text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold rounded-md transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'all'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de' ? `Alle (${labCounts.all})` : `All (${labCounts.all})`}
                </button>
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('top10')}
                  className={`min-h-[38px] min-[560px]:min-h-[26px] px-2 xl:px-2.5 py-1.5 min-[560px]:py-0.5 text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold rounded-md transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'top10'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de' ? `Top LLM (${labCounts.top10})` : `Top LLM (${labCounts.top10})`}
                </button>
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('contender')}
                  className={`min-h-[38px] min-[560px]:min-h-[26px] px-2 xl:px-2.5 py-1.5 min-[560px]:py-0.5 text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold rounded-md transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'contender'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de'
                    ? `Herausforderer (${labCounts.contender})`
                    : `Contenders (${labCounts.contender})`}
                </button>
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('tweakers')}
                  className={`min-h-[38px] min-[560px]:min-h-[26px] px-2 xl:px-2.5 py-1.5 min-[560px]:py-0.5 text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold rounded-md transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'tweakers'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de'
                    ? `Modell-Optimierer (${labCounts.tweakers})`
                    : `Model Tweakers (${labCounts.tweakers})`}
                </button>
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('small')}
                  className={`min-h-[38px] min-[560px]:min-h-[26px] px-2 xl:px-2.5 py-1.5 min-[560px]:py-0.5 text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold rounded-md transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'small'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de'
                    ? `Kleine Modelle (${labCounts.small})`
                    : `Small Models (${labCounts.small})`}
                </button>
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('harness')}
                  className={`min-h-[38px] min-[560px]:min-h-[26px] px-2 xl:px-2.5 py-1.5 min-[560px]:py-0.5 text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold rounded-md transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'harness'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de'
                    ? `Agentensteuerung (${labCounts.harness})`
                    : `Scaffolding (${labCounts.harness})`}
                </button>
              </div>

              <div className="flex items-center gap-2 min-[560px]:gap-1.5 xl:gap-2 w-full min-[560px]:contents">
                <a
                  href="https://docs.google.com/spreadsheets/d/1Meep9uT4Q2qRWaBM1Bwu4ZnYNB0J51ib-hP1OsOOCuI/edit?gid=355721692#gid=355721692"
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`${STANDALONE_BTN_BASE} ${STANDALONE_BTN_IDLE} flex-1 min-[560px]:flex-none min-[560px]:order-1 min-[560px]:ml-auto`}
                  title={
                    lang === 'de'
                      ? 'Original-Tabelle in neuem Reiter öffnen'
                      : 'Open original spreadsheet in new tab'
                  }
                >
                  <span>{lang === 'de' ? 'Original-Tabelle' : 'Original Sheet'}</span>
                  <ExternalLink className="w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 shrink-0" />
                </a>

                <button
                  type="button"
                  onClick={onToggleLabAdvanced}
                  aria-expanded={showLabAdvanced}
                  className={`relative flex-1 min-[560px]:flex-none ${STANDALONE_BTN_BASE} min-[560px]:order-3 md:order-2 min-[1580px]:order-3 ${
                    showLabAdvanced ? STANDALONE_BTN_ACTIVE_BLUE : STANDALONE_BTN_IDLE
                  }`}
                >
                  <SlidersHorizontal
                    className={`w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 ${showLabAdvanced ? 'text-white' : 'text-blue-500'}`}
                  />
                  <span>{t.advanced}</span>
                  {labActiveAdvancedFiltersCount > 0 && (
                    <span
                      className={`absolute -top-1.5 -right-1.5 min-w-[16px] h-4 px-1 flex items-center justify-center text-[10px] leading-none rounded-full font-bold shadow-xs pointer-events-none ${
                        showLabAdvanced
                          ? 'bg-white text-blue-700 ring-1 ring-blue-600'
                          : 'bg-blue-600 text-white ring-1 ring-white dark:ring-slate-900'
                      }`}
                    >
                      {labActiveAdvancedFiltersCount}
                    </span>
                  )}
                  <span
                    className={`text-xs min-[560px]:text-[10px] xl:text-xs ${
                      showLabAdvanced ? 'text-blue-100' : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    {showLabAdvanced ? '▲' : '▼'}
                  </span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
});
