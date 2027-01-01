import {
  BENCHMARK_COMPONENTS,
  FINAL_SCORE_TOOLTIP_DESCRIPTION,
  RETIRED_TIMELINE_BENCHMARKS,
} from '../data/benchmarks';
import {
  ActiveBenchmarkKey,
  BenchmarkComponent,
  BenchmarkWeights,
  ComponentBreakdown,
  ModelRecord,
  RawBenchmarkScores,
  WeightableBenchmarkKey,
} from '../types';

export const ACTIVE_BENCHMARK_KEYS: ActiveBenchmarkKey[] = [
  'actCodeReason',
  'nonHallucination',
  'scienceKnowledge',
  'integrity',
  'medReasoning',
  'excelAgent',
  'trickQuestions',
  'econLegal',
  'visionPlotOld',
];

export const WEIGHTABLE_BENCHMARK_COMPONENTS: BenchmarkComponent[] = [
  ...BENCHMARK_COMPONENTS,
  ...RETIRED_TIMELINE_BENCHMARKS,
];

export const WEIGHTABLE_BENCHMARK_KEYS: WeightableBenchmarkKey[] = [
  ...ACTIVE_BENCHMARK_KEYS,
  'trickQuestionsOld',
];

export const DEFAULT_BENCHMARK_WEIGHTS: BenchmarkWeights = {
  actCodeReason: 50,
  nonHallucination: 100,
  scienceKnowledge: 100,
  integrity: 50,
  medReasoning: 100,
  excelAgent: 50,
  trickQuestions: 100,
  econLegal: 50,
  visionPlotOld: 100,
  trickQuestionsOld: 0,
};

export interface WeightPreset {
  id: string;
  labelDe: string;
  labelEn: string;
  badgeDe: string;
  badgeEn: string;
  descriptionDe: string;
  descriptionEn: string;
  scrollTargetId?: string;
  weights: BenchmarkWeights;
}

export const WEIGHT_PRESETS: WeightPreset[] = [
  {
    id: 'standard',
    labelDe: 'Standard',
    labelEn: 'Default',
    badgeDe: '9 Benchmarks (7,0×)',
    badgeEn: '9 Benchmarks (7.0×)',
    descriptionDe: FINAL_SCORE_TOOLTIP_DESCRIPTION.de,
    descriptionEn: FINAL_SCORE_TOOLTIP_DESCRIPTION.en,
    scrollTargetId: 'note-col-m',
    weights: { ...DEFAULT_BENCHMARK_WEIGHTS },
  },
  {
    id: 'coding',
    labelDe: 'Coding & Agenten',
    labelEn: 'Coding & Agents',
    badgeDe: 'Software & Tool-Use',
    badgeEn: 'Software & Tool-Use',
    descriptionDe:
      'Fokus auf Softwareentwicklung, autonome Agenten und mehrstufige Tool-Workflows: Datenanalyse/Excel (100 %), IQ (100 %), Diagrammanalyse/MMMU-Pro (100 %) und GDPx (100 %) auf Maximum, ergänzt durch Vals.ai (50 %). Alle übrigen vier Benchmarks (Faktentreue, Faktenwissen, Integrität & Diagnostik) werden mit je 20 % gewichtet.',
    descriptionEn:
      'Focused on software engineering, autonomous agents, and multi-step tool workflows: Data Analysis/Excel (100%), IQ (100%), Plot Reading/MMMU-Pro (100%), and GDPx (100%) maxed out, complemented by Vals.ai (50%). All remaining four benchmarks (Non-Hallucination, Science Knowledge, Integrity & Diagnostics) are weighted at 20% each.',
    weights: {
      actCodeReason: 100,
      nonHallucination: 20,
      scienceKnowledge: 20,
      integrity: 20,
      medReasoning: 20,
      excelAgent: 100,
      trickQuestions: 100,
      econLegal: 50,
      visionPlotOld: 100,
      trickQuestionsOld: 0,
    },
  },
  {
    id: 'business',
    labelDe: 'Wirtschaft & Excel',
    labelEn: 'Economics & Excel',
    badgeDe: 'Finanzen, Recht & Charts',
    badgeEn: 'Finance, Legal & Charts',
    descriptionDe:
      'Fokus auf Finanzen, Rechtsanalyse, Tabellenkalkulation und Geschäftsberichte: Datenanalyse/Excel (100 %) und Vals.ai (100 %) auf Maximum, stark gestützt durch Faktentreue (90 %), Diagrammanalyse (90 %, für Charts & Reports), GDPx (85 %, inkl. Finanzen, Recht & Quant-Trading) sowie Integrität (80 %).',
    descriptionEn:
      'Focused on finance, legal analysis, spreadsheets, and executive reporting: Data Analysis/Excel (100%) and Vals.ai (100%) maxed out, strongly backed by Non-Hallucination (90%), Plot Reading (90%, for charts & reports), GDPx (85%, covering finance, legal & quant trading), and Integrity (80%).',
    weights: {
      actCodeReason: 75,
      nonHallucination: 90,
      scienceKnowledge: 25,
      integrity: 80,
      medReasoning: 15,
      excelAgent: 100,
      trickQuestions: 85,
      econLegal: 100,
      visionPlotOld: 90,
      trickQuestionsOld: 0,
    },
  },
];

