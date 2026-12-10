import { BENCHMARK_COMPONENTS } from '../data/benchmarks';
import { ActiveBenchmarkKey, BenchmarkWeights, ComponentBreakdown, ModelRecord, RawBenchmarkScores } from '../types';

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

export const DEFAULT_BENCHMARK_WEIGHTS: BenchmarkWeights = {
  actCodeReason: 50,
  nonHallucination: 100,
  scienceKnowledge: 100,
  integrity: 100,
  medReasoning: 100,
  excelAgent: 50,
  trickQuestions: 100,
  econLegal: 50,
  visionPlotOld: 100,
};

export interface BenchmarkWeightPrompt {
  promptDe: string;
  promptEn: string;
}

export const BENCHMARK_WEIGHT_PROMPTS: Record<ActiveBenchmarkKey, BenchmarkWeightPrompt> = {
  actCodeReason: {
    promptDe: 'Wie wichtig ist Ihnen allgemeiner IQ & Coding?',
    promptEn: 'How important is general IQ & coding?',
  },
  nonHallucination: {
    promptDe: 'Wie wichtig ist Ihnen geringe Halluzination?',
    promptEn: 'How important is low hallucination?',
  },
  scienceKnowledge: {
    promptDe: 'Wie wichtig ist Ihnen breites Faktenwissen?',
    promptEn: 'How important is broad science knowledge?',
  },
  integrity: {
    promptDe: 'Wie wichtig ist Ihnen Integrität & Anti-Arroganz?',
    promptEn: 'How important is integrity & anti-arrogance?',
  },
  medReasoning: {
    promptDe: 'Wie wichtig ist Ihnen medizinische Diagnostik?',
    promptEn: 'How important is medical reasoning?',
  },
  excelAgent: {
    promptDe: 'Wie wichtig ist Ihnen Excel- & Datenanalyse?',
    promptEn: 'How important is Excel & data analysis?',
  },
  trickQuestions: {
    promptDe: 'Wie wichtig ist Ihnen Experimentieren & Engineering?',
    promptEn: 'How important is experimenting & engineering?',
  },
  econLegal: {
    promptDe: 'Wie wichtig ist Ihnen Wirtschaft & Recht?',
    promptEn: 'How important is economics & legal work?',
  },
  visionPlotOld: {
    promptDe: 'Wie wichtig ist Ihnen Bild- & Diagrammanalyse?',
    promptEn: 'How important is image & plot reading?',
  },
};

export interface WeightPreset {
  id: string;
  labelDe: string;
  labelEn: string;
  weights: BenchmarkWeights;
}

export const WEIGHT_PRESETS: WeightPreset[] = [
  {
    id: 'standard',
    labelDe: 'Standard',
    labelEn: 'Default',
    weights: { ...DEFAULT_BENCHMARK_WEIGHTS },
  },
  {
    id: 'research',
    labelDe: 'Forschung & Fakten',
    labelEn: 'Research & Facts',
    weights: {
      actCodeReason: 70,
      nonHallucination: 100,
      scienceKnowledge: 100,
      integrity: 95,
      medReasoning: 80,
      excelAgent: 50,
      trickQuestions: 45,
      econLegal: 25,
      visionPlotOld: 90,
    },
  },
  {
    id: 'coding',
    labelDe: 'Coding & Agenten',
    labelEn: 'Coding & Agents',
    weights: {
      actCodeReason: 100,
      nonHallucination: 70,
      scienceKnowledge: 40,
      integrity: 60,
      medReasoning: 20,
      excelAgent: 80,
      trickQuestions: 100,
      econLegal: 65,
      visionPlotOld: 50,
    },
  },
  {
    id: 'business',
    labelDe: 'Wirtschaft & Excel',
    labelEn: 'Economics & Excel',
    weights: {
      actCodeReason: 75,
      nonHallucination: 90,
      scienceKnowledge: 30,
      integrity: 75,
      medReasoning: 10,
      excelAgent: 100,
      trickQuestions: 45,
      econLegal: 100,
      visionPlotOld: 60,
    },
  },
];

export function getTotalBenchmarkWeight(weights: BenchmarkWeights): number {
  return ACTIVE_BENCHMARK_KEYS.reduce((acc, key) => acc + Math.max(0, weights[key] ?? 0), 0);
}

/**
 * Returns true whenever weights diverge from the default standard weighting
 * (0.5x for AA-II IQ, Excel Agent & Vals Index, 1.0x for the other 6 benchmarks),
 * including when all weights are set to 0.
 */
export function isCustomWeighted(weights?: BenchmarkWeights | null): boolean {
  if (!weights) return false;
  const total = getTotalBenchmarkWeight(weights);
  if (total <= 0) return true;
  const defaultTotal = getTotalBenchmarkWeight(DEFAULT_BENCHMARK_WEIGHTS);
  return ACTIVE_BENCHMARK_KEYS.some((k) => {
    const normCur = Math.max(0, weights[k] ?? 0) / total;
    const normDef = Math.max(0, DEFAULT_BENCHMARK_WEIGHTS[k] ?? 0) / defaultTotal;
    return Math.abs(normCur - normDef) > 0.001;
  });
}

export function getNormalizedWeights(weights: BenchmarkWeights): Record<ActiveBenchmarkKey, number> {
  const total = getTotalBenchmarkWeight(weights);
  const result = {} as Record<ActiveBenchmarkKey, number>;
  for (const key of ACTIVE_BENCHMARK_KEYS) {
    result[key] = total > 0 ? Math.max(0, weights[key] ?? 0) / total : 0;
  }
  return result;
}

export function hasScoresForActiveWeights(
  rawScores: RawBenchmarkScores,
  weights: BenchmarkWeights
): boolean {
  const activeKeys = ACTIVE_BENCHMARK_KEYS.filter((k) => Math.max(0, weights[k] ?? 0) > 0);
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
  for (const comp of BENCHMARK_COMPONENTS) {
    const key = comp.key as ActiveBenchmarkKey;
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
  const rawContributions = BENCHMARK_COMPONENTS.map((comp) => {
    const key = comp.key as ActiveBenchmarkKey;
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
