import { ModelRecord, BenchmarkComponent } from '../types';
import { BENCHMARK_COMPONENTS, RETIRED_TIMELINE_BENCHMARKS } from '../data/benchmarks';

export type CorrelationDataSource = 'imputed' | 'raw';

export interface CorrelationDimension {
  id: string;
  index: number; // 0..11
  nameDe: string;
  nameEn: string;
  shortDe: string;
  shortEn: string;
  color: string;
  bgColor: string;
  targetId: string;
  getValue: (model: ModelRecord, dataSource?: CorrelationDataSource) => number | null;
}

export interface CorrelationPoint {
  id: string;
  name: string;
  displayName: string;
  company: string;
  releaseDate: string;
  x: number;
  y: number;
  flag: string;
  chatUrl?: string;
  isPaid: boolean;
  isBlind?: boolean;
}

export interface CorrelationMetricResult {
  value: number; // between -1 and +1
  labelDe: string;
  labelEn: string;
  strengthDe: string;
  strengthEn: string;
  color: string;
}

const COMPOSITE_COMPONENT_WEIGHTS = [0.5, 1.0, 1.0, 1.0, 1.0, 1.0, 1.0, 0.5] as const;

export function countActiveRawSubBenchmarks(m: ModelRecord): number {
  const u = m.unimputedScores;
  if (!u) return 0;
  let count = 0;
  for (let i = 0; i < BENCHMARK_COMPONENTS.length; i++) {
    const raw = u[BENCHMARK_COMPONENTS[i].key];
    if (typeof raw === 'number' && !isNaN(raw)) {
      count++;
    }
  }
  return count;
}

export function computePartialRawComposite(
  m: ModelRecord,
  mode: 'new' | 'worst_case',
  minMeasured = 8
): number | null {
  const u = m.unimputedScores;
  if (!u) return null;

  let measuredCount = 0;
  let weightedSum = 0;
  let weightSum = 0;
  let otherWeightedSum = 0;
  let otherWeightSum = 0;
  let nonHalluVal: number | null = null;

  for (let i = 0; i < BENCHMARK_COMPONENTS.length; i++) {
    const comp = BENCHMARK_COMPONENTS[i];
    const raw = u[comp.key];
    if (typeof raw !== 'number' || isNaN(raw)) continue;
    measuredCount++;
    const val = Math.max(0, Math.min(100, comp.transform(raw)));
    const w = COMPOSITE_COMPONENT_WEIGHTS[i] ?? 1.0;
    weightedSum += w * val;
    weightSum += w;
    if (i === 1) {
      nonHalluVal = val;
    } else {
      otherWeightedSum += w * val;
      otherWeightSum += w;
    }
  }

  if (measuredCount < minMeasured || weightSum <= 0) {
    return null;
  }

  if (mode === 'new') {
    return Math.round((weightedSum / weightSum) * 10) / 10;
  }

  // For strict 8/8 worst_case, nonHallucination is guaranteed present.
  // For relaxed partial raw (1..7 of 8), if nonHallucination is missing, use the measured average as conservative multiplier.
  const baseAvg = otherWeightSum > 0 ? otherWeightedSum / otherWeightSum : weightedSum / weightSum;
  const multiplier = nonHalluVal !== null ? nonHalluVal : baseAvg;
  return Math.round(((baseAvg * multiplier) / 100) * 10) / 10;
}

function computeUnimputedComposite(
  m: ModelRecord,
  mode: 'new' | 'worst_case'
): number | null {
  return computePartialRawComposite(m, mode, 8);
}