export function getTotalBenchmarkWeight(weights: BenchmarkWeights): number {
  return WEIGHTABLE_BENCHMARK_KEYS.reduce((acc, key) => acc + Math.max(0, weights[key] ?? 0), 0);
}

/**
 * Returns true whenever weights diverge from the default standard weighting
 * (0.5x for AA-II IQ, Integrity, Excel Agent & Vals Index, 1.0x for the other 5 active
 * benchmarks, 0% for optional SimpleBench), including when all weights are set to 0.
 */
export function isCustomWeighted(weights?: BenchmarkWeights | null): boolean {
  if (!weights) return false;
  const total = getTotalBenchmarkWeight(weights);
  if (total <= 0) return true;
  const defaultTotal = getTotalBenchmarkWeight(DEFAULT_BENCHMARK_WEIGHTS);
  return WEIGHTABLE_BENCHMARK_KEYS.some((k) => {
    const normCur = Math.max(0, weights[k] ?? 0) / total;
    const normDef = Math.max(0, DEFAULT_BENCHMARK_WEIGHTS[k] ?? 0) / defaultTotal;
    return Math.abs(normCur - normDef) > 0.001;
  });
}

export function getNormalizedWeights(
  weights: BenchmarkWeights
): Record<WeightableBenchmarkKey, number> {
  const total = getTotalBenchmarkWeight(weights);
  const result = {} as Record<WeightableBenchmarkKey, number>;
  for (const key of WEIGHTABLE_BENCHMARK_KEYS) {
    result[key] = total > 0 ? Math.max(0, weights[key] ?? 0) / total : 0;
  }
  return result;
}

export function hasScoresForActiveWeights(
  rawScores: RawBenchmarkScores,
  weights: BenchmarkWeights
): boolean {
  const activeKeys = WEIGHTABLE_BENCHMARK_KEYS.filter((k) => Math.max(0, weights[k] ?? 0) > 0);
  if (activeKeys.length === 0) return false;
  return activeKeys.every((key) => {
    const raw = rawScores[key];
    return typeof raw === 'number' && Number.isFinite(raw);
  });
}

