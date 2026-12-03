import assert from 'node:assert/strict';
import { FALLBACK_CSV_CONTENT } from '../src/data/rawCsvFallback';
import {
  buildScoreDatasetFromAll,
  parseAllModelsFromRows,
  parseCsvRows,
  parseModelDatasetFromRows,
} from '../src/utils/csvParser';
import {
  applyBenchmarkWeightsToModels,
  computeWeightedNewScore,
  DEFAULT_BENCHMARK_WEIGHTS,
  hasScoresForActiveWeights,
} from '../src/utils/weighting';
import {
  calculatePearson,
  calculateSpearman,
  formatCorrelationDecimal,
} from '../src/utils/correlationUtils';
import {
  calculateMultiLevelRegression,
  calculateRegression,
} from '../src/utils/mathRegression';
import { parseIsoDateToUtcMs } from '../src/utils/dateUtils';
import { isDirectFaviconImageUrl } from '../src/data/companies';
import type { BenchmarkWeights, ModelRecord, TimelineDataPoint } from '../src/types';

function runTest(name: string, fn: () => void): void {
  fn();
  console.log(`✓ ${name}`);
}

// 1. Single-pass CSV parsing parity
runTest('CSV single-pass buildScoreDatasetFromAll matches parseModelDatasetFromRows across all score modes', () => {
  const rows = parseCsvRows(FALLBACK_CSV_CONTENT);
  const all = parseAllModelsFromRows(rows);
  assert.ok(all.length > 50, `Expected >50 parsed models, got ${all.length}`);

  for (const mode of ['new', 'old', 'worstCase'] as const) {
    const singlePass = buildScoreDatasetFromAll(all, mode);
    const legacy = parseModelDatasetFromRows(rows, mode);
    assert.equal(singlePass.length, legacy.length, `Length mismatch for mode=${mode}`);
    for (let i = 0; i < singlePass.length; i++) {
      assert.equal(singlePass[i].id, legacy[i].id, `ID mismatch at idx ${i} (${mode})`);
      assert.equal(singlePass[i].rank, legacy[i].rank, `Rank mismatch at idx ${i} (${mode})`);
      assert.equal(singlePass[i].score, legacy[i].score, `Score mismatch at idx ${i} (${mode})`);
    }
  }
});

// 2. Custom weighting math (0-weight inclusion & no 0-imputation for missing active criteria)
runTest('Custom weighting includes models missing only 0-weighted criteria and excludes models missing active criteria', () => {
  const rows = parseCsvRows(FALLBACK_CSV_CONTENT);
  const all = parseAllModelsFromRows(rows);
  const baseNew = buildScoreDatasetFromAll(all, 'new');

  const template = baseNew[0];
  assert.ok(template, 'Expected at least one ranked model');

  const partialModel: ModelRecord = {
    ...template,
    id: 'test-partial-missing-econ',
    name: 'Test Partial Model',
    displayName: 'Test Partial Model',
    score: 0,
    scoreNew: null,
    scoreNewReported: null,
    hasAll8Benchmarks: false,
    rawScores: {
      ...template.rawScores,
      econLegal: null,
    },
  };

  const weightsIgnoreEcon: BenchmarkWeights = {
    ...DEFAULT_BENCHMARK_WEIGHTS,
    econLegal: 0,
  };

  assert.equal(hasScoresForActiveWeights(partialModel.rawScores, weightsIgnoreEcon), true);
  assert.equal(hasScoresForActiveWeights(partialModel.rawScores, DEFAULT_BENCHMARK_WEIGHTS), false);

  const weighted = applyBenchmarkWeightsToModels(baseNew, [...all, partialModel], weightsIgnoreEcon);
  assert.equal(weighted.isWeighted, true);
  const foundPartial = weighted.newModels.find((m) => m.id === partialModel.id);
  assert.ok(foundPartial, 'Model missing only 0-weighted benchmark must appear in weighted ranking');
  assert.equal(
    foundPartial.score,
    computeWeightedNewScore(partialModel.rawScores, weightsIgnoreEcon)
  );

  // If econLegal has positive weight, partialModel must NOT be ranked or given a bogus 0-imputed score
  const weightsWithEcon: BenchmarkWeights = {
    ...DEFAULT_BENCHMARK_WEIGHTS,
    actCodeReason: 50,
    econLegal: 100,
  };
  const weightedStrict = applyBenchmarkWeightsToModels(baseNew, [...all, partialModel], weightsWithEcon);
  assert.equal(
    weightedStrict.newModels.some((m) => m.id === partialModel.id),
    false,
    'Model missing an active (>0 weight) benchmark must not be ranked'
  );

  // All weights = 0 edge case
  const allZero: BenchmarkWeights = {
    actCodeReason: 0,
    nonHallucination: 0,
    scienceKnowledge: 0,
    visionPlot: 0,
    medReasoning: 0,
    excelAgent: 0,
    trickQuestions: 0,
    econLegal: 0,
  };
  const zeroRes = applyBenchmarkWeightsToModels(baseNew, all, allZero);
  assert.equal(zeroRes.isWeighted, true);
  assert.ok(zeroRes.newModels.every((m) => m.score === 0));
});

