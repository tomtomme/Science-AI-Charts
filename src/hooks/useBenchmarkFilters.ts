import { useState, useMemo, useCallback, useDeferredValue } from 'react';
import {
  ActiveBenchmarkKey,
  BenchmarkComponent,
  BenchmarkWeights,
  ExplosionMode,
  ModelEra,
  ModelRecord,
  ModelScope,
  PriceFilter,
  ReasoningFilter,
  ScoreMode,
  SortField,
  WeightsFilter,
} from '../types';
import { LoadedDatasets } from '../services/dataService';
import { BENCHMARK_COMPONENTS, RETIRED_TIMELINE_BENCHMARKS } from '../data/benchmarks';
import { matchesSearchQuery } from '../utils/searchUtils';
import { matchesModelAttributeFilters } from '../utils/modelAttributeFilters';
import { DEFAULT_BENCHMARK_WEIGHTS, applyBenchmarkWeightsToModels, isCustomWeighted } from '../utils/weighting';
import { countActiveRawSubBenchmarks } from '../utils/correlationUtils';

import type { AppUrlState } from '../utils/urlSync';

const ERA_ORDER: ModelEra[] = ['past', 'present', 'future'];

function getCategoryComponentByIndex(index: number): BenchmarkComponent | null {
  if (index >= 1 && index <= BENCHMARK_COMPONENTS.length) {
    return BENCHMARK_COMPONENTS[index - 1];
  }
  const retiredIdx = index - BENCHMARK_COMPONENTS.length - 1;
  if (retiredIdx >= 0 && retiredIdx < RETIRED_TIMELINE_BENCHMARKS.length) {
    return RETIRED_TIMELINE_BENCHMARKS[retiredIdx];
  }
  return null;
}