export function computeWeightedNewScore(
  rawScores: RawBenchmarkScores,
  weights: BenchmarkWeights
): number {
  const norm = getNormalizedWeights(weights);
  let sum = 0;
  for (const comp of WEIGHTABLE_BENCHMARK_COMPONENTS) {
    const key = comp.key as WeightableBenchmarkKey;
    const weight = norm[key];
    if (weight <= 0) continue;
    const raw = rawScores[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const transformed = comp.transform(raw);
    sum += transformed * weight;
  }
  return Math.round(sum * 10) / 10;
}

export function computeWeightedBreakdown(
  rawScores: RawBenchmarkScores,
  targetScore: number,
  weights: BenchmarkWeights
): ComponentBreakdown[] {
  const norm = getNormalizedWeights(weights);
  // Keep the 9 active benchmarks always present; include optional retired benchmarks
  // (SimpleBench) only when explicitly weighted above 0% so 0% behaves identically.
  const activeSet = new Set(BENCHMARK_COMPONENTS.map((c) => c.id));
  const componentsToInclude = WEIGHTABLE_BENCHMARK_COMPONENTS.filter(
    (comp) => activeSet.has(comp.id) || (norm[comp.key as WeightableBenchmarkKey] ?? 0) > 0
  );
  const rawContributions = componentsToInclude.map((comp) => {
    const key = comp.key as WeightableBenchmarkKey;
    const weight = norm[key];
    const rawVal = rawScores[key];
    const hasValidRaw = typeof rawVal === 'number' && Number.isFinite(rawVal);
    const raw = hasValidRaw ? rawVal : 0;
    const transformed = hasValidRaw ? comp.transform(rawVal) : 0;
    const pts = weight > 0 && hasValidRaw ? transformed * weight : 0;
    return { comp, raw, transformed, pts };
  });

  const sumPts = rawContributions.reduce((acc, c) => acc + c.pts, 0);
  const normFactor = sumPts > 0 && targetScore > 0 ? targetScore / sumPts : 1;

  return rawContributions.map(({ comp, raw, transformed, pts }) => {
    const contribution = parseFloat((pts * normFactor).toFixed(2));
    return {
      id: comp.id,
      name: comp.nameDe,
      color: comp.color,
      rawValue: raw,
      transformedValue: transformed,
      pointsContribution: contribution,
      percentageOfTotal:
        targetScore > 0 ? parseFloat(((contribution / targetScore) * 100).toFixed(1)) : 0,
    };
  });
}

export function applyBenchmarkWeightsToModels(
  newModels: ModelRecord[],
  allModels: ModelRecord[],
  weights: BenchmarkWeights
): { newModels: ModelRecord[]; allModels: ModelRecord[]; isWeighted: boolean } {
  if (!isCustomWeighted(weights)) {
    return { newModels, allModels, isWeighted: false };
  }

  const totalWeight = getTotalBenchmarkWeight(weights);

  if (totalWeight <= 0) {
    const zeroNewModels = newModels.map((m) => ({
      ...m,
      score: 0,
      scoreNew: 0,
      scoreNewCalculated: 0,
      breakdown: computeWeightedBreakdown(m.rawScores, 0, weights),
    }));
    const zeroAllModels = allModels.map((m) => {
      if (m.scoreNew === null && !m.hasAll9Benchmarks) return m;
      const hasNewScore = m.scoreNew !== null;
      return {
        ...m,
        score: hasNewScore ? 0 : m.score,
        scoreNew: hasNewScore ? 0 : null,
        scoreNewCalculated: 0,
        breakdown: hasNewScore ? computeWeightedBreakdown(m.rawScores, 0, weights) : m.breakdown,
      };
    });
    return { newModels: zeroNewModels, allModels: zeroAllModels, isWeighted: true };
  }

  // Include every model that has valid scores for all benchmarks with weight > 0
  // (models missing ONLY 0-weighted criteria are now eligible and ranked cleanly).
  const candidatePool = allModels.length > 0 ? allModels : newModels;
  const weightedNewModels = candidatePool
    .filter((m) => hasScoresForActiveWeights(m.rawScores, weights))
    .map((m) => {
      const weightedScore = computeWeightedNewScore(m.rawScores, weights);
      return {
        ...m,
        score: weightedScore,
        scoreNew: weightedScore,
        scoreNewCalculated: weightedScore,
        breakdown: computeWeightedBreakdown(m.rawScores, weightedScore, weights),
      };
    })
    .filter((m) => m.score > 0);

  weightedNewModels.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const origA = a.scoreNewReported ?? 0;
    const origB = b.scoreNewReported ?? 0;
    if (origB !== origA) return origB - origA;
    return a.displayName.localeCompare(b.displayName);
  });

  const rankById = new Map<string, number>();
  weightedNewModels.forEach((m, idx) => {
    m.rank = idx + 1;
    rankById.set(m.id, idx + 1);
  });

  const weightedAllModels = allModels.map((m) => {
    const eligible = hasScoresForActiveWeights(m.rawScores, weights);
    if (!eligible) {
      return {
        ...m,
        scoreNew: null,
      };
    }
    const weightedScore = computeWeightedNewScore(m.rawScores, weights);
    return {
      ...m,
      rank: rankById.get(m.id) ?? m.rank,
      score: weightedScore,
      scoreNew: weightedScore,
      scoreNewCalculated: weightedScore,
      breakdown: computeWeightedBreakdown(m.rawScores, weightedScore, weights),
    };
  });

  return {
    newModels: weightedNewModels,
    allModels: weightedAllModels,
    isWeighted: true,
  };
}
