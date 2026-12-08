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

function computeUnimputedComposite(
  m: ModelRecord,
  mode: 'new' | 'worst_case'
): number | null {
  const u = m.unimputedScores;
  if (!u) return null;
  const {
    actCodeReason: d,
    nonHallucination: e,
    scienceKnowledge: f,
    integrity: g,
    medReasoning: h,
    excelAgent: i,
    trickQuestions: j,
    econLegal: k,
  } = u;
  if (
    typeof d !== 'number' || isNaN(d) ||
    typeof e !== 'number' || isNaN(e) ||
    typeof f !== 'number' || isNaN(f) ||
    typeof g !== 'number' || isNaN(g) ||
    typeof h !== 'number' || isNaN(h) ||
    typeof i !== 'number' || isNaN(i) ||
    typeof j !== 'number' || isNaN(j) ||
    typeof k !== 'number' || isNaN(k)
  ) {
    return null;
  }
  const clamp = (v: number) => Math.max(0, Math.min(100, v));
  const tD = clamp(d);
  const tE = clamp(e);
  const tF = clamp(f);
  const tG = clamp(g);
  const tH = clamp(h);
  const tI = clamp(i);
  const tJ = clamp(j);
  const tK = clamp(k);

  if (mode === 'new') {
    return Math.round(((0.5 * tD + tE + tF + tG + tH + tI + tJ + 0.5 * tK) / 7) * 10) / 10;
  }
  return Math.round(((((0.5 * tD + tF + tG + tH + tI + tJ + 0.5 * tK) / 6) * tE) / 100) * 10) / 10;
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