// 12 selectable dimensions: 2 composite scores + 8 active categories + 2 additional categories (SimpleBench, Plot Reading)
export const CORRELATION_DIMENSIONS: CorrelationDimension[] = [
  {
    id: 'new_score',
    index: 0,
    nameDe: 'Finale Punktzahl (8 Benchmarks)',
    nameEn: 'Final Score (8 Benchmarks)',
    shortDe: 'Finale Punktzahl',
    shortEn: 'Final Score',
    color: '#059669', // Emerald
    bgColor: '#ecfdf5',
    targetId: 'note-col-m',
    getValue: (m, dataSource = 'imputed') =>
      dataSource === 'raw'
        ? computeUnimputedComposite(m, 'new')
        : typeof m.scoreNewReported === 'number'
          ? m.scoreNewReported
          : typeof m.scoreNew === 'number'
            ? m.scoreNew
            : null,
  },
  {
    id: 'worst_case',
    index: 1,
    nameDe: 'Worst-Case-Punktzahl (Konservativ)',
    nameEn: 'Worst-Case Score (Conservative)',
    shortDe: 'Worst Case',
    shortEn: 'Worst Case',
    color: '#e11d48', // Rose
    bgColor: '#fff1f2',
    targetId: 'note-col-n',
    getValue: (m, dataSource = 'imputed') =>
      dataSource === 'raw'
        ? computeUnimputedComposite(m, 'worst_case')
        : typeof m.scoreWorstCase === 'number'
          ? m.scoreWorstCase
          : null,
  },
  ...BENCHMARK_COMPONENTS.map((comp: BenchmarkComponent, i: number) => {
    const colTargets = [
      'note-col-d',
      'note-col-e',
      'note-col-f',
      'note-col-g',
      'note-col-h',
      'note-col-i',
      'note-col-j',
      'note-col-k',
    ];
    return {
      id: comp.id,
      index: i + 2,
      nameDe: `#${i + 1} ${comp.nameDe}`,
      nameEn: `#${i + 1} ${comp.nameEn}`,
      shortDe: `#${i + 1} ${comp.nameDe.split(' ')[0]}`,
      shortEn: `#${i + 1} ${comp.nameEn.split(' ')[0]}`,
      color: comp.color,
      bgColor: comp.lightBg,
      targetId: colTargets[i] || 'final-scores-section',
      getValue: (m: ModelRecord, dataSource: CorrelationDataSource = 'imputed') => {
        const sourceScores = dataSource === 'raw' ? m.unimputedScores : m.rawScores;
        const raw = sourceScores?.[comp.key];
        if (typeof raw !== 'number' || isNaN(raw)) return null;
        return comp.transform(raw);
      },
    };
  }),
  ...RETIRED_TIMELINE_BENCHMARKS.map((comp: BenchmarkComponent, i: number) => {
    const retiredTargets = [
      'note-col-simplebench',
      'note-col-mmmu',
    ];
    return {
      id: comp.id,
      index: i + 10,
      nameDe: `${comp.nameDe} (alt)`,
      nameEn: `${comp.nameEn} (old)`,
      shortDe: `${comp.nameDe.split(' ')[0]} (alt)`,
      shortEn: `${comp.nameEn.split(' ')[0]} (old)`,
      color: comp.color,
      bgColor: comp.lightBg,
      targetId: retiredTargets[i] || 'note-col-simplebench',
      getValue: (m: ModelRecord, dataSource: CorrelationDataSource = 'imputed') => {
        const sourceScores = dataSource === 'raw' ? m.unimputedScores : m.rawScores;
        const raw = sourceScores?.[comp.key];
        if (typeof raw !== 'number' || isNaN(raw)) return null;
        return comp.transform(raw);
      },
    };
  }),
];

/**
 * Evaluates a CorrelationDimension for a maximum allowed number of imputed benchmarks (maxImputed in 0..8):
 * - maxImputed === 0 : Pure raw measurements only (0 imputed). For 8-benchmark composites, requires all 8/8 measured;
 *                      for individual sub-benchmarks, requires that specific sub-benchmark to be measured raw.
 * - maxImputed 1..8  : Includes raw measurements plus imputed estimates for models with at most maxImputed
 *                      imputed benchmarks out of 8 (i.e., at least 8 - maxImputed active benchmarks measured raw).
 * Strictly monotonic: any model included at maxImputed = k-1 is guaranteed to be included at maxImputed = k.
 */
export function evaluateCorrelationDimensionAtStep(
  dim: CorrelationDimension,
  m: ModelRecord,
  maxImputed: number
): number | null {
  const clampedMax = Math.max(0, Math.min(8, Math.round(maxImputed)));
  const rawMeasuredCount = countActiveRawSubBenchmarks(m);

  // Composite scores: index 0 = Final Score (new), index 1 = Worst-Case Score (8 active benchmarks)
  if (dim.index === 0 || dim.index === 1) {
    const mode = dim.index === 1 ? 'worst_case' : 'new';
    if (clampedMax === 0) {
      return computePartialRawComposite(m, mode, 8);
    }
    const minMeasuredRequired = 8 - clampedMax;
    if (rawMeasuredCount < minMeasuredRequired) return null;
    return dim.getValue(m, 'imputed');
  }

  // Individual active (2..9) or retired (10..11) benchmark component
  const rawVal = dim.getValue(m, 'raw');
  const hasRawVal = typeof rawVal === 'number' && !isNaN(rawVal);

  // Pure raw values are always valid at every threshold 0..8
  if (hasRawVal) {
    return rawVal;
  }

  // No raw measurement for this sub-benchmark -> excluded at 0 imputed
  if (clampedMax === 0) {
    return null;
  }

  // Allow imputed estimate if the model has at least (8 - maxImputed) active benchmarks measured raw
  const minMeasuredRequired = 8 - clampedMax;
  if (rawMeasuredCount < minMeasuredRequired) return null;
  return dim.getValue(m, 'imputed');
}

/**
 * Calculates Pearson linear correlation coefficient r.
 * r in [-1, 1]
 */