export function useBenchmarkFilters(
  loadedData: LoadedDatasets,
  onWeightsActivated?: () => void,
  initialUrlState?: Partial<AppUrlState>
) {
  const [scoreMode, setScoreMode] = useState<ScoreMode>(initialUrlState?.scoreMode ?? 'new');
  const [modelScope, setModelScope] = useState<ModelScope>(
    initialUrlState?.era && initialUrlState.era.length > 0 ? initialUrlState.era : ['present']
  );
  const [priceFilter, setPriceFilter] = useState<PriceFilter>(
    initialUrlState?.priceFilter ?? 'paid'
  );
  const [reasoningFilter, setReasoningFilter] = useState<ReasoningFilter>(
    initialUrlState?.reasoningFilter ?? 'all'
  );
  const [weightsFilter, setWeightsFilter] = useState<WeightsFilter>(
    initialUrlState?.weightsFilter ?? 'all'
  );
  const [categoryInfoComp, setCategoryInfoComp] = useState<BenchmarkComponent | null>(null);
  const [rankingImputationStep, setRankingImputationStepState] = useState<number>(
    initialUrlState?.imputationStep !== null && initialUrlState?.imputationStep !== undefined
      ? initialUrlState.imputationStep
      : 9
  );

  const [explosionMode, setExplosionMode] = useState<ExplosionMode>('hover');
  const [sortBy, setSortBy] = useState<SortField>(initialUrlState?.sortBy ?? 'score');
  const [selectedCategoryIndex, setSelectedCategoryIndex] = useState<number>(
    initialUrlState?.categoryIndex !== null && initialUrlState?.categoryIndex !== undefined
      ? initialUrlState.categoryIndex
      : 0
  );
  const [showAdvanced, setShowAdvanced] = useState<boolean>(
    Boolean(
      (initialUrlState?.families && initialUrlState.families.length > 0) ||
        initialUrlState?.company ||
        (initialUrlState?.reasoningFilter && initialUrlState.reasoningFilter !== 'all') ||
        (initialUrlState?.weightsFilter && initialUrlState.weightsFilter !== 'all')
    )
  );

  // Global custom benchmark weighting (shared across Ranking, Compare, Timeline, Analysis & Ecosystem)
  const [showWeighting, setShowWeighting] = useState<boolean>(false);
  const [benchmarkWeights, setBenchmarkWeights] = useState<BenchmarkWeights>(() =>
    initialUrlState?.weights ? { ...initialUrlState.weights } : { ...DEFAULT_BENCHMARK_WEIGHTS }
  );

  const [searchFilter, setSearchFilter] = useState<string>(initialUrlState?.query ?? '');
  const [selectedFamilies, setSelectedFamilies] = useState<string[]>(
    initialUrlState?.families ? [...initialUrlState.families] : []
  );
  const [selectedCompany, setSelectedCompany] = useState<string | null>(
    initialUrlState?.company ?? null
  );

  const setRankingImputationStep = useCallback((next: number) => {
    setRankingImputationStepState(Math.max(0, Math.min(9, Math.round(next))));
  }, []);

  const handleBenchmarkWeightChange = useCallback(
    (key: ActiveBenchmarkKey, value: number) => {
      const clamped = Math.max(0, Math.min(100, Math.round(value)));
      setBenchmarkWeights((prev) => ({ ...prev, [key]: clamped }));
      setScoreMode('new');
      setSelectedCategoryIndex(0);
      setCategoryInfoComp(null);
      onWeightsActivated?.();
    },
    [onWeightsActivated]
  );

  const handleApplyBenchmarkWeights = useCallback(
    (nextWeights: BenchmarkWeights) => {
      setBenchmarkWeights({ ...nextWeights });
      if (isCustomWeighted(nextWeights)) {
        setScoreMode('new');
        setSelectedCategoryIndex(0);
        setCategoryInfoComp(null);
        onWeightsActivated?.();
      }
    },
    [onWeightsActivated]
  );

  const handleResetBenchmarkWeights = useCallback(() => {
    setBenchmarkWeights({ ...DEFAULT_BENCHMARK_WEIGHTS });
  }, []);

  const handleToggleModelEra = useCallback((era: ModelEra) => {
    setModelScope((prev) => {
      if (prev.includes(era)) {
        if (prev.length <= 1) return prev;
        return prev.filter((e) => e !== era);
      }
      return ERA_ORDER.filter((e) => e === era || prev.includes(e));
    });
  }, []);

  const deferredBenchmarkWeights = useDeferredValue(benchmarkWeights);
  const deferredSearchFilter = useDeferredValue(searchFilter);

  const weightedDataset = useMemo(
    () =>
      applyBenchmarkWeightsToModels(
        loadedData.newModels,
        loadedData.allModels,
        deferredBenchmarkWeights
      ),
    [loadedData.newModels, loadedData.allModels, deferredBenchmarkWeights]
  );

  const hasAnyUnimputedScores = useMemo(
    () =>
      weightedDataset.allModels.some(
        (m) =>
          m.unimputedScores &&
          BENCHMARK_COMPONENTS.some((c) => typeof m.unimputedScores?.[c.key] === 'number')
      ),
    [weightedDataset.allModels]
  );

  // When searching by text, search across all eras (past, present & future)
  const effectiveModelScope: ModelScope =
    deferredSearchFilter.trim().length > 0 ? ERA_ORDER : modelScope;

  const activeScoreBase = useMemo(() => {
    const k = Math.max(0, Math.min(9, Math.round(rankingImputationStep)));
    const minMeasured = 9 - k;

    if (selectedCategoryIndex === 0) {
      if (!hasAnyUnimputedScores || k >= 9) {
        return weightedDataset.newModels;
      }
      const filtered = weightedDataset.newModels.filter(
        (m) => !m.isFuture && countActiveRawSubBenchmarks(m) >= minMeasured
      );
      return filtered.map((m, idx) => ({ ...m, rank: idx + 1 }));
    }

    const comp = getCategoryComponentByIndex(selectedCategoryIndex);
    if (!comp) return weightedDataset.newModels;

    const ranked = weightedDataset.allModels
      .filter((m) => {
        if (m.isFuture) return false;
        const val =
          k === 0 && hasAnyUnimputedScores
            ? m.unimputedScores?.[comp.key]
            : m.rawScores[comp.key];
        if (typeof val !== 'number' || isNaN(val)) return false;
        if (!hasAnyUnimputedScores || k >= 9) return true;
        if (k === 0) return true; // already verified unimputedScores[comp.key] is numeric
        const isDirectlyMeasured =
          typeof m.unimputedScores?.[comp.key] === 'number' &&
          !isNaN(m.unimputedScores[comp.key] as number);
        return isDirectlyMeasured || countActiveRawSubBenchmarks(m) >= minMeasured;
      })
      .map((m) => {
        const rawVal =
          k === 0 && hasAnyUnimputedScores
            ? (m.unimputedScores?.[comp.key] as number)
            : (m.rawScores[comp.key] as number);
        return {
          model: m,
          val: comp.transform(rawVal),
        };
      });
    ranked.sort((a, b) => {
      if (b.val !== a.val) return b.val - a.val;
      return (b.model.score ?? 0) - (a.model.score ?? 0);
    });
    return ranked.map(({ model }, idx) => ({
      ...model,
      rank: idx + 1,
    }));
  }, [selectedCategoryIndex, weightedDataset, rankingImputationStep, hasAnyUnimputedScores]);

  const futureModelsPool = useMemo(() => {
    if (rankingImputationStep <= 0) return [];
    return weightedDataset.allModels
      .filter((m) => Boolean(m.isFuture))
      .sort((a, b) => (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999));
  }, [weightedDataset.allModels, rankingImputationStep]);

  const eraCounts = useMemo(() => {
    const released = activeScoreBase.filter((m) => !m.isFuture);
    return {
      past: released.filter((m) => m.era === 'past').length,
      present: released.filter((m) => m.era === 'present').length,
      future: futureModelsPool.length,
    };
  }, [activeScoreBase, futureModelsPool]);

  const matchesPriceFilter = useCallback(
    (m: ModelRecord): boolean => {
      if (priceFilter === 'free_api') {
        return Boolean(m.isFreeApi);
      }
      if (priceFilter === 'free_chat' || priceFilter === 'free') {
        return typeof m.hasFreeChat === 'boolean'
          ? m.hasFreeChat || Boolean(m.isFreeApi)
          : !m.isPaid || Boolean(m.isFreeApi);
      }
      if (priceFilter === 'paid') {
        return Boolean(m.isPaid) || (m.era === 'past' && Boolean(m.isPaidApiOrConsoleOnly));
      }
      return true;
    },
    [priceFilter]
  );

  const currentModels = useMemo(() => {
    const wantPast = effectiveModelScope.includes('past');
    const wantPresent = effectiveModelScope.includes('present');
    const wantFuture = effectiveModelScope.includes('future');

    const releasedList = activeScoreBase.filter((m) => {
      if (m.isFuture) return false;
      if (!(m.era === 'present' ? wantPresent : wantPast)) return false;
      return (
        matchesPriceFilter(m) &&
        matchesModelAttributeFilters(m, reasoningFilter, weightsFilter)
      );
    });

    const combined = wantFuture
      ? [
          ...releasedList,
          ...futureModelsPool.filter(
            (m) =>
              matchesPriceFilter(m) &&
              matchesModelAttributeFilters(m, reasoningFilter, weightsFilter)
          ),
        ]
      : releasedList;

    // Assign dynamic sequential ranks (1..N) across the active era, price, category & imputation scope
    // so toggling Future models off/on immediately realigns #1 (e.g. Gemini 4 Neon = #1 when Future is off).
    const activeComp = getCategoryComponentByIndex(selectedCategoryIndex);
    const useUnimputedOnly = rankingImputationStep === 0 && hasAnyUnimputedScores;
    const getCategoryRaw = (m: ModelRecord) =>
      activeComp
        ? useUnimputedOnly
          ? m.unimputedScores?.[activeComp.key]
          : m.rawScores[activeComp.key]
        : null;

    const rankedOrder = [...combined].sort((a, b) => {
      if (activeComp) {
        const rawA = getCategoryRaw(a);
        const rawB = getCategoryRaw(b);
        const hasA = typeof rawA === 'number' && !isNaN(rawA);
        const hasB = typeof rawB === 'number' && !isNaN(rawB);
        if (!hasA && !hasB) return (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999);
        if (!hasA) return 1;
        if (!hasB) return -1;
        const valA = activeComp.transform(rawA as number);
        const valB = activeComp.transform(rawB as number);
        if (valB !== valA) return valB - valA;
        return (b.score ?? 0) - (a.score ?? 0);
      }
      const scoreA = a.score ?? 0;
      const scoreB = b.score ?? 0;
      const hasA = !a.isFuture || scoreA > 0;
      const hasB = !b.isFuture || scoreB > 0;
      if (!hasA && !hasB) return (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999);
      if (!hasA) return 1;
      if (!hasB) return -1;
      if (scoreB !== scoreA) return scoreB - scoreA;
      return (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999);
    });

    const rankById = new Map<string, number>();
    let nextRank = 1;
    for (const m of rankedOrder) {
      const rawVal = getCategoryRaw(m);
      const hasScore = activeComp
        ? typeof rawVal === 'number' && !isNaN(rawVal)
        : !m.isFuture || (m.score ?? 0) > 0;
      rankById.set(m.id, hasScore ? nextRank++ : 0);
    }

    return combined.map((m) => ({
      ...m,
      rank: rankById.get(m.id) ?? m.rank,
    }));
  }, [
    activeScoreBase,
    effectiveModelScope,
    futureModelsPool,
    matchesPriceFilter,
    reasoningFilter,
    weightsFilter,
    selectedCategoryIndex,
    rankingImputationStep,
    hasAnyUnimputedScores,
  ]);

  const fullTimelineModels = useMemo(() => {
    return weightedDataset.allModels.filter((m) => !m.isFuture);
  }, [weightedDataset.allModels]);

  const hasFilterActive =
    deferredSearchFilter.trim().length > 0 ||
    selectedFamilies.length > 0 ||
    selectedCompany !== null;

  const matchesFilter = useCallback(
    (model: ModelRecord) => {
      const targetText = `${model.displayName} ${model.name} ${model.companyName} ${model.creatorClean} ${model.creator || ''} ${model.storyline || ''}`;
      const matchesSearch = matchesSearchQuery(deferredSearchFilter, targetText);

      const matchesFamilies =
        selectedFamilies.length === 0 ||
        selectedFamilies.some((fam) => {
          const famLow = fam.toLowerCase();
          return (
            model.displayName.toLowerCase().includes(famLow) ||
            model.name.toLowerCase().includes(famLow) ||
            model.companyName.toLowerCase().includes(famLow) ||
            model.creatorClean.toLowerCase().includes(famLow) ||
            Boolean(model.creator && model.creator.toLowerCase().includes(famLow))
          );
        });

      const matchesCompany =
        !selectedCompany ||
        model.companyName.toLowerCase() === selectedCompany.toLowerCase() ||
        model.creatorClean.toLowerCase().includes(selectedCompany.toLowerCase()) ||
        Boolean(model.creator && model.creator.toLowerCase().includes(selectedCompany.toLowerCase()));

      return Boolean(matchesSearch && matchesFamilies && matchesCompany);
    },
    [deferredSearchFilter, selectedFamilies, selectedCompany]
  );

  const matchCount = useMemo(() => {
    if (!hasFilterActive) return currentModels.length;
    return currentModels.filter(matchesFilter).length;
  }, [currentModels, hasFilterActive, matchesFilter]);

  const displayedModels = useMemo(() => {
    let list = currentModels;
    if (hasFilterActive) {
      list = list.filter(matchesFilter);
    }

    const activeComp = getCategoryComponentByIndex(selectedCategoryIndex);
    const sorted = [...list];

    if (sortBy === 'date') {
      sorted.sort((a, b) => {
        const dateA = a.releaseDate || '';
        const dateB = b.releaseDate || '';
        // Un-dated future models sit at the very front; dated future models sort naturally by estimated date
        if (a.isFuture && !dateA && !(b.isFuture && !dateB)) return -1;
        if (b.isFuture && !dateB && !(a.isFuture && !dateA)) return 1;
        if (a.isFuture && !dateA && b.isFuture && !dateB) {
          return (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999);
        }
        const cmp = dateB.localeCompare(dateA);
        if (cmp !== 0) return cmp;
        return (b.score ?? 0) - (a.score ?? 0);
      });
    } else {
      if (activeComp) {
        const useUnimputedOnly = rankingImputationStep === 0 && hasAnyUnimputedScores;
        sorted.sort((a, b) => {
          const rawA = useUnimputedOnly
            ? a.unimputedScores?.[activeComp.key]
            : a.rawScores[activeComp.key];
          const rawB = useUnimputedOnly
            ? b.unimputedScores?.[activeComp.key]
            : b.rawScores[activeComp.key];
          const hasA = typeof rawA === 'number' && !isNaN(rawA);
          const hasB = typeof rawB === 'number' && !isNaN(rawB);
          if (a.isFuture && !hasA && b.isFuture && !hasB) {
            return (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999);
          }
          if (a.isFuture && !hasA) return 1;
          if (b.isFuture && !hasB) return -1;
          const valA = hasA ? activeComp.transform(rawA as number) : -9999;
          const valB = hasB ? activeComp.transform(rawB as number) : -9999;
          if (valB !== valA) return valB - valA;
          return (b.score ?? 0) - (a.score ?? 0);
        });
      } else {
        sorted.sort((a, b) => {
          const scoreA = a.score ?? 0;
          const scoreB = b.score ?? 0;
          const hasA = !a.isFuture || scoreA > 0;
          const hasB = !b.isFuture || scoreB > 0;
          if (!hasA && !hasB) {
            return (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999);
          }
          if (!hasA) return 1;
          if (!hasB) return -1;
          if (scoreB !== scoreA) return scoreB - scoreA;
          return (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999);
        });
      }
    }

    return sorted;
  }, [
    currentModels,
    hasFilterActive,
    matchesFilter,
    selectedCategoryIndex,
    sortBy,
    rankingImputationStep,
    hasAnyUnimputedScores,
  ]);

  const handleToggleFamily = useCallback((family: string) => {
    setSelectedFamilies((prev) =>
      prev.includes(family) ? prev.filter((f) => f !== family) : [...prev, family]
    );
  }, []);

  const handleClearFamilies = useCallback(() => {
    setSelectedFamilies([]);
    setSelectedCompany(null);
  }, []);

  const handleSelectCompany = useCallback((company: string) => {
    setSelectedCompany((prev) => (prev?.toLowerCase() === company.toLowerCase() ? null : company));
  }, []);

  const handleExplosionModeChange = useCallback(
    (mode: ExplosionMode) => {
      setExplosionMode(mode);
      if (mode === 'off' && selectedCategoryIndex === 0) {
        setCategoryInfoComp(null);
      }
    },
    [selectedCategoryIndex]
  );

  const resetBenchmarkFilters = useCallback(() => {
    setScoreMode('new');
    setModelScope(['present']);
    setPriceFilter('paid');
    setReasoningFilter('all');
    setWeightsFilter('all');
    setRankingImputationStepState(9);
    setExplosionMode('hover');
    setSortBy('score');
    setSelectedCategoryIndex(0);
    setShowAdvanced(false);
    setShowWeighting(false);
    setBenchmarkWeights({ ...DEFAULT_BENCHMARK_WEIGHTS });
    setSearchFilter('');
    setSelectedFamilies([]);
    setSelectedCompany(null);
    setCategoryInfoComp(null);
  }, []);

  const activeAdvancedFiltersCount = useMemo(() => {
    let count = 0;
    if (searchFilter.trim() !== '') count++;
    if (selectedFamilies.length > 0) count += selectedFamilies.length;
    if (selectedCompany !== null) count++;
    if (reasoningFilter !== 'all') count++;
    if (weightsFilter !== 'all') count++;
    return count;
  }, [searchFilter, selectedFamilies, selectedCompany, reasoningFilter, weightsFilter]);

  return {
    scoreMode,
    setScoreMode,
    modelScope,
    setModelScope,
    handleToggleModelEra,
    effectiveModelScope,
    eraCounts,
    priceFilter,
    setPriceFilter,
    reasoningFilter,
    setReasoningFilter,
    weightsFilter,
    setWeightsFilter,
    rankingImputationStep,
    setRankingImputationStep,
    categoryInfoComp,
    setCategoryInfoComp,
    explosionMode,
    handleExplosionModeChange,
    sortBy,
    setSortBy,
    selectedCategoryIndex,
    setSelectedCategoryIndex,
    showAdvanced,
    setShowAdvanced,
    showWeighting,
    setShowWeighting,
    benchmarkWeights,
    deferredBenchmarkWeights,
    weightedDataset,
    handleBenchmarkWeightChange,
    handleApplyBenchmarkWeights,
    handleResetBenchmarkWeights,
    searchFilter,
    deferredSearchFilter,
    setSearchFilter,
    selectedFamilies,
    setSelectedFamilies,
    selectedCompany,
    setSelectedCompany,
    handleToggleFamily,
    handleClearFamilies,
    handleSelectCompany,
    matchCount,
    currentModels,
    displayedModels,
    fullTimelineModels,
    activeAdvancedFiltersCount,
    resetBenchmarkFilters,
  };
}
