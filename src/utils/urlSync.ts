import {
  BenchmarkWeights,
  WeightableBenchmarkKey,
  ModelEra,
  ModelScope,
  PriceFilter,
  ReasoningFilter,
  ScoreMode,
  SortField,
  WeightsFilter,
} from '../types';
import { Language } from './i18n';
import {
  DEFAULT_BENCHMARK_WEIGHTS,
  isCustomWeighted,
} from './weighting';

export type BenchmarkViewId = 'barchart' | 'timeline' | 'correlations' | 'compare';

export interface AppUrlState {
  lang: Language | null;
  activeTab: 'benchmark' | 'labs';
  benchmarkView: BenchmarkViewId;
  scoreMode: ScoreMode | null;
  query: string | null;
  era: ModelScope | null;
  categoryIndex: number | null;
  priceFilter: PriceFilter | null;
  reasoningFilter: ReasoningFilter | null;
  weightsFilter: WeightsFilter | null;
  sortBy: SortField | null;
  imputationStep: number | null;
  company: string | null;
  families: string[] | null;
  compareIds: string[] | null;
  compareChartMode: 'bars' | 'radar' | null;
  weights: BenchmarkWeights | null;
}

const VALID_ERAS: ModelEra[] = ['past', 'present', 'future'];
const VALID_WEIGHT_KEYS = Object.keys(DEFAULT_BENCHMARK_WEIGHTS) as WeightableBenchmarkKey[];

