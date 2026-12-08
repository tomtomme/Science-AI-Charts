import React from 'react';
import {
  BarChart2,
  BarChart3,
  BookOpen,
  Building2,
  Columns2,
  ExternalLink,
  GitCompare,
  Radar,
  Sigma,
  SlidersHorizontal,
  TrendingUp,
} from 'lucide-react';
import {
  BenchmarkComponent,
  PriceFilter,
  ScoreMode,
} from '../types';
import { CsvHeaderMetadata } from '../utils/csvParser';
import {
  CORRELATION_REGRESSION_OPTIONS,
  TIMELINE_REGRESSION_OPTIONS,
} from '../data/regressionOptions';
import type { LabGroup } from './LabMatrixView';
import { ScoreSlider } from './ScoreSlider';
import { Tooltip } from './Tooltip';
import { Language, TRANSLATIONS } from '../utils/i18n';
import { getCompositeScoreLabel } from '../data/benchmarks';
import { RegressionModelControls } from './RegressionModelControls';
import type { CorrelationDataSource } from '../utils/correlationUtils';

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
  onOpenImputationMethodology?: () => void;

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
  timelineRegressionIndex: number;
  onTimelineRegressionIndexChange: React.Dispatch<React.SetStateAction<number>>;
  timelinePolyDegree: number;
  onTimelinePolyDegreeChange: (deg: number) => void;
  timelineLoessSpan: number;
  onTimelineLoessSpanChange: (span: number) => void;
  timelineDataSource: CorrelationDataSource;
  onTimelineDataSourceChange: (source: CorrelationDataSource) => void;

  // Correlations controls
  correlationsRegressionIndex: number;
  onCorrelationsRegressionIndexChange: React.Dispatch<React.SetStateAction<number>>;
  correlationsPolyDegree: number;
  onCorrelationsPolyDegreeChange: (deg: number) => void;
  correlationsLoessSpan: number;
  onCorrelationsLoessSpanChange: (span: number) => void;
  correlationsDataSource: CorrelationDataSource;
  onCorrelationsDataSourceChange: (source: CorrelationDataSource) => void;

  // Compare controls
  compareChartMode: 'bars' | 'radar';
  onCompareChartModeChange: (mode: 'bars' | 'radar') => void;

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
  onOpenImputationMethodology,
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
  timelineRegressionIndex,
  onTimelineRegressionIndexChange,
  timelinePolyDegree,
  onTimelinePolyDegreeChange,
  timelineLoessSpan,
  onTimelineLoessSpanChange,
  timelineDataSource,
  onTimelineDataSourceChange,
  correlationsRegressionIndex,
  onCorrelationsRegressionIndexChange,
  correlationsPolyDegree,
  onCorrelationsPolyDegreeChange,
  correlationsLoessSpan,
  onCorrelationsLoessSpanChange,
  correlationsDataSource,
  onCorrelationsDataSourceChange,
  compareChartMode,
  onCompareChartModeChange,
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
    lang === 'de' && headerMeta?.categoryNamesDe?.length === 8
  );
  const compositeScoreNames =
    lang === 'de'
      ? headerMeta?.compositeScoreNamesDe || headerMeta?.compositeScoreNames
      : headerMeta?.compositeScoreNames;
  const isPreTranslatedCompositeScoreNames = Boolean(
    lang === 'de' && headerMeta?.compositeScoreNamesDe?.length === 2
  );
  const retiredCategoryNames =
    lang === 'de'
      ? headerMeta?.retiredCategoryNamesDe || headerMeta?.retiredCategoryNames
      : headerMeta?.retiredCategoryNames;
  const isPreTranslatedRetiredCategoryNames = Boolean(
    lang === 'de' &&
      headerMeta?.retiredCategoryNamesDe?.length &&
      headerMeta.retiredCategoryNamesDe.length >= (headerMeta.retiredCategoryNames?.length ?? 2)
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
          <div className="grid grid-cols-2 min-[500px]:grid-cols-4 min-[560px]:flex min-[560px]:flex-wrap min-[560px]:items-center gap-1 min-[560px]:gap-0.5 bg-slate-200/70 dark:bg-slate-700/60 rounded-lg p-0.5 min-[560px]:shrink-0 max-w-full">
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'benchmark' && benchmarkView === 'barchart'}
              onClick={() => onSelectBenchmarkView('barchart')}
              className={`flex items-center justify-center min-[560px]:justify-start gap-1.5 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 px-2.5 min-[560px]:px-1 sm:px-1.5 md:px-2 lg:px-1.5 xl:px-3 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'benchmark' && benchmarkView === 'barchart'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <BarChart2 className="w-3.5 h-3.5 min-[560px]:w-3 min-[560px]:h-3 md:w-3.5 md:h-3.5 shrink-0" />
              <span>{lang === 'de' ? 'Rangliste' : 'Ranking'}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'benchmark' && benchmarkView === 'compare'}
              onClick={() => onSelectBenchmarkView('compare')}
              className={`flex items-center justify-center min-[560px]:justify-start gap-1.5 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 px-2.5 min-[560px]:px-1 sm:px-1.5 md:px-2 lg:px-1.5 xl:px-3 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'benchmark' && benchmarkView === 'compare'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <Columns2 className="w-3.5 h-3.5 min-[560px]:w-3 min-[560px]:h-3 md:w-3.5 md:h-3.5 text-emerald-500 shrink-0" />
              <span>{lang === 'de' ? 'Vergleich' : 'Compare'}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'benchmark' && benchmarkView === 'timeline'}
              onClick={() => onSelectBenchmarkView('timeline')}
              className={`flex items-center justify-center min-[560px]:justify-start gap-1.5 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 px-2.5 min-[560px]:px-1 sm:px-1.5 md:px-2 lg:px-1.5 xl:px-3 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'benchmark' && benchmarkView === 'timeline'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <TrendingUp className="w-3.5 h-3.5 min-[560px]:w-3 min-[560px]:h-3 md:w-3.5 md:h-3.5 text-rose-500 shrink-0" />
              <span>{lang === 'de' ? 'Historie' : 'History'}</span>
            </button>

            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'benchmark' && benchmarkView === 'correlations'}
              onClick={() => onSelectBenchmarkView('correlations')}
              className={`flex items-center justify-center min-[560px]:justify-start gap-1.5 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 px-2.5 min-[560px]:px-1 sm:px-1.5 md:px-2 lg:px-1.5 xl:px-3 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                activeTab === 'benchmark' && benchmarkView === 'correlations'
                  ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                  : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
              }`}
            >
              <GitCompare className="w-3.5 h-3.5 min-[560px]:w-3 min-[560px]:h-3 md:w-3.5 md:h-3.5 text-indigo-500 shrink-0" />
              <span>{lang === 'de' ? 'Analyse' : 'Analysis'}</span>
            </button>
          </div>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'labs'}
            onClick={onSelectLabsTab}
            className={`flex items-center justify-center min-[560px]:justify-start gap-1.5 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 px-3 min-[560px]:px-1 sm:px-1.5 md:px-2 lg:px-1.5 xl:px-3 py-2 min-[560px]:py-1.5 text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-semibold rounded-md transition-all cursor-pointer whitespace-nowrap shrink-0 w-full min-[560px]:w-auto ${
              activeTab === 'labs'
                ? 'bg-white dark:bg-slate-800 text-blue-600 dark:text-blue-400 shadow-xs'
                : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
            }`}
          >
            <Building2 className="w-3.5 h-3.5 min-[560px]:w-3 min-[560px]:h-3 md:w-3.5 md:h-3.5 shrink-0" />
            <span>{lang === 'de' ? 'Ökosystem' : 'Ecosystem'}</span>
          </button>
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
            <div className="flex flex-wrap items-center gap-1.5 min-[560px]:gap-1 md:gap-1.5 lg:gap-1 xl:gap-2 w-full lg:w-auto min-w-0 max-w-full">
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
                className="flex flex-wrap items-center gap-y-0.5 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg p-0.5 font-mono text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-bold min-w-0 max-w-full"
                role="group"
                aria-label={t.priceFilterDesc}
              >
                <div className="flex items-center gap-0 pl-1 pr-0.5 shrink-0 whitespace-nowrap">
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
                      className={`px-1 min-[560px]:px-0 py-1.5 min-[560px]:py-0.5 font-bold text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs select-none cursor-pointer transition-colors whitespace-nowrap shrink-0 ${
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
                      className={`px-1.5 min-[560px]:px-0.5 py-1.5 min-[560px]:py-0.5 rounded transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        priceFilter === 'free_api'
                          ? 'bg-emerald-600 text-white shadow-2xs font-extrabold'
                          : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                      }`}
                      aria-pressed={priceFilter === 'free_api'}
                    >
                      API🌐
                    </button>
                  </Tooltip>

                  <span className="text-slate-500 dark:text-slate-600 text-xs px-0 select-none">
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
                      className={`px-1.5 min-[560px]:px-0.5 py-1.5 min-[560px]:py-0.5 rounded transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                        priceFilter === 'free_chat'
                          ? 'bg-emerald-600 text-white shadow-2xs font-extrabold'
                          : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                      }`}
                      aria-pressed={priceFilter === 'free_chat'}
                    >
                      Chat
                    </button>
                  </Tooltip>

                  <span
                    className={`px-0 font-bold text-xs select-none ${
                      priceFilter === 'free_api' || priceFilter === 'free_chat'
                        ? 'text-emerald-700 dark:text-emerald-300'
                        : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    )
                  </span>
                </div>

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
                    className={`px-2.5 min-[560px]:px-1 md:px-1.5 lg:px-1 xl:px-2 py-1.5 min-[560px]:py-0.5 rounded transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      priceFilter === 'paid'
                        ? 'bg-amber-600 text-white shadow-2xs font-extrabold'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                    aria-pressed={priceFilter === 'paid'}
                  >
                    {lang === 'de' ? '€' : '$'}
                  </button>
                </Tooltip>

                <span className="text-slate-400 dark:text-slate-600 text-xs px-0 xl:px-0.5 select-none">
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
                    className={`px-2.5 min-[560px]:px-1 md:px-1.5 lg:px-1 xl:px-2 py-1.5 min-[560px]:py-0.5 rounded transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      priceFilter === 'all'
                        ? 'bg-blue-600 text-white shadow-2xs font-extrabold'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                    aria-pressed={priceFilter === 'all'}
                  >
                    {t.priceAll}
                  </button>
                </Tooltip>
              </div>

              {/* Advanced Toggle */}
              <button
                type="button"
                onClick={onToggleAdvanced}
                aria-expanded={showAdvanced}
                className={`relative inline-flex items-center gap-1 xl:gap-1.5 px-2 min-[560px]:px-1.5 md:px-2 lg:px-1.5 xl:px-2.5 py-1.5 min-[560px]:py-1 rounded-lg text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs font-mono font-bold transition-all cursor-pointer border shrink-0 whitespace-nowrap ${
                  showAdvanced
                    ? 'bg-blue-600 text-white border-blue-500 shadow-2xs ring-2 ring-blue-500/20'
                    : 'bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700/80'
                }`}
              >
                <SlidersHorizontal
                  className={`w-3.5 h-3.5 ${showAdvanced ? 'text-white' : 'text-blue-500'}`}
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
                  className={`text-xs min-[560px]:text-[10px] md:text-xs lg:text-[10px] xl:text-xs ${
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
            <div className="flex flex-wrap items-center gap-1.5 lg:gap-1 xl:gap-2 w-full lg:w-auto min-w-0 max-w-full">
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

              <div
                className="grid grid-cols-[1fr_1fr_auto] sm:flex sm:items-center w-full sm:w-auto bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg p-0.5 font-mono shrink-0"
                role="group"
                aria-label={
                  lang === 'de'
                    ? 'Datenbasis für Verlaufsdiagramm'
                    : 'Data source for history chart'
                }
              >
                <Tooltip
                  content={
                    lang === 'de'
                      ? 'Standard-Spalten inkl. imputierter Schätzwerte für fehlende Benchmarks'
                      : 'Standard columns including imputed estimates for missing benchmarks'
                  }
                  align="left"
                  width="w-64"
                >
                  <button
                    type="button"
                    onClick={() => onTimelineDataSourceChange('imputed')}
                    aria-pressed={timelineDataSource === 'imputed'}
                    className={`w-full inline-flex items-center justify-center px-2 xl:px-2.5 py-1.5 sm:py-1 rounded text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                      timelineDataSource === 'imputed'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {lang === 'de' ? 'Imputiert' : 'Imputed'}
                  </button>
                </Tooltip>
                <Tooltip
                  content={
                    lang === 'de'
                      ? 'Nur direkt gemessene Rohwerte ohne Imputation. Für Finale Punktzahl & Worst-Case zählen nur vollständige Fälle (8/8 Benchmarks gemessen), um Verzerrungen durch fehlende Tests zu vermeiden.'
                      : 'Directly measured raw values only (no imputation). Final & Worst-Case scores include complete 8/8 cases only to prevent bias from missing tests.'
                  }
                  align="left"
                  width="w-72"
                >
                  <button
                    type="button"
                    onClick={() => onTimelineDataSourceChange('raw')}
                    aria-pressed={timelineDataSource === 'raw'}
                    className={`w-full inline-flex items-center justify-center px-2 xl:px-2.5 py-1.5 sm:py-1 rounded text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                      timelineDataSource === 'raw'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {lang === 'de' ? 'Rohwerte' : 'Raw'}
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
                    align="left"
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
                      className="inline-flex items-center justify-center px-1.5 py-1.5 sm:py-1 rounded text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100/80 dark:hover:bg-indigo-950/70 transition-colors cursor-pointer"
                    >
                      <Sigma className="w-3.5 h-3.5" />
                    </button>
                  </Tooltip>
                )}
              </div>

              <RegressionModelControls
                lang={lang}
                options={TIMELINE_REGRESSION_OPTIONS}
                regressionIndex={timelineRegressionIndex}
                onRegressionIndexChange={onTimelineRegressionIndexChange}
                polyDegree={timelinePolyDegree}
                onPolyDegreeChange={onTimelinePolyDegreeChange}
                loessSpan={timelineLoessSpan}
                onLoessSpanChange={onTimelineLoessSpanChange}
                iconColorClass="text-blue-500"
                sliderAccentClass="accent-blue-600"
              />
            </div>
          )}

          {/* Correlations View Header Controls */}
          {activeTab === 'benchmark' && benchmarkView === 'correlations' && (
            <div className="flex flex-wrap items-center gap-1.5 lg:gap-1 xl:gap-2 w-full lg:w-auto min-w-0 max-w-full">
              <div
                className="grid grid-cols-[1fr_1fr_auto] sm:flex sm:items-center w-full sm:w-auto bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg p-0.5 font-mono shrink-0"
                role="group"
                aria-label={
                  lang === 'de'
                    ? 'Datenbasis für Korrelationsanalyse'
                    : 'Data source for correlation analysis'
                }
              >
                <Tooltip
                  content={
                    lang === 'de'
                      ? 'Standard-Spalten inkl. imputierter Schätzwerte für fehlende Benchmarks'
                      : 'Standard columns including imputed estimates for missing benchmarks'
                  }
                  align="left"
                  width="w-64"
                >
                  <button
                    type="button"
                    onClick={() => onCorrelationsDataSourceChange('imputed')}
                    aria-pressed={correlationsDataSource === 'imputed'}
                    className={`w-full inline-flex items-center justify-center px-2 xl:px-2.5 py-1.5 sm:py-1 rounded text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                      correlationsDataSource === 'imputed'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {lang === 'de' ? 'Imputiert' : 'Imputed'}
                  </button>
                </Tooltip>
                <Tooltip
                  content={
                    lang === 'de'
                      ? 'Nur direkt gemessene Rohwerte ohne Imputation. Für Finale Punktzahl & Worst-Case zählen nur vollständige Fälle (8/8 Benchmarks gemessen), um Verzerrungen durch fehlende Tests zu vermeiden.'
                      : 'Directly measured raw values only (no imputation). Final & Worst-Case scores include complete 8/8 cases only to prevent bias from missing tests.'
                  }
                  align="left"
                  width="w-72"
                >
                  <button
                    type="button"
                    onClick={() => onCorrelationsDataSourceChange('raw')}
                    aria-pressed={correlationsDataSource === 'raw'}
                    className={`w-full inline-flex items-center justify-center px-2 xl:px-2.5 py-1.5 sm:py-1 rounded text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                      correlationsDataSource === 'raw'
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {lang === 'de' ? 'Rohwerte' : 'Raw'}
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
                    align="left"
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
                      className="inline-flex items-center justify-center px-1.5 py-1.5 sm:py-1 rounded text-indigo-600 dark:text-indigo-400 hover:bg-indigo-100/80 dark:hover:bg-indigo-950/70 transition-colors cursor-pointer"
                    >
                      <Sigma className="w-3.5 h-3.5" />
                    </button>
                  </Tooltip>
                )}
              </div>

              <RegressionModelControls
                lang={lang}
                options={CORRELATION_REGRESSION_OPTIONS}
                regressionIndex={correlationsRegressionIndex}
                onRegressionIndexChange={onCorrelationsRegressionIndexChange}
                polyDegree={correlationsPolyDegree}
                onPolyDegreeChange={onCorrelationsPolyDegreeChange}
                loessSpan={correlationsLoessSpan}
                onLoessSpanChange={onCorrelationsLoessSpanChange}
                iconColorClass="text-rose-500"
                sliderAccentClass="accent-rose-500"
              />
            </div>
          )}

          {/* Compare View Header Controls */}
          {activeTab === 'benchmark' && benchmarkView === 'compare' && (
            <div className="flex flex-wrap items-center gap-1.5 lg:gap-1 xl:gap-2 w-full lg:w-auto min-w-0 max-w-full">
              <div
                className="grid grid-cols-2 sm:flex sm:items-center w-full sm:w-auto bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg p-0.5 font-mono shrink-0"
                role="group"
                aria-label={lang === 'de' ? 'Darstellungsform im Vergleich' : 'Comparison chart view'}
              >
                <button
                  type="button"
                  onClick={() => onCompareChartModeChange('bars')}
                  aria-pressed={compareChartMode === 'bars'}
                  className={`inline-flex items-center justify-center gap-1.5 px-2 xl:px-2.5 py-1.5 sm:py-1 rounded text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                    compareChartMode === 'bars'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <BarChart3 className="w-3.5 h-3.5 shrink-0" />
                  <span>{lang === 'de' ? 'Balken' : 'Bars'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onCompareChartModeChange('radar')}
                  aria-pressed={compareChartMode === 'radar'}
                  className={`inline-flex items-center justify-center gap-1.5 px-2 xl:px-2.5 py-1.5 sm:py-1 rounded text-xs font-bold transition-all cursor-pointer whitespace-nowrap ${
                    compareChartMode === 'radar'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  <Radar className="w-3.5 h-3.5 shrink-0" />
                  <span>{lang === 'de' ? 'Spinnennetz' : 'Radar'}</span>
                </button>
              </div>

              <div
                className="grid grid-cols-2 sm:flex sm:items-center w-full sm:w-auto bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg p-0.5 min-w-0 max-w-full"
                role="group"
                aria-label={
                  lang === 'de' ? 'Punktzahl-Modus für Vergleich' : 'Comparison score mode'
                }
              >
                {(['new', 'worstCase'] as ScoreMode[]).map((mode) => {
                  const idx = mode === 'new' ? 0 : 1;
                  const label = getCompositeScoreLabel(
                    idx,
                    compositeScoreNames?.[idx],
                    lang,
                    mode === 'new' ? t.scoreModeNew : t.scoreModeWorstCase,
                    isPreTranslatedCompositeScoreNames
                  );
                  return (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onScoreModeChange(mode)}
                      className={`px-1.5 sm:px-2 lg:px-1.5 xl:px-2.5 py-1.5 sm:py-1 rounded text-xs font-mono font-bold transition-all cursor-pointer whitespace-nowrap truncate text-center ${
                        scoreMode === mode
                          ? 'bg-white dark:bg-slate-700 text-blue-600 dark:text-blue-400 shadow-2xs'
                          : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Ecosystem / Lab Matrix View Header Controls */}
          {activeTab === 'labs' && (
            <div className="flex flex-wrap items-center gap-1.5 xl:gap-2 w-full min-[560px]:contents min-w-0 max-w-full">
              <div className="grid grid-cols-2 min-[440px]:grid-cols-3 sm:flex sm:flex-wrap sm:items-center gap-1 sm:gap-0.5 bg-slate-100 dark:bg-slate-800/90 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700/80 w-full sm:w-auto min-w-0 max-w-full min-[560px]:order-2 md:order-3 min-[1580px]:order-2">
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('all')}
                  className={`px-1.5 xl:px-2.5 py-1.5 sm:py-1 text-xs md:text-[11px] xl:text-xs font-mono font-bold rounded transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'all'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de' ? `Alle (${labCounts.all})` : `All (${labCounts.all})`}
                </button>
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('top10')}
                  className={`px-1.5 xl:px-2.5 py-1.5 sm:py-1 text-xs md:text-[11px] xl:text-xs font-mono font-bold rounded transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'top10'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de' ? `Top LLM (${labCounts.top10})` : `Top LLM (${labCounts.top10})`}
                </button>
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('contender')}
                  className={`px-1.5 xl:px-2.5 py-1.5 sm:py-1 text-xs md:text-[11px] xl:text-xs font-mono font-bold rounded transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'contender'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de'
                    ? `Herausforderer (${labCounts.contender})`
                    : `Contenders (${labCounts.contender})`}
                </button>
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('tweakers')}
                  className={`px-1.5 xl:px-2.5 py-1.5 sm:py-1 text-xs md:text-[11px] xl:text-xs font-mono font-bold rounded transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'tweakers'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de'
                    ? `Modell-Optimierer (${labCounts.tweakers})`
                    : `Model Tweakers (${labCounts.tweakers})`}
                </button>
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('small')}
                  className={`px-1.5 xl:px-2.5 py-1.5 sm:py-1 text-xs md:text-[11px] xl:text-xs font-mono font-bold rounded transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'small'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de'
                    ? `Kleine Modelle (${labCounts.small})`
                    : `Small Models (${labCounts.small})`}
                </button>
                <button
                  type="button"
                  onClick={() => onLabActiveGroupChange('harness')}
                  className={`px-1.5 xl:px-2.5 py-1.5 sm:py-1 text-xs md:text-[11px] xl:text-xs font-mono font-bold rounded transition-all whitespace-nowrap truncate text-center cursor-pointer ${
                    labActiveGroup === 'harness'
                      ? 'bg-blue-600 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de'
                    ? `Agentensteuerung (${labCounts.harness})`
                    : `Scaffolding (${labCounts.harness})`}
                </button>
              </div>

              <div className="flex items-center justify-between sm:justify-start gap-1.5 xl:gap-2 w-full sm:w-auto min-[560px]:contents">
                <a
                  href="https://docs.google.com/spreadsheets/d/1Meep9uT4Q2qRWaBM1Bwu4ZnYNB0J51ib-hP1OsOOCuI/edit?gid=355721692#gid=355721692"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 xl:gap-1.5 px-2 min-[560px]:px-1.5 xl:px-2.5 py-1.5 min-[560px]:py-1 text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors border border-slate-200 dark:border-slate-700/80 shrink-0 whitespace-nowrap min-[560px]:order-1 min-[560px]:ml-auto"
                  title={
                    lang === 'de'
                      ? 'Original-Tabelle in neuem Reiter öffnen'
                      : 'Open original spreadsheet in new tab'
                  }
                >
                  <span>{lang === 'de' ? 'Original-Tabelle' : 'Original Sheet'}</span>
                  <ExternalLink className="w-3.5 h-3.5" />
                </a>

                <button
                  type="button"
                  onClick={onToggleLabAdvanced}
                  aria-expanded={showLabAdvanced}
                  className={`relative inline-flex items-center gap-1 xl:gap-1.5 px-2 min-[560px]:px-1.5 xl:px-2.5 py-1.5 min-[560px]:py-1 rounded-lg text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold transition-all cursor-pointer border shrink-0 whitespace-nowrap min-[560px]:order-3 md:order-2 min-[1580px]:order-3 ${
                    showLabAdvanced
                      ? 'bg-blue-600 text-white border-blue-500 shadow-2xs ring-2 ring-blue-500/20'
                      : 'bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700/80'
                  }`}
                >
                  <SlidersHorizontal
                    className={`w-3.5 h-3.5 ${showLabAdvanced ? 'text-white' : 'text-blue-500'}`}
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
                    className={`text-xs md:text-[10px] xl:text-xs ${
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
