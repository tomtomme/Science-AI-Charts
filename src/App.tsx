/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, useState, useCallback, useMemo, useRef, useEffect } from 'react';
import { ScoreMode, ModelScope, ModelEra } from './types';
import { BENCHMARK_COMPONENTS, RETIRED_TIMELINE_BENCHMARKS } from './data/benchmarks';
import { mergePricingPlansWithDefaults } from './data/pricingPlansFallback';
import {
  CORRELATION_REGRESSION_OPTIONS,
  DEFAULT_TIMELINE_REGRESSION_INDEX,
  DEFAULT_CORRELATION_REGRESSION_INDEX,
  TIMELINE_REGRESSION_OPTIONS,
} from './data/regressionOptions';
import { DEFAULT_TIMELINE_LAB_LEVELS } from './data/labLevels';
import type { CorrelationDataSource } from './utils/correlationUtils';
import { matchesModelAttributeFilters } from './utils/modelAttributeFilters';
import { Language } from './utils/i18n';
import { ExplodedBarChart } from './components/ExplodedBarChart';
import { SearchBar } from './components/SearchBar';
import { CsvNotesSection } from './components/CsvNotesSection';
import { AppHeader } from './components/AppHeader';
import { TabControlBar } from './components/TabControlBar';
import { AppFooter } from './components/AppFooter';
import type { LabGroup } from './components/LabMatrixView';

import { lazyWithRecovery } from './utils/lazyWithRecovery';

const WeightingPanel = lazyWithRecovery(() =>
  import('./components/WeightingPanel').then((m) => ({ default: m.WeightingPanel }))
);
const LabMatrixView = lazyWithRecovery(() =>
  import('./components/LabMatrixView').then((m) => ({ default: m.LabMatrixView }))
);
const TimelineScatterplot = lazyWithRecovery(() =>
  import('./components/TimelineScatterplot').then((m) => ({ default: m.TimelineScatterplot }))
);
const CorrelationsScatterplot = lazyWithRecovery(() =>
  import('./components/CorrelationsScatterplot').then((m) => ({
    default: m.CorrelationsScatterplot,
  }))
);
const CompareView = lazyWithRecovery(() =>
  import('./components/CompareView').then((m) => ({ default: m.CompareView }))
);
const PricingMonitorModal = lazyWithRecovery(() =>
  import('./components/PricingMonitorModal').then((m) => ({ default: m.PricingMonitorModal }))
);
const ImputationMethodologyModal = lazyWithRecovery(() =>
  import('./components/ImputationMethodologyModal').then((m) => ({
    default: m.ImputationMethodologyModal,
  }))
);
import { useAutoTheme } from './hooks/useAutoTheme';
import { useSheetSyncAndAuth } from './hooks/useSheetSyncAndAuth';
import { useBenchmarkFilters } from './hooks/useBenchmarkFilters';
import { useAllMonitors } from './hooks/useAllMonitors';
import { isGitHubPagesHost } from './services/pricingMonitorService';
import { preloadGoogleAuth } from './services/googleAuthService';
import { AppErrorBoundary } from './components/AppErrorBoundary';
import { getPreferredScrollBehavior } from './utils/dateUtils';
import { runClientCacheMaintenance } from './utils/clientCacheMaintenance';
import {
  type BenchmarkViewId,
  buildCanonicalSearchParams,
  buildShareableViewUrl,
  readAppUrlState,
} from './utils/urlSync';

runClientCacheMaintenance();

export type { ThemePreference, GeoCoords, AutoThemeResult } from './hooks/useAutoTheme';
export { getSolarDayNight, computeAutoTheme } from './hooks/useAutoTheme';

const LANGUAGE_STORAGE_KEY = 'science_iq_language';
const ALL_MODEL_ERAS: ModelScope = ['past', 'present', 'future'];

const INITIAL_URL_PARAMS = readAppUrlState();

