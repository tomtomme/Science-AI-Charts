/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { ScoreMode, ModelScope } from './types';
import { BENCHMARK_COMPONENTS, RETIRED_TIMELINE_BENCHMARKS } from './data/benchmarks';
import { mergePricingPlansWithDefaults } from './data/pricingPlansFallback';
import {
  DEFAULT_TIMELINE_REGRESSION_INDEX,
  DEFAULT_CORRELATION_REGRESSION_INDEX,
} from './data/regressionOptions';
import { DEFAULT_TIMELINE_LAB_LEVELS } from './data/labLevels';
import { Language } from './utils/i18n';
import { ExplodedBarChart } from './components/ExplodedBarChart';
import { SearchBar } from './components/SearchBar';
import { WeightingPanel } from './components/WeightingPanel';
import { CsvNotesSection } from './components/CsvNotesSection';
import { AppHeader } from './components/AppHeader';
import { TabControlBar } from './components/TabControlBar';
import { AppFooter } from './components/AppFooter';
import type { LabGroup } from './components/LabMatrixView';
import { useAutoTheme } from './hooks/useAutoTheme';
import { useSheetSyncAndAuth } from './hooks/useSheetSyncAndAuth';
import { useBenchmarkFilters } from './hooks/useBenchmarkFilters';
import { useAllMonitors } from './hooks/useAllMonitors';

export type { ThemePreference, GeoCoords, AutoThemeResult } from './hooks/useAutoTheme';
export { getSolarDayNight, computeAutoTheme } from './hooks/useAutoTheme';

const CHUNK_RELOAD_GUARD_KEY = 'science_iq_chunk_reload_at';

function lazyWithRetry<T extends React.ComponentType<any>>(
  factory: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await factory();
    } catch (firstError) {
      // Transient server restart / network hiccup: retry once after a short delay
      await new Promise((resolve) => setTimeout(resolve, 350));
      try {
        return await factory();
      } catch (secondError) {
        // Stale ES module graph (dev server restart without HMR) or rotated Vite chunk hash after deploy:
        // Perform a single guarded reload so the browser fetches the fresh module graph.
        if (typeof window !== 'undefined') {
          try {
            const lastReload = Number(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || '0');
            if (!Number.isFinite(lastReload) || Date.now() - lastReload > 15_000) {
              window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
              window.location.reload();
              return new Promise<{ default: T }>(() => {});
            }
          } catch {
            // Ignore sessionStorage errors and fall through to error boundary
          }
        }
        throw secondError ?? firstError;
      }
    }
  });
}

interface ChunkErrorBoundaryProps {
  lang: Language;
  onReset?: () => void;
  children: React.ReactNode;
}

interface ChunkErrorBoundaryState {
  hasError: boolean;
}

class ChunkErrorBoundary extends React.Component<
  ChunkErrorBoundaryProps,
  ChunkErrorBoundaryState
