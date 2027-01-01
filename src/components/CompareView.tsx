import React, { useState, useEffect, useMemo } from 'react';
import {
  ArrowLeftRight,
  ChevronUp,
  ExternalLink,
  Info,
  BookOpen,
  Sparkles,
  Tag,
  Building2,
  Ruler,
  RotateCw,
  Minus,
  Plus,
} from 'lucide-react';
import {
  BenchmarkWeights,
  WeightableBenchmarkKey,
  LabEntry,
  ModelEra,
  ModelRecord,
  ReasoningFilter,
  ScoreMode,
  ModelScope,
  Row33Metadata,
  WeightsFilter,
} from '../types';
import { DEFAULT_BENCHMARK_WEIGHTS, getNormalizedWeights } from '../utils/weighting';
import {
  CONTROL_SHELL_CLASS,
  STANDALONE_BTN_BASE,
  STANDALONE_BTN_IDLE,
  STEPPER_BTN_CLASS,
  STEPPER_ICON_CLASS,
  STEPPER_VALUE_CLASS,
} from './controlBarStyles';
import { countActiveRawSubBenchmarks } from '../utils/correlationUtils';
import {
  BENCHMARK_COMPONENTS,
  RETIRED_TIMELINE_BENCHMARKS,
  getBenchmarkCategoryLabel,
  getCompositeScoreLabel,
} from '../data/benchmarks';
import { Language, TRANSLATIONS } from '../utils/i18n';
import {
  BENCHMARK_ANCHOR_MAP,
  COMPARE_SLOTS,
  CompareSlot,
  CompareSummaryStats,
  MAX_COMPARE_MODELS,
  PresetKind,
  SizeClassKey,
  SIZE_CLASS_LABELS,
  CategoryComparisonRow,
  resolveSlotThemes,
  getScoreForMode,
  formatNumber,
  getPriceBucket,
  getRow33Source,
  pickNewestCompareModels,
  pickDefaultCompareIds,
  pickTopDiverseModels,
  inferModelSizeClass,
  isZoomedCompany,
} from '../utils/compareHelpers';
import { CompareModelsCard } from './compare/CompareModelsCard';
import { CompareRadarChart } from './compare/CompareRadarChart';
import { UnifiedImputationSlider } from './UnifiedImputationSlider';
import { ModelEraFilterControls } from './ModelEraFilterControls';
import { ModelAttributeFilterControls } from './ModelAttributeFilterControls';
import { matchesModelAttributeFilters } from '../utils/modelAttributeFilters';

export interface CompareViewProps {
  allModels: ModelRecord[];
  rankedModels: ModelRecord[];
  labs?: LabEntry[];
  scoreMode: ScoreMode;
  scope: ModelScope;
  lang: Language;
  categoryNames?: string[];
  isPreTranslatedCategoryNames?: boolean;
  compositeScoreNames?: string[];
  isPreTranslatedCompositeScoreNames?: boolean;
  retiredCategoryNames?: string[];
  isPreTranslatedRetiredCategoryNames?: boolean;
  row33Meta?: Row33Metadata;
  benchmarkWeights?: BenchmarkWeights;
  isCustomWeighted?: boolean;
  benchmarkChartMode?: 'bars' | 'radar';
  imputationStep?: number;
  onImputationStepChange?: (step: number) => void;
  onOpenImputationMethodology?: () => void;
  showAdvanced?: boolean;
  modelScope?: ModelScope;
  onToggleModelEra?: (era: ModelEra) => void;
  eraCounts?: { past: number; present: number; future: number };
  isScopeCustomized?: boolean;
  onResetScope?: () => void;
  reasoningFilter?: ReasoningFilter;
  onReasoningFilterChange?: (next: ReasoningFilter) => void;
  weightsFilter?: WeightsFilter;
  onWeightsFilterChange?: (next: WeightsFilter) => void;
  onNavigateToGlossaryTerm?: (termId?: string) => void;
  onScrollToParagraph?: (targetId: string) => void;
  onSelectCompany?: (company: string) => void;
  externalCompareIds?: string[] | null;
  onCompareIdsChange?: (ids: string[] | null) => void;
}