export function calculatePearson(points: Array<{ x: number; y: number }>): CorrelationMetricResult {
  const n = points.length;
  if (n < 3) {
    return {
      value: 0,
      labelDe: 'Zu wenige Daten',
      labelEn: 'Insufficient data',
      strengthDe: 'Keine Daten',
      strengthEn: 'No data',
      color: '#94a3b8',
    };
  }

  const sumX = points.reduce((acc, p) => acc + p.x, 0);
  const sumY = points.reduce((acc, p) => acc + p.y, 0);
  const meanX = sumX / n;
  const meanY = sumY / n;

  let num = 0;
  let denX = 0;
  let denY = 0;

  for (const p of points) {
    const dx = p.x - meanX;
    const dy = p.y - meanY;
    num += dx * dy;
    denX += dx * dx;
    denY += dy * dy;
  }

  const den = Math.sqrt(denX * denY);
  const r = den !== 0 ? Math.max(-1, Math.min(1, num / den)) : 0;

  return formatCorrelationResult(r, 'pearson');
}

/**
 * Calculates Spearman rank correlation coefficient rho.
 * Assigns fractional ranks for ties, then computes Pearson of ranks.
 */
export function calculateSpearman(points: Array<{ x: number; y: number }>): CorrelationMetricResult {
  const n = points.length;
  if (n < 3) {
    return {
      value: 0,
      labelDe: 'Zu wenige Daten',
      labelEn: 'Insufficient data',
      strengthDe: 'Keine Daten',
      strengthEn: 'No data',
      color: '#94a3b8',
    };
  }

  // Fractional rank calculation
  const getRanks = (arr: number[]): number[] => {
    const indexed = arr.map((val, idx) => ({ val, idx }));
    indexed.sort((a, b) => a.val - b.val);

    const ranks = new Array(n).fill(0);
    let i = 0;
    while (i < n) {
      let j = i;
      while (j < n - 1 && indexed[j + 1].val === indexed[j].val) {
        j++;
      }
      // Average rank for tie group (1-based ranks)
      const avgRank = (i + 1 + j + 1) / 2;
      for (let k = i; k <= j; k++) {
        ranks[indexed[k].idx] = avgRank;
      }
      i = j + 1;
    }
    return ranks;
  };

  const xRanks = getRanks(points.map((p) => p.x));
  const yRanks = getRanks(points.map((p) => p.y));

  const rankedPoints = xRanks.map((rx, idx) => ({ x: rx, y: yRanks[idx] }));
  const pearsonOnRanks = calculatePearson(rankedPoints);

  return formatCorrelationResult(pearsonOnRanks.value, 'spearman');
}

export function formatCorrelationDecimal(
  val: number,
  decimals = 1,
  lang: 'de' | 'en' = 'en'
): string {
  const factor = Math.pow(10, decimals);
  const rounded = Math.round(val * factor) / factor;
  const normalized = Object.is(rounded, -0) ? 0 : rounded;
  const prefix = normalized > 0 ? '+' : '';
  const raw = `${prefix}${normalized.toFixed(decimals)}`;
  return lang === 'de' ? raw.replace('.', ',') : raw;
}

function formatCorrelationResult(val: number, type: 'pearson' | 'spearman'): CorrelationMetricResult {
  const abs = Math.abs(val);
  const isPos = val >= 0;
  // Round to 2 decimal places to match Cohen's standard thresholds (0.10, 0.30, 0.50)
  const r2 = Math.round(abs * 100) / 100;

  let strengthDe: string;
  let strengthEn: string;
  let color = '#64748b'; // Slate

  if (r2 >= 0.7) {
    strengthDe = 'sehr stark';
    strengthEn = 'very strong';
    color = isPos ? '#059669' : '#dc2626'; // Emerald or Red
  } else if (r2 >= 0.5) {
    strengthDe = 'stark';
    strengthEn = 'strong';
    color = isPos ? '#0284c7' : '#e11d48'; // Sky or Rose
  } else if (r2 > 0.3) {
    strengthDe = 'moderat bis stark';
    strengthEn = 'moderate to strong';
    color = isPos ? '#0d9488' : '#f97316'; // Teal or Orange
  } else if (r2 === 0.3) {
    strengthDe = 'moderat';
    strengthEn = 'moderate';
    color = isPos ? '#0d9488' : '#f97316';
  } else if (r2 > 0.1) {
    strengthDe = 'schwach bis moderat';
    strengthEn = 'weak to moderate';
    color = isPos ? '#6366f1' : '#ea580c'; // Indigo or Amber
  } else if (r2 === 0.1) {
    strengthDe = 'schwach';
    strengthEn = 'weak';
    color = isPos ? '#6366f1' : '#ea580c';
  } else {
    strengthDe = 'vernachlässigbar';
    strengthEn = 'negligible';
    color = '#64748b';
  }

  const formattedValDe = formatCorrelationDecimal(val, 1, 'de');
  const formattedValEn = formatCorrelationDecimal(val, 1, 'en');

  return {
    value: val,
    labelDe: `${type === 'pearson' ? 'Pearsons r' : 'Spearmans Rho'} = ${formattedValDe}`,
    labelEn: `${type === 'pearson' ? "Pearson's r" : "Spearman's Rho"} = ${formattedValEn}`,
    strengthDe,
    strengthEn,
    color,
  };
}