> {
  state: ChunkErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ChunkErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error): void {
    console.warn('Lazy module load failed:', error);
    const msg = error?.message || '';
    const isStaleReactGraph =
      /resolveDispatcher|Invalid hook call|useMemo|useState|useEffect|useContext|useRef/i.test(
        msg
      );
    if (isStaleReactGraph && typeof window !== 'undefined') {
      try {
        const lastReload = Number(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || '0');
        if (!Number.isFinite(lastReload) || Date.now() - lastReload > 15_000) {
          window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
          window.location.reload();
        }
      } catch {
        // Ignore sessionStorage errors and show reload UI
      }
    }
  }

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }
    const isDe = this.props.lang === 'de';
    return (
      <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
        <div className="max-w-sm w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-2xl space-y-3 text-center">
          <p className="text-sm font-semibold text-slate-900 dark:text-white">
            {isDe ? 'Modul konnte nicht geladen werden' : 'Could not load module'}
          </p>
          <p className="text-xs text-slate-600 dark:text-slate-400">
            {isDe
              ? 'Die Anwendung wurde vermutlich gerade aktualisiert. Bitte lade die Seite kurz neu.'
              : 'The app was likely updated in the background. Please reload the page.'}
          </p>
          <div className="flex items-center justify-center gap-2 pt-1">
            {this.props.onReset && (
              <button
                type="button"
                onClick={() => {
                  this.setState({ hasError: false });
                  this.props.onReset?.();
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {isDe ? 'Schließen' : 'Close'}
              </button>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
            >
              {isDe ? 'Neu laden' : 'Reload'}
            </button>
          </div>
        </div>
      </div>
    );
  }
}

const LabMatrixView = lazyWithRetry(() =>
  import('./components/LabMatrixView').then((m) => ({ default: m.LabMatrixView }))
);
const TimelineScatterplot = lazyWithRetry(() =>
  import('./components/TimelineScatterplot').then((m) => ({ default: m.TimelineScatterplot }))
);
const CorrelationsScatterplot = lazyWithRetry(() =>
  import('./components/CorrelationsScatterplot').then((m) => ({
    default: m.CorrelationsScatterplot,
  }))
);
const CompareView = lazyWithRetry(() =>
  import('./components/CompareView').then((m) => ({ default: m.CompareView }))
);
const PricingMonitorModal = lazyWithRetry(() =>
  import('./components/PricingMonitorModal').then((m) => ({ default: m.PricingMonitorModal }))
);

const LANGUAGE_STORAGE_KEY = 'science_iq_language';

function getInitialLanguage(): Language {
  try {
    const stored = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (stored === 'de' || stored === 'en') {
      return stored;
    }
  } catch {
    // Ignore localStorage errors
  }

  if (typeof navigator !== 'undefined') {
    const browserLangs =
      Array.isArray(navigator.languages) && navigator.languages.length > 0
        ? navigator.languages
        : navigator.language
        ? [navigator.language]
        : [];

    for (const candidate of browserLangs) {
      const normalized = (candidate || '').trim().toLowerCase();
      if (normalized === 'de' || normalized.startsWith('de-')) return 'de';
      if (normalized === 'en' || normalized.startsWith('en-')) return 'en';
    }
  }

  return 'en';
}

const OnTabReadyEffect: React.FC<{ onReady: () => void }> = ({ onReady }) => {
  useEffect(() => {
    onReady();
  }, [onReady]);
  return null;
};

export default function App() {
  const [lang, setLang] = useState<Language>(getInitialLanguage);
  const handleSelectLanguage = useCallback((nextLang: Language) => {
    setLang(nextLang);
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, nextLang);
    } catch {
      // Ignore localStorage errors
    }
  }, []);

  const theme = useAutoTheme(lang);

  // Tab & view navigation state
  const tabBarAnchorRef = useRef<HTMLDivElement | null>(null);
  const pendingTabAnchorScrollRef = useRef<boolean>(false);
  const [activeTab, setActiveTab] = useState<'benchmark' | 'labs'>('benchmark');
  const [benchmarkView, setBenchmarkView] = useState<
    'barchart' | 'timeline' | 'correlations' | 'compare'
  >('barchart');
  const [compareScope, setCompareScope] = useState<ModelScope>('current');

  const scrollToTabBarAnchor = useCallback(() => {
    const getAnchorTop = () => {
      const anchor = tabBarAnchorRef.current;
      return anchor
        ? Math.max(0, Math.round(anchor.getBoundingClientRect().top + window.scrollY))
        : 0;
    };

    const initialAnchorTop = getAnchorTop();
    if (window.scrollY > initialAnchorTop + 4) {
      pendingTabAnchorScrollRef.current = true;
      window.scrollTo({ top: initialAnchorTop, behavior: 'auto' });
      requestAnimationFrame(() => {
        const nextAnchorTop = getAnchorTop();
        if (window.scrollY > nextAnchorTop + 4 || pendingTabAnchorScrollRef.current) {
          window.scrollTo({ top: nextAnchorTop, behavior: 'auto' });
        }
      });
    } else {
      pendingTabAnchorScrollRef.current = false;
    }
  }, []);

  const flushPendingTabAnchorScroll = useCallback(() => {
    if (!pendingTabAnchorScrollRef.current) return;
    pendingTabAnchorScrollRef.current = false;
    const anchor = tabBarAnchorRef.current;
    if (!anchor) return;
    const anchorTop = Math.max(
      0,
      Math.round(anchor.getBoundingClientRect().top + window.scrollY)
    );
    requestAnimationFrame(() => {
      window.scrollTo({ top: anchorTop, behavior: 'auto' });
    });
  }, []);

  // Timeline view state
  const [timelineScoreMode, setTimelineScoreMode] = useState<ScoreMode>('old');
  const [timelineCategoryIndex, setTimelineCategoryIndex] = useState<number>(0);
  const [timelineScope, setTimelineScope] = useState<'all' | 'frontier'>('all');
  const [timelineRegressionIndex, setTimelineRegressionIndex] = useState<number>(
    DEFAULT_TIMELINE_REGRESSION_INDEX
  );
  const [timelinePolyDegree, setTimelinePolyDegree] = useState<number>(2);
  const [timelineLoessSpan, setTimelineLoessSpan] = useState<number>(50);
  const [timelineMultiLevel, setTimelineMultiLevel] = useState<boolean>(true);
  const [timelineSelectedLabLevels, setTimelineSelectedLabLevels] = useState<string[]>(
    DEFAULT_TIMELINE_LAB_LEVELS
  );

  // Correlations view state
  const [correlationsRegressionIndex, setCorrelationsRegressionIndex] = useState<number>(
    DEFAULT_CORRELATION_REGRESSION_INDEX
  );
  const [correlationsPolyDegree, setCorrelationsPolyDegree] = useState<number>(2);
  const [correlationsLoessSpan, setCorrelationsLoessSpan] = useState<number>(50);

  // Ecosystem / Lab matrix view state
  const [labActiveGroup, setLabActiveGroup] = useState<LabGroup>('top10');
  const [showLabAdvanced, setShowLabAdvanced] = useState<boolean>(false);
  const [labActiveAdvancedFiltersCount, setLabActiveAdvancedFiltersCount] = useState<number>(0);

  // Checker modal visibility
  const [isPricingModalOpen, setIsPricingModalOpen] = useState<boolean>(false);

  // Live Google Sheets sync, fallback snapshot & OAuth
  const onSignedOutRef = useRef<() => void>(() => {});
  const handleSignedOutCallback = useCallback(() => {
    onSignedOutRef.current();
  }, []);

  const syncAuth = useSheetSyncAndAuth(handleSignedOutCallback);

  // When custom benchmark weights are modified or applied, ensure Timeline also switches
  // from historical 'old' mode to 'new' so custom weights apply across every tab.
  const handleWeightsActivated = useCallback(() => {
    setTimelineScoreMode('new');
    setTimelineCategoryIndex(0);
  }, []);

  const filters = useBenchmarkFilters(syncAuth.loadedData, handleWeightsActivated);

  const monitors = useAllMonitors({
    loadedData: syncAuth.loadedData,
    authUser: syncAuth.authUser,
    oauthAccessToken: syncAuth.oauthAccessToken,
    isSheetsConnected: syncAuth.isSheetsConnected,
    isModalOpen: isPricingModalOpen,
  });
  onSignedOutRef.current = monitors.resetMonitorAuthState;

  const labCounts = useMemo(
    () => ({
      all: syncAuth.labs.length,
      top10: syncAuth.labs.filter((l) => l.group === 'top10').length,
      contender: syncAuth.labs.filter((l) => l.group === 'contender').length,
      tweakers: syncAuth.labs.filter((l) => l.group === 'tweakers').length,
      small: syncAuth.labs.filter((l) => l.group === 'small').length,
      harness: syncAuth.labs.filter((l) => l.group === 'harness').length,
    }),
    [syncAuth.labs]
  );

  const mergedPricingPlans = useMemo(
    () => mergePricingPlansWithDefaults(monitors.pricingReport?.labs),
    [monitors.pricingReport?.labs]
  );

  const availableModelCount = useMemo(
    () => syncAuth.loadedData.allModels.filter((m) => m.isAvailable).length,
    [syncAuth.loadedData.allModels]
  );

  const compareRankedModels = useMemo(
    () =>
      filters.scoreMode === 'old'
        ? syncAuth.loadedData.oldModels
        : filters.scoreMode === 'worstCase'
        ? syncAuth.loadedData.worstCaseModels
        : filters.weightedDataset.newModels,
    [
      filters.scoreMode,
      syncAuth.loadedData.oldModels,
      syncAuth.loadedData.worstCaseModels,
      filters.weightedDataset.newModels,
    ]
  );

  const {
    setSearchFilter,
    setSelectedFamilies,
    setPriceFilter,
    setShowWeighting,
    setShowAdvanced,
    setSelectedCategoryIndex,
    setCategoryInfoComp,
    setSelectedCompany,
    resetBenchmarkFilters,
  } = filters;

  const handleSelectLabFromMatrix = useCallback(
    (creatorName: string) => {
      setSearchFilter(creatorName);
      setSelectedFamilies([]);
      setPriceFilter('all');
      setActiveTab('benchmark');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [setSearchFilter, setSelectedFamilies, setPriceFilter]
  );

  const handleToggleWeighting = useCallback(() => {
    setShowWeighting((prev) => !prev);
  }, [setShowWeighting]);

  const handleCloseWeighting = useCallback(() => {
    setShowWeighting(false);
  }, [setShowWeighting]);

  const handleSelectBenchmarkView = useCallback(
    (view: 'barchart' | 'timeline' | 'correlations' | 'compare') => {
      setActiveTab('benchmark');
      setBenchmarkView(view);
      scrollToTabBarAnchor();
    },
    [scrollToTabBarAnchor]
  );

  const handleSelectLabsTab = useCallback(() => {
    setActiveTab('labs');
    scrollToTabBarAnchor();
  }, [scrollToTabBarAnchor]);

  const handleClearSearchFilter = useCallback(() => {
    setSearchFilter('');
  }, [setSearchFilter]);

  const handleToggleAdvancedFromTabBar = useCallback(() => {
    setShowAdvanced((prev) => {
      const willOpen = !prev;
      if (willOpen) scrollToTabBarAnchor();
      return willOpen;
    });
  }, [setShowAdvanced, scrollToTabBarAnchor]);

  const handleToggleAdvancedSimple = useCallback(() => {
    setShowAdvanced((prev) => !prev);
  }, [setShowAdvanced]);

  const handleLabActiveGroupChangeFromTabBar = useCallback(
    (group: LabGroup) => {
      setLabActiveGroup(group);
      scrollToTabBarAnchor();
    },
    [scrollToTabBarAnchor]
  );

  const handleToggleLabAdvancedFromTabBar = useCallback(() => {
    setShowLabAdvanced((prev) => {
      const willOpen = !prev;
      if (willOpen) scrollToTabBarAnchor();
      return willOpen;
    });
  }, [scrollToTabBarAnchor]);

  const handleToggleLabAdvancedSimple = useCallback(() => {
    setShowLabAdvanced((prev) => !prev);
  }, []);

  const handleTimelineCategoryIndexChange = useCallback(
    (idx: number) => {
      setTimelineCategoryIndex(idx);
      if (idx > 8) {
        setCategoryInfoComp(RETIRED_TIMELINE_BENCHMARKS[idx - 9]);
      } else if (idx > 0) {
        setCategoryInfoComp(BENCHMARK_COMPONENTS[idx - 1]);
      } else {
        setCategoryInfoComp(null);
      }
    },
    [setCategoryInfoComp]
  );

  const handleCompareSelectCompany = useCallback(
    (company: string) => {
      setSelectedCompany(company);
      setActiveTab('benchmark');
      setBenchmarkView('barchart');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [setSelectedCompany]
  );

  const handleSearchBarChange = useCallback(
    (val: string) => {
      setSearchFilter(val);
      if (val.trim().length > 0) {
        setSelectedFamilies([]);
      }
    },
    [setSearchFilter, setSelectedFamilies]
  );

  const handleSearchBarCategoryIndexChange = useCallback(
    (idx: number) => {
      setSelectedCategoryIndex(idx);
      if (idx > 0) {
        setCategoryInfoComp(BENCHMARK_COMPONENTS[idx - 1]);
      } else {
        setCategoryInfoComp(null);
      }
    },
    [setSelectedCategoryIndex, setCategoryInfoComp]
  );

  const refreshData = syncAuth.refreshData;
  const handleFooterSync = useCallback(() => {
    void refreshData(undefined, undefined, true);
  }, [refreshData]);

  const handleOpenCheckerModal = useCallback(() => {
    setIsPricingModalOpen(true);
  }, []);

  const handleCloseCheckerModal = useCallback(() => {
    setIsPricingModalOpen(false);
  }, []);

  const navigateToGlossaryTerm = useCallback((termId: string = 'term-api') => {
    setActiveTab('labs');
    const tryHighlight = (attemptsLeft: number) => {
      const el = document.getElementById(termId);
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add(
          'ring-4',
          'ring-blue-500',
          'ring-offset-2',
          'dark:ring-offset-slate-900',
          'transition-all'
        );
        setTimeout(() => {
          el.classList.remove(
            'ring-4',
            'ring-blue-500',
            'ring-offset-2',
            'dark:ring-offset-slate-900'
          );
        }, 3500);
      } else if (attemptsLeft > 0) {
        setTimeout(() => tryHighlight(attemptsLeft - 1), 100);
      } else {
        const sec = document.getElementById('glossary-section');
        if (sec) sec.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    };
    setTimeout(() => tryHighlight(6), 100);
  }, []);

  const scrollToParagraph = useCallback((targetId: string) => {
    const container = document.getElementById('csv-notes-section');
    if (container) {
      container.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }

    const doScrollToTarget = () => {
      const el =
        document.getElementById(targetId) ||
        document.getElementById('note-col-simplebench') ||
        document.getElementById('note-col-k') ||
        document.getElementById('final-scores-section');
      const box = document.getElementById('section1-scroll-box');
      if (el) {
        if (box) {
          const targetTop = el.offsetTop - box.offsetTop;
          box.scrollTo({ top: Math.max(0, targetTop - 12), behavior: 'smooth' });
        }
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
        el.classList.add(
          'ring-2',
          'ring-emerald-500',
          'bg-emerald-500/15',
          'rounded-lg',
          'transition-all'
        );
        setTimeout(() => {
          el.classList.remove('ring-2', 'ring-emerald-500', 'bg-emerald-500/15');
        }, 3000);
      }
    };

    setTimeout(doScrollToTarget, 200);
    setTimeout(doScrollToTarget, 500);
  }, []);

  const scrollToFinalScores = useCallback(() => {
    scrollToParagraph('final-scores-section');
  }, [scrollToParagraph]);

  const scrollToGlossary = useCallback(() => {
    setActiveTab('labs');
    setTimeout(() => {
      const el = document.getElementById('glossary-section');
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        el.classList.add(
          'ring-2',
          'ring-blue-500',
          'ring-offset-4',
          'dark:ring-offset-slate-950',
          'transition-all'
        );
        setTimeout(() => {
          el.classList.remove(
            'ring-2',
            'ring-blue-500',
            'ring-offset-4',
            'dark:ring-offset-slate-950'
          );
        }, 2500);
      }
    }, 80);
  }, []);

  const handleResetToDefaults = useCallback(
    (e?: React.MouseEvent) => {
      if (e && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
        e.preventDefault();
      }
      resetBenchmarkFilters();
      setTimelineScoreMode('old');
      setTimelineCategoryIndex(0);
      setActiveTab('benchmark');
      setBenchmarkView('barchart');
      setCompareScope('current');
      setTimelineScope('all');
      setTimelineRegressionIndex(DEFAULT_TIMELINE_REGRESSION_INDEX);
      setTimelinePolyDegree(2);
      setTimelineLoessSpan(50);
      setTimelineMultiLevel(true);
      setTimelineSelectedLabLevels(DEFAULT_TIMELINE_LAB_LEVELS);
      setCorrelationsRegressionIndex(DEFAULT_CORRELATION_REGRESSION_INDEX);
      setCorrelationsPolyDegree(2);
      setCorrelationsLoessSpan(50);
      setLabActiveGroup('top10');
      setShowLabAdvanced(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [resetBenchmarkFilters]
  );

  const resolvedCategoryNames =
    lang === 'de'
      ? syncAuth.loadedData.headerMeta?.categoryNamesDe ||
        syncAuth.loadedData.headerMeta?.categoryNames
      : syncAuth.loadedData.headerMeta?.categoryNames;
  const isPreTranslatedCategoryNames = Boolean(
    lang === 'de' && syncAuth.loadedData.headerMeta?.categoryNamesDe?.length === 8
  );
  const resolvedCompositeScoreNames =
    lang === 'de'
      ? syncAuth.loadedData.headerMeta?.compositeScoreNamesDe ||
        syncAuth.loadedData.headerMeta?.compositeScoreNames
      : syncAuth.loadedData.headerMeta?.compositeScoreNames;
  const isPreTranslatedCompositeScoreNames = Boolean(
    lang === 'de' && syncAuth.loadedData.headerMeta?.compositeScoreNamesDe?.length === 3
  );
  const resolvedRetiredCategoryNames =
    lang === 'de'
      ? syncAuth.loadedData.headerMeta?.retiredCategoryNamesDe ||
        syncAuth.loadedData.headerMeta?.retiredCategoryNames
      : syncAuth.loadedData.headerMeta?.retiredCategoryNames;
  const isPreTranslatedRetiredCategoryNames = Boolean(
    lang === 'de' && syncAuth.loadedData.headerMeta?.retiredCategoryNamesDe?.length === 4
  );

  return (
    <div className="min-h-screen bg-slate-100 dark:bg-slate-950 text-slate-800 dark:text-slate-100 flex flex-col font-sans antialiased [overflow-anchor:none]">
      {/* Global Top Bar (Title, Global Weighting Toggle, Glossary, Language, Theme/GPS) */}
      <AppHeader
        lang={lang}
        headerMeta={syncAuth.loadedData.headerMeta}
        onResetToDefaults={handleResetToDefaults}
        showWeighting={filters.showWeighting}
        onToggleWeighting={handleToggleWeighting}
        isCustomWeighted={filters.weightedDataset.isWeighted}
        onOpenGlossary={scrollToGlossary}
        onSelectLanguage={handleSelectLanguage}
        themePref={theme.themePref}
        effectiveTheme={theme.effectiveTheme}
        autoThemeInfo={theme.autoThemeInfo}
        geoCoords={theme.geoCoords}
        isLocating={theme.isLocating}
        locationStatus={theme.locationStatus}
        onSelectTheme={theme.handleSelectTheme}
        onRequestGeoLocation={theme.requestGeoLocation}
      />

      {/* Personalized Benchmark Weighting Panel (positioned globally above all tabs) */}
      {filters.showWeighting && (
        <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-950/90 px-3 sm:px-6 py-2.5">
          <div className="w-full max-w-[1720px] mx-auto">
            <WeightingPanel
              weights={filters.benchmarkWeights}
              onWeightChange={filters.handleBenchmarkWeightChange}
              onApplyWeights={filters.handleApplyBenchmarkWeights}
              onReset={filters.handleResetBenchmarkWeights}
              categoryNames={resolvedCategoryNames}
              isPreTranslatedCategoryNames={isPreTranslatedCategoryNames}
              lang={lang}
              onClose={handleCloseWeighting}
            />
          </div>
        </div>
      )}

      {/* Static scroll anchor placed immediately above the sticky TabControlBar */}
      <div id="tab-bar-anchor" ref={tabBarAnchorRef} className="h-0 w-full" aria-hidden="true" />

      {/* Primary Tab Switcher + Active View Toolbar Controls */}
      <TabControlBar
        lang={lang}
        activeTab={activeTab}
        benchmarkView={benchmarkView}
        onSelectBenchmarkView={handleSelectBenchmarkView}
        onSelectLabsTab={handleSelectLabsTab}
        headerMeta={syncAuth.loadedData.headerMeta}
        onHoverCategory={filters.setCategoryInfoComp}
        onScrollToParagraph={scrollToParagraph}
        onNavigateToGlossaryTerm={navigateToGlossaryTerm}
        searchFilter={filters.searchFilter}
        onClearSearchFilter={handleClearSearchFilter}
        scoreMode={filters.scoreMode}
        onScoreModeChange={filters.setScoreMode}
        selectedCategoryIndex={filters.selectedCategoryIndex}
        onSelectCategoryIndex={filters.setSelectedCategoryIndex}
        priceFilter={filters.priceFilter}
        onPriceFilterChange={filters.setPriceFilter}
        showAdvanced={filters.showAdvanced}
        onToggleAdvanced={handleToggleAdvancedFromTabBar}
        timelineScoreMode={timelineScoreMode}
        onTimelineScoreModeChange={setTimelineScoreMode}
        timelineCategoryIndex={timelineCategoryIndex}
        onTimelineCategoryIndexChange={setTimelineCategoryIndex}
        timelineRegressionIndex={timelineRegressionIndex}
        onTimelineRegressionIndexChange={setTimelineRegressionIndex}
        timelinePolyDegree={timelinePolyDegree}
        onTimelinePolyDegreeChange={setTimelinePolyDegree}
        timelineLoessSpan={timelineLoessSpan}
        onTimelineLoessSpanChange={setTimelineLoessSpan}
        correlationsRegressionIndex={correlationsRegressionIndex}
        onCorrelationsRegressionIndexChange={setCorrelationsRegressionIndex}
        correlationsPolyDegree={correlationsPolyDegree}
        onCorrelationsPolyDegreeChange={setCorrelationsPolyDegree}
        correlationsLoessSpan={correlationsLoessSpan}
        onCorrelationsLoessSpanChange={setCorrelationsLoessSpan}
        compareScope={compareScope}
        onCompareScopeChange={setCompareScope}
        availableModelCount={availableModelCount}
        totalModelCount={syncAuth.loadedData.allModels.length}
        oldScoreModelCount={syncAuth.loadedData.oldModels.length}
        labActiveGroup={labActiveGroup}
        onLabActiveGroupChange={handleLabActiveGroupChangeFromTabBar}
        labCounts={labCounts}
        showLabAdvanced={showLabAdvanced}
        onToggleLabAdvanced={handleToggleLabAdvancedFromTabBar}
        labActiveAdvancedFiltersCount={labActiveAdvancedFiltersCount}
      />

      {/* Main Content Area */}
      {activeTab === 'benchmark' ? (
        benchmarkView === 'timeline' ? (
          <main className="flex-1 w-full max-w-[1720px] mx-auto px-3 sm:px-6 py-4 flex flex-col space-y-4">
            <ChunkErrorBoundary
              key="timeline"
              lang={lang}
              onReset={() => setBenchmarkView('barchart')}
            >
              <Suspense
                fallback={
                  <div className="min-h-[80vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs font-mono text-slate-600 dark:text-slate-400">
                    {lang === 'de' ? 'Lade Verlaufsdiagramm…' : 'Loading timeline chart…'}
                  </div>
                }
              >
                <OnTabReadyEffect onReady={flushPendingTabAnchorScroll} />
                <TimelineScatterplot
                  models={filters.fullTimelineModels}
                  allModels={filters.fullTimelineModels}
                  scoreMode={timelineScoreMode}
                  onScoreModeChange={setTimelineScoreMode}
                  selectedCategoryIndex={timelineCategoryIndex}
                  onCategoryIndexChange={handleTimelineCategoryIndexChange}
                  categoryNames={resolvedCategoryNames}
                  isPreTranslatedCategoryNames={isPreTranslatedCategoryNames}
                  compositeScoreNames={resolvedCompositeScoreNames}
                  isPreTranslatedCompositeScoreNames={isPreTranslatedCompositeScoreNames}
                  retiredCategoryNames={resolvedRetiredCategoryNames}
                  isPreTranslatedRetiredCategoryNames={isPreTranslatedRetiredCategoryNames}
                  onScrollToParagraph={scrollToParagraph}
                  onScrollToFinalScores={scrollToFinalScores}
                  lang={lang}
                  timelineScope={timelineScope}
                  onTimelineScopeChange={setTimelineScope}
                  regressionIndex={timelineRegressionIndex}
                  onRegressionIndexChange={setTimelineRegressionIndex}
                  polyDegree={timelinePolyDegree}
                  onPolyDegreeChange={setTimelinePolyDegree}
                  loessSpan={timelineLoessSpan}
                  onLoessSpanChange={setTimelineLoessSpan}
                  multiLevelEnabled={timelineMultiLevel}
                  onMultiLevelEnabledChange={setTimelineMultiLevel}
                  selectedLabLevels={timelineSelectedLabLevels}
                  onSelectedLabLevelsChange={setTimelineSelectedLabLevels}
                  hideHeaderControls={true}
                  row33Meta={syncAuth.loadedData.headerMeta?.row33}
                />
              </Suspense>
            </ChunkErrorBoundary>

            <div className="w-full pt-1 pb-4">
              <CsvNotesSection appLang={lang} notesMeta={syncAuth.loadedData.notesMeta} />
            </div>
          </main>
        ) : benchmarkView === 'correlations' ? (
          <main className="flex-1 w-full max-w-[1720px] mx-auto px-3 sm:px-6 py-4 flex flex-col space-y-4">
            <ChunkErrorBoundary
              key="correlations"
              lang={lang}
              onReset={() => setBenchmarkView('barchart')}
            >
              <Suspense
                fallback={
                  <div className="min-h-[80vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs font-mono text-slate-600 dark:text-slate-400">
                    {lang === 'de' ? 'Lade Korrelationsdiagramm…' : 'Loading correlation chart…'}
                  </div>
                }
              >
                <OnTabReadyEffect onReady={flushPendingTabAnchorScroll} />
                <CorrelationsScatterplot
                  models={filters.fullTimelineModels}
                  allModels={filters.fullTimelineModels}
                  onScrollToParagraph={scrollToParagraph}
                  onScrollToFinalScores={scrollToFinalScores}
                  lang={lang}
                  categoryNames={resolvedCategoryNames}
                  isPreTranslatedCategoryNames={isPreTranslatedCategoryNames}
                  compositeScoreNames={resolvedCompositeScoreNames}
                  isPreTranslatedCompositeScoreNames={isPreTranslatedCompositeScoreNames}
                  retiredCategoryNames={resolvedRetiredCategoryNames}
                  isPreTranslatedRetiredCategoryNames={isPreTranslatedRetiredCategoryNames}
                  regressionIndex={correlationsRegressionIndex}
                  onRegressionIndexChange={setCorrelationsRegressionIndex}
                  polyDegree={correlationsPolyDegree}
                  onPolyDegreeChange={setCorrelationsPolyDegree}
                  loessSpan={correlationsLoessSpan}
                  onLoessSpanChange={setCorrelationsLoessSpan}
                  hideHeaderControls={true}
                />
              </Suspense>
            </ChunkErrorBoundary>

            <div className="w-full pt-1 pb-4">
              <CsvNotesSection appLang={lang} notesMeta={syncAuth.loadedData.notesMeta} />
            </div>
          </main>
        ) : benchmarkView === 'compare' ? (
          <main className="flex-1 w-full max-w-[1720px] mx-auto px-3 sm:px-6 py-4 flex flex-col space-y-4">
            <ChunkErrorBoundary
              key="compare"
              lang={lang}
              onReset={() => setBenchmarkView('barchart')}
            >
              <Suspense
                fallback={
                  <div className="min-h-[80vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs font-mono text-slate-600 dark:text-slate-400">
                    {lang === 'de' ? 'Lade Modellvergleich…' : 'Loading model comparison…'}
                  </div>
                }
              >
                <OnTabReadyEffect onReady={flushPendingTabAnchorScroll} />
                <CompareView
                  allModels={filters.weightedDataset.allModels}
                  rankedModels={compareRankedModels}
                  labs={syncAuth.labs}
                  scoreMode={filters.scoreMode}
                  scope={compareScope}
                  lang={lang}
                  categoryNames={resolvedCategoryNames}
                  isPreTranslatedCategoryNames={isPreTranslatedCategoryNames}
                  compositeScoreNames={resolvedCompositeScoreNames}
                  isPreTranslatedCompositeScoreNames={isPreTranslatedCompositeScoreNames}
                  retiredCategoryNames={resolvedRetiredCategoryNames}
                  isPreTranslatedRetiredCategoryNames={isPreTranslatedRetiredCategoryNames}
                  row33Meta={syncAuth.loadedData.headerMeta?.row33}
                  benchmarkWeights={filters.deferredBenchmarkWeights}
                  isCustomWeighted={filters.weightedDataset.isWeighted}
                  onScrollToParagraph={scrollToParagraph}
                  onSelectCompany={handleCompareSelectCompany}
                />
              </Suspense>
            </ChunkErrorBoundary>

            <div className="w-full pt-1 pb-4">
              <CsvNotesSection appLang={lang} notesMeta={syncAuth.loadedData.notesMeta} />
            </div>
          </main>
        ) : (
          <main className="flex-1 w-full max-w-[1720px] mx-auto px-3 sm:px-6 py-2.5 sm:py-3 flex flex-col space-y-2.5">
            <SearchBar
              value={filters.searchFilter}
              onChange={handleSearchBarChange}
              selectedFamilies={filters.selectedFamilies}
              onToggleFamily={filters.handleToggleFamily}
              onClearFamilies={filters.handleClearFamilies}
              topCount={filters.topCount}
              onTopCountChange={filters.setTopCount}
              maxAvailableModels={filters.maxAvailableModels}
              matchCount={filters.matchCount}
              totalCount={filters.currentModels.length}
              lang={lang}
              selectedCategoryIndex={filters.selectedCategoryIndex}
              onCategoryIndexChange={handleSearchBarCategoryIndexChange}
              onHoverCategory={filters.setCategoryInfoComp}
              scoreMode={filters.scoreMode}
              onScoreModeChange={filters.setScoreMode}
              onScrollToFinalScores={scrollToFinalScores}
              onScrollToParagraph={scrollToParagraph}
              modelScope={filters.effectiveModelScope}
              onModelScopeChange={filters.setModelScope}
              showAdvanced={filters.showAdvanced}
              categoryNames={syncAuth.loadedData.headerMeta?.categoryNames}
              explosionMode={filters.explosionMode}
              onExplosionModeChange={filters.handleExplosionModeChange}
              selectedCompany={filters.selectedCompany}
              onSelectCompany={filters.setSelectedCompany}
            />

            <div className="w-full">
              <ExplodedBarChart
                models={filters.displayedModels}
                activeBenchmarkId={null}
                activeCategoryIndex={filters.selectedCategoryIndex}
                hoveredCategoryComp={filters.categoryInfoComp}
                sortBy={filters.sortBy}
                scoreMode={filters.scoreMode}
                benchmarkWeights={filters.deferredBenchmarkWeights}
                isCustomWeighted={filters.weightedDataset.isWeighted}
                explosionMode={filters.explosionMode}
                onExplosionModeChange={filters.handleExplosionModeChange}
                searchFilter={filters.deferredSearchFilter}
                selectedFamilies={filters.selectedFamilies}
                selectedCompany={filters.selectedCompany}
                onSelectCompany={filters.handleSelectCompany}
                lang={lang}
                showAdvanced={filters.showAdvanced}
                onToggleAdvanced={handleToggleAdvancedSimple}
                priceFilter={filters.priceFilter}
                onPriceFilterChange={filters.setPriceFilter}
                pricingPlans={mergedPricingPlans}
                categoryNames={resolvedCategoryNames}
                isPreTranslatedCategoryNames={isPreTranslatedCategoryNames}
                row33Meta={syncAuth.loadedData.headerMeta?.row33}
                onScrollToParagraph={scrollToParagraph}
              />
            </div>

            <div className="w-full pt-0 pb-2">
              <CsvNotesSection appLang={lang} notesMeta={syncAuth.loadedData.notesMeta} />
            </div>
          </main>
        )
      ) : (
        <main className="flex-1 w-full">
          <ChunkErrorBoundary
            key="labs"
            lang={lang}
            onReset={() => {
              setActiveTab('benchmark');
              setBenchmarkView('barchart');
            }}
          >
            <Suspense
              fallback={
                <div className="max-w-[1720px] mx-auto px-3 sm:px-6 py-4">
                  <div className="min-h-[80vh] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-8 text-center text-xs font-mono text-slate-600 dark:text-slate-400">
                    {lang === 'de' ? 'Lade Ökosystem-Ansicht…' : 'Loading ecosystem matrix…'}
                  </div>
                </div>
              }
            >
              <OnTabReadyEffect onReady={flushPendingTabAnchorScroll} />
              <LabMatrixView
                labs={syncAuth.labs}
                models={filters.weightedDataset.newModels}
                allModels={filters.weightedDataset.allModels}
                pricingPlans={mergedPricingPlans}
                onSelectLabForBenchmark={handleSelectLabFromMatrix}
                lang={lang}
                activeGroup={labActiveGroup}
                onActiveGroupChange={setLabActiveGroup}
                showAdvanced={showLabAdvanced}
                onToggleAdvanced={handleToggleLabAdvancedSimple}
                hideHeaderControls={true}
                onActiveAdvancedFiltersCountChange={setLabActiveAdvancedFiltersCount}
              />
            </Suspense>
          </ChunkErrorBoundary>
        </main>
      )}

      {/* App Footer with Sync, Unified Checker, Cell O1 Attribution & Repo Links */}
      <AppFooter
        lang={lang}
        loadedData={syncAuth.loadedData}
        lastSyncedAt={syncAuth.lastSyncedAt}
        isSyncing={syncAuth.isSyncing}
        onSync={handleFooterSync}
        activeSpreadsheetId={syncAuth.activeSpreadsheetId}
        onOpenCheckerModal={handleOpenCheckerModal}
        totalAlerts={monitors.totalAlerts}
        isAnyMonitorChecking={monitors.isAnyMonitorChecking}
        allSyncedOk={monitors.allSyncedOk}
        pricingReport={monitors.pricingReport}
        isPricingDiffValidForSheet={monitors.isPricingDiffValidForSheet}
        aaReport={monitors.aaReport}
        isAaDiffValidForSheet={monitors.isAaDiffValidForSheet}
        gdpxReport={monitors.gdpxReport}
        isGdpxDiffValidForSheet={monitors.isGdpxDiffValidForSheet}
        valsReport={monitors.valsReport}
        isValsDiffValidForSheet={monitors.isValsDiffValidForSheet}
        simpleBenchReport={monitors.simpleBenchReport}
        isSimpleBenchDiffValidForSheet={monitors.isSimpleBenchDiffValidForSheet}
        integrityReport={monitors.integrityReport}
        isIntegrityDiffValidForSheet={monitors.isIntegrityDiffValidForSheet}
      />

      {/* Unified Plans, Pricing, AA (6), GDPx, Vals, SimpleBench & Integrity Monitor Modal */}
      {isPricingModalOpen && (
        <ChunkErrorBoundary lang={lang} onReset={handleCloseCheckerModal}>
          <Suspense fallback={null}>
            <PricingMonitorModal
              isOpen={isPricingModalOpen}
              onClose={handleCloseCheckerModal}
              lang={lang}
              report={monitors.pricingReport}
              isDiffValid={monitors.isPricingDiffValidForSheet}
              isChecking={monitors.isCheckingPricing}
              checkError={monitors.pricingCheckError}
              onRunCheck={() => monitors.handleRunPricingCheck('manual')}
              aaReport={monitors.aaReport}
              isAaDiffValid={monitors.isAaDiffValidForSheet}
              isCheckingAa={monitors.isCheckingAa}
              aaCheckError={monitors.aaCheckError}
              onRunAaCheck={() => monitors.handleRunAaCheck('manual')}
              onIgnoreAaModel={monitors.handleIgnoreAaModel}
              onRestoreAaModel={monitors.handleRestoreAaModel}
              onPersistAaMapping={monitors.handlePersistAaMapping}
              onRemoveAaMapping={monitors.handleRemoveAaMapping}
              gdpxReport={monitors.gdpxReport}
              isGdpxDiffValid={monitors.isGdpxDiffValidForSheet}
              isCheckingGdpx={monitors.isCheckingGdpx}
              gdpxCheckError={monitors.gdpxCheckError}
              onRunGdpxCheck={() => monitors.handleRunGdpxCheck('manual')}
              valsReport={monitors.valsReport}
              isValsDiffValid={monitors.isValsDiffValidForSheet}
              isCheckingVals={monitors.isCheckingVals}
              valsCheckError={monitors.valsCheckError}
              onRunValsCheck={() => monitors.handleRunValsCheck('manual')}
              simpleBenchReport={monitors.simpleBenchReport}
              isSimpleBenchDiffValid={monitors.isSimpleBenchDiffValidForSheet}
              isCheckingSimpleBench={monitors.isCheckingSimpleBench}
              simpleBenchCheckError={monitors.simpleBenchCheckError}
              onRunSimpleBenchCheck={() => monitors.handleRunSimpleBenchCheck('manual')}
              integrityReport={monitors.integrityReport}
              isIntegrityDiffValid={monitors.isIntegrityDiffValidForSheet}
              isCheckingIntegrity={monitors.isCheckingIntegrity}
              integrityCheckError={monitors.integrityCheckError}
              onRunIntegrityCheck={() => monitors.handleRunIntegrityCheck('manual')}
              onIgnoreGdpxModel={monitors.handleIgnoreGdpxModel}
              onRestoreGdpxModel={monitors.handleRestoreGdpxModel}
              onPersistGdpxMapping={monitors.handlePersistGdpxMapping}
              onRemoveGdpxMapping={monitors.handleRemoveGdpxMapping}
              onIgnoreValsModel={monitors.handleIgnoreValsModel}
              onRestoreValsModel={monitors.handleRestoreValsModel}
              onPersistValsMapping={monitors.handlePersistValsMapping}
              onRemoveValsMapping={monitors.handleRemoveValsMapping}
              onIgnoreSimpleBenchModel={monitors.handleIgnoreSimpleBenchModel}
              onRestoreSimpleBenchModel={monitors.handleRestoreSimpleBenchModel}
              onPersistSimpleBenchMapping={monitors.handlePersistSimpleBenchMapping}
              onRemoveSimpleBenchMapping={monitors.handleRemoveSimpleBenchMapping}
              onIgnoreIntegrityModel={monitors.handleIgnoreIntegrityModel}
              onRestoreIntegrityModel={monitors.handleRestoreIntegrityModel}
              onPersistIntegrityMapping={monitors.handlePersistIntegrityMapping}
              onRemoveIntegrityMapping={monitors.handleRemoveIntegrityMapping}
              onSaveManualMappings={monitors.handleSaveManualMappings}
              dailyAutoEnabled={monitors.dailyAutoCheckEnabled}
              onToggleDailyAuto={monitors.handleToggleDailyAutoCheck}
              loadedData={syncAuth.loadedData}
              labs={syncAuth.labs}
              accessToken={syncAuth.oauthAccessToken}
              authUser={syncAuth.authUser}
              isSigningIn={syncAuth.isSigningIn}
              onSignIn={syncAuth.handleGoogleSignIn}
              onSignOut={syncAuth.handleGoogleSignOut}
              activeSpreadsheetId={syncAuth.activeSpreadsheetId}
              onRefreshFromSheets={(sheetIdOverride) =>
                syncAuth.refreshData(syncAuth.oauthAccessToken, sheetIdOverride)
              }
              isSheetsConnected={syncAuth.isSheetsConnected}
              apiAvailable={monitors.apiAvailable}
              onRetryConnection={monitors.retryAllConnections}
            />
          </Suspense>
        </ChunkErrorBoundary>
      )}
    </div>
  );
}