export const CompareView: React.FC<CompareViewProps> = React.memo(({
  allModels,
  rankedModels,
  labs = [],
  scoreMode,
  scope,
  lang,
  categoryNames,
  isPreTranslatedCategoryNames = false,
  compositeScoreNames,
  isPreTranslatedCompositeScoreNames = false,
  retiredCategoryNames,
  isPreTranslatedRetiredCategoryNames = false,
  row33Meta,
  benchmarkWeights,
  isCustomWeighted = false,
  benchmarkChartMode = 'radar',
  imputationStep = 9,
  onImputationStepChange,
  onOpenImputationMethodology,
  showAdvanced = false,
  modelScope,
  onToggleModelEra,
  eraCounts,
  isScopeCustomized = false,
  onResetScope,
  reasoningFilter = 'all',
  onReasoningFilterChange,
  weightsFilter = 'all',
  onWeightsFilterChange,
  onNavigateToGlossaryTerm,
  onScrollToParagraph,
  onSelectCompany,
  externalCompareIds = null,
  onCompareIdsChange,
}) => {
  const t = TRANSLATIONS[lang];
  const clampedImputationStep = Math.max(0, Math.min(9, Math.round(imputationStep)));
  const minMeasuredForCompare = 9 - clampedImputationStep;

  const hasAnyUnimputedScores = useMemo(
    () =>
      allModels.some(
        (m) =>
          m.unimputedScores &&
          BENCHMARK_COMPONENTS.some((c) => typeof m.unimputedScores?.[c.key] === 'number')
      ),
    [allModels]
  );

  const pickerModels = useMemo(() => {
    const wantPresent = scope.includes('present');
    const wantPast = scope.includes('past');
    const wantFuture = scope.includes('future');
    const scopeFiltered = allModels.filter((m) => {
      if (!matchesModelAttributeFilters(m, reasoningFilter, weightsFilter)) return false;
      if (m.isFuture) return wantFuture && (getScoreForMode(m, scoreMode) ?? 0) > 0;
      if (hasAnyUnimputedScores && clampedImputationStep < 9) {
        if (countActiveRawSubBenchmarks(m) < minMeasuredForCompare) return false;
      }
      if (m.era === 'present') return wantPresent;
      return wantPast;
    });
    const base = scopeFiltered.filter(
      (m) =>
        m.isFuture ||
        (Boolean(m.hasConcreteReleaseDate) && /^\d{4}-\d{2}-\d{2}$/.test(m.releaseDate || ''))
    );
    return [...base].sort((a, b) => {
      const sa = getScoreForMode(a, scoreMode) ?? -9999;
      const sb = getScoreForMode(b, scoreMode) ?? -9999;
      if (sb !== sa) return sb - sa;
      const na = a.scoreNew ?? a.scoreNewReported ?? (a.hasAll9Benchmarks ? a.scoreNewCalculated : -9999);
      const nb = b.scoreNew ?? b.scoreNewReported ?? (b.hasAll9Benchmarks ? b.scoreNewCalculated : -9999);
      return nb - na;
    });
  }, [
    allModels,
    scope,
    scoreMode,
    clampedImputationStep,
    minMeasuredForCompare,
    hasAnyUnimputedScores,
    reasoningFilter,
    weightsFilter,
  ]);

  const rankMap = useMemo(() => {
    const map = new Map<string, number>();
    let nextRank = 1;
    pickerModels.forEach((m) => {
      const s = getScoreForMode(m, scoreMode);
      if (typeof s === 'number' && s > 0) {
        map.set(m.id, nextRank++);
      }
    });
    return map;
  }, [pickerModels, scoreMode]);

  const maxCompareCount = Math.max(
    2,
    Math.min(MAX_COMPARE_MODELS, pickerModels.length || allModels.length)
  );
  const [modelCount, setModelCount] = useState<number>(() =>
    externalCompareIds && externalCompareIds.length > 0
      ? Math.max(2, Math.min(MAX_COMPARE_MODELS, externalCompareIds.length))
      : 2
  );
  const effectiveCount = Math.max(2, Math.min(modelCount, maxCompareCount));

  const [slotIds, setSlotIds] = useState<string[]>(() => {
    const pool =
      pickerModels.length >= 2
        ? pickerModels
        : rankedModels.length >= 2
        ? rankedModels
        : allModels;
    const byId = new Set(allModels.map((m) => m.id));
    const seedExternal = (externalCompareIds || []).filter((id) => byId.has(id));
    const newestIds = pickNewestCompareModels(pool, MAX_COMPARE_MODELS, scoreMode).map((m) => m.id);
    const fallback = pickDefaultCompareIds(pool, MAX_COMPARE_MODELS, scoreMode);
    const merged: string[] = [];
    const seen = new Set<string>();
    for (const id of [...seedExternal, ...newestIds, ...fallback]) {
      if (merged.length >= MAX_COMPARE_MODELS) break;
      if (!seen.has(id)) {
        seen.add(id);
        merged.push(id);
      }
    }
    return merged;
  });

  const [activePreset, setActivePreset] = useState<PresetKind | null>(() =>
    externalCompareIds && externalCompareIds.length > 0 ? null : 'newest'
  );
  const lastExternalSigRef = React.useRef<string>(
    externalCompareIds && externalCompareIds.length > 0 ? externalCompareIds.join(',') : ''
  );

  // Apply external compare IDs whenever user queues models from Ranking or URL updates
  useEffect(() => {
    const sig =
      externalCompareIds && externalCompareIds.length > 0 ? externalCompareIds.join(',') : '';
    if (!sig || sig === lastExternalSigRef.current) return;
    lastExternalSigRef.current = sig;

    const byId = new Set(allModels.map((m) => m.id));
    const valid = (externalCompareIds || []).filter((id) => byId.has(id)).slice(0, MAX_COMPARE_MODELS);
    if (valid.length === 0) return;

    setActivePreset(null);
    setModelCount(Math.max(2, Math.min(MAX_COMPARE_MODELS, valid.length)));
    setSlotIds((prev) => {
      const merged = [...valid];
      const seen = new Set(valid);
      for (const id of prev) {
        if (merged.length >= MAX_COMPARE_MODELS) break;
        if (byId.has(id) && !seen.has(id)) {
          seen.add(id);
          merged.push(id);
        }
      }
      return merged;
    });
  }, [externalCompareIds, allModels]);

  // Sync user-selected models back up to App so URL ?cmp=... stays shareable
  useEffect(() => {
    if (!onCompareIdsChange) return;
    if (activePreset === 'newest') {
      if (lastExternalSigRef.current !== '') {
        lastExternalSigRef.current = '';
        onCompareIdsChange(null);
      }
      return;
    }
    const visibleIds = slotIds.slice(0, effectiveCount).filter(Boolean);
    const nextSig = visibleIds.join(',');
    if (nextSig && nextSig !== lastExternalSigRef.current) {
      lastExternalSigRef.current = nextSig;
      onCompareIdsChange(visibleIds);
    }
  }, [activePreset, slotIds, effectiveCount, onCompareIdsChange]);
  const [priceBucketIndex, setPriceBucketIndex] = useState<number>(0);
  const [familyGroupIndex, setFamilyGroupIndex] = useState<number>(0);
  const [sizeClassIndex, setSizeClassIndex] = useState<number>(0);

  const [expandedCategoryId, setExpandedCategoryId] = useState<string | null>(null);
  const [hoveredSlot, setHoveredSlot] = useState<CompareSlot | null>(null);
  const [pinnedSlot, setPinnedSlot] = useState<CompareSlot | null>(null);
  const [hiddenSlots, setHiddenSlots] = useState<Set<CompareSlot>>(() => new Set());

  // Keep selections valid & mutually distinct across all slots whenever live Sheet updates reload models
  useEffect(() => {
    const byId = new Map(allModels.map((m) => [m.id, m]));
    const pool = pickerModels.length >= 2 ? pickerModels : allModels;
    if (pool.length === 0) return;

    const newestIds = pickNewestCompareModels(pool, MAX_COMPARE_MODELS, scoreMode).map((m) => m.id);
    const defaults =
      newestIds.length > 0 ? newestIds : pickDefaultCompareIds(pool, MAX_COMPARE_MODELS, scoreMode);

    setSlotIds((prev) => {
      const targetLen = Math.min(MAX_COMPARE_MODELS, pool.length);
      if (activePreset === 'newest') {
        const next: string[] = [];
        const used = new Set<string>();
        for (const id of defaults) {
          if (next.length >= targetLen) break;
          if (!used.has(id)) {
            next.push(id);
            used.add(id);
          }
        }
        for (const m of pool) {
          if (next.length >= targetLen) break;
          if (!used.has(m.id)) {
            next.push(m.id);
            used.add(m.id);
          }
        }
        if (next.length === prev.length && next.every((id, idx) => id === prev[idx])) {
          return prev;
        }
        return next;
      }

      const next: string[] = [];
      const used = new Set<string>();
      for (let i = 0; i < targetLen; i++) {
        const cur = prev[i];
        if (cur && byId.has(cur) && !used.has(cur)) {
          next.push(cur);
          used.add(cur);
        } else {
          const fallback =
            defaults.find((id) => !used.has(id)) ||
            pool.find((m) => !used.has(m.id))?.id ||
            pool[0].id;
          next.push(fallback);
          used.add(fallback);
        }
      }
      if (next.length === prev.length && next.every((id, idx) => id === prev[idx])) {
        return prev;
      }
      return next;
    });
  }, [allModels, pickerModels, scoreMode, activePreset]);

  const activeSlots = useMemo(() => {
    const pool = pickerModels.length > 0 ? pickerModels : allModels;
    const byId = new Map(pool.map((m) => [m.id, m]));
    const list: Array<{ slot: CompareSlot; model: ModelRecord }> = [];
    const used = new Set<string>();
    for (let i = 0; i < effectiveCount; i++) {
      const slot = COMPARE_SLOTS[i];
      const candidateId = slotIds[i];
      let model = candidateId ? byId.get(candidateId) : undefined;
      if (!model || used.has(model.id)) {
        model = pool.find((m) => !used.has(m.id));
      }
      if (model) {
        used.add(model.id);
        list.push({ slot, model });
      }
    }
    return list;
  }, [allModels, pickerModels, slotIds, effectiveCount]);

  const slotThemes = useMemo(() => resolveSlotThemes(activeSlots), [activeSlots]);

  // Preset option groups
  const priceGroups = useMemo(() => {
    const buckets: Array<{ key: 'free' | 'plus' | 'pro'; labelDe: string; labelEn: string; models: ModelRecord[] }> = [
      { key: 'free', labelDe: 'Gratis / 0€', labelEn: 'Free / $0', models: [] },
      { key: 'plus', labelDe: 'Standard (~15–25€)', labelEn: 'Standard (~$15–25)', models: [] },
      { key: 'pro', labelDe: 'Pro / Ultra (90€+)', labelEn: 'Pro / Ultra ($90+)', models: [] },
    ];
    for (const m of pickerModels) {
      const b = getPriceBucket(m, lang);
      const target = buckets.find((x) => x.key === b);
      if (target) target.models.push(m);
    }
    return buckets.filter((b) => b.models.length >= 2);
  }, [pickerModels, lang]);

  const familyGroups = useMemo(() => {
    const byFamily = new Map<string, { name: string; models: ModelRecord[] }>();
    for (const m of pickerModels) {
      const name = (m.companyName || m.creatorClean || '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      const existing = byFamily.get(key);
      if (existing) {
        existing.models.push(m);
      } else {
        byFamily.set(key, { name, models: [m] });
      }
    }
    const groups = Array.from(byFamily.values()).filter((g) => g.models.length >= 2);
    return groups.sort((a, b) => {
      const aFit = a.models.length >= effectiveCount ? 1 : 0;
      const bFit = b.models.length >= effectiveCount ? 1 : 0;
      if (bFit !== aFit) return bFit - aFit;
      const sa = getScoreForMode(a.models[0], scoreMode) ?? -9999;
      const sb = getScoreForMode(b.models[0], scoreMode) ?? -9999;
      return sb - sa;
    });
  }, [pickerModels, scoreMode, effectiveCount]);

  const sizeGroups = useMemo(() => {
    const order: SizeClassKey[] = ['planetary', 'massive', 'singularity', 'colossal', 'large', 'small'];
    const map = new Map<SizeClassKey, ModelRecord[]>();
    for (const k of order) map.set(k, []);
    for (const m of pickerModels) {
      const cls = inferModelSizeClass(m, labs);
      if (cls) {
        map.get(cls)!.push(m);
      }
    }
    return order
      .map((k) => ({ key: k, label: SIZE_CLASS_LABELS[k], models: map.get(k)! }))
      .filter((g) => g.models.length >= 2)
      .sort((a, b) => Number(b.models.length >= effectiveCount) - Number(a.models.length >= effectiveCount));
  }, [pickerModels, labs, effectiveCount]);

  const applySlotSelection = (chosen: ModelRecord[]) => {
    if (chosen.length === 0) return;
    const chosenIds = chosen.slice(0, MAX_COMPARE_MODELS).map((m) => m.id);
    const chosenSet = new Set(chosenIds);
    const fillPool = pickDefaultCompareIds(pickerModels.length >= 2 ? pickerModels : allModels, MAX_COMPARE_MODELS, scoreMode);
    const merged = [...chosenIds];
    for (const id of [...slotIds, ...fillPool]) {
      if (merged.length >= MAX_COMPARE_MODELS) break;
      if (!chosenSet.has(id)) {
        chosenSet.add(id);
        merged.push(id);
      }
    }
    setSlotIds(merged);
    if (chosen.length < effectiveCount) {
      setModelCount(Math.max(2, chosen.length));
    }
  };

  const applyPresetForCount = (preset: PresetKind, count: number, idxOverride?: number) => {
    const targetCount = Math.max(2, Math.min(count, maxCompareCount));
    if (preset === 'newest') {
      const chosen = pickNewestCompareModels(pickerModels, targetCount, scoreMode);
      applySlotSelection(chosen);
      setActivePreset('newest');
      return;
    }

    if (preset === 'same_price' && priceGroups.length > 0) {
      const nextIdx =
        idxOverride !== undefined
          ? idxOverride % priceGroups.length
          : activePreset === 'same_price'
          ? (priceBucketIndex + 1) % priceGroups.length
          : 0;
      const group = priceGroups[nextIdx];
      const chosen = pickTopDiverseModels(group.models, targetCount, scoreMode);
      applySlotSelection(chosen);
      setPriceBucketIndex(nextIdx);
      setActivePreset('same_price');
      return;
    }

    if (preset === 'same_family' && familyGroups.length > 0) {
      const nextIdx =
        idxOverride !== undefined
          ? idxOverride % familyGroups.length
          : activePreset === 'same_family'
          ? (familyGroupIndex + 1) % familyGroups.length
          : 0;
      const group = familyGroups[nextIdx];
      const sorted = [...group.models].sort(
        (a, b) => (getScoreForMode(b, scoreMode) ?? -9999) - (getScoreForMode(a, scoreMode) ?? -9999)
      );
      applySlotSelection(sorted.slice(0, targetCount));
      setFamilyGroupIndex(nextIdx);
      setActivePreset('same_family');
      return;
    }

    if (preset === 'same_size' && sizeGroups.length > 0) {
      const nextIdx =
        idxOverride !== undefined
          ? idxOverride % sizeGroups.length
          : activePreset === 'same_size'
          ? (sizeClassIndex + 1) % sizeGroups.length
          : 0;
      const group = sizeGroups[nextIdx];
      const chosen = pickTopDiverseModels(group.models, targetCount, scoreMode);
      applySlotSelection(chosen);
      setSizeClassIndex(nextIdx);
      setActivePreset('same_size');
    }
  };

  const safePriceBucketIndex =
    priceGroups.length > 0 ? priceBucketIndex % priceGroups.length : 0;
  const safeFamilyGroupIndex =
    familyGroups.length > 0 ? familyGroupIndex % familyGroups.length : 0;
  const safeSizeClassIndex =
    sizeGroups.length > 0 ? sizeClassIndex % sizeGroups.length : 0;

  useEffect(() => {
    if (priceGroups.length > 0 && priceBucketIndex >= priceGroups.length) {
      setPriceBucketIndex(0);
    }
  }, [priceGroups.length, priceBucketIndex]);

  useEffect(() => {
    if (familyGroups.length > 0 && familyGroupIndex >= familyGroups.length) {
      setFamilyGroupIndex(0);
    }
  }, [familyGroups.length, familyGroupIndex]);

  useEffect(() => {
    if (sizeGroups.length > 0 && sizeClassIndex >= sizeGroups.length) {
      setSizeClassIndex(0);
    }
  }, [sizeGroups.length, sizeClassIndex]);

  const presetSubLabel = useMemo(() => {
    if (activePreset === 'newest') {
      return lang === 'de' ? 'Neueste Veröffentlichungen' : 'Latest releases';
    }
    if (activePreset === 'same_price') {
      const group = priceGroups[safePriceBucketIndex];
      return group ? (lang === 'de' ? group.labelDe : group.labelEn) : '';
    }
    if (activePreset === 'same_family') {
      return familyGroups[safeFamilyGroupIndex]?.name ?? '';
    }
    if (activePreset === 'same_size') {
      const group = sizeGroups[safeSizeClassIndex];
      return group ? (lang === 'de' ? group.label.de : group.label.en) : '';
    }
    return '';
  }, [
    activePreset,
    safePriceBucketIndex,
    safeFamilyGroupIndex,
    safeSizeClassIndex,
    priceGroups,
    familyGroups,
    sizeGroups,
    lang,
  ]);

  const handleApplyPreset = (preset: PresetKind) => {
    applyPresetForCount(preset, effectiveCount);
  };

  const handleModelCountChange = (rawCount: number) => {
    const nextCount = Math.max(2, Math.min(rawCount, maxCompareCount));
    setModelCount(nextCount);
    if (!activePreset) return;

    if (activePreset === 'newest') {
      applyPresetForCount('newest', nextCount);
    } else if (activePreset === 'same_price' && priceGroups[safePriceBucketIndex]) {
      if (priceGroups[safePriceBucketIndex].models.length >= nextCount) {
        applyPresetForCount('same_price', nextCount, safePriceBucketIndex);
      } else {
        setActivePreset(null);
      }
    } else if (activePreset === 'same_family' && familyGroups[safeFamilyGroupIndex]) {
      if (familyGroups[safeFamilyGroupIndex].models.length >= nextCount) {
        applyPresetForCount('same_family', nextCount, safeFamilyGroupIndex);
      } else {
        setActivePreset(null);
      }
    } else if (activePreset === 'same_size' && sizeGroups[safeSizeClassIndex]) {
      if (sizeGroups[safeSizeClassIndex].models.length >= nextCount) {
        applyPresetForCount('same_size', nextCount, safeSizeClassIndex);
      } else {
        setActivePreset(null);
      }
    }
  };

  const handleSelectSlot = (slotIndex: number, newId: string) => {
    setActivePreset(null);
    setSlotIds((prev) => {
      const next = [...prev];
      const oldId = next[slotIndex];
      const existingIdx = next.findIndex((id, idx) => idx !== slotIndex && id === newId);
      if (existingIdx !== -1 && oldId) {
        next[existingIdx] = oldId;
      }
      next[slotIndex] = newId;
      return next;
    });
  };

  const handleSwapOrRotate = () => {
    if (activeSlots.length < 2) return;
    setActivePreset(null);
    setSlotIds((prev) => {
      const next = [...prev];
      const count = activeSlots.length;
      const rotated = activeSlots.map((_, i) => activeSlots[(i + 1) % count].model.id);
      for (let i = 0; i < count; i++) {
        next[i] = rotated[i];
      }
      return next;
    });
  };

  // Row-2 synced composite score label: index 0=Final Score
  const activeScoreLabel = getCompositeScoreLabel(
    0,
    compositeScoreNames?.[0],
    lang,
    t.scoreModeNew,
    isPreTranslatedCompositeScoreNames
  );

  const defaultNormalizedWeights = useMemo(
    () => getNormalizedWeights(DEFAULT_BENCHMARK_WEIGHTS),
    []
  );

  const normalizedWeights = useMemo(
    () => (benchmarkWeights ? getNormalizedWeights(benchmarkWeights) : defaultNormalizedWeights),
    [benchmarkWeights, defaultNormalizedWeights]
  );

  // Compute detailed benchmark comparisons across all 9 active benchmarks
  // (+ optional SimpleBench when explicitly weighted above 0%)
  const categoryComparisons: CategoryComparisonRow[] = useMemo(() => {
    const rawTerm = lang === 'de' ? 'Rohwert' : 'Score';
    const includedComponents = [
      ...BENCHMARK_COMPONENTS,
      ...(isCustomWeighted
        ? RETIRED_TIMELINE_BENCHMARKS.filter(
            (comp) => (normalizedWeights[comp.key as WeightableBenchmarkKey] ?? 0) > 0
          )
        : []),
    ];
    const specs = includedComponents.map((comp, idx) => {
      const key = comp.key as WeightableBenchmarkKey;
      const isRetired = idx >= BENCHMARK_COMPONENTS.length;
      const retiredIdx = idx - BENCHMARK_COMPONENTS.length;
      const weightRatio = isCustomWeighted
        ? normalizedWeights[key] ?? defaultNormalizedWeights[key]
        : defaultNormalizedWeights[key];
      const weightPct = weightRatio * 100;
      const baseExpr =
        comp.id === 'visionPlotOld'
          ? `(${rawTerm}² / 100)`
          : comp.id === 'trickQuestionsOld'
          ? `(1.2 × (${rawTerm} − 16.67))`
          : rawTerm;
      const roundedPct = Math.round(weightPct * 10) / 10;
      const pctStr = Number.isInteger(roundedPct)
        ? roundedPct.toFixed(0)
        : roundedPct.toFixed(1);
      const localizedPct =
        lang === 'de' ? `${pctStr.replace('.', ',')} %` : `${pctStr}%`;
      const effectiveFormulaDesc = isCustomWeighted
        ? `${baseExpr} × ${localizedPct}`
        : comp.formulaDesc;
      return {
        comp: {
          ...comp,
          formulaDesc: effectiveFormulaDesc,
          weightPct,
        },
        rawLabel: isRetired ? retiredCategoryNames?.[retiredIdx] : categoryNames?.[idx],
        isPreTranslated: isRetired
          ? isPreTranslatedRetiredCategoryNames
          : isPreTranslatedCategoryNames,
        weightRatio,
      };
    });

    return specs.map(({ comp, rawLabel, isPreTranslated, weightRatio }) => {
      const entries = activeSlots.map(({ slot, model }) => {
        const useRawOnly =
          clampedImputationStep === 0 && hasAnyUnimputedScores && !model.isFuture;
        const raw = useRawOnly
          ? (model.unimputedScores?.[comp.key] ?? null)
          : (model.rawScores[comp.key] ?? null);
        const val = typeof raw === 'number' && raw !== null ? comp.transform(raw) : null;
        const contrib = val !== null ? val * weightRatio : null;
        return { slot, model, raw, val, contrib };
      });

      const valid = entries.filter((e) => e.val !== null && !hiddenSlots.has(e.slot));
      let winners: CompareSlot[] = [];
      let margin = 0;

      if (valid.length >= 2) {
        const sortedVals = [...valid].sort((x, y) => (y.val as number) - (x.val as number));
        const topVal = sortedVals[0].val as number;
        const closeTies = sortedVals.filter((e) => topVal - (e.val as number) < 0.05);
        winners = closeTies.map((e) => e.slot);
        const runnerUp = sortedVals.find((e) => topVal - (e.val as number) >= 0.05);
        margin = runnerUp ? topVal - (runnerUp.val as number) : 0;
      } else if (valid.length === 1) {
        winners = [valid[0].slot];
      }

      const label = getBenchmarkCategoryLabel(rawLabel, lang, comp, isPreTranslated);
      const row33 = getRow33Source(comp.id, row33Meta);
      const isRescaled = comp.id === 'visionPlotOld' || comp.id === 'trickQuestionsOld';

      return {
        comp,
        label,
        sourceName: row33.text || comp.sourceName,
        sourceUrl: row33.url || comp.sourceUrl,
        entries,
        winners,
        margin,
        isTie: valid.length >= 2 && winners.length === valid.length,
        isRescaled,
      };
    });
  }, [
    activeSlots,
    hiddenSlots,
    categoryNames,
    retiredCategoryNames,
    lang,
    isPreTranslatedCategoryNames,
    isPreTranslatedRetiredCategoryNames,
    row33Meta,
    isCustomWeighted,
    normalizedWeights,
    defaultNormalizedWeights,
    clampedImputationStep,
    hasAnyUnimputedScores,
  ]);

  // Aggregate summary metrics across 2 to 8 active models
  const summaryStats: CompareSummaryStats = useMemo(() => {
    const wins: Record<CompareSlot, number> = { A: 0, B: 0, C: 0, D: 0, E: 0, F: 0, G: 0, H: 0 };
    const bestEdge: Record<CompareSlot, { label: string; margin: number; color: string } | null> = {
      A: null,
      B: null,
      C: null,
      D: null,
      E: null,
      F: null,
      G: null,
      H: null,
    };
    let ties = 0;
    let comparableCount = 0;

    for (const row of categoryComparisons) {
      const validCount = row.entries.filter(
        (e) => e.val !== null && !hiddenSlots.has(e.slot)
      ).length;
      if (validCount < 2) continue;
      comparableCount++;

      if (row.isTie || row.winners.length > 1) {
        ties++;
      } else if (row.winners.length === 1) {
        const winSlot = row.winners[0];
        wins[winSlot]++;
        if (
          row.margin > 0 &&
          (!bestEdge[winSlot] || row.margin > bestEdge[winSlot]!.margin)
        ) {
          bestEdge[winSlot] = { label: row.label, margin: row.margin, color: row.comp.color };
        }
      }
    }

    return { wins, ties, comparableCount, bestEdge };
  }, [categoryComparisons, hiddenSlots]);

  // Overall top composite score among active slots (sorted descending for card display)
  const primaryScores = useMemo(
    () =>
      activeSlots.map(({ slot, model }) => ({
        slot,
        model,
        score: getScoreForMode(model, scoreMode),
      })),
    [activeSlots, scoreMode]
  );

  const sortedPrimaryScores = useMemo(
    () =>
      [...primaryScores].sort((a, b) => {
        if (a.score === null && b.score === null) return 0;
        if (a.score === null) return 1;
        if (b.score === null) return -1;
        return b.score - a.score;
      }),
    [primaryScores]
  );

  const activeSlotSet = useMemo(
    () => new Set(activeSlots.map((s) => s.slot)),
    [activeSlots]
  );

  // Prune stale hidden slots when modelCount shrinks and ensure at least 1 slot stays visible
  useEffect(() => {
    setHiddenSlots((prev) => {
      if (prev.size === 0) return prev;
      const pruned = new Set<CompareSlot>();
      for (const s of prev) {
        if (activeSlotSet.has(s)) pruned.add(s);
      }
      if (activeSlots.length > 0 && activeSlots.every((s) => pruned.has(s.slot))) {
        return new Set();
      }
      return pruned.size === prev.size ? prev : pruned;
    });
  }, [activeSlots, activeSlotSet]);

  const visibleSlots = useMemo(
    () => activeSlots.filter((s) => !hiddenSlots.has(s.slot)),
    [activeSlots, hiddenSlots]
  );
  const effectivePinnedSlot =
    pinnedSlot && activeSlotSet.has(pinnedSlot) && !hiddenSlots.has(pinnedSlot)
      ? pinnedSlot
      : null;
  const effectiveHoveredSlot =
    hoveredSlot && activeSlotSet.has(hoveredSlot) && !hiddenSlots.has(hoveredSlot)
      ? hoveredSlot
      : null;
  const focusedSlot = effectiveHoveredSlot ?? effectivePinnedSlot;

  const toggleSlotVisibility = (slot: CompareSlot) => {
    setHiddenSlots((prev) => {
      const next = new Set(prev);
      if (next.has(slot)) {
        next.delete(slot);
      } else {
        const remainingVisible = activeSlots.filter((s) => s.slot !== slot && !next.has(s.slot));
        if (remainingVisible.length === 0) return prev;
        next.add(slot);
      }
      return next;
    });
  };

  if (activeSlots.length < 2) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 text-center text-sm text-slate-600 dark:text-slate-400">
        {lang === 'de'
          ? 'Mindestens zwei Chatbots werden für den Vergleich benötigt.'
          : 'At least two chatbots are required for comparison.'}
      </div>
    );
  }

  return (
    <div className="w-full space-y-3">
      {/* Collapsible Advanced Drawer (Past/Present/Future, Reasoning/Weights & Imputation) */}
      {showAdvanced && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 sm:p-2.5 xl:px-3 xl:py-2 shadow-2xs flex flex-wrap items-center justify-between gap-2 w-full min-w-0">
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full sm:w-auto min-w-0">
            {modelScope && onToggleModelEra && eraCounts && (
              <ModelEraFilterControls
                lang={lang}
                modelScope={modelScope}
                onToggleModelEra={onToggleModelEra}
                eraCounts={eraCounts}
                compact={true}
              />
            )}

            {onReasoningFilterChange && onWeightsFilterChange && (
              <ModelAttributeFilterControls
                lang={lang}
                reasoningFilter={reasoningFilter}
                onReasoningFilterChange={onReasoningFilterChange}
                weightsFilter={weightsFilter}
                onWeightsFilterChange={onWeightsFilterChange}
                onNavigateToGlossaryTerm={onNavigateToGlossaryTerm}
                compact={true}
              />
            )}

            {onImputationStepChange && (
              <UnifiedImputationSlider
                step={clampedImputationStep}
                onChange={onImputationStepChange}
                lang={lang}
                onOpenImputationMethodology={onOpenImputationMethodology}
                tooltipAlign="left"
                compact={true}
              />
            )}
          </div>

          {(isScopeCustomized ||
            reasoningFilter !== 'all' ||
            weightsFilter !== 'all' ||
            clampedImputationStep !== 9) && (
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

      {/* Quick Presets + 2/8 Model Mode Toolbar */}
      <section
        aria-label={lang === 'de' ? 'Schnellauswahl und Vergleichsoptionen' : 'Quick presets and comparison options'}
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-2 sm:px-2.5 xl:px-3 py-1.5 xl:py-2 shadow-xs flex flex-wrap items-center justify-between gap-1.5 xl:gap-2"
      >
        <div className="flex flex-wrap items-center gap-1 xl:gap-1.5">
          <button
            type="button"
            onClick={() => handleApplyPreset('newest')}
            className={`inline-flex items-center gap-1 xl:gap-1.5 px-2 min-[560px]:px-1.5 xl:px-2.5 min-h-[32px] min-[560px]:min-h-0 py-1 rounded-lg text-xs min-[560px]:text-[11px] xl:text-xs font-semibold border transition-colors cursor-pointer whitespace-nowrap ${
              activePreset === 'newest'
                ? 'bg-blue-600 text-white border-blue-600 shadow-2xs'
                : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title={
              lang === 'de'
                ? `Die ${effectiveCount} aktuellsten erschienenen Modelle vergleichen`
                : `Compare the ${effectiveCount} most recently released models`
            }
          >
            <Sparkles className="w-3 h-3 shrink-0" />
            <span>
              {lang === 'de' ? `Neueste ${effectiveCount}` : `Newest ${effectiveCount}`}
            </span>
          </button>

          <button
            type="button"
            onClick={() => handleApplyPreset('same_price')}
            disabled={priceGroups.length === 0}
            className={`inline-flex items-center gap-1 xl:gap-1.5 px-2 min-[560px]:px-1.5 xl:px-2.5 min-h-[32px] min-[560px]:min-h-0 py-1 rounded-lg text-xs min-[560px]:text-[11px] xl:text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
              activePreset === 'same_price'
                ? 'bg-emerald-600 text-white border-emerald-600 shadow-2xs'
                : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title={
              lang === 'de'
                ? 'Modelle desselben Preisniveaus vergleichen (klicken zum Durchwechseln: Gratis / Standard / Pro)'
                : 'Compare models in the same price tier (click to cycle: Free / Standard / Pro)'
            }
          >
            <Tag className="w-3 h-3 shrink-0" />
            <span>{lang === 'de' ? 'Gleiches Preisniveau' : 'Same Price Tier'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleApplyPreset('same_family')}
            disabled={familyGroups.length === 0}
            className={`inline-flex items-center gap-1 xl:gap-1.5 px-2 min-[560px]:px-1.5 xl:px-2.5 min-h-[32px] min-[560px]:min-h-0 py-1 rounded-lg text-xs min-[560px]:text-[11px] xl:text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
              activePreset === 'same_family'
                ? 'bg-indigo-600 text-white border-indigo-600 shadow-2xs'
                : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title={
              lang === 'de'
                ? 'Modelle einer Familie/Firma vergleichen (klicken zum Wechseln: OpenAI, Anthropic, Google, …)'
                : 'Compare models from the same family/company (click to cycle)'
            }
          >
            <Building2 className="w-3 h-3 shrink-0" />
            <span>{lang === 'de' ? 'Gleiche Familie' : 'Same Family'}</span>
          </button>

          <button
            type="button"
            onClick={() => handleApplyPreset('same_size')}
            disabled={sizeGroups.length === 0}
            className={`inline-flex items-center gap-1 xl:gap-1.5 px-2 min-[560px]:px-1.5 xl:px-2.5 min-h-[32px] min-[560px]:min-h-0 py-1 rounded-lg text-xs min-[560px]:text-[11px] xl:text-xs font-semibold border transition-colors cursor-pointer disabled:opacity-40 whitespace-nowrap ${
              activePreset === 'same_size'
                ? 'bg-violet-600 text-white border-violet-600 shadow-2xs'
                : 'bg-slate-50 dark:bg-slate-800/80 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
            title={
              lang === 'de'
                ? 'Modelle derselben Größenklasse vergleichen (klicken zum Wechseln: Planetar, Massiv, Klein, …)'
                : 'Compare models of the same size class (click to cycle)'
            }
          >
            <Ruler className="w-3 h-3 shrink-0" />
            <span>{lang === 'de' ? 'Gleiche Größenklasse' : 'Same Size Class'}</span>
          </button>

          {activePreset && activePreset !== 'newest' && presetSubLabel && (
            <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-300 pl-1">
              · {presetSubLabel}
              <span className="text-slate-600 dark:text-slate-400 font-normal">
                {' '}
                ({lang === 'de' ? 'nochmal klicken = nächstes' : 'click again = next'})
              </span>
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between min-[560px]:justify-end gap-1.5 xl:gap-2 w-full min-[560px]:w-auto shrink-0">
          <button
            type="button"
            onClick={handleSwapOrRotate}
            title={
              effectiveCount > 2
                ? lang === 'de'
                  ? `Positionen rotieren (A → B → … → ${COMPARE_SLOTS[effectiveCount - 1]})`
                  : `Rotate slots (A → B → … → ${COMPARE_SLOTS[effectiveCount - 1]})`
                : lang === 'de'
                ? 'Chatbots A und B tauschen'
                : 'Swap Chatbots A and B'
            }
            className={`inline-flex items-center justify-center gap-1 px-2.5 min-[560px]:px-1.5 xl:px-2.5 min-h-[36px] min-[560px]:min-h-[32px] py-1 rounded-lg text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold border transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-2xs ${STANDALONE_BTN_IDLE}`}
          >
            {effectiveCount > 2 ? (
              <>
                <RotateCw className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0" />
                <span>
                  {effectiveCount === 3
                    ? 'A→B→C'
                    : `A→…→${COMPARE_SLOTS[effectiveCount - 1]}`}
                </span>
              </>
            ) : (
              <>
                <ArrowLeftRight className="w-3.5 h-3.5 text-slate-600 dark:text-slate-300 shrink-0" />
                <span>A↔B</span>
              </>
            )}
          </button>

          {/* Model Count Stepper (2 to 8 models) */}
          <div
            className={`${CONTROL_SHELL_CLASS} inline-flex items-center gap-1.5 min-[560px]:gap-0.5 xl:gap-1 flex-1 min-[560px]:flex-none justify-between min-[560px]:justify-start`}
            title={
              lang === 'de'
                ? 'Anzahl gleichzeitig verglichener Modelle (2 bis 8)'
                : 'Number of models compared side-by-side (2 to 8)'
            }
          >
            <button
              type="button"
              onClick={() => handleModelCountChange(effectiveCount - 1)}
              disabled={effectiveCount <= 2}
              className={STEPPER_BTN_CLASS}
              aria-label={lang === 'de' ? 'Ein Modell weniger' : 'One fewer model'}
            >
              <Minus className={STEPPER_ICON_CLASS} />
            </button>
            <span
              className="h-7 min-[560px]:h-6 px-2 min-[560px]:px-1.5 xl:px-2 rounded-md text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold inline-flex items-center justify-center whitespace-nowrap tabular-nums flex-1 min-[560px]:flex-none min-w-[66px] xl:min-w-[74px] bg-white/80 dark:bg-slate-900/70 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700/70 text-center"
            >
              {effectiveCount} {lang === 'de' ? 'Modelle' : 'Models'}
            </span>
            <button
              type="button"
              onClick={() => handleModelCountChange(effectiveCount + 1)}
              disabled={effectiveCount >= maxCompareCount}
              className={STEPPER_BTN_CLASS}
              aria-label={lang === 'de' ? 'Ein Modell mehr' : 'One more model'}
            >
              <Plus className={STEPPER_ICON_CLASS} />
            </button>
          </div>
        </div>
      </section>

      {/* Unified Compact Category-by-Category Horizontal / Radar Comparison */}
      <section
        aria-label={
          lang === 'de'
            ? `Detaillierter Kategorienvergleich über alle ${categoryComparisons.length} Benchmarks`
            : `Detailed comparison across all ${categoryComparisons.length} benchmark categories`
        }
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-xs overflow-visible"
      >
        {/* Benchmark Bars (Left + Sidebar Card) or Radar Chart */}
        {benchmarkChartMode === 'radar' ? (
          <CompareRadarChart
            categoryComparisons={categoryComparisons}
            activeSlots={activeSlots}
            primaryScores={primaryScores}
            slotThemes={slotThemes}
            pickerModels={pickerModels}
            onSelectSlot={handleSelectSlot}
            onSelectCompany={onSelectCompany}
            openChatbotLabel={t.openChatbotApp}
            summaryStats={summaryStats}
            scoreMode={scoreMode}
            activeScoreLabel={activeScoreLabel}
            rankMap={rankMap}
            lang={lang}
            expandedCategoryId={expandedCategoryId}
            onToggleExpandCategory={(categoryId) =>
              setExpandedCategoryId((prev) => (prev === categoryId ? null : categoryId))
            }
            onScrollToParagraph={onScrollToParagraph}
            sourceLinkLabel={t.sourceLink}
            hoveredSlot={hoveredSlot}
            onHoverSlot={setHoveredSlot}
            pinnedSlot={pinnedSlot}
            onPinSlot={setPinnedSlot}
            hiddenSlots={hiddenSlots}
            onToggleVisibility={toggleSlotVisibility}
            onShowAllSlots={() => setHiddenSlots(new Set())}
          />
        ) : (
          <div className="p-2 sm:p-3 space-y-2.5">
            {/* Toolbar matching Radar mode */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-slate-700 dark:text-slate-300">
                <span>
                  {lang === 'de'
                    ? 'Modell anklicken zum Hervorheben · Kategorie anklicken für Details'
                    : 'Click a model to highlight · Click a category for details'}
                </span>
              </div>

              {hiddenSlots.size > 0 && (
                <button
                  type="button"
                  onClick={() => setHiddenSlots(new Set())}
                  className="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  {lang === 'de' ? 'Alle einblenden' : 'Show all'}
                </button>
              )}
            </div>

            {/* Main Responsive Grid: Bars Left + Unified Model Cards Right */}
            <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1.38fr)_minmax(360px,1fr)] gap-3 items-start">
              {/* Left: Category-by-Category Horizontal Bars */}
              <div className="rounded-xl border border-slate-200/80 dark:border-slate-800 bg-white dark:bg-slate-900/90 overflow-hidden divide-y divide-slate-200 dark:divide-slate-800">
                {/* Aligned 0–100% Scale Ruler */}
                <div className="hidden md:grid px-3.5 py-1.5 bg-slate-50/80 dark:bg-slate-950/50 grid-cols-[225px_minmax(0,1fr)] 2xl:grid-cols-[255px_minmax(0,1fr)] items-center gap-3.5">
                  <div className="text-xs font-mono font-semibold text-slate-800 dark:text-slate-200">
                    {lang === 'de' ? 'Kategorie / Quelle' : 'Category / Source'}
                  </div>
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-10 shrink-0" />
                    <div className="flex-1 flex items-center justify-between text-xs font-mono font-bold tabular-nums text-slate-800 dark:text-slate-200">
                      <span>0%</span>
                      <span>25%</span>
                      <span>50%</span>
                      <span>75%</span>
                      <span>100%</span>
                    </div>
                    <div className="w-16 sm:w-[72px] text-right text-xs font-mono font-semibold text-slate-800 dark:text-slate-200 shrink-0">
                      {lang === 'de' ? 'Punktzahl' : 'Score'}
                    </div>
                  </div>
                </div>

                {categoryComparisons.map((row) => {
                  const isExpanded = expandedCategoryId === row.comp.id;
                  const anchorId = BENCHMARK_ANCHOR_MAP[row.comp.id] || 'note-col-d';
                  const visibleEntries = row.entries.filter((e) => !hiddenSlots.has(e.slot));

                  return (
                    <div
                      key={row.comp.id}
                      className="transition-colors hover:bg-slate-50/60 dark:hover:bg-slate-800/30"
                    >
                      <div className="px-3.5 py-2.5 grid grid-cols-1 md:grid-cols-[225px_minmax(0,1fr)] 2xl:grid-cols-[255px_minmax(0,1fr)] items-center gap-2.5 md:gap-3.5">
                        {/* Left: Category Label + Source + Leader */}
                        <div className="min-w-0 space-y-0.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedCategoryId((prev) =>
                                prev === row.comp.id ? null : row.comp.id
                              )
                            }
                            className="group inline-flex items-center gap-1.5 max-w-full cursor-pointer focus:outline-hidden text-left"
                            title={
                              lang === 'de'
                                ? 'Methodik & Benchmark-Details anzeigen'
                                : 'Show methodology & benchmark details'
                            }
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full shrink-0"
                              style={{ backgroundColor: row.comp.color }}
                            />
                            <span className="text-sm font-sans font-bold text-black dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 truncate transition-colors">
                              {row.label}
                            </span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300 shrink-0" />
                            ) : (
                              <Info className="w-3.5 h-3.5 text-slate-700 dark:text-slate-300 group-hover:text-blue-500 shrink-0" />
                            )}
                          </button>

                          <div className="flex items-center justify-between gap-2 pl-4 min-w-0">
                            <span className="text-xs text-slate-600 dark:text-slate-400 truncate">
                              {row.sourceName}
                            </span>
                            <span className="font-mono tabular-nums text-xs font-bold shrink-0">
                              {row.winners.length === 0 ? (
                                <span className="text-slate-600 dark:text-slate-400">—</span>
                              ) : row.isTie ? (
                                <span className="text-slate-600 dark:text-slate-400">
                                  {lang === 'de' ? 'Patt' : 'Tie'}
                                </span>
                              ) : (
                                <span className={slotThemes[row.winners[0]].text}>
                                  🏆 {row.winners.join('/')}
                                  {row.margin > 0
                                    ? ` +${
                                        lang === 'de'
                                          ? row.margin.toFixed(1).replace('.', ',')
                                          : row.margin.toFixed(1)
                                      }`
                                    : ''}
                                </span>
                              )}
                            </span>
                          </div>
                        </div>

                        {/* Right: Absolute Score Bars (0–100%) for visible models */}
                        <div className="space-y-1.5 min-w-0">
                          {visibleEntries.map((entry) => {
                            const theme = slotThemes[entry.slot];
                            const isWinner =
                              row.winners.includes(entry.slot) &&
                              !row.isTie &&
                              row.winners.length > 0;
                            const isFocused = focusedSlot === entry.slot;
                            const isDimmed = focusedSlot !== null && !isFocused;
                            const widthPct =
                              entry.val !== null ? Math.max(0, Math.min(100, entry.val)) : 0;

                            return (
                              <div
                                key={entry.slot}
                                onMouseEnter={() => setHoveredSlot(entry.slot)}
                                onMouseLeave={() => setHoveredSlot(null)}
                                onClick={() =>
                                  setPinnedSlot((prev) =>
                                    prev === entry.slot ? null : entry.slot
                                  )
                                }
                                title={`${entry.slot} · ${entry.model.displayName} (${entry.model.companyName})`}
                                className={`flex items-center gap-2 min-w-0 cursor-pointer transition-opacity duration-150 ${
                                  isDimmed ? 'opacity-30' : 'opacity-100'
                                }`}
                              >
                                <div className="w-10 flex items-center gap-1 shrink-0">
                                  <span
                                    className={`w-5 h-5 rounded text-xs font-mono font-bold flex items-center justify-center shrink-0 ${theme.badgeBg}`}
                                  >
                                    {entry.slot}
                                  </span>
                                  <span className="w-4 h-4 rounded-full overflow-hidden flex items-center justify-center bg-white border border-slate-200 dark:border-slate-700 shrink-0">
                                    {entry.model.faviconUrl ? (
                                      <img
                                        src={entry.model.faviconUrl}
                                        alt=""
                                        referrerPolicy="no-referrer"
                                        className={`w-full h-full object-contain ${
                                          isZoomedCompany(entry.model) ? 'scale-135' : 'scale-105'
                                        }`}
                                        onError={(e) => {
                                          (e.target as HTMLElement).style.display = 'none';
                                        }}
                                      />
                                    ) : (
                                      <span className="text-[9px] font-bold text-slate-600 leading-none select-none">
                                        {(entry.model.companyName || entry.model.displayName || '?').trim().charAt(0).toUpperCase()}
                                      </span>
                                    )}
                                  </span>
                                </div>

                                <div
                                  className={`relative flex-1 h-4 bg-slate-100 dark:bg-slate-800/90 rounded overflow-hidden border transition-colors ${
                                    entry.model.isFuture
                                      ? 'border-violet-400/90 dark:border-violet-400/80 animate-future-silver-glow'
                                      : isFocused
                                      ? 'border-slate-500 dark:border-slate-400'
                                      : 'border-slate-300/80 dark:border-slate-700/70'
                                  }`}
                                >
                                  <div className="absolute inset-y-0 left-1/4 w-px bg-slate-300/60 dark:bg-slate-700/60 pointer-events-none" />
                                  <div className="absolute inset-y-0 left-1/2 w-px bg-slate-300/60 dark:bg-slate-700/60 pointer-events-none" />
                                  <div className="absolute inset-y-0 left-3/4 w-px bg-slate-300/60 dark:bg-slate-700/60 pointer-events-none" />

                                  {entry.val !== null && (
                                    <div
                                      className={`relative z-10 h-full rounded-r-xs transition-all duration-300 ${
                                        isWinner || row.isTie || isFocused
                                          ? theme.barActive
                                          : theme.barDim
                                      }`}
                                      style={{ width: `${widthPct}%` }}
                                    />
                                  )}
                                </div>

                                <div className="w-16 sm:w-[72px] text-right font-mono tabular-nums text-sm shrink-0">
                                  {entry.val !== null ? (
                                    <span
                                      className={
                                        entry.model.isFuture
                                          ? 'font-bold text-violet-700 dark:text-violet-300'
                                          : isWinner || isFocused
                                          ? `font-extrabold ${theme.text}`
                                          : 'font-semibold text-slate-900 dark:text-slate-200'
                                      }
                                    >
                                      {entry.model.isFuture ? `~${formatNumber(entry.val, 1)}%` : `${formatNumber(entry.val, 1)}%`}
                                    </span>
                                  ) : (
                                    <span className="font-semibold text-slate-700 dark:text-slate-400">
                                      —
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      {/* Expandable Category Details Drawer */}
                      {isExpanded && (
                        <div className="px-4 py-2.5 bg-slate-50/90 dark:bg-slate-950/60 border-t border-slate-100 dark:border-slate-800/80 text-xs text-slate-800 dark:text-slate-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                          <div className="space-y-1 max-w-3xl">
                            <p className="leading-relaxed">
                              {(lang === 'de' ? row.comp.descriptionDe : row.comp.descriptionEn)
                                .replace(/\s*Nur im Zeitreihendiagramm verfügbar\.?/i, '')
                                .replace(/\s*Available exclusively in the timeline chart\.?/i, '')}
                            </p>
                            <div className="font-mono text-xs text-slate-700 dark:text-slate-300">
                              {lang === 'de' ? 'Berechnung:' : 'Formula:'}{' '}
                              <span className="font-semibold text-slate-900 dark:text-slate-200">
                                {row.comp.formulaDesc}
                              </span>
                              {row.isRescaled && (
                                <span>
                                  {' · '}
                                  {row.comp.id === 'trickQuestionsOld'
                                    ? lang === 'de'
                                      ? 'Skaliert von 16,7% Rate-Basis auf 0–100%'
                                      : 'Rescaled from 16.7% guessing floor to 0–100%'
                                    : lang === 'de'
                                    ? 'Quadratisch gestreckt (x² / 100) gegen Sättigung'
                                    : 'Quadratically stretched (x² / 100) against saturation'}
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {row.sourceUrl && (
                              <a
                                href={row.sourceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-800 dark:text-slate-200 transition-colors"
                              >
                                <span>{t.sourceLink}</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            {onScrollToParagraph && (
                              <button
                                type="button"
                                onClick={() => onScrollToParagraph(anchorId)}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-blue-600 dark:text-blue-400 transition-colors cursor-pointer"
                              >
                                <BookOpen className="w-3 h-3" />
                                <span>{lang === 'de' ? 'Methodik unten' : 'Notes below'}</span>
                              </button>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Right: Unified Compact Model Cards & Category Wins Sidebar */}
              <div className="space-y-3 min-w-0">
                <CompareModelsCard
                  title={
                    lang === 'de'
                      ? `Modelle im Vergleich (${visibleSlots.length}/${activeSlots.length})`
                      : `Models Compared (${visibleSlots.length}/${activeSlots.length})`
                  }
                  activeScoreLabel={activeScoreLabel}
                  activeSlots={activeSlots}
                  sortedPrimaryScores={sortedPrimaryScores}
                  slotThemes={slotThemes}
                  pickerModels={pickerModels}
                  onSelectSlot={handleSelectSlot}
                  onSelectCompany={onSelectCompany}
                  openChatbotLabel={t.openChatbotApp}
                  summaryStats={summaryStats}
                  scoreMode={scoreMode}
                  rankMap={rankMap}
                  lang={lang}
                  hiddenSlots={hiddenSlots}
                  focusedSlot={focusedSlot}
                  effectivePinnedSlot={effectivePinnedSlot}
                  onHoverSlot={setHoveredSlot}
                  onPinSlot={setPinnedSlot}
                  onToggleVisibility={toggleSlotVisibility}
                  focusActionLabel={
                    lang === 'de'
                      ? 'Modell im Balkendiagramm fokussieren'
                      : 'Focus model in bar chart'
                  }
                  hideActionLabel={lang === 'de' ? 'Im Diagramm ausblenden' : 'Hide in chart'}
                  showActionLabel={lang === 'de' ? 'Im Diagramm einblenden' : 'Show in chart'}
                />
              </div>
            </div>
          </div>
        )}
      </section>
    </div>
  );
});