export function readAppUrlState(): AppUrlState {
  const defaults: AppUrlState = {
    lang: null,
    activeTab: 'benchmark',
    benchmarkView: 'barchart',
    scoreMode: null,
    query: null,
    era: null,
    categoryIndex: null,
    priceFilter: null,
    reasoningFilter: null,
    weightsFilter: null,
    sortBy: null,
    imputationStep: null,
    company: null,
    families: null,
    compareIds: null,
    compareChartMode: null,
    weights: null,
  };

  if (typeof window === 'undefined') return defaults;

  try {
    const params = new URLSearchParams(window.location.search);

    const rawLang = (params.get('lang') || '').trim().toLowerCase();
    if (rawLang === 'de' || rawLang === 'en') {
      defaults.lang = rawLang;
    }

    const rawTab = (params.get('tab') || '').trim().toLowerCase();
    if (rawTab === 'ecosystem' || rawTab === 'labs') {
      defaults.activeTab = 'labs';
    } else if (rawTab === 'compare') {
      defaults.benchmarkView = 'compare';
    } else if (rawTab === 'history' || rawTab === 'timeline' || rawTab === 'zeitreihe') {
      defaults.benchmarkView = 'timeline';
    } else if (rawTab === 'analysis' || rawTab === 'correlations') {
      defaults.benchmarkView = 'correlations';
    } else if (rawTab === 'ranking' || rawTab === 'barchart') {
      defaults.benchmarkView = 'barchart';
    }

    const rawScore = (params.get('score') || '').trim();
    if (rawScore === 'new') {
      defaults.scoreMode = rawScore;
    }

    const rawQuery = (params.get('q') || '').trim().slice(0, 80);
    if (rawQuery) {
      defaults.query = rawQuery;
    }

    const rawEra = (params.get('era') || '').trim().toLowerCase();
    if (rawEra) {
      const tokens = rawEra.split(',').map((s) => s.trim());
      const parsed = VALID_ERAS.filter((e) => tokens.includes(e));
      if (parsed.length > 0) {
        defaults.era = parsed;
      }
    }

    const rawCat = params.get('cat');
    if (rawCat !== null && rawCat.trim() !== '') {
      const n = Number(rawCat);
      if (Number.isInteger(n) && n >= 0 && n <= 11) {
        defaults.categoryIndex = n;
      }
    }

    const rawPrice = (params.get('price') || '').trim().toLowerCase();
    if (
      rawPrice === 'all' ||
      rawPrice === 'free' ||
      rawPrice === 'free_chat' ||
      rawPrice === 'free_api' ||
      rawPrice === 'paid'
    ) {
      defaults.priceFilter = rawPrice;
    }

    const rawReasoning = (params.get('reasoning') || '').trim().toLowerCase();
    if (rawReasoning === 'yes' || rawReasoning === 'no' || rawReasoning === 'all') {
      defaults.reasoningFilter = rawReasoning;
    }

    const rawWeightsFilter = (params.get('weights') || '').trim().toLowerCase();
    if (rawWeightsFilter === 'open' || rawWeightsFilter === 'closed' || rawWeightsFilter === 'all') {
      defaults.weightsFilter = rawWeightsFilter;
    }

    const rawSort = (params.get('sort') || '').trim().toLowerCase();
    if (rawSort === 'score' || rawSort === 'date') {
      defaults.sortBy = rawSort;
    }

    const rawImp = params.get('imp');
    if (rawImp !== null && rawImp.trim() !== '') {
      const n = Number(rawImp);
      if (Number.isInteger(n) && n >= 0 && n <= 9) {
        defaults.imputationStep = n;
      }
    }

    const rawCompany = (params.get('company') || '').trim().slice(0, 64);
    if (rawCompany) {
      defaults.company = rawCompany;
    }

    const rawFam = (params.get('fam') || '').trim();
    if (rawFam) {
      const fams = rawFam
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .slice(0, 12);
      if (fams.length > 0) {
        defaults.families = fams;
      }
    }

    const rawCmp = (params.get('cmp') || '').trim();
    if (rawCmp) {
      const ids = rawCmp
        .split(',')
        .map((s) => s.trim())
        .filter((s) => s.length > 0)
        .slice(0, 4);
      if (ids.length > 0) {
        defaults.compareIds = Array.from(new Set(ids));
      }
    }

    const rawCmpMode = (params.get('cmpMode') || '').trim().toLowerCase();
    if (rawCmpMode === 'bars' || rawCmpMode === 'radar') {
      defaults.compareChartMode = rawCmpMode;
    }

    const rawWeights = (params.get('w') || '').trim();
    if (rawWeights) {
      const parsed: BenchmarkWeights = { ...DEFAULT_BENCHMARK_WEIGHTS };
      let matchedAny = false;
      for (const pair of rawWeights.split(',')) {
        const [k, v] = pair.split(':');
        const key = (k || '').trim() as WeightableBenchmarkKey;
        const val = Number(v);
        if (VALID_WEIGHT_KEYS.includes(key) && Number.isFinite(val) && val >= 0 && val <= 100) {
          parsed[key] = Math.round(val);
          matchedAny = true;
        }
      }
      if (matchedAny && isCustomWeighted(parsed)) {
        defaults.weights = parsed;
      }
    }
  } catch {
    // Ignore malformed query strings
  }

  return defaults;
}

export interface UrlSyncInput {
  lang: Language;
  activeTab: 'benchmark' | 'labs';
  benchmarkView: BenchmarkViewId;
  hasUserCustomizedScope: boolean;
  activeScope: ModelScope;
  selectedCategoryIndex: number;
  timelineCategoryIndex: number;
  priceFilter: PriceFilter;
  reasoningFilter: ReasoningFilter;
  weightsFilter: WeightsFilter;
  sortBy: SortField;
  rankingImputationStep: number;
  timelineImputationStep: number;
  correlationsImputationStep: number;
  compareImputationStep: number;
  searchFilter: string;
  selectedCompany: string | null;
  selectedFamilies: string[];
  compareSelectedIds: string[] | null;
  compareChartMode: 'bars' | 'radar';
  benchmarkWeights: BenchmarkWeights;
}