function getInitialLanguage(): Language {
  if (INITIAL_URL_PARAMS.lang) {
    return INITIAL_URL_PARAMS.lang;
  }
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
  const [activeTab, setActiveTab] = useState<'benchmark' | 'labs'>(INITIAL_URL_PARAMS.activeTab);
  const [benchmarkView, setBenchmarkView] = useState<BenchmarkViewId>(
    INITIAL_URL_PARAMS.benchmarkView
  );
  const [compareChartMode, setCompareChartMode] = useState<'bars' | 'radar'>(
    INITIAL_URL_PARAMS.compareChartMode ?? 'radar'
  );
  const [compareSelectedIds, setCompareSelectedIds] = useState<string[] | null>(
    INITIAL_URL_PARAMS.compareIds
  );
  const [shareCopied, setShareCopied] = useState<boolean>(false);
  const shareCopiedTimerRef = useRef<number | null>(null);
  // Tracks whether the user manually changed the Past/Present/Future era selection.
  // Until manually changed, Zeitreihe defaults to Past+Present+Future, Analysis to Past+Present, and Ranking/Compare to Present.
  const [hasUserCustomizedScope, setHasUserCustomizedScope] = useState<boolean>(
    Boolean(INITIAL_URL_PARAMS.era && INITIAL_URL_PARAMS.era.length > 0)
  );

  useEffect(() => {
    if (typeof document === 'undefined') return;
    document.documentElement.lang = lang;
    const baseTitle = lang === 'de' ? 'KI für die Wissenschaft' : 'AI For Science';
    const viewTitle =
      activeTab === 'labs'
        ? lang === 'de'
          ? 'Ökosystem'
          : 'Ecosystem'
        : benchmarkView === 'compare'
        ? lang === 'de'
          ? 'Vergleich'
          : 'Compare'
        : benchmarkView === 'timeline'
        ? lang === 'de'
          ? 'Zeitreihe'
          : 'Timeline'
        : benchmarkView === 'correlations'
        ? lang === 'de'
          ? 'Korrelationsanalyse'
          : 'Analysis'
        : lang === 'de'
        ? 'Rangliste'
        : 'Ranking';
    document.title = `${viewTitle} – ${baseTitle}`;
  }, [lang, activeTab, benchmarkView]);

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

  // BarChart overlay state
  const [showAverageLine, setShowAverageLine] = useState<boolean>(false);
  const handleToggleAverageLine = useCallback(() => {
    setShowAverageLine((prev) => !prev);
  }, []);

  // Timeline view state
  const [timelineScoreMode, setTimelineScoreMode] = useState<ScoreMode>('new');
  const [timelineCategoryIndex, setTimelineCategoryIndex] = useState<number>(
    INITIAL_URL_PARAMS.benchmarkView === 'timeline' && INITIAL_URL_PARAMS.categoryIndex !== null
      ? INITIAL_URL_PARAMS.categoryIndex
      : 0
  );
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
  const initialTimelineImp =
    INITIAL_URL_PARAMS.benchmarkView === 'timeline' && INITIAL_URL_PARAMS.imputationStep !== null
      ? INITIAL_URL_PARAMS.imputationStep
      : 9;
  const [timelineDataSource, setTimelineDataSource] = useState<CorrelationDataSource>(
    initialTimelineImp === 0 ? 'raw' : 'imputed'
  );
  const [timelineImputationStep, setTimelineImputationStep] = useState<number>(initialTimelineImp);
  const [showTimelineAdvanced, setShowTimelineAdvanced] = useState<boolean>(false);
  const handleTimelineImputationStepChange = useCallback((step: number) => {
    const clamped = Math.max(0, Math.min(9, Math.round(step)));
    setTimelineImputationStep(clamped);
    setTimelineDataSource(clamped === 0 ? 'raw' : 'imputed');
  }, []);

  // Correlations view state
  const [correlationsRegressionIndex, setCorrelationsRegressionIndex] = useState<number>(
    DEFAULT_CORRELATION_REGRESSION_INDEX
  );
  const [correlationsPolyDegree, setCorrelationsPolyDegree] = useState<number>(2);
  const [correlationsLoessSpan, setCorrelationsLoessSpan] = useState<number>(50);
  const initialCorrImp =
    INITIAL_URL_PARAMS.benchmarkView === 'correlations' &&
    INITIAL_URL_PARAMS.imputationStep !== null
      ? INITIAL_URL_PARAMS.imputationStep
      : 9;
  const [correlationsDataSource, setCorrelationsDataSource] = useState<CorrelationDataSource>(
    initialCorrImp === 0 ? 'raw' : 'imputed'
  );
  const [correlationsImputationStep, setCorrelationsImputationStep] =
    useState<number>(initialCorrImp);
  const [showCorrelationsAdvanced, setShowCorrelationsAdvanced] = useState<boolean>(false);
  const handleCorrelationsImputationStepChange = useCallback((step: number) => {
    const clamped = Math.max(0, Math.min(9, Math.round(step)));
    setCorrelationsImputationStep(clamped);
    setCorrelationsDataSource(clamped === 0 ? 'raw' : 'imputed');
  }, []);

  // Compare view imputation & advanced drawer state (0..9, default 9)
  const [compareImputationStep, setCompareImputationStep] = useState<number>(
    INITIAL_URL_PARAMS.benchmarkView === 'compare' && INITIAL_URL_PARAMS.imputationStep !== null
      ? INITIAL_URL_PARAMS.imputationStep
      : 9
  );
  const [showCompareAdvanced, setShowCompareAdvanced] = useState<boolean>(false);
  const handleCompareImputationStepChange = useCallback((step: number) => {
    setCompareImputationStep(Math.max(0, Math.min(9, Math.round(step))));
  }, []);

  // Ecosystem / Lab matrix view state
  const [labActiveGroup, setLabActiveGroup] = useState<LabGroup>('top10');
  const [showLabAdvanced, setShowLabAdvanced] = useState<boolean>(false);
  const [labActiveAdvancedFiltersCount, setLabActiveAdvancedFiltersCount] = useState<number>(0);
  const [hasVisitedLabsTab, setHasVisitedLabsTab] = useState<boolean>(false);
  const [labResetSignal, setLabResetSignal] = useState<number>(0);
  const [isImputationModalOpen, setIsImputationModalOpen] = useState<boolean>(false);
  const handleOpenImputationMethodology = useCallback(() => setIsImputationModalOpen(true), []);
  const handleCloseImputationMethodology = useCallback(() => setIsImputationModalOpen(false), []);

  useEffect(() => {
    if (activeTab === 'labs') {
      setHasVisitedLabsTab(true);
    }
  }, [activeTab]);

  // Checker modal visibility & pending post-login auto Score check
  const [isPricingModalOpen, setIsPricingModalOpen] = useState<boolean>(false);
  const [autoScoreCheckPending, setAutoScoreCheckPending] = useState<boolean>(false);

  // Live Google Sheets sync, fallback snapshot & OAuth
  const onSignedOutRef = useRef<() => void>(() => {});
  const handleSignedOutCallback = useCallback(() => {
    onSignedOutRef.current();
  }, []);

  const shouldLoadLabs =
    activeTab === 'labs' ||
    hasVisitedLabsTab ||
    benchmarkView === 'compare' ||
    isPricingModalOpen;
  const syncAuth = useSheetSyncAndAuth(handleSignedOutCallback, shouldLoadLabs);

  // When custom benchmark weights are modified or applied, ensure Timeline also switches
  // from historical 'old' mode to 'new' so custom weights apply across every tab.
  const handleWeightsActivated = useCallback(() => {
    setTimelineScoreMode('new');
    setTimelineCategoryIndex(0);
  }, []);

  const filters = useBenchmarkFilters(
    syncAuth.loadedData,
    handleWeightsActivated,
    INITIAL_URL_PARAMS
  );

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

  const activeTabDefaultScope: ModelScope = useMemo(() => {
    if (activeTab === 'benchmark' && benchmarkView === 'timeline') {
      return ['past', 'present', 'future'];
    }
    if (activeTab === 'benchmark' && benchmarkView === 'correlations') {
      return ['past', 'present'];
    }
    return ['present'];
  }, [activeTab, benchmarkView]);

  const activeScope: ModelScope = hasUserCustomizedScope
    ? filters.modelScope
    : activeTabDefaultScope;

  const urlSyncInput = useMemo(
    () => ({
      lang,
      activeTab,
      benchmarkView,
      hasUserCustomizedScope,
      activeScope,
      selectedCategoryIndex: filters.selectedCategoryIndex,
      timelineCategoryIndex,
      priceFilter: filters.priceFilter,
      reasoningFilter: filters.reasoningFilter,
      weightsFilter: filters.weightsFilter,
      sortBy: filters.sortBy,
      rankingImputationStep: filters.rankingImputationStep,
      timelineImputationStep,
      correlationsImputationStep,
      compareImputationStep,
      searchFilter: filters.searchFilter,
      selectedCompany: filters.selectedCompany,
      selectedFamilies: filters.selectedFamilies,
      compareSelectedIds,
      compareChartMode,
      benchmarkWeights: filters.benchmarkWeights,
    }),
    [
      lang,
      activeTab,
      benchmarkView,
      hasUserCustomizedScope,
      activeScope,
      filters.selectedCategoryIndex,
      timelineCategoryIndex,
      filters.priceFilter,
      filters.reasoningFilter,
      filters.weightsFilter,
      filters.sortBy,
      filters.rankingImputationStep,
      timelineImputationStep,
      correlationsImputationStep,
      compareImputationStep,
      filters.searchFilter,
      filters.selectedCompany,
      filters.selectedFamilies,
      compareSelectedIds,
      compareChartMode,
      filters.benchmarkWeights,
    ]
  );

  // Keep shareable URL query parameters in sync without polluting browser history stack
  useEffect(() => {
    if (typeof window === 'undefined' || !window.history?.replaceState) return;
    try {
      const nextParams = buildCanonicalSearchParams(urlSyncInput);
      const qs = nextParams.toString();
      const nextRelative = `${window.location.pathname}${qs ? `?${qs}` : ''}${window.location.hash}`;
      const currentRelative = `${window.location.pathname}${window.location.search}${window.location.hash}`;
      if (nextRelative !== currentRelative) {
        window.history.replaceState(null, '', nextRelative);
      }
    } catch {
      // Ignore History API errors in restricted sandboxed frames
    }
  }, [urlSyncInput]);

  useEffect(() => {
    return () => {
      if (shareCopiedTimerRef.current !== null) {
        window.clearTimeout(shareCopiedTimerRef.current);
      }
    };
  }, []);

  const handleCopyShareLink = useCallback(() => {
    const shareUrl = buildShareableViewUrl(urlSyncInput);
    if (!shareUrl) return;

    const markCopied = () => {
      setShareCopied(true);
      if (shareCopiedTimerRef.current !== null) {
        window.clearTimeout(shareCopiedTimerRef.current);
      }
      shareCopiedTimerRef.current = window.setTimeout(() => {
        shareCopiedTimerRef.current = null;
        setShareCopied(false);
      }, 2200);
    };

    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      navigator.clipboard
        .writeText(shareUrl)
        .then(markCopied)
        .catch(() => {
          try {
            const ta = document.createElement('textarea');
            ta.value = shareUrl;
            ta.style.position = 'fixed';
            ta.style.opacity = '0';
            document.body.appendChild(ta);
            ta.select();
            document.execCommand('copy');
            document.body.removeChild(ta);
            markCopied();
          } catch {
            // ignore clipboard fallback errors
          }
        });
    } else {
      try {
        const ta = document.createElement('textarea');
        ta.value = shareUrl;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        document.body.removeChild(ta);
        markCopied();
      } catch {
        // ignore clipboard errors
      }
    }
  }, [urlSyncInput]);

  const handleToggleCompareModel = useCallback((modelId: string) => {
    setCompareSelectedIds((prev) => {
      const current = prev ? [...prev] : [];
      if (current.includes(modelId)) {
        const next = current.filter((id) => id !== modelId);
        return next.length > 0 ? next : null;
      }
      return [modelId, ...current].slice(0, 4);
    });
  }, []);

  const handleOpenCompareFromRanking = useCallback(() => {
    setActiveTab('benchmark');
    setBenchmarkView('compare');
    scrollToTabBarAnchor();
  }, [scrollToTabBarAnchor]);

  const isSearchOverridingHeaderScope =
    activeTab === 'benchmark' &&
    benchmarkView === 'barchart' &&
    filters.searchFilter.trim().length > 0;

  const scoredFutureModels = useMemo(
    () =>
      filters.weightedDataset.allModels.filter(
        (m) =>
          Boolean(m.isFuture) &&
          Boolean(m.releaseDate) &&
          ((m.scoreNew ?? m.score ?? 0) > 0)
      ),
    [filters.weightedDataset.allModels]
  );

  const isFutureOnlyScope =
    activeScope.length === 1 && activeScope[0] === 'future';

  const isFutureOnlyWithoutScores = isFutureOnlyScope && scoredFutureModels.length === 0;

  const compareEffectiveScope: ModelScope = useMemo(() => {
    if (isFutureOnlyWithoutScores) {
      return ['present'];
    }
    return activeScope;
  }, [activeScope, isFutureOnlyWithoutScores]);

  const globalScopedReleasedModels = useMemo(() => {
    const wantPast = compareEffectiveScope.includes('past');
    const wantPresent = compareEffectiveScope.includes('present');
    const wantFuture = compareEffectiveScope.includes('future');
    const released =
      wantPast && wantPresent
        ? filters.fullTimelineModels
        : !wantPast && !wantPresent
        ? []
        : filters.fullTimelineModels.filter((m) =>
            m.era === 'present' ? wantPresent : wantPast
          );
    if (!wantFuture) return released;
    return [...released, ...scoredFutureModels];
  }, [filters.fullTimelineModels, scoredFutureModels, compareEffectiveScope]);

  const filteredScopedReleasedModels = useMemo(() => {
    if (filters.reasoningFilter === 'all' && filters.weightsFilter === 'all') {
      return globalScopedReleasedModels;
    }
    return globalScopedReleasedModels.filter((m) =>
      matchesModelAttributeFilters(m, filters.reasoningFilter, filters.weightsFilter)
    );
  }, [globalScopedReleasedModels, filters.reasoningFilter, filters.weightsFilter]);

  const compareRankedModels = useMemo(
    () => filters.weightedDataset.newModels,
    [filters.weightedDataset.newModels]
  );

  const {
    setSearchFilter,
    setSelectedFamilies,
    setPriceFilter,
    setModelScope,
    setShowWeighting,
    setShowAdvanced,
    setSelectedCompany,
    resetBenchmarkFilters,
  } = filters;

  const handleToggleGlobalModelEra = useCallback(
    (era: ModelEra) => {
      const ERA_ORDER: ModelEra[] = ['past', 'present', 'future'];
      const base = hasUserCustomizedScope ? filters.modelScope : activeTabDefaultScope;
      const next: ModelScope = base.includes(era)
        ? base.length <= 1
          ? base
          : base.filter((e) => e !== era)
        : ERA_ORDER.filter((e) => e === era || base.includes(e));
      setModelScope(next);
      setHasUserCustomizedScope(true);
    },
    [hasUserCustomizedScope, filters.modelScope, activeTabDefaultScope, setModelScope]
  );

  const handleResetModelScope = useCallback(() => {
    setHasUserCustomizedScope(false);
    setModelScope(['present']);
  }, [setModelScope]);

  const handleTimelineScoreModeChange = useCallback((mode: ScoreMode) => {
    setTimelineScoreMode(mode);
  }, []);

  const handleSelectLabFromMatrix = useCallback(
    (creatorName: string) => {
      setSearchFilter(creatorName);
      setSelectedFamilies([]);
      setSelectedCompany(null);
      setPriceFilter('all');
      setActiveTab('benchmark');
      setBenchmarkView('barchart');
      window.scrollTo({ top: 0, behavior: getPreferredScrollBehavior() });
    },
    [setSearchFilter, setSelectedFamilies, setSelectedCompany, setPriceFilter]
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

  const handleToggleTimelineAdvancedFromTabBar = useCallback(() => {
    setShowTimelineAdvanced((prev) => {
      const willOpen = !prev;
      if (willOpen) scrollToTabBarAnchor();
      return willOpen;
    });
  }, [scrollToTabBarAnchor]);

  const handleToggleCorrelationsAdvancedFromTabBar = useCallback(() => {
    setShowCorrelationsAdvanced((prev) => {
      const willOpen = !prev;
      if (willOpen) scrollToTabBarAnchor();
      return willOpen;
    });
  }, [scrollToTabBarAnchor]);

  const handleToggleCompareAdvancedFromTabBar = useCallback(() => {
    setShowCompareAdvanced((prev) => {
      const willOpen = !prev;
      if (willOpen) scrollToTabBarAnchor();
      return willOpen;
    });
  }, [scrollToTabBarAnchor]);

  const isSameScope = (a: ModelScope, b: ModelScope) =>
    a.length === b.length && a.every((era) => b.includes(era));

  const isRankingScopeCustomized =
    hasUserCustomizedScope && !isSameScope(activeScope, ['present']);
  const isCompareScopeCustomized =
    hasUserCustomizedScope && !isSameScope(activeScope, ['present']);
  const isTimelineScopeCustomized =
    hasUserCustomizedScope && !isSameScope(activeScope, ['past', 'present', 'future']);
  const isCorrelationsScopeCustomized =
    hasUserCustomizedScope && !isSameScope(activeScope, ['past', 'present']);

  const rankingActiveAdvancedFiltersCount = useMemo(
    () =>
      filters.activeAdvancedFiltersCount +
      (isRankingScopeCustomized ? 1 : 0) +
      (filters.rankingImputationStep !== 9 ? 1 : 0),
    [filters.activeAdvancedFiltersCount, isRankingScopeCustomized, filters.rankingImputationStep]
  );

  const compareActiveAdvancedFiltersCount = useMemo(() => {
    let count = 0;
    if (isCompareScopeCustomized) count += 1;
    if (filters.reasoningFilter !== 'all') count += 1;
    if (filters.weightsFilter !== 'all') count += 1;
    if (compareImputationStep !== 9) count += 1;
    return count;
  }, [
    isCompareScopeCustomized,
    filters.reasoningFilter,
    filters.weightsFilter,
    compareImputationStep,
  ]);

  const timelineActiveAdvancedFiltersCount = useMemo(() => {
    let count = 0;
    if (isTimelineScopeCustomized) count += 1;
    if (filters.reasoningFilter !== 'all') count += 1;
    if (filters.weightsFilter !== 'all') count += 1;
    if (timelineImputationStep !== 9) count += 1;
    const activeReg = TIMELINE_REGRESSION_OPTIONS[timelineRegressionIndex];
    const isCustomReg =
      timelineRegressionIndex !== DEFAULT_TIMELINE_REGRESSION_INDEX ||
      (activeReg?.id === 'polynomial' && timelinePolyDegree !== 2) ||
      (activeReg?.id === 'loess' && timelineLoessSpan !== 50);
    if (isCustomReg) count += 1;
    return count;
  }, [
    isTimelineScopeCustomized,
    filters.reasoningFilter,
    filters.weightsFilter,
    timelineImputationStep,
    timelineRegressionIndex,
    timelinePolyDegree,
    timelineLoessSpan,
  ]);

  const correlationsActiveAdvancedFiltersCount = useMemo(() => {
    let count = 0;
    if (isCorrelationsScopeCustomized) count += 1;
    if (filters.reasoningFilter !== 'all') count += 1;
    if (filters.weightsFilter !== 'all') count += 1;
    if (correlationsImputationStep !== 9) count += 1;
    const activeReg = CORRELATION_REGRESSION_OPTIONS[correlationsRegressionIndex];
    const isCustomReg =
      correlationsRegressionIndex !== DEFAULT_CORRELATION_REGRESSION_INDEX ||
      (activeReg?.id === 'polynomial' && correlationsPolyDegree !== 2) ||
      (activeReg?.id === 'loess' && correlationsLoessSpan !== 50);
    if (isCustomReg) count += 1;
    return count;
  }, [
    isCorrelationsScopeCustomized,
    filters.reasoningFilter,
    filters.weightsFilter,
    correlationsImputationStep,
    correlationsRegressionIndex,
    correlationsPolyDegree,
    correlationsLoessSpan,
  ]);

  const handleCompareSelectCompany = useCallback(
    (company: string) => {
      setSearchFilter('');
      setSelectedFamilies([]);
      setSelectedCompany(company);
      setPriceFilter('all');
      setActiveTab('benchmark');
      setBenchmarkView('barchart');
      window.scrollTo({ top: 0, behavior: getPreferredScrollBehavior() });
    },
    [setSearchFilter, setSelectedFamilies, setSelectedCompany, setPriceFilter]
  );

  const handleSearchBarChange = useCallback(
    (val: string) => {
      setSearchFilter(val);
      if (val.trim().length > 0) {
        setSelectedFamilies([]);
        setSelectedCompany(null);
      }
    },
    [setSearchFilter, setSelectedFamilies, setSelectedCompany]
  );

  const refreshData = syncAuth.refreshData;
  const handleFooterSync = useCallback(() => {
    void refreshData(undefined, undefined, true);
  }, [refreshData]);

  const handlePrepareCheckerModal = useCallback(() => {
    if (isGitHubPagesHost() || !monitors.apiAvailable || syncAuth.oauthAccessToken) return;
    void preloadGoogleAuth().catch(() => {
      // Non-fatal: clicking "Kosten" will still attempt sign-in and surface any error in the modal
    });
  }, [monitors.apiAvailable, syncAuth.oauthAccessToken]);

  const handleOpenCheckerModal = useCallback(() => {
    setIsPricingModalOpen(true);
    if (isGitHubPagesHost() || !monitors.apiAvailable) {
      return;
    }
    if (!syncAuth.oauthAccessToken) {
      if (!syncAuth.isSigningIn) {
        setAutoScoreCheckPending(true);
        void syncAuth.handleGoogleSignIn().then((ok) => {
          if (!ok) {
            setAutoScoreCheckPending(false);
          }
        });
      }
      return;
    }
    const needsScoreCheck =
      !monitors.isAaDiffValidForSheet ||
      !monitors.isIntegrityDiffValidForSheet ||
      !monitors.isGdpxDiffValidForSheet ||
      !monitors.isValsDiffValidForSheet ||
      !monitors.isSimpleBenchDiffValidForSheet;
    if (needsScoreCheck) {
      setAutoScoreCheckPending(true);
    }
  }, [
    monitors.apiAvailable,
    monitors.isAaDiffValidForSheet,
    monitors.isIntegrityDiffValidForSheet,
    monitors.isGdpxDiffValidForSheet,
    monitors.isValsDiffValidForSheet,
    monitors.isSimpleBenchDiffValidForSheet,
    syncAuth.oauthAccessToken,
    syncAuth.isSigningIn,
    syncAuth.handleGoogleSignIn,
  ]);

  const handleCloseCheckerModal = useCallback(() => {
    setIsPricingModalOpen(false);
    setAutoScoreCheckPending(false);
  }, []);

  useEffect(() => {
    if (
      !isPricingModalOpen ||
      !autoScoreCheckPending ||
      isGitHubPagesHost() ||
      !monitors.apiAvailable ||
      !syncAuth.authUser ||
      !syncAuth.oauthAccessToken ||
      !syncAuth.isSheetsConnected ||
      syncAuth.isSyncing
    ) {
      return;
    }

    setAutoScoreCheckPending(false);
    const pendingChecks: Promise<unknown>[] = [];
    if (!monitors.isCheckingAa) pendingChecks.push(monitors.handleRunAaCheck('manual'));
    if (!monitors.isCheckingIntegrity)
      pendingChecks.push(monitors.handleRunIntegrityCheck('manual'));
    if (!monitors.isCheckingGdpx) pendingChecks.push(monitors.handleRunGdpxCheck('manual'));
    if (!monitors.isCheckingVals) pendingChecks.push(monitors.handleRunValsCheck('manual'));
    if (!monitors.isCheckingSimpleBench)
      pendingChecks.push(monitors.handleRunSimpleBenchCheck('manual'));
    if (pendingChecks.length > 0) {
      void Promise.allSettled(pendingChecks);
    }
  }, [
    isPricingModalOpen,
    autoScoreCheckPending,
    monitors.apiAvailable,
    monitors.isCheckingAa,
    monitors.isCheckingIntegrity,
    monitors.isCheckingGdpx,
    monitors.isCheckingVals,
    monitors.isCheckingSimpleBench,
    monitors.handleRunAaCheck,
    monitors.handleRunIntegrityCheck,
    monitors.handleRunGdpxCheck,
    monitors.handleRunValsCheck,
    monitors.handleRunSimpleBenchCheck,
    syncAuth.authUser,
    syncAuth.oauthAccessToken,
    syncAuth.isSheetsConnected,
    syncAuth.isSyncing,
  ]);

  const navigateToGlossaryTerm = useCallback((termId: string = 'term-api') => {
    setHasVisitedLabsTab(true);
    setActiveTab('labs');
    const behavior = getPreferredScrollBehavior();
    const tryHighlight = (attemptsLeft: number) => {
      const el = document.getElementById(termId);
      if (el) {
        el.scrollIntoView({ behavior, block: 'center' });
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
        if (sec) sec.scrollIntoView({ behavior, block: 'start' });
      }
    };
    setTimeout(() => tryHighlight(25), 100);
  }, []);

  const scrollToParagraph = useCallback((targetId: string) => {
    const behavior = getPreferredScrollBehavior();
    const container = document.getElementById('csv-notes-section');
    if (container) {
      container.scrollIntoView({ behavior, block: 'start' });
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
          box.scrollTo({ top: Math.max(0, targetTop - 12), behavior });
        }
        el.scrollIntoView({ behavior, block: 'center' });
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
    setHasVisitedLabsTab(true);
    const behavior = getPreferredScrollBehavior();
    const tryScroll = (attemptsLeft: number) => {
      const el = document.getElementById('glossary-section');
      if (el) {
        el.scrollIntoView({ behavior, block: 'start' });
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
      } else if (attemptsLeft > 0) {
        setTimeout(() => tryScroll(attemptsLeft - 1), 100);
      }
    };
    setTimeout(() => tryScroll(20), 80);
  }, []);

  const handleResetToDefaults = useCallback(
    (e?: React.MouseEvent) => {
      if (e && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey && e.button === 0) {
        e.preventDefault();
      }
      resetBenchmarkFilters();
      setHasUserCustomizedScope(false);
      setShowAverageLine(false);
      setTimelineScoreMode('new');
      setTimelineCategoryIndex(0);
      setActiveTab('benchmark');
      setBenchmarkView('barchart');
      setTimelineScope('all');
      setTimelineRegressionIndex(DEFAULT_TIMELINE_REGRESSION_INDEX);
      setTimelinePolyDegree(2);
      setTimelineLoessSpan(50);
      setTimelineMultiLevel(true);
      setTimelineSelectedLabLevels(DEFAULT_TIMELINE_LAB_LEVELS);
      setTimelineDataSource('imputed');
      setTimelineImputationStep(9);
      setShowTimelineAdvanced(false);
      setCorrelationsRegressionIndex(DEFAULT_CORRELATION_REGRESSION_INDEX);
      setCorrelationsPolyDegree(2);
      setCorrelationsLoessSpan(50);
      setCorrelationsDataSource('imputed');
      setCorrelationsImputationStep(9);
      setShowCorrelationsAdvanced(false);
      setCompareImputationStep(9);
      setShowCompareAdvanced(false);
      setCompareSelectedIds(null);
      setCompareChartMode('radar');
      setLabActiveGroup('top10');
      setShowLabAdvanced(false);
      setLabActiveAdvancedFiltersCount(0);
      setLabResetSignal((n) => n + 1);
      window.scrollTo({ top: 0, behavior: getPreferredScrollBehavior() });
    },
    [resetBenchmarkFilters]
  );

  const resolvedCategoryNames =
    lang === 'de'
      ? syncAuth.loadedData.headerMeta?.categoryNamesDe ||
        syncAuth.loadedData.headerMeta?.categoryNames
      : syncAuth.loadedData.headerMeta?.categoryNames;
  const isPreTranslatedCategoryNames = Boolean(
    lang === 'de' && syncAuth.loadedData.headerMeta?.categoryNamesDe?.length === 9
  );
  const resolvedCompositeScoreNames =
    lang === 'de'
      ? syncAuth.loadedData.headerMeta?.compositeScoreNamesDe ||
        syncAuth.loadedData.headerMeta?.compositeScoreNames
      : syncAuth.loadedData.headerMeta?.compositeScoreNames;
  const isPreTranslatedCompositeScoreNames = Boolean(
    lang === 'de' && (syncAuth.loadedData.headerMeta?.compositeScoreNamesDe?.length ?? 0) >= 1
  );
  const resolvedRetiredCategoryNames =
    lang === 'de'
      ? syncAuth.loadedData.headerMeta?.retiredCategoryNamesDe ||
        syncAuth.loadedData.headerMeta?.retiredCategoryNames
      : syncAuth.loadedData.headerMeta?.retiredCategoryNames;
  const isPreTranslatedRetiredCategoryNames = Boolean(
    lang === 'de' &&
      syncAuth.loadedData.headerMeta?.retiredCategoryNamesDe?.length &&
      syncAuth.loadedData.headerMeta.retiredCategoryNamesDe.length >=
        (syncAuth.loadedData.headerMeta.retiredCategoryNames?.length ?? 1)
  );

  const barAverageMetrics = useMemo(() => {
    const releasedModels = filters.displayedModels.filter((m) => !m.isFuture);
    const retiredStart = BENCHMARK_COMPONENTS.length + 1;
    const activeComp =
      filters.selectedCategoryIndex >= 1 &&
      filters.selectedCategoryIndex <= BENCHMARK_COMPONENTS.length
        ? BENCHMARK_COMPONENTS[filters.selectedCategoryIndex - 1]
        : filters.selectedCategoryIndex >= retiredStart &&
          filters.selectedCategoryIndex < retiredStart + RETIRED_TIMELINE_BENCHMARKS.length
        ? RETIRED_TIMELINE_BENCHMARKS[filters.selectedCategoryIndex - retiredStart]
        : null;
    const models =
      releasedModels.length > 0
        ? releasedModels
        : filters.displayedModels.filter((m) =>
            activeComp
              ? typeof m.rawScores[activeComp.key] === 'number' && (m.rawScores[activeComp.key] as number) !== 0
              : (m.scoreNew ?? m.scoreNewReported ?? m.score) > 0
          );
    const isAllWeightsZero =
      filters.weightedDataset.isWeighted &&
      Object.values(filters.deferredBenchmarkWeights).every((v) => v <= 0);
    if (models.length === 0 || (isAllWeightsZero && !activeComp)) return null;
    const values = models.map((model) => {
      if (activeComp) {
        return activeComp.transform(model.rawScores[activeComp.key] ?? 0);
      }
      return model.scoreNew ?? model.scoreNewReported ?? model.score;
    });
    const sum = values.reduce((acc, v) => acc + v, 0);
    const avg = sum / values.length;
    const aboveCount = values.filter((v) => v >= avg).length;
    return {
      avg,
      aboveCount,
      belowCount: values.length - aboveCount,
      totalCount: values.length,
      isCategory: Boolean(activeComp),
    };
  }, [
    filters.displayedModels,
    filters.selectedCategoryIndex,
    filters.weightedDataset.isWeighted,
    filters.deferredBenchmarkWeights,
  ]);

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
        onCopyShareLink={handleCopyShareLink}
        shareCopied={shareCopied}
        onOpenCheckerModal={handleOpenCheckerModal}
        onPrepareCheckerModal={handlePrepareCheckerModal}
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
        freeApiReport={monitors.freeApiReport}
        isFreeApiDiffValidForSheet={monitors.isFreeApiDiffValidForSheet}
      />

      {/* Personalized Benchmark Weighting Panel (positioned globally above all tabs) */}
      {filters.showWeighting && (
        <div className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/95 dark:bg-slate-950/90 px-3 sm:px-6 py-2.5">
          <div className="w-full max-w-[1720px] mx-auto">
            <Suspense fallback={null}>
              <WeightingPanel
                weights={filters.benchmarkWeights}
                onWeightChange={filters.handleBenchmarkWeightChange}
                onApplyWeights={filters.handleApplyBenchmarkWeights}
                categoryNames={resolvedCategoryNames}
                isPreTranslatedCategoryNames={isPreTranslatedCategoryNames}
                lang={lang}
                onClose={handleCloseWeighting}
                onScrollToParagraph={scrollToParagraph}
              />
            </Suspense>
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
        activeAdvancedFiltersCount={rankingActiveAdvancedFiltersCount}
        timelineScoreMode={timelineScoreMode}
        onTimelineScoreModeChange={handleTimelineScoreModeChange}
        timelineCategoryIndex={timelineCategoryIndex}
        onTimelineCategoryIndexChange={setTimelineCategoryIndex}
        showTimelineAdvanced={showTimelineAdvanced}
        onToggleTimelineAdvanced={handleToggleTimelineAdvancedFromTabBar}
        timelineActiveAdvancedFiltersCount={timelineActiveAdvancedFiltersCount}
        showCorrelationsAdvanced={showCorrelationsAdvanced}
        onToggleCorrelationsAdvanced={handleToggleCorrelationsAdvancedFromTabBar}
        correlationsActiveAdvancedFiltersCount={correlationsActiveAdvancedFiltersCount}
        compareChartMode={compareChartMode}
        onCompareChartModeChange={setCompareChartMode}
        showCompareAdvanced={showCompareAdvanced}
        onToggleCompareAdvanced={handleToggleCompareAdvancedFromTabBar}
        compareActiveAdvancedFiltersCount={compareActiveAdvancedFiltersCount}
        labActiveGroup={labActiveGroup}
        onLabActiveGroupChange={handleLabActiveGroupChangeFromTabBar}
        labCounts={labCounts}
        showLabAdvanced={showLabAdvanced}
        onToggleLabAdvanced={handleToggleLabAdvancedFromTabBar}
        labActiveAdvancedFiltersCount={labActiveAdvancedFiltersCount}
        compareQueuedCount={compareSelectedIds?.length ?? 0}
      />

      {/* Single Main Content Landmark */}
      <main className="flex-1 w-full">
        {activeTab === 'benchmark' ? (
          benchmarkView === 'timeline' ? (
            <div className="w-full max-w-[1720px] mx-auto px-3 sm:px-6 py-3 sm:py-3.5 flex flex-col space-y-3">
              <AppErrorBoundary
                key="timeline"
                lang={lang}
                variant="inline"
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
                  {(isFutureOnlyWithoutScores || !compareEffectiveScope.includes('past')) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg border text-xs font-mono bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/70 text-slate-700 dark:text-slate-200">
                      <span>
                        {isFutureOnlyWithoutScores
                          ? lang === 'de'
                            ? 'Zukunfts-Modelle besitzen noch keine geschätzten Erscheinungsdaten/Punktzahlen – Zeitreihe zeigt ersatzweise Gegenwart (Top 30).'
                            : 'Future rumored models have no estimated release dates/scores yet — Timeline shows Present (Top 30) as fallback.'
                          : lang === 'de'
                          ? `Ohne Vergangenheit aktiv (${filteredScopedReleasedModels.length} Modelle) – für die gesamte Zeitreihe unter „Erweitert“ zuschalten.`
                          : `Past hidden (${filteredScopedReleasedModels.length} models) — enable "Past" under Advanced for the full timeline.`}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleToggleGlobalModelEra('past')}
                        className="px-2 py-0.5 rounded bg-slate-700 dark:bg-slate-200 text-white dark:text-slate-900 font-bold hover:opacity-90 cursor-pointer shrink-0"
                      >
                        {lang === 'de' ? '+ Vergangenheit einblenden' : '+ Include Past'}
                      </button>
                    </div>
                  )}
                  <TimelineScatterplot
                    models={filteredScopedReleasedModels}
                    allModels={filteredScopedReleasedModels}
                    scoreMode={timelineScoreMode}
                    onScoreModeChange={handleTimelineScoreModeChange}
                    selectedCategoryIndex={timelineCategoryIndex}
                    onCategoryIndexChange={setTimelineCategoryIndex}
                    isAllWeightsZero={
                      filters.weightedDataset.isWeighted &&
                      Object.values(filters.deferredBenchmarkWeights).every((v) => v <= 0)
                    }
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
                    dataSource={timelineDataSource}
                    onDataSourceChange={setTimelineDataSource}
                    imputationStep={timelineImputationStep}
                    onImputationStepChange={handleTimelineImputationStepChange}
                    onOpenImputationMethodology={handleOpenImputationMethodology}
                    hideHeaderControls={true}
                    showAdvanced={showTimelineAdvanced}
                    row33Meta={syncAuth.loadedData.headerMeta?.row33}
                    modelScope={activeScope}
                    onToggleModelEra={handleToggleGlobalModelEra}
                    eraCounts={filters.eraCounts}
                    isScopeCustomized={isTimelineScopeCustomized}
                    onResetScope={handleResetModelScope}
                    reasoningFilter={filters.reasoningFilter}
                    onReasoningFilterChange={filters.setReasoningFilter}
                    weightsFilter={filters.weightsFilter}
                    onWeightsFilterChange={filters.setWeightsFilter}
                    onNavigateToGlossaryTerm={navigateToGlossaryTerm}
                  />
                </Suspense>
              </AppErrorBoundary>

              <div className="w-full pb-2">
                <CsvNotesSection
                  appLang={lang}
                  notesMeta={syncAuth.loadedData.notesMeta}
                  onOpenImputationMethodology={handleOpenImputationMethodology}
                />
              </div>
            </div>
          ) : benchmarkView === 'correlations' ? (
            <div className="w-full max-w-[1720px] mx-auto px-3 sm:px-6 py-3 sm:py-3.5 flex flex-col space-y-3">
              <AppErrorBoundary
                key="correlations"
                lang={lang}
                variant="inline"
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
                  {(isFutureOnlyWithoutScores || !compareEffectiveScope.includes('past')) && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg border text-xs font-mono bg-blue-50/70 dark:bg-blue-950/30 border-blue-200 dark:border-blue-800/70 text-slate-700 dark:text-slate-200">
                      <span>
                        {isFutureOnlyWithoutScores
                          ? lang === 'de'
                            ? 'Zukunfts-Modelle besitzen noch keine geschätzten Benchmark-Punktzahlen – Analyse zeigt ersatzweise Gegenwart (Top 30).'
                            : 'Future rumored models have no estimated benchmark scores yet — Analysis shows Present (Top 30) as fallback.'
                          : lang === 'de'
                          ? `Ohne Vergangenheit aktiv (${filteredScopedReleasedModels.length} Modelle) – für Korrelationen über alle Modelle unter „Erweitert“ zuschalten.`
                          : `Past hidden (${filteredScopedReleasedModels.length} models) — enable "Past" under Advanced to correlate across all historical models.`}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleToggleGlobalModelEra('past')}
                        className="px-2 py-0.5 rounded bg-slate-700 dark:bg-slate-200 text-white dark:text-slate-900 font-bold hover:opacity-90 cursor-pointer shrink-0"
                      >
                        {lang === 'de' ? '+ Vergangenheit einblenden' : '+ Include Past'}
                      </button>
                    </div>
                  )}
                  <CorrelationsScatterplot
                    models={filteredScopedReleasedModels}
                    allModels={filteredScopedReleasedModels}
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
                    dataSource={correlationsDataSource}
                    onDataSourceChange={setCorrelationsDataSource}
                    imputationStep={correlationsImputationStep}
                    onImputationStepChange={handleCorrelationsImputationStepChange}
                    onOpenImputationMethodology={handleOpenImputationMethodology}
                    hideHeaderControls={true}
                    showAdvanced={showCorrelationsAdvanced}
                    modelScope={activeScope}
                    onToggleModelEra={handleToggleGlobalModelEra}
                    eraCounts={filters.eraCounts}
                    isScopeCustomized={isCorrelationsScopeCustomized}
                    onResetScope={handleResetModelScope}
                    reasoningFilter={filters.reasoningFilter}
                    onReasoningFilterChange={filters.setReasoningFilter}
                    weightsFilter={filters.weightsFilter}
                    onWeightsFilterChange={filters.setWeightsFilter}
                    onNavigateToGlossaryTerm={navigateToGlossaryTerm}
                  />
                </Suspense>
              </AppErrorBoundary>

              <div className="w-full pb-2">
                <CsvNotesSection
                  appLang={lang}
                  notesMeta={syncAuth.loadedData.notesMeta}
                  onOpenImputationMethodology={handleOpenImputationMethodology}
                />
              </div>
            </div>
          ) : benchmarkView === 'compare' ? (
            <div className="w-full max-w-[1720px] mx-auto px-3 sm:px-6 py-3 sm:py-3.5 flex flex-col space-y-3">
              <AppErrorBoundary
                key="compare"
                lang={lang}
                variant="inline"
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
                  {isFutureOnlyWithoutScores && (
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 rounded-lg border text-xs font-mono bg-violet-50/70 dark:bg-violet-950/30 border-violet-200 dark:border-violet-800/70 text-slate-700 dark:text-slate-200">
                      <span>
                        {lang === 'de'
                          ? 'Zukunfts-Modelle besitzen noch keine geschätzten Benchmark-Punktzahlen – der Vergleich zeigt ersatzweise Gegenwart (Top 30).'
                          : 'Future rumored models have no estimated benchmark scores yet — Compare shows Present (Top 30) as fallback.'}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleToggleGlobalModelEra('present')}
                        className="px-2 py-0.5 rounded bg-blue-600 text-white font-bold hover:opacity-90 cursor-pointer shrink-0"
                      >
                        {lang === 'de' ? '+ Gegenwart aktivieren' : '+ Enable Present'}
                      </button>
                    </div>
                  )}
                  <CompareView
                    allModels={filters.weightedDataset.allModels}
                    rankedModels={compareRankedModels}
                    labs={syncAuth.labs}
                    scoreMode={filters.scoreMode}
                    scope={compareEffectiveScope}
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
                    benchmarkChartMode={compareChartMode}
                    imputationStep={compareImputationStep}
                    onImputationStepChange={handleCompareImputationStepChange}
                    onOpenImputationMethodology={handleOpenImputationMethodology}
                    showAdvanced={showCompareAdvanced}
                    modelScope={activeScope}
                    onToggleModelEra={handleToggleGlobalModelEra}
                    eraCounts={filters.eraCounts}
                    isScopeCustomized={isCompareScopeCustomized}
                    onResetScope={handleResetModelScope}
                    reasoningFilter={filters.reasoningFilter}
                    onReasoningFilterChange={filters.setReasoningFilter}
                    weightsFilter={filters.weightsFilter}
                    onWeightsFilterChange={filters.setWeightsFilter}
                    onNavigateToGlossaryTerm={navigateToGlossaryTerm}
                    onScrollToParagraph={scrollToParagraph}
                    onSelectCompany={handleCompareSelectCompany}
                    externalCompareIds={compareSelectedIds}
                    onCompareIdsChange={setCompareSelectedIds}
                  />
                </Suspense>
              </AppErrorBoundary>

              <div className="w-full pb-2">
                <CsvNotesSection
                  appLang={lang}
                  notesMeta={syncAuth.loadedData.notesMeta}
                  onOpenImputationMethodology={handleOpenImputationMethodology}
                />
              </div>
            </div>
          ) : (
            <div className="w-full max-w-[1720px] mx-auto px-3 sm:px-6 py-3 sm:py-3.5 flex flex-col space-y-3">
              <AppErrorBoundary key="barchart" lang={lang} variant="inline">
                <SearchBar
                  value={filters.searchFilter}
                  onChange={handleSearchBarChange}
                  selectedFamilies={filters.selectedFamilies}
                  onToggleFamily={filters.handleToggleFamily}
                  onClearFamilies={filters.handleClearFamilies}
                  lang={lang}
                  showAdvanced={filters.showAdvanced}
                  selectedCompany={filters.selectedCompany}
                  onSelectCompany={filters.setSelectedCompany}
                  modelScope={isSearchOverridingHeaderScope ? ALL_MODEL_ERAS : activeScope}
                  onToggleModelEra={handleToggleGlobalModelEra}
                  eraCounts={filters.eraCounts}
                  isSearchOverridingScope={isSearchOverridingHeaderScope}
                  isScopeCustomized={isRankingScopeCustomized}
                  onResetScope={handleResetModelScope}
                  reasoningFilter={filters.reasoningFilter}
                  onReasoningFilterChange={filters.setReasoningFilter}
                  weightsFilter={filters.weightsFilter}
                  onWeightsFilterChange={filters.setWeightsFilter}
                  imputationStep={filters.rankingImputationStep}
                  onImputationStepChange={filters.setRankingImputationStep}
                  imputationMode={filters.selectedCategoryIndex === 0 ? 'composite' : 'single'}
                  onOpenImputationMethodology={handleOpenImputationMethodology}
                  onNavigateToGlossaryTerm={navigateToGlossaryTerm}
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
                    showAverageLine={showAverageLine}
                    onToggleAverageLine={handleToggleAverageLine}
                    barAverageMetrics={barAverageMetrics}
                    showAdvanced={filters.showAdvanced}
                    onToggleAdvanced={handleToggleAdvancedSimple}
                    priceFilter={filters.priceFilter}
                    onPriceFilterChange={filters.setPriceFilter}
                    pricingPlans={mergedPricingPlans}
                    categoryNames={resolvedCategoryNames}
                    isPreTranslatedCategoryNames={isPreTranslatedCategoryNames}
                    retiredCategoryNames={resolvedRetiredCategoryNames}
                    isPreTranslatedRetiredCategoryNames={isPreTranslatedRetiredCategoryNames}
                    row33Meta={syncAuth.loadedData.headerMeta?.row33}
                    onScrollToParagraph={scrollToParagraph}
                    onNavigateToGlossaryTerm={navigateToGlossaryTerm}
                    compareSelectedIds={compareSelectedIds}
                    onToggleCompareModel={handleToggleCompareModel}
                    onOpenCompareView={handleOpenCompareFromRanking}
                  />
                </div>
              </AppErrorBoundary>

              <div className="w-full pt-0 pb-2">
                <CsvNotesSection
                  appLang={lang}
                  notesMeta={syncAuth.loadedData.notesMeta}
                  onOpenImputationMethodology={handleOpenImputationMethodology}
                />
              </div>
            </div>
          )
        ) : null}

        {/* Keep Ecosystem mounted once visited so filters persist across tab switches */}
        {hasVisitedLabsTab && (
          <div
            className={activeTab === 'labs' ? 'w-full' : 'hidden'}
            aria-hidden={activeTab !== 'labs'}
          >
            <AppErrorBoundary
              key="labs"
              lang={lang}
              variant="inline"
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
                  resetSignal={labResetSignal}
                />
              </Suspense>
            </AppErrorBoundary>
          </div>
        )}
      </main>

      {/* App Footer with Sync, Cell O1 Attribution & Repo Links */}
      <AppFooter
        lang={lang}
        loadedData={syncAuth.loadedData}
        lastSyncedAt={syncAuth.lastSyncedAt}
        isSyncing={syncAuth.isSyncing}
        syncWarning={syncAuth.syncWarning}
        onSync={handleFooterSync}
        activeSpreadsheetId={syncAuth.activeSpreadsheetId}
      />

      {/* Unified Plans, Pricing, AA (6), GDPx, Vals, SimpleBench, Integrity & Free-API Monitor Modal */}
      {isPricingModalOpen && (
        <AppErrorBoundary lang={lang} variant="modal" onReset={handleCloseCheckerModal}>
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
              freeApiReport={monitors.freeApiReport}
              isFreeApiDiffValid={monitors.isFreeApiDiffValidForSheet}
              isCheckingFreeApi={monitors.isCheckingFreeApi}
              freeApiCheckError={monitors.freeApiCheckError}
              onRunFreeApiCheck={() => monitors.handleRunFreeApiCheck('manual')}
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
              onIgnoreFreeApiModel={monitors.handleIgnoreFreeApiModel}
              onRestoreFreeApiModel={monitors.handleRestoreFreeApiModel}
              onPersistFreeApiMapping={monitors.handlePersistFreeApiMapping}
              onRemoveFreeApiMapping={monitors.handleRemoveFreeApiMapping}
              onSaveManualMappings={monitors.handleSaveManualMappings}
              loadedData={syncAuth.loadedData}
              labs={syncAuth.labs}
              accessToken={syncAuth.oauthAccessToken}
              authUser={syncAuth.authUser}
              signInError={syncAuth.signInError}
              onClearSignInError={syncAuth.clearSignInError}
              onSignOut={syncAuth.handleGoogleSignOut}
              onSheetsAuthExpired={syncAuth.handleSheetsAuthExpired}
              activeSpreadsheetId={syncAuth.activeSpreadsheetId}
              onRefreshFromSheets={(sheetIdOverride) =>
                syncAuth.refreshData(syncAuth.oauthAccessToken, sheetIdOverride)
              }
              isSheetsConnected={syncAuth.isSheetsConnected}
              apiAvailable={monitors.apiAvailable}
              onOpenImputationMethodology={handleOpenImputationMethodology}
            />
          </Suspense>
        </AppErrorBoundary>
      )}

      {/* Imputation Logic, MAP Formulas & Composite Weighting Modal */}
      {isImputationModalOpen && (
        <AppErrorBoundary
          lang={lang}
          variant="modal"
          onReset={handleCloseImputationMethodology}
        >
          <Suspense fallback={null}>
            <ImputationMethodologyModal
              isOpen={isImputationModalOpen}
              onClose={handleCloseImputationMethodology}
              lang={lang}
              loadedData={syncAuth.loadedData}
            />
          </Suspense>
        </AppErrorBoundary>
      )}
    </div>
  );
}
