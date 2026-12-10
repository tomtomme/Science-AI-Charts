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
  ScoreMode,
  SortField,
} from '../types';
import { LoadedDatasets } from '../services/dataService';
import { BENCHMARK_COMPONENTS, RETIRED_TIMELINE_BENCHMARKS } from '../data/benchmarks';
import { matchesSearchQuery } from '../utils/searchUtils';
import { createModelBreakdown } from '../utils/csvParser';
import { DEFAULT_BENCHMARK_WEIGHTS, applyBenchmarkWeightsToModels, isCustomWeighted } from '../utils/weighting';

const ERA_ORDER: ModelEra[] = ['past', 'present', 'future'];

function getCategoryComponentByIndex(index: number): BenchmarkComponent | null {
  if (index >= 1 && index <= BENCHMARK_COMPONENTS.length) {
    return BENCHMARK_COMPONENTS[index - 1];
  }
  if (index >= 9 && index < 9 + RETIRED_TIMELINE_BENCHMARKS.length) {
    return RETIRED_TIMELINE_BENCHMARKS[index - 9];
  }
  return null;
}

export function useBenchmarkFilters(
  loadedData: LoadedDatasets,
  onWeightsActivated?: () => void
) {
  const [scoreMode, setScoreMode] = useState<ScoreMode>('new');
  const [modelScope, setModelScope] = useState<ModelScope>(['present']);
  const [priceFilter, setPriceFilter] = useState<PriceFilter>('paid');
  const [categoryInfoComp, setCategoryInfoComp] = useState<BenchmarkComponent | null>(null);

  const [explosionMode, setExplosionMode] = useState<ExplosionMode>('hover');
  const [sortBy, setSortBy] = useState<SortField>('score');
  const [selectedCategoryIndex, setSelectedCategoryIndex] = useState<number>(0);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);

  // Global custom benchmark weighting (shared across Ranking, Compare, History, Analysis & Ecosystem)
  const [showWeighting, setShowWeighting] = useState<boolean>(false);
  const [benchmarkWeights, setBenchmarkWeights] = useState<BenchmarkWeights>(() => ({
    ...DEFAULT_BENCHMARK_WEIGHTS,
  }));

  const [searchFilter, setSearchFilter] = useState<string>('');
  const [selectedFamilies, setSelectedFamilies] = useState<string[]>([]);
  const [selectedCompany, setSelectedCompany] = useState<string | null>(null);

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

  // When searching by text, search across all eras (past, present & future)
  const effectiveModelScope: ModelScope =
    deferredSearchFilter.trim().length > 0 ? ERA_ORDER : modelScope;

  const activeScoreBase = useMemo(() => {
    if (selectedCategoryIndex === 0) {
      return scoreMode === 'new'
        ? weightedDataset.newModels
        : loadedData.worstCaseModels;
    }
    const comp = getCategoryComponentByIndex(selectedCategoryIndex);
    if (!comp) return weightedDataset.newModels;
    const ranked = weightedDataset.allModels
      .filter(
        (m) => !m.isFuture && m.rawScores[comp.key] !== null && m.rawScores[comp.key] !== undefined
      )
      .map((m) => ({
        model: m,
        val: comp.transform(m.rawScores[comp.key] as number),
      }));
    ranked.sort((a, b) => {
      if (b.val !== a.val) return b.val - a.val;
      return (b.model.score ?? 0) - (a.model.score ?? 0);
    });
    return ranked.map(({ model }, idx) => ({
      ...model,
      rank: idx + 1,
    }));
  }, [scoreMode, selectedCategoryIndex, loadedData, weightedDataset]);

  const futureModelsPool = useMemo(() => {
    const worstCaseById =
      scoreMode === 'worstCase'
        ? new Map(loadedData.worstCaseModels.map((m) => [m.id, m]))
        : null;

    return weightedDataset.allModels
      .filter((m) => Boolean(m.isFuture))
      .map((m) => {
        if (scoreMode !== 'worstCase') return m;
        const wcMatch = worstCaseById?.get(m.id);
        if (wcMatch) return wcMatch;
        const wcScore =
          typeof m.scoreWorstCase === 'number' && Number.isFinite(m.scoreWorstCase) && m.scoreWorstCase > 0
            ? m.scoreWorstCase
            : 0;
        return {
          ...m,
          score: wcScore,
          scoreNewCalculated: wcScore,
          breakdown:
            wcScore > 0 ? createModelBreakdown(m.rawScores, wcScore, 'worstCase') : [],
        };
      })
      .sort((a, b) => (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999));
  }, [weightedDataset.allModels, loadedData.worstCaseModels, scoreMode]);

  const eraCounts = useMemo(() => {
    const released = activeScoreBase.filter((m) => !m.isFuture);
    return {
      past: released.filter((m) => m.era === 'past').length,
      present: released.filter((m) => m.era === 'present').length,
      future: futureModelsPool.length,
    };
  }, [activeScoreBase, futureModelsPool]);

  const currentModels = useMemo(() => {
    const wantPast = effectiveModelScope.includes('past');
    const wantPresent = effectiveModelScope.includes('present');
    const wantFuture = effectiveModelScope.includes('future');

    let releasedList = activeScoreBase.filter((m) => {
      if (m.isFuture) return false;
      if (m.era === 'present') return wantPresent;
      return wantPast;
    });

    if (priceFilter === 'free_api') {
      releasedList = releasedList.filter((m) => m.isFreeApi);
    } else if (priceFilter === 'free_chat' || priceFilter === 'free') {
      releasedList = releasedList.filter((m) => !m.isPaid || m.isFreeApi);
    } else if (priceFilter === 'paid') {
      releasedList = releasedList.filter((m) => m.isPaid);
    }

    if (!wantFuture) {
      return releasedList;
    }
    return [...releasedList, ...futureModelsPool];
  }, [activeScoreBase, effectiveModelScope, priceFilter, futureModelsPool]);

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
        sorted.sort((a, b) => {
          const rawA = a.rawScores[activeComp.key];
          const rawB = b.rawScores[activeComp.key];
          const hasA = typeof rawA === 'number' && rawA !== null;
          const hasB = typeof rawB === 'number' && rawB !== null;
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
  }, [currentModels, hasFilterActive, matchesFilter, selectedCategoryIndex, sortBy]);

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
    if (explosionMode !== 'hover') count++;
    if (searchFilter.trim() !== '') count++;
    if (selectedFamilies.length > 0) count += selectedFamilies.length;
    if (selectedCompany !== null) count++;
    return count;
  }, [explosionMode, searchFilter, selectedFamilies, selectedCompany]);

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