// 3. Pearson & Spearman correlation + DE localization
runTest('Pearson/Spearman correlations handle ties, small samples, German commas, and Pearsons r spelling', () => {
  const perfect = [
    { x: 1, y: 2 },
    { x: 2, y: 4 },
    { x: 3, y: 6 },
    { x: 4, y: 8 },
  ];
  const p = calculatePearson(perfect);
  const s = calculateSpearman(perfect);
  assert.ok(Math.abs(p.value - 1) < 1e-9);
  assert.ok(Math.abs(s.value - 1) < 1e-9);
  assert.equal(p.labelDe, 'Pearsons r = +1,0');
  assert.equal(p.labelEn, "Pearson's r = +1.0");
  assert.equal(s.labelDe, 'Spearmans Rho = +1,0');

  // Ties in Spearman
  const tied = [
    { x: 1, y: 10 },
    { x: 2, y: 20 },
    { x: 2, y: 20 },
    { x: 4, y: 40 },
  ];
  const sTied = calculateSpearman(tied);
  assert.ok(Math.abs(sTied.value - 1) < 1e-9);

  // Insufficient points (<3)
  const tiny = calculatePearson([{ x: 1, y: 2 }, { x: 2, y: 3 }]);
  assert.equal(tiny.value, 0);
  assert.equal(tiny.labelDe, 'Zu wenige Daten');

  assert.equal(formatCorrelationDecimal(0.84, 2, 'de'), '+0,84');
  assert.equal(formatCorrelationDecimal(-0.25, 2, 'de'), '-0,25');
  assert.equal(formatCorrelationDecimal(-0.001, 2, 'en'), '0.00');
});

// 4. Regression & multi-level localization
runTest('Linear and multi-level regression compute accurate fit and localized formulas', () => {
  const baseTs = Date.UTC(2024, 0, 1);
  const dayMs = 86_400_000;
  const openaiPts: TimelineDataPoint[] = [
    { id: '1', name: 'A1', displayName: 'A1', company: 'OpenAI', releaseDate: '2024-01-01', timestamp: baseTs, score: 40, flag: '🇺🇸', isPaid: true },
    { id: '2', name: 'A2', displayName: 'A2', company: 'OpenAI', releaseDate: '2024-06-01', timestamp: baseTs + 150 * dayMs, score: 55, flag: '🇺🇸', isPaid: true },
    { id: '3', name: 'A3', displayName: 'A3', company: 'OpenAI', releaseDate: '2024-12-01', timestamp: baseTs + 335 * dayMs, score: 70, flag: '🇺🇸', isPaid: true },
  ];
  const anthropicPts: TimelineDataPoint[] = [
    { id: '4', name: 'B1', displayName: 'B1', company: 'Anthropic', releaseDate: '2024-02-01', timestamp: baseTs + 31 * dayMs, score: 38, flag: '🇺🇸', isPaid: true },
    { id: '5', name: 'B2', displayName: 'B2', company: 'Anthropic', releaseDate: '2024-08-01', timestamp: baseTs + 213 * dayMs, score: 58, flag: '🇺🇸', isPaid: true },
    { id: '6', name: 'B3', displayName: 'B3', company: 'Anthropic', releaseDate: '2025-01-01', timestamp: baseTs + 366 * dayMs, score: 74, flag: '🇺🇸', isPaid: true },
  ];
  const pts = [...openaiPts, ...anthropicPts];

  const linDe = calculateRegression(pts, 'linear', 100, 60, 'de');
  assert.ok(linDe.r2 > 0.95, `Expected r2 > 0.95, got ${linDe.r2}`);
  assert.ok(linDe.formula.includes(','), `Expected German decimal comma in "${linDe.formula}"`);

  const mlDe = calculateMultiLevelRegression(
    pts,
    [
      { id: 'openai', label: 'OpenAI', color: '#10b981', data: openaiPts },
      { id: 'anthropic', label: 'Anthropic', color: '#f59e0b', data: anthropicPts },
    ],
    'loess',
    40,
    50,
    'de'
  );
  assert.equal(mlDe.curves.length, 2);
  assert.ok(
    mlDe.curves.every((c) => c.regression.formula.includes('Hersteller-Ebene')),
    `Expected localized Hersteller-Ebene formula`
  );
});

// 5. Safari-safe date parsing
runTest('parseIsoDateToUtcMs parses ISO and German dates safely and rejects invalid dates', () => {
  assert.equal(parseIsoDateToUtcMs('2025-03-15'), Date.UTC(2025, 2, 15));
  assert.equal(parseIsoDateToUtcMs('15.03.2025'), Date.UTC(2025, 2, 15));
  assert.ok(Number.isNaN(parseIsoDateToUtcMs('2025-02-30')));
  assert.ok(Number.isNaN(parseIsoDateToUtcMs('')));
  assert.ok(Number.isNaN(parseIsoDateToUtcMs(undefined)));
});

// 6. Favicon URL safety
runTest('isDirectFaviconImageUrl accepts safe HTTPS favicon URLs and rejects unsafe schemes', () => {
  assert.equal(isDirectFaviconImageUrl('https://spacexsi.com/favicon.png'), true);
  assert.equal(isDirectFaviconImageUrl('https://x.ai/favicon.ico'), true);
  assert.equal(isDirectFaviconImageUrl('javascript:alert(1)'), false);
  assert.equal(isDirectFaviconImageUrl('data:image/svg+xml,<svg/>'), false);
  assert.equal(isDirectFaviconImageUrl('x.ai'), false);
});

console.log('\nAll logic & parser verification tests passed.');