export function buildCanonicalSearchParams(input: UrlSyncInput): URLSearchParams {
  const params = new URLSearchParams();

  const tabValue =
    input.activeTab === 'labs'
      ? 'ecosystem'
      : input.benchmarkView === 'compare'
      ? 'compare'
      : input.benchmarkView === 'timeline'
      ? 'timeline'
      : input.benchmarkView === 'correlations'
      ? 'analysis'
      : 'ranking';

  if (tabValue !== 'ranking') {
    params.set('tab', tabValue);
  }

  if (input.activeTab === 'benchmark' && input.hasUserCustomizedScope) {
    const ordered = VALID_ERAS.filter((e) => input.activeScope.includes(e));
    if (ordered.length > 0) {
      params.set('era', ordered.join(','));
    }
  }

  if (
    input.activeTab === 'benchmark' &&
    (input.benchmarkView === 'barchart' ||
      input.benchmarkView === 'timeline' ||
      input.benchmarkView === 'correlations')
  ) {
    if (input.reasoningFilter !== 'all') {
      params.set('reasoning', input.reasoningFilter);
    }
    if (input.weightsFilter !== 'all') {
      params.set('weights', input.weightsFilter);
    }
  }

  if (input.activeTab === 'benchmark' && input.benchmarkView === 'barchart') {
    if (input.selectedCategoryIndex > 0) {
      params.set('cat', String(input.selectedCategoryIndex));
    }
    if (input.priceFilter !== 'paid') {
      params.set('price', input.priceFilter);
    }
    if (input.sortBy !== 'score') {
      params.set('sort', input.sortBy);
    }
    if (input.rankingImputationStep !== 9) {
      params.set('imp', String(input.rankingImputationStep));
    }
    if (input.searchFilter.trim()) {
      params.set('q', input.searchFilter.trim().slice(0, 80));
    }
    if (input.selectedCompany) {
      params.set('company', input.selectedCompany);
    }
    if (input.selectedFamilies.length > 0) {
      params.set('fam', input.selectedFamilies.join(','));
    }
  } else if (input.activeTab === 'benchmark' && input.benchmarkView === 'timeline') {
    if (input.timelineCategoryIndex > 0) {
      params.set('cat', String(input.timelineCategoryIndex));
    }
    if (input.timelineImputationStep !== 9) {
      params.set('imp', String(input.timelineImputationStep));
    }
  } else if (input.activeTab === 'benchmark' && input.benchmarkView === 'correlations') {
    if (input.correlationsImputationStep !== 9) {
      params.set('imp', String(input.correlationsImputationStep));
    }
  } else if (input.activeTab === 'benchmark' && input.benchmarkView === 'compare') {
    if (input.compareImputationStep !== 9) {
      params.set('imp', String(input.compareImputationStep));
    }
    if (input.compareChartMode !== 'radar') {
      params.set('cmpMode', input.compareChartMode);
    }
    if (input.compareSelectedIds && input.compareSelectedIds.length > 0) {
      params.set('cmp', input.compareSelectedIds.slice(0, 4).join(','));
    }
  }

  if (isCustomWeighted(input.benchmarkWeights)) {
    const encoded = VALID_WEIGHT_KEYS.filter(
      (k) => k !== 'trickQuestionsOld' || Math.round(input.benchmarkWeights[k] ?? 0) > 0
    )
      .map((k) => `${k}:${Math.round(input.benchmarkWeights[k] ?? 0)}`)
      .join(',');
    params.set('w', encoded);
  }

  // Only include lang explicitly when sharing a non-default URL or when user already had ?lang=
  if (params.toString().length > 0) {
    params.set('lang', input.lang);
  }

  return params;
}

export function buildShareableViewUrl(input: UrlSyncInput): string {
  if (typeof window === 'undefined') return '';
  const params = buildCanonicalSearchParams(input);
  if (!params.has('lang')) {
    params.set('lang', input.lang);
  }
  const base = `${window.location.origin}${window.location.pathname}`;
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}
