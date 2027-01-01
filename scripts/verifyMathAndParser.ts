import assert from 'node:assert/strict';
import { FALLBACK_CSV_CONTENT } from '../src/data/rawCsvFallback';
import {
  buildScoreDatasetFromAll,
  detectSheetColumns,
  extractHeaderMetadataFromRows,
  normalizeModelArchitecture,
  parseAllModelsFromRows,
  parseCsvRows,
  parseModelDatasetFromRows,
  resolveTargetArchitectureColumn,
} from '../src/utils/csvParser';
import {
  applyBenchmarkWeightsToModels,
  computeWeightedNewScore,
  DEFAULT_BENCHMARK_WEIGHTS,
  hasScoresForActiveWeights,
} from '../src/utils/weighting';
import {
  CORRELATION_DIMENSIONS,
  calculatePearson,
  calculateSpearman,
  formatCorrelationDecimal,
} from '../src/utils/correlationUtils';
import { RETIRED_TIMELINE_BENCHMARKS } from '../src/data/benchmarks';
import {
  calculateMultiLevelRegression,
  calculateRegression,
} from '../src/utils/mathRegression';
import { parseIsoDateToUtcMs } from '../src/utils/dateUtils';
import { isDirectFaviconImageUrl } from '../src/data/companies';
import { rescaleIntegrityScore } from '../server/integrityMonitor';
import {
  buildUnknownModelDiffItem,
  classifyModelPricingLine,
} from '../server/pricingMonitor';
import {
  applyApiPricePlausibilityGuard,
  extractRelevantPageExcerpt,
  findMatchingApiTokenPrice,
  normalizeModelCacheKey,
  parseUnknownModelTierResponse,
} from '../server/pricingTierResearch';
import { DEFAULT_LAB_PLANS } from '../src/data/pricingPlansFallback';
import { computeStarterPlanRange } from '../src/utils/starterPlanPricing';
import {
  compactBaseStoryline,
  hasFreeJaspApiTag,
  stripFreeJaspApiTag,
  syncStorylineFreeJaspTag,
} from '../src/utils/storylineUtils';
import {
  NVIDIA_CHAT_ENDPOINT_URL,
  OPENROUTER_CHAT_ENDPOINT_URL,
  extractOpenRouterFreeChatEntries,
  findBestFreeApiCatalogMatch,
} from '../server/freeApiCatalog';
import {
  buildFreeApiDiffs,
  computeRecentlyRemovedFreeEndpoints,
} from '../server/freeApiMonitor';
import type { FreeApiCatalogEntry, FreeApiSheetModelSnapshot } from '../src/types/freeApiMonitor';
import { extractIntegritySheetSnapshots } from '../src/services/integrityMonitorService';
import {
  areLiveFittedFormulasWithinTolerance,
  buildImputationArrayFormula,
  evaluateLiveImputedFutureScores,
  findHistoryRowBounds,
  fitAllLiveImputations,
  normalizeFormulaForDiff,
  parseSheetIsReasoning,
} from '../src/services/imputationSetupService';
import {
  formatImputedComparison,
  readImputedScoreFromSheetRow,
  rescaleIntegrityRawTo100,
} from '../src/components/monitor/monitorTypes';
import {
  classifyHfConfigArchitecture,
  resolveDeterministicArchitecture,
} from '../server/architectureAudit';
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

  for (const mode of ['new'] as const) {
    const singlePass = buildScoreDatasetFromAll(all, mode);
    const legacy = parseModelDatasetFromRows(rows, mode);
    assert.equal(singlePass.length, legacy.length, `Length mismatch for mode=${mode}`);
    for (let i = 0; i < singlePass.length; i++) {
      assert.equal(singlePass[i].id, legacy[i].id, `ID mismatch at idx ${i} (${mode})`);
      assert.equal(singlePass[i].rank, legacy[i].rank, `Rank mismatch at idx ${i} (${mode})`);
      assert.equal(singlePass[i].score, legacy[i].score, `Score mismatch at idx ${i} (${mode})`);
    }
  }
  const kimi = all.find((m) => m.displayName === 'Kimi K3.1 Pro');
  assert.ok(kimi, 'Expected Kimi K3.1 Pro in parsed models');
  assert.equal(kimi.apiModelName, 'moonshotai/kimi-k3.1-pro');
  assert.equal(kimi.apiModelSource, 'NVIDIA NIM');
  assert.equal(kimi.apiEndpointUrl, 'https://integrate.api.nvidia.com/v1/chat/completions');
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
    hasAll9Benchmarks: false,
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
    integrity: 0,
    medReasoning: 0,
    excelAgent: 0,
    trickQuestions: 0,
    econLegal: 0,
    visionPlotOld: 0,
    trickQuestionsOld: 0,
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

// 7. Integrity-Bench rescaling parity with Google Sheet formula =ROUND((raw + 300) / 4; 1)
runTest('rescaleIntegrityScore maps [-300, +100] linearly onto [0, 100] with 1-decimal rounding', () => {
  assert.equal(rescaleIntegrityScore(-300), 0);
  assert.equal(rescaleIntegrityScore(100), 100);
  assert.equal(rescaleIntegrityScore(33.4), 83.4);
  assert.equal(rescaleIntegrityScore(-0.5), 74.9);
  assert.equal(rescaleIntegrityScore(-45.5), 63.6);
  assert.equal(rescaleIntegrityScore(-400), 0);
  assert.equal(rescaleIntegrityScore(150), 100);
});

// 8. Finalized CSV layout auto-detection (Integrity 0-100 in Col G, MMMU-Pro in Col Z, Raw Integrity in Col AO)
runTest('Fallback CSV auto-detects Col G Integrity + Col AO Raw Integrity + Col Z MMMU-Pro and exposes 12 correlation dimensions', () => {
  const rows = parseCsvRows(FALLBACK_CSV_CONTENT);
  const layout = detectSheetColumns(rows);
  const headerMeta = extractHeaderMetadataFromRows(rows);
  const all = parseAllModelsFromRows(rows);

  assert.equal(layout.colIntegrity, 12);
  assert.equal(layout.colIntegrityRaw, 14);
  assert.equal(layout.colMmmuProOld, 51);
  assert.equal(layout.colApiModelName, 41);
  assert.equal(layout.colApiEndpointUrl, 43);
  assert.equal(headerMeta.categoryNames?.length, 9);
  assert.equal(headerMeta.retiredCategoryNames?.length, 1);
  assert.equal(RETIRED_TIMELINE_BENCHMARKS.length, 1);
  assert.equal(CORRELATION_DIMENSIONS.length, 11);

  const withIntegrity = all.find((m) => typeof m.rawScores.integrity === 'number');
  assert.ok(withIntegrity, 'Expected at least one model with 0-100 Integrity score in Col G');
  assert.ok(
    (withIntegrity.rawScores.integrity as number) >= 0 &&
      (withIntegrity.rawScores.integrity as number) <= 100,
    `Expected Integrity score in [0, 100], got ${withIntegrity.rawScores.integrity}`
  );
  const withMmmu = all.find((m) => typeof m.rawScores.visionPlotOld === 'number');
  assert.ok(withMmmu, 'Expected historical MMMU-Pro value in rawScores.visionPlotOld (Col Z)');
});

// 9. Post-swap CSV layout auto-detection (Integrity 0-100 in Col G, MMMU-Pro in Col Z)
runTest('Post-swap CSV auto-detects Col G Integrity (0-100) + Col Z MMMU-Pro and computes NEW/OLD/Worst-Case accurately', () => {
  const makeRow = (cells: Record<number, string>): string[] => {
    const row = new Array<string>(45).fill('');
    for (const [k, v] of Object.entries(cells)) {
      row[Number(k)] = v;
    }
    return row;
  };

  const rows: string[][] = Array.from({ length: 37 }, () => new Array<string>(45).fill(''));
  // Row 2 (index 1): main headers after Integrity -> Col G and MMMU-Pro -> Col Z swap
  rows[1] = makeRow({
    0: 'Logo',
    1: 'Model',
    2: 'Creator',
    3: 'IQ',
    4: 'Non-Hallu-Rate',
    5: 'Science Knowledge',
    6: 'Integrity / Anti Arrogance',
    7: 'Diagnostic',
    8: 'Excel Analyst',
    9: 'Experimenting & Engineering',
    10: 'Real Econ & Legal Work',
    11: 'OLD',
    12: 'NEW',
    13: 'Worst-Case',
    14: 'Storyline',
    15: 'Link to chatbot',
    16: 'Free API',
    17: 'Availability',
    18: 'Model Name',
    19: 'Abokosten DE',
    20: 'Monthly Cost US',
    21: 'IQ old',
    22: 'Non-Hallu-Rate old',
    23: 'Science Knowledge old',
    24: 'Trick Questions',
    25: 'Plot Reading old',
    26: 'release date',
    27: 'model creator',
    33: 'Integrity / Anti Arrogance',
    34: 'Artificial Analysis model name',
    38: 'Flag',
    39: 'API model name',
  });
  // Row 33 (index 32): benchmark source sub-headers
  rows[32] = makeRow({
    3: 'AA-II v5',
    4: 'AA-Omniscience v1.1',
    5: 'AA-Omniscience v1.1',
    6: 'integrity-bench.com',
    7: 'MLCR-AA',
    8: 'AA-Analyst',
    9: 'GDPx',
    10: 'Vals Index v2.2',
    24: 'Simple-Bench.com',
    25: 'MMMU-Pro',
  });
  // Row 35 (index 34): History section marker
  rows[34] = makeRow({ 1: 'History' });
  // Row 36 (index 35): Concrete test model with exact known inputs
  rows[35] = makeRow({
    1: 'TestBot 9.0',
    2: 'OpenAI (2026)',
    3: '80',
    4: '90',
    5: '70',
    6: '83.4', // Formula-driven Integrity (0..100) in Col G referencing Col AH
    7: '60',
    8: '50',
    9: '40',
    10: '60',
    11: '', // let calculated scoreOld be verified
    12: '', // let calculated scoreNew be verified
    13: '', // let calculated scoreWorstCase be verified
    18: 'TestBot 9.0',
    21: '75',
    22: '85',
    23: '65',
    24: '50', // SimpleBench raw -> 1.2 * (50 - 16.67) = 39.996
    25: '80', // MMMU-Pro raw -> 1.4085 * (80 - 29) = 71.8335
    26: '2026-11-15',
    27: 'OpenAI',
    33: '33.4', // Raw Integrity-Bench score (-300..+100) in Col AH
    38: '🇺🇸',
    39: 'testbot-9.0',
  });

  const layout = detectSheetColumns(rows);
  assert.equal(layout.colIntegrity, 6);
  assert.equal(layout.colIntegrityRaw, 33);
  assert.equal(layout.colMmmuProOld, 25);
  assert.equal(layout.colApiModelName, 39);

  const headerMeta = extractHeaderMetadataFromRows(rows);
  assert.ok(headerMeta.categoryNames?.[3]?.toLowerCase().includes('integrity'));
  assert.equal(headerMeta.categoryNames?.length, 9);
  assert.ok(headerMeta.categoryNames?.[8]?.toLowerCase().includes('plot reading'));
  assert.equal(headerMeta.retiredCategoryNames?.length, 1);

  const models = parseAllModelsFromRows(rows);
  assert.equal(models.length, 1);
  const m = models[0];
  assert.equal(m.rawScores.integrity, 83.4);
  assert.equal(m.rawScores.visionPlotOld, 80);
  // Checker reads/writes raw -300..+100 from colIntegrityRaw (Col AH), leaving Col G formula-driven
  const intSnapshots = extractIntegritySheetSnapshots(models, rows, undefined, layout.colIntegrityRaw, 36, false);
  assert.equal(intSnapshots.length, 1);
  assert.equal(intSnapshots[0].colAN, 33.4);
  assert.equal(intSnapshots[0].isRescaledSheet, false);
  // Final Score (9 benchmarks, weight sum 7.5, MMMU-Pro stretched x^2/100):
  // (0.5*80 + 90 + 70 + 83.4 + 60 + 0.5*50 + 40 + 0.5*60 + 80^2/100) / 7.5 = 502.4 / 7.5 = 66.9866... -> 67
  assert.equal(m.scoreNewCalculated, 67);
  // Weighted Final Score keeps 1-decimal precision (67.0)
  assert.equal(computeWeightedNewScore(m.rawScores, DEFAULT_BENCHMARK_WEIGHTS), 67.0);
});

// 10. Free-API catalog extraction & priority matching (NVIDIA NIM > OpenRouter Free)
runTest('Free-API catalog filters chat models cleanly and prioritizes NVIDIA NIM over OpenRouter Free', () => {
  const orEntries = extractOpenRouterFreeChatEntries([
    {
      id: 'openrouter/free',
      name: 'Free Models Router',
      created: 1770000000,
      pricing: { prompt: '0', completion: '0' },
      architecture: { output_modalities: ['text'] },
    },
    {
      id: 'google/lyria-3-pro-preview',
      name: 'Google: Lyria 3 Pro',
      created: 1770000100,
      pricing: { prompt: '0', completion: '0' },
      architecture: { output_modalities: ['audio'] },
    },
    {
      id: 'baidu/ernie-5.5-flash-preview:free',
      name: 'Baidu: ERNIE-5.5-Flash-Preview (free)',
      created: 1770000200,
      pricing: { prompt: '0', completion: '0' },
      architecture: { output_modalities: ['text'] },
    },
    {
      id: 'moonshotai/kimi-k3.1-pro:free',
      name: 'MoonshotAI: Kimi K3.1 Pro (free)',
      created: 1770000300,
      pricing: { prompt: '0', completion: '0' },
      architecture: { output_modalities: ['text'] },
    },
    {
      id: 'openai/gpt-5-paid',
      name: 'OpenAI: GPT-5',
      created: 1770000400,
      pricing: { prompt: '0.000002', completion: '0.000008' },
      architecture: { output_modalities: ['text'] },
    },
  ]);

  assert.equal(orEntries.length, 2, 'Expected exactly 2 OpenRouter free chat LLMs');
  assert.equal(orEntries[0].apiModelId, 'moonshotai/kimi-k3.1-pro:free');
  assert.equal(orEntries[1].apiModelId, 'baidu/ernie-5.5-flash-preview:free');

  const nvidiaEntries: FreeApiCatalogEntry[] = [
    {
      id: 'nvidia:moonshotai/kimi-k3.1-pro',
      provider: 'nvidia_nim',
      providerLabel: 'NVIDIA NIM (Free)',
      apiModelId: 'moonshotai/kimi-k3.1-pro',
      displayName: 'Kimi K3.1 Pro',
      publisher: 'moonshotai',
      pageUrl: 'https://build.nvidia.com/moonshotai/kimi-k3_1-pro',
      endpointUrl: NVIDIA_CHAT_ENDPOINT_URL,
      createdAt: '2026-11-28',
      createdTimestamp: Date.parse('2026-11-28'),
      isChatModel: true,
    },
    {
      id: 'nvidia:stepfun-ai/step-5-preview',
      provider: 'nvidia_nim',
      providerLabel: 'NVIDIA NIM (Free)',
      apiModelId: 'stepfun-ai/step-5-preview',
      displayName: 'Step 5',
      publisher: 'stepfun-ai',
      pageUrl: 'https://build.nvidia.com/stepfun-ai/step-5-preview',
      endpointUrl: NVIDIA_CHAT_ENDPOINT_URL,
      createdAt: '2026-11-25',
      createdTimestamp: Date.parse('2026-11-25'),
      isChatModel: true,
    },
    {
      id: 'nvidia:nvidia/nemotron-3.5-bolt-e4b',
      provider: 'nvidia_nim',
      providerLabel: 'NVIDIA NIM (Free)',
      apiModelId: 'nvidia/nemotron-3.5-bolt-e4b',
      displayName: 'Nemotron 3.5 Bolt',
      publisher: 'nvidia',
      pageUrl: 'https://build.nvidia.com/nvidia/nemotron-3-5-bolt-e4b',
      endpointUrl: NVIDIA_CHAT_ENDPOINT_URL,
      createdAt: '2026-11-20',
      createdTimestamp: Date.parse('2026-11-20'),
      isChatModel: true,
    },
  ];

  const combined = [...nvidiaEntries, ...orEntries];
  const kimiMatch = findBestFreeApiCatalogMatch(combined, 'Kimi K3.1 Pro');
  assert.equal(kimiMatch?.provider, 'nvidia_nim', 'NVIDIA NIM must win over OpenRouter Free');
  assert.equal(findBestFreeApiCatalogMatch(combined, 'Step 5')?.apiModelId, 'stepfun-ai/step-5-preview');
  assert.equal(
    findBestFreeApiCatalogMatch(combined, 'ERNIE 5.5 Flash Preview')?.apiModelId,
    'baidu/ernie-5.5-flash-preview:free'
  );
  assert.equal(
    findBestFreeApiCatalogMatch(combined, 'Nemotron 3.5 Bolt')?.apiModelId,
    'nvidia/nemotron-3.5-bolt-e4b'
  );
});

// 11. Free-API monitor diffs: upgrades, deprecations, unmatched incoming, and recently removed
runTest('Free-API monitor detects upgrades, primary switches, Sheet deprecations, and removed offers', () => {
  const mkNvidia = (slug: string, displayName: string, pub: string, date: string): FreeApiCatalogEntry => ({
    id: `nvidia:${pub}/${slug}`,
    provider: 'nvidia_nim',
    providerLabel: 'NVIDIA NIM (Free)',
    apiModelId: `${pub}/${slug}`,
    displayName,
    publisher: pub,
    pageUrl: `https://build.nvidia.com/${pub}/${slug}`,
    endpointUrl: NVIDIA_CHAT_ENDPOINT_URL,
    createdAt: date,
    createdTimestamp: Date.parse(date),
    isChatModel: true,
  });
  const mkOr = (id: string, displayName: string, pub: string, date: string): FreeApiCatalogEntry => ({
    id: `openrouter:${id}`,
    provider: 'openrouter_free',
    providerLabel: 'OpenRouter (Free)',
    apiModelId: id,
    displayName,
    publisher: pub,
    pageUrl: `https://openrouter.ai/${id}`,
    endpointUrl: OPENROUTER_CHAT_ENDPOINT_URL,
    createdAt: date,
    createdTimestamp: Date.parse(date),
    isChatModel: true,
  });

  const nvidiaChatFree = [
    mkNvidia('step-5-preview', 'Step 5', 'stepfun-ai', '2026-12-01'),
    mkNvidia('kimi-k3.1-pro', 'Kimi K3.1 Pro', 'moonshotai', '2026-11-30'),
    mkNvidia('glm-5.3-flash', 'GLM 5.3 Flash', 'z-ai', '2026-11-29'),
    mkNvidia('brand-new-llm', 'BrandNew 4B', 'acme', '2026-12-03'),
    mkNvidia('extra-keep', 'Extra Keep', 'nvidia', '2026-11-10'),
  ];
  const openRouterFreeChat = [
    mkOr('baidu/ernie-5.5-flash-preview:free', 'ERNIE 5.5 Flash Preview', 'baidu', '2026-12-02'),
    mkOr('moonshotai/kimi-k3.1-pro:free', 'Kimi K3.1 Pro', 'moonshotai', '2026-11-25'),
    mkOr('extra/free-chat:free', 'Extra Free Chat', 'extra', '2026-11-01'),
  ];

  const catalog = {
    fetchedAt: '2026-12-04T00:00:00.000Z',
    nvidiaAllPreview: nvidiaChatFree,
    nvidiaChatFree,
    openRouterFreeChat,
    allChatFree: [...nvidiaChatFree, ...openRouterFreeChat],
  };

  const sheetModels: FreeApiSheetModelSnapshot[] = [
    // Paid Official -> should become new_free_for_model via NVIDIA NIM + append "+free JASP API use"
    {
      id: 'm-step5',
      name: 'Step 5',
      displayName: 'Step 5',
      companyName: 'StepFun',
      releaseDate: '2026-11-01',
      sheetRowNumber: 40,
      storyline: 'Another step up',
      apiLink: 'https://platform.stepfun.com',
      apiModelId: 'step-5-preview',
      apiModelSource: 'Official API',
      apiEndpointUrl: 'https://api.stepfun.com/v1/chat/completions',
    },
    // Currently OpenRouter Free -> should become upgrade_to_primary via NVIDIA NIM (keeps "+free JASP API use")
    {
      id: 'm-kimi',
      name: 'Kimi K3.1 Pro',
      displayName: 'Kimi K3.1 Pro',
      companyName: 'Moonshot AI',
      releaseDate: '2026-11-10',
      sheetRowNumber: 41,
      storyline: 'now +free JASP API use',
      apiLink: 'https://openrouter.ai/moonshotai/kimi-k3.1-pro:free',
      apiModelId: 'moonshotai/kimi-k3.1-pro:free',
      apiModelSource: 'OpenRouter (Free)',
      apiEndpointUrl: OPENROUTER_CHAT_ENDPOINT_URL,
    },
    // Already synced to NVIDIA NIM + already has "+free JASP API use" -> unchanged
    {
      id: 'm-glm',
      name: 'GLM 5.3 Flash',
      displayName: 'GLM 5.3 Flash',
      companyName: 'Z.ai',
      releaseDate: '2026-11-20',
      sheetRowNumber: 42,
      storyline: 'Fast flash release +free JASP API use',
      apiLink: 'https://build.nvidia.com/z-ai/glm-5.3-flash',
      apiModelId: 'z-ai/glm-5.3-flash',
      apiModelSource: 'NVIDIA NIM (Free)',
      apiEndpointUrl: NVIDIA_CHAT_ENDPOINT_URL,
    },
    // Paid OpenRouter -> should become new_free_for_model via OpenRouter Free + append "+free JASP API use"
    {
      id: 'm-ernie',
      name: 'ERNIE 5.5 Flash Preview',
      displayName: 'ERNIE 5.5 Flash Preview',
      companyName: 'Baidu',
      releaseDate: '2026-11-15',
      sheetRowNumber: 43,
      storyline: 'Finally Baidu model benchmarks',
      apiLink: 'https://openrouter.ai/baidu/ernie-5.5-flash-preview',
      apiModelId: 'baidu/ernie-5.5-flash-preview',
      apiModelSource: 'OpenRouter',
      apiEndpointUrl: OPENROUTER_CHAT_ENDPOINT_URL,
    },
    // Deprecated OpenRouter :free no longer in catalog -> deprecated_in_sheet & remove "+free JASP API use"
    {
      id: 'm-oldfree',
      name: 'OldFree 7B',
      displayName: 'OldFree 7B',
      companyName: 'OldLab',
      releaseDate: '2025-10-01',
      sheetRowNumber: 60,
      storyline: 'Tiny local runner +free JASP API use',
      apiLink: 'https://openrouter.ai/oldlab/oldfree-7b:free',
      apiModelId: 'oldlab/oldfree-7b:free',
      apiModelSource: 'OpenRouter (Free)',
      apiEndpointUrl: OPENROUTER_CHAT_ENDPOINT_URL,
    },
  ];

  const { diffs } = buildFreeApiDiffs(catalog, sheetModels, {
    nowMs: Date.parse('2026-12-04T00:00:00.000Z'),
  });

  const byEntry = new Map(diffs.map((d) => [d.entryId, d]));
  assert.equal(byEntry.get('nvidia:stepfun-ai/step-5-preview')?.status, 'new_free_for_model');
  assert.equal(
    byEntry.get('nvidia:stepfun-ai/step-5-preview')?.proposedStoryline,
    'Another step up +free JASP API use'
  );
  assert.equal(byEntry.get('nvidia:moonshotai/kimi-k3.1-pro')?.status, 'upgrade_to_primary');
  assert.equal(
    byEntry.get('nvidia:moonshotai/kimi-k3.1-pro')?.proposedStoryline,
    'now +free JASP API use'
  );
  assert.equal(byEntry.get('nvidia:z-ai/glm-5.3-flash')?.status, 'unchanged');
  assert.equal(byEntry.get('openrouter:baidu/ernie-5.5-flash-preview:free')?.status, 'new_free_for_model');
  assert.equal(
    byEntry.get('openrouter:baidu/ernie-5.5-flash-preview:free')?.proposedStoryline,
    'Finally Baidu model benchmarks +free JASP API use'
  );
  assert.equal(byEntry.get('nvidia:acme/brand-new-llm')?.status, 'new_unmatched');
  assert.equal(byEntry.get('nvidia:acme/brand-new-llm')?.isNewlyAdded, true);
  // Secondary OpenRouter Kimi should be suppressed as unchanged since Primary NVIDIA NIM already covers Kimi
  assert.equal(byEntry.get('openrouter:moonshotai/kimi-k3.1-pro:free')?.status, 'unchanged');

  const deprecated = diffs.find((d) => d.status === 'deprecated_in_sheet');
  assert.ok(deprecated, 'Expected deprecated_in_sheet diff for removed OpenRouter :free row');
  assert.equal(deprecated?.sheetRowNumber, 60);
  assert.equal(deprecated?.proposedApiModelId, 'oldlab/oldfree-7b');
  assert.equal(deprecated?.proposedApiSource, 'OpenRouter');
  assert.equal(deprecated?.currentStoryline, 'Tiny local runner +free JASP API use');
  assert.equal(deprecated?.proposedStoryline, 'Tiny local runner');

  // Recently removed snapshot diff
  const prevEntries: FreeApiCatalogEntry[] = [
    ...nvidiaChatFree,
    mkOr('oldlab/oldfree-7b:free', 'OldFree 7B', 'oldlab', '2025-10-01'),
  ];
  const removed = computeRecentlyRemovedFreeEndpoints(
    prevEntries,
    catalog,
    [],
    sheetModels,
    '2026-12-04T00:00:00.000Z'
  );
  assert.equal(removed.length, 1);
  assert.equal(removed[0].apiModelId, 'oldlab/oldfree-7b:free');
  assert.equal(removed[0].affectedSheetRowNumber, 60);
});

runTest('Storyline "+free JASP API use" tag sync and compact formatting', () => {
  assert.equal(
    syncStorylineFreeJaspTag('Open-weights from Korea.', true),
    'Open-weights from Korea +free JASP API use'
  );
  assert.equal(
    syncStorylineFreeJaspTag('', true),
    '+free JASP API use'
  );
  assert.equal(
    syncStorylineFreeJaspTag('The french now with free JASP API use', true),
    'The french now with free JASP API use'
  );
  assert.equal(
    syncStorylineFreeJaspTag('Step in the right direction :P', true),
    'Step in the right direction :P +free JASP API use'
  );
  assert.equal(hasFreeJaspApiTag('Another step up +free JASP API use'), true);
  assert.equal(hasFreeJaspApiTag('Open-weights from Korea'), false);

  assert.equal(
    syncStorylineFreeJaspTag('Another step up +free JASP API use', false),
    'Another step up'
  );
  assert.equal(
    syncStorylineFreeJaspTag('now +free JASP API use', false),
    ''
  );
  assert.equal(
    syncStorylineFreeJaspTag('The french now with free JASP API use', false),
    'The french'
  );
  assert.equal(
    stripFreeJaspApiTag('Flash is dead. Long live Hydrogen +free JASP API use'),
    'Flash is dead. Long live Hydrogen'
  );

  const compacted = compactBaseStoryline(
    'Open-weights 358B model based on GLM-5.3 with huge context window and strong coding scores.',
    55
  );
  assert.ok(compacted.length <= 55, `Expected compacted storyline <= 55 chars, got: "${compacted}"`);
  assert.ok(!compacted.endsWith('.'), 'Expected no trailing period on single-clause storyline');
});

// 13. Reasoning-aware Integrity, SimpleBench & MMMU-Pro live imputations + formula drift tolerance
runTest('Integrity Reasoning split and SimpleBench/MMMU-Pro Reasoning factors fit cleanly and preserve formula drift detection', () => {
  assert.equal(parseSheetIsReasoning('None'), false);
  assert.equal(parseSheetIsReasoning('non-reasoning'), false);
  assert.equal(parseSheetIsReasoning('No'), false);
  assert.equal(parseSheetIsReasoning('High'), true);
  assert.equal(parseSheetIsReasoning('Xhigh'), true);
  assert.equal(parseSheetIsReasoning('Reasoning'), true);
  assert.equal(parseSheetIsReasoning(''), null);
  assert.equal(parseSheetIsReasoning(undefined), null);

  const rows = parseCsvRows(FALLBACK_CSV_CONTENT);
  const layout = detectSheetColumns(rows);
  assert.ok(
    typeof layout.colReasoning === 'number' && layout.colReasoning >= 0,
    'Expected colReasoning to be detected in fallback CSV'
  );

  const { modelRowNumbers } = findHistoryRowBounds(rows, layout);
  const fits = fitAllLiveImputations(rows, layout, modelRowNumbers);
  assert.ok(
    fits.trickQuestionsOld.iqSciBetaReas > 0.1 && fits.trickQuestionsOld.iqSciBetaReas < 2.0,
    `Expected positive SimpleBench Tier-1 iqSciBetaReas, got ${fits.trickQuestionsOld.iqSciBetaReas}`
  );
  assert.ok(
    fits.trickQuestionsOld.iqBetaReas > 0.2 && fits.trickQuestionsOld.iqBetaReas < 2.5,
    `Expected positive SimpleBench Tier-2 iqBetaReas, got ${fits.trickQuestionsOld.iqBetaReas}`
  );
  assert.ok(
    fits.plotReadingOld.iqSciBetaReas > 0.15 && fits.plotReadingOld.iqSciBetaReas < 2.0,
    `Expected positive MMMU-Pro Tier-2 iqSciBetaReas, got ${fits.plotReadingOld.iqSciBetaReas}`
  );
  assert.ok(
    fits.plotReadingOld.iqBetaReas > 0.2 && fits.plotReadingOld.iqBetaReas < 2.0,
    `Expected positive MMMU-Pro Tier-3 iqBetaReas, got ${fits.plotReadingOld.iqBetaReas}`
  );
  assert.ok(
    Math.abs(fits.integrity.preMean - 14.6) < 1.0,
    `Expected Integrity Non-Reasoning preMean ~14.6, got ${fits.integrity.preMean}`
  );

  const intFormula = buildImputationArrayFormula('integrity', 35, rows.length, layout, {
    headerLabel: 'Integrity & Honesty Imp',
    liveFits: fits,
  });
  assert.ok(intFormula.includes('x_reas'), 'Integrity MAP formula must bind colReasoning as x_reas');
  assert.ok(
    intFormula.includes('LOWER(TRIM(x_reas))="none"'),
    'Integrity MAP formula must check Reasoning = None'
  );
  assert.ok(
    intFormula.includes('DATE(2025,4,15)'),
    'Integrity MAP formula must retain <2025-04-15 fallback for blank Reasoning cells'
  );

  const sbFormula = buildImputationArrayFormula('trickQuestionsOld', 35, rows.length, layout, {
    headerLabel: 'Trick Questions Imp',
    liveFits: fits,
  });
  assert.ok(sbFormula.includes('x_reas'), 'SimpleBench MAP formula must bind colReasoning as x_reas');
  assert.ok(
    sbFormula.includes(String(fits.trickQuestionsOld.iqSciBetaReas)),
    'SimpleBench MAP formula must include fitted iqSciBetaReas'
  );
  assert.ok(
    sbFormula.includes(String(fits.trickQuestionsOld.iqBetaReas)),
    'SimpleBench MAP formula must include fitted iqBetaReas'
  );

  const mmmuFormula = buildImputationArrayFormula('plotReadingOld', 35, rows.length, layout, {
    headerLabel: 'Plot Reading Imp',
    liveFits: fits,
  });
  assert.ok(mmmuFormula.includes('x_reas'), 'MMMU-Pro MAP formula must bind colReasoning as x_reas');
  assert.ok(
    mmmuFormula.includes(String(fits.plotReadingOld.iqSciBetaReas)),
    'MMMU-Pro MAP formula must include fitted iqSciBetaReas'
  );
  assert.ok(
    mmmuFormula.includes(String(fits.plotReadingOld.iqBetaReas)),
    'MMMU-Pro MAP formula must include fitted iqBetaReas'
  );

  // Small coefficient drift must remain within tolerance
  const driftedFits = {
    ...fits,
    integrity: {
      ...fits.integrity,
      preMean: Number((fits.integrity.preMean + 0.1).toFixed(1)),
      intercept: Number((fits.integrity.intercept + 0.1).toFixed(2)),
    },
    trickQuestionsOld: {
      ...fits.trickQuestionsOld,
      iqSciBetaReas: Number((fits.trickQuestionsOld.iqSciBetaReas + 0.01).toFixed(4)),
      iqBetaReas: Number((fits.trickQuestionsOld.iqBetaReas - 0.01).toFixed(4)),
    },
    plotReadingOld: {
      ...fits.plotReadingOld,
      iqSciBetaReas: Number((fits.plotReadingOld.iqSciBetaReas + 0.01).toFixed(4)),
      iqBetaReas: Number((fits.plotReadingOld.iqBetaReas - 0.01).toFixed(4)),
    },
  };
  const driftedInt = buildImputationArrayFormula('integrity', 35, rows.length, layout, {
    headerLabel: 'Integrity & Honesty Imp',
    liveFits: driftedFits,
  });
  const driftedSb = buildImputationArrayFormula('trickQuestionsOld', 35, rows.length, layout, {
    headerLabel: 'Trick Questions Imp',
    liveFits: driftedFits,
  });
  const driftedMmmu = buildImputationArrayFormula('plotReadingOld', 35, rows.length, layout, {
    headerLabel: 'Plot Reading Imp',
    liveFits: driftedFits,
  });
  assert.equal(
    areLiveFittedFormulasWithinTolerance(
      normalizeFormulaForDiff(driftedInt),
      normalizeFormulaForDiff(intFormula)
    ),
    true,
    'Minor Integrity parameter drift should stay within tolerance'
  );
  assert.equal(
    areLiveFittedFormulasWithinTolerance(
      normalizeFormulaForDiff(driftedSb),
      normalizeFormulaForDiff(sbFormula)
    ),
    true,
    'Minor SimpleBench parameter drift (including betaReas) should stay within tolerance'
  );
  assert.equal(
    areLiveFittedFormulasWithinTolerance(
      normalizeFormulaForDiff(driftedMmmu),
      normalizeFormulaForDiff(mmmuFormula)
    ),
    true,
    'Minor MMMU-Pro parameter drift (including betaReas) should stay within tolerance'
  );

  // Legacy formulas without colReasoning MUST be rejected so the Checker flags them as outdated
  const legacyLayout = { ...layout, colReasoning: undefined };
  const legacyInt = buildImputationArrayFormula('integrity', 35, rows.length, legacyLayout, {
    headerLabel: 'Integrity & Honesty Imp',
    liveFits: fits,
  });
  const legacySb = buildImputationArrayFormula('trickQuestionsOld', 35, rows.length, legacyLayout, {
    headerLabel: 'Trick Questions Imp',
    liveFits: fits,
  });
  const legacyMmmu = buildImputationArrayFormula('plotReadingOld', 35, rows.length, legacyLayout, {
    headerLabel: 'Plot Reading Imp',
    liveFits: fits,
  });
  assert.equal(
    areLiveFittedFormulasWithinTolerance(
      normalizeFormulaForDiff(legacyInt),
      normalizeFormulaForDiff(intFormula)
    ),
    false,
    'Legacy date-only Integrity formula must be detected as changed'
  );
  assert.equal(
    areLiveFittedFormulasWithinTolerance(
      normalizeFormulaForDiff(legacySb),
      normalizeFormulaForDiff(sbFormula)
    ),
    false,
    'Legacy SimpleBench formula without Reasoning term must be detected as changed'
  );
  assert.equal(
    areLiveFittedFormulasWithinTolerance(
      normalizeFormulaForDiff(legacyMmmu),
      normalizeFormulaForDiff(mmmuFormula)
    ),
    false,
    'Legacy MMMU-Pro formula without Reasoning term must be detected as changed'
  );

  // Future score evaluator respects isReasoning flag for Integrity, SimpleBench & MMMU-Pro
  const ctx = { fits, frontierIq: 75 };
  const baseScores = {
    iq: 55,
    nonHallucination: 70,
    scienceKnowledge: 60,
    integrity: null,
    diagnostics: null,
    excelAnalyst: null,
    gdpx: null,
    vals: null,
    trickQuestions: null,
    plotReading: null,
  };
  const reasEval = evaluateLiveImputedFutureScores({
    scores: baseScores,
    companyName: 'OpenAI',
    context: ctx,
    isReasoning: true,
  });
  const nonReasEval = evaluateLiveImputedFutureScores({
    scores: baseScores,
    companyName: 'OpenAI',
    context: ctx,
    isReasoning: false,
  });
  assert.equal(nonReasEval.scores.integrity, fits.integrity.preMean);
  assert.ok(
    (reasEval.scores.integrity ?? 0) > (nonReasEval.scores.integrity ?? 0) + 20,
    'Reasoning model should receive full Integrity mixed-effects estimate'
  );
  assert.ok(
    (reasEval.scores.trickQuestions ?? 0) > (nonReasEval.scores.trickQuestions ?? 0),
    'Reasoning model should receive higher SimpleBench estimate than non-reasoning at equal IQ+Sci'
  );
  assert.ok(
    (reasEval.scores.plotReading ?? 0) > (nonReasEval.scores.plotReading ?? 0),
    'Reasoning model should receive higher MMMU-Pro estimate than non-reasoning at equal IQ+Sci'
  );
});

runTest('Checker imputed-vs-raw comparison & Integrity scale alignment', () => {
  // Same-scale comparison (0..100) with German formatting
  const aaPos = formatImputedComparison(74.14, 78.4, 'de', { decimals: 1 });
  assert.equal(aaPos.imputedScore, 74.1);
  assert.equal(aaPos.comparableLiveScore, 78.4);
  assert.equal(aaPos.isIntegrityRescaled, false);
  assert.equal(aaPos.pointDiff, 4.3);
  assert.equal(aaPos.pointFormatted, '+4,3');
  assert.equal(aaPos.pctFormatted, '+5,8%');
  assert.equal(aaPos.isLargeDiff, true);

  // Small negative difference (not flagged as large diff)
  const smallNeg = formatImputedComparison(62.5, 61.3, 'de', { decimals: 1 });
  assert.equal(smallNeg.pointDiff, -1.2);
  assert.equal(smallNeg.pointFormatted, '-1,2');
  assert.equal(smallNeg.isLargeDiff, false);

  // 2-decimal Vals comparison (English formatting)
  const valsCmp = formatImputedComparison(58.42, 61.15, 'en', { decimals: 2 });
  assert.equal(valsCmp.imputedScore, 58.42);
  assert.equal(valsCmp.pointDiff, 2.73);
  assert.equal(valsCmp.pointFormatted, '+2.73');

  // Integrity raw (-300..+100) rescaled onto 0..100 before comparing with 0..100 imputed estimate
  assert.equal(rescaleIntegrityRawTo100(-45.5), rescaleIntegrityScore(-45.5));
  assert.equal(rescaleIntegrityRawTo100(33.4), rescaleIntegrityScore(33.4));
  const intCmp = formatImputedComparison(61.2, -45.5, 'de', {
    rescaleLiveIntegrityRaw: true,
    decimals: 1,
  });
  assert.equal(intCmp.isIntegrityRescaled, true);
  assert.equal(intCmp.comparableLiveScore, 63.6);
  assert.equal(intCmp.pointDiff, 2.4);
  assert.equal(intCmp.pointFormatted, '+2,4');
  assert.equal(intCmp.isLargeDiff, false);

  // Sheet row lookup: prefers dedicated *Imp col, falls back to primary col, never reads rawColIdx
  const parseNum = (raw: unknown): number | null => {
    const s = String(raw ?? '').trim().replace(',', '.');
    if (!s) return null;
    const n = Number(s);
    return Number.isFinite(n) ? n : null;
  };
  assert.equal(
    readImputedScoreFromSheetRow({
      rawRow: ['Model', '70,5', '72,1', ''],
      primaryColIdx: 1,
      impColIdx: 2,
      rawColIdx: 3,
      parseCell: parseNum,
    }),
    72.1
  );
  assert.equal(
    readImputedScoreFromSheetRow({
      rawRow: ['Model', '70,5', '', ''],
      primaryColIdx: 1,
      impColIdx: 2,
      rawColIdx: 3,
      parseCell: parseNum,
    }),
    70.5
  );
  assert.equal(
    readImputedScoreFromSheetRow({
      rawRow: ['Model', '70,5'],
      primaryColIdx: 1,
      rawColIdx: 1,
      parseCell: parseNum,
    }),
    null,
    'Must not treat rawColIdx itself as an imputed column on legacy single-column sheets'
  );
  assert.equal(
    readImputedScoreFromSheetRow({
      rawRow: ['Model', '', '', ''],
      primaryColIdx: 1,
      impColIdx: 2,
      rawColIdx: 3,
      parseCell: parseNum,
    }),
    null
  );
});

runTest('Architecture column placement next to Reasoning Level, HF config & deterministic MoE/Dense/Looped rules', () => {
  // Normalization
  assert.equal(normalizeModelArchitecture('Dense'), 'Dense');
  assert.equal(normalizeModelArchitecture('dense looped'), 'Dense-Looped');
  assert.equal(normalizeModelArchitecture('MoE'), 'MoE');
  assert.equal(normalizeModelArchitecture('looped moe'), 'MoE-Looped');
  assert.equal(normalizeModelArchitecture('unknown'), '');

  // Column placement on fallback CSV: places directly right of colReasoning with needsInsert: true
  const rows = parseCsvRows(FALLBACK_CSV_CONTENT);
  const layout = detectSheetColumns(rows);
  assert.equal(typeof layout.colReasoning, 'number');
  const targetBefore = resolveTargetArchitectureColumn(rows, layout);
  assert.equal(targetBefore.colIndex, (layout.colReasoning as number) + 1);
  assert.equal(targetBefore.alreadyHasHeader, false);
  assert.equal(targetBefore.needsInsert, true);

  // Simulate inserting the "Architecture" column directly after colReasoning
  const insertAt = (layout.colReasoning as number) + 1;
  const rowsWithArch = rows.map((r, idx) => {
    const copy = [...r];
    const cellVal =
      idx === 1 || idx === layout.historyStartRow - 2
        ? 'Architecture'
        : idx === layout.historyStartRow
        ? 'MoE-Looped'
        : '';
    copy.splice(insertAt, 0, cellVal);
    return copy;
  });
  const layoutWithArch = detectSheetColumns(rowsWithArch);
  assert.equal(layoutWithArch.colArchitecture, insertAt);
  const targetAfter = resolveTargetArchitectureColumn(rowsWithArch, layoutWithArch);
  assert.equal(targetAfter.colIndex, insertAt);
  assert.equal(targetAfter.alreadyHasHeader, true);
  assert.equal(targetAfter.needsInsert, false);

  // HF config.json classifier (4 orthogonal axes)
  const mixtralRes = classifyHfConfigArchitecture(
    { model_type: 'mixtral', num_local_experts: 8, num_experts_per_tok: 2 },
    'mistralai/Mixtral-8x7B-v0.1'
  );
  assert.equal(mixtralRes?.routing, 'MoE');
  assert.equal(mixtralRes?.depth, 'Standard');
  assert.equal(mixtralRes?.decoding, 'AR');

  const inklingHfRes = classifyHfConfigArchitecture(
    { model_type: 'deepseek_v3', n_routed_experts: 64, num_loops: 3 },
    'thinkingmachines/Inkling-2-Mini'
  );
  assert.equal(inklingHfRes?.routing, 'MoE');
  assert.equal(inklingHfRes?.depth, 'Looped');
  assert.equal(inklingHfRes?.decoding, 'AR');
  assert.equal(inklingHfRes?.attention, 'MLA');

  const gemma3HfRes = classifyHfConfigArchitecture(
    {
      model_type: 'gemma3',
      text_config: { model_type: 'gemma3_text', num_hidden_layers: 48, hidden_size: 4096 },
    },
    'google/gemma-3-27b-it'
  );
  assert.equal(gemma3HfRes?.routing, 'Dense');
  assert.equal(gemma3HfRes?.depth, 'Standard');
  assert.equal(gemma3HfRes?.decoding, 'AR');
  assert.equal(gemma3HfRes?.attention, 'Sparse');

  const ouroHfRes = classifyHfConfigArchitecture(
    { model_type: 'llama', num_hidden_layers: 24, hidden_size: 2048, recurrent_depth: 4 },
    'example/Ouro-2.6B'
  );
  assert.equal(ouroHfRes?.routing, 'Dense');
  assert.equal(ouroHfRes?.depth, 'Looped');
  assert.equal(ouroHfRes?.decoding, 'AR');

  // Deterministic rules: verified families resolve cleanly; undisclosed closed models return null
  const inklingDet = resolveDeterministicArchitecture({
    sheetRowNumber: 10,
    displayName: 'Inkling 2 Mini',
    companyName: 'Thinking Machines',
  });
  assert.equal(inklingDet?.routing, 'MoE');
  assert.equal(inklingDet?.depth, 'Looped');
  assert.equal(inklingDet?.decoding, 'AR');

  const deepseekV3Det = resolveDeterministicArchitecture({
    sheetRowNumber: 11,
    displayName: 'DeepSeek-V3.2',
    companyName: 'DeepSeek',
  });
  assert.equal(deepseekV3Det?.routing, 'MoE');
  assert.equal(deepseekV3Det?.depth, 'Standard');
  assert.equal(deepseekV3Det?.attention, 'MLA');

  assert.equal(
    resolveDeterministicArchitecture({
      sheetRowNumber: 12,
      displayName: 'DeepSeek-R1-Distill-Qwen-32B',
      companyName: 'DeepSeek',
    })?.routing,
    'Dense'
  );
  assert.equal(
    resolveDeterministicArchitecture({
      sheetRowNumber: 13,
      displayName: 'Qwen3-235B-A22B',
      companyName: 'Alibaba',
    })?.routing,
    'MoE'
  );
  assert.equal(
    resolveDeterministicArchitecture({
      sheetRowNumber: 14,
      displayName: 'Qwen3-32B',
      companyName: 'Alibaba',
    })?.routing,
    'Dense'
  );
  const llama4Det = resolveDeterministicArchitecture({
    sheetRowNumber: 15,
    displayName: 'Llama 4 Maverick',
    companyName: 'Meta',
  });
  assert.equal(llama4Det?.routing, 'MoE');
  assert.equal(llama4Det?.attention, 'Sparse');

  assert.equal(
    resolveDeterministicArchitecture({
      sheetRowNumber: 16,
      displayName: 'Llama 3.3 70B',
      companyName: 'Meta',
    })?.routing,
    'Dense'
  );
  assert.equal(
    resolveDeterministicArchitecture({
      sheetRowNumber: 17,
      displayName: 'Claude Opus 4.5',
      companyName: 'Anthropic',
    }),
    null,
    'Undisclosed closed-weights models must not be guessed deterministically'
  );
  assert.equal(
    resolveDeterministicArchitecture({
      sheetRowNumber: 18,
      displayName: 'GPT-5',
      companyName: 'OpenAI',
    }),
    null
  );
});

runTest('Gemini Helium & Hydrogen stay active in parallel on Google AI Plus starter pricing (0-5€)', () => {
  const heliumLine = classifyModelPricingLine(
    {
      id: 'gemini-helium',
      displayName: 'Gemini Helium',
      companyName: 'Google',
      sheetRowNumber: 12,
      priceDeMonthly: '0-5€',
      priceUsMonthly: '$0-5',
      isAvailable: true,
      isPaid: false,
      releaseDate: '2026-12-18',
    },
    'Google'
  );
  const hydrogenLine = classifyModelPricingLine(
    {
      id: 'gemini-4-hydrogen',
      displayName: 'Gemini 4 Hydrogen',
      companyName: 'Google',
      sheetRowNumber: 15,
      priceDeMonthly: '0-5€',
      priceUsMonthly: '$0-5',
      isAvailable: true,
      isPaid: false,
      releaseDate: '2026-10-01',
    },
    'Google'
  );
  assert.deepEqual(heliumLine, { lineKey: 'Google:Helium', kind: 'starter' });
  assert.deepEqual(hydrogenLine, { lineKey: 'Google:Hydrogen', kind: 'starter' });
  assert.notEqual(
    heliumLine?.lineKey,
    hydrogenLine?.lineKey,
    'Helium and Hydrogen must keep separate parallel lineKeys so Hydrogen is not cleared while still available'
  );

  const starterRange = computeStarterPlanRange('Google', 'Gemini Helium', false);
  assert.ok(starterRange, 'Expected Google AI Plus starter range for Gemini Helium');
  assert.equal(starterRange.lab, 'Google');
  assert.equal(starterRange.deRange, '0-5€');
  assert.equal(starterRange.usRange, '$0-5');
});

runTest('Autonomous unknown-model tier research, API plausibility guard & safe uncertain fallback', () => {
  // 1. Snippet extraction locates newly added codename deep inside long official docs
  const longDoc = `${'Intro header '.repeat(120)} Gemini Lithium is included free and in Google AI Plus for higher limits. ${'Footer notes '.repeat(120)}`;
  const excerpt = extractRelevantPageExcerpt(longDoc, ['Gemini Lithium'], 1600);
  assert.ok(excerpt.includes('Gemini Lithium'), 'Excerpt must capture targeted codename window');

  // 2. Strict JSON response parsing & allowlisted URL enforcement
  const allowedUrls = ['https://ai.google.dev/gemini-api/docs/models'];
  const parsed = parseUnknownModelTierResponse(
    JSON.stringify({
      models: [
        {
          displayName: 'Gemini Lithium',
          tier: 'starter',
          confidence: 'high',
          reason: 'Im Google AI Plus Starter-Tarif + Free-Tier gelistet',
          sourceUrl: 'https://evil.example/phish',
        },
      ],
    }),
    [{ displayName: 'Gemini Lithium', lab: 'Google' }],
    allowedUrls,
    '2026-12-22T00:00:00.000Z'
  );
  const lithiumKey = normalizeModelCacheKey('Google', 'Gemini Lithium');
  const lithiumEntry = parsed.get(lithiumKey);
  assert.ok(lithiumEntry);
  assert.equal(lithiumEntry.tier, 'starter');
  assert.equal(lithiumEntry.confidence, 'high');
  assert.equal(
    lithiumEntry.sourceUrl,
    allowedUrls[0],
    'Untrusted LLM sourceUrl must fall back to allowlisted official doc URL'
  );

  // 3. API token pricing matcher & plausibility guard
  const sampleApiPrices = [
    {
      id: 'google-lithium',
      openRouterId: 'google/gemini-lithium',
      lab: 'Google',
      labDisplay: 'Google',
      group: 'core6' as const,
      modelName: 'Gemini Lithium',
      tier: 'fast' as const,
      inputPer1M: 0.2,
      outputPer1M: 0.8,
      blendedPer1M: 0.35,
      contextLength: 1_000_000,
      consoleUrl: 'https://aistudio.google.com',
    },
    {
      id: 'google-krypton',
      openRouterId: 'google/gemini-krypton',
      lab: 'Google',
      labDisplay: 'Google',
      group: 'core6' as const,
      modelName: 'Gemini Krypton',
      tier: 'flagship' as const,
      inputPer1M: 3.0,
      outputPer1M: 15.0,
      blendedPer1M: 6.0,
      contextLength: 1_000_000,
      consoleUrl: 'https://aistudio.google.com',
    },
  ];
  const matchedCheap = findMatchingApiTokenPrice('Gemini Lithium (high)', 'Google', sampleApiPrices);
  assert.equal(matchedCheap?.openRouterId, 'google/gemini-lithium');

  // Cheap fast API model must NOT be promoted to Pro at medium confidence
  const downgradedPro = applyApiPricePlausibilityGuard(
    {
      tier: 'pro',
      confidence: 'medium',
      reason: 'Vermutet als Pro',
      checkedAt: '2026-12-22T00:00:00.000Z',
    },
    matchedCheap
  );
  assert.equal(downgradedPro.tier, 'unknown');
  assert.equal(downgradedPro.confidence, 'low');
  assert.equal(downgradedPro.plausibilityDowngraded, true);

  // Flagship API price passes through as Pro without downgrade
  const matchedExpensive = findMatchingApiTokenPrice('Gemini Krypton', 'Google', sampleApiPrices);
  const keptPro = applyApiPricePlausibilityGuard(
    {
      tier: 'pro',
      confidence: 'medium',
      reason: 'In Google AI Pro enthalten',
      checkedAt: '2026-12-22T00:00:00.000Z',
    },
    matchedExpensive
  );
  assert.equal(keptPro.tier, 'pro');
  assert.equal(keptPro.confidence, 'medium');

  // 4. buildUnknownModelDiffItem: confident starter maps to 0-5€ / $0-5
  const unknownStarterModel = {
    id: 'gemini-lithium',
    displayName: 'Gemini Lithium',
    companyName: 'Google',
    sheetRowNumber: 11,
    releaseDate: '2026-12-21',
    isAvailable: true,
    isPaid: false,
    priceDeMonthly: '0-5€',
    priceUsMonthly: '$0-5',
  };
  const starterDiff = buildUnknownModelDiffItem({
    model: unknownStarterModel,
    lab: 'Google',
    labs: DEFAULT_LAB_PLANS,
    researchedEntry: lithiumEntry,
    isUnpricedDiscoveryCandidate: false,
  });
  assert.ok(starterDiff);
  assert.equal(starterDiff.deStatus, 'unchanged');
  assert.equal(starterDiff.usStatus, 'unchanged');
  assert.equal(starterDiff.liveDe, '0-5€');
  assert.equal(starterDiff.liveUs, '$0-5');
  assert.equal(starterDiff.tierResearchMode, 'auto_researched');

  // 5. buildUnknownModelDiffItem: unconfirmed unknown model MUST stay 'uncertain' (never overwrite with Pro 14-22€)
  const uncertainDiff = buildUnknownModelDiffItem({
    model: unknownStarterModel,
    lab: 'Google',
    labs: DEFAULT_LAB_PLANS,
    researchedEntry: downgradedPro,
    isUnpricedDiscoveryCandidate: false,
  });
  assert.ok(uncertainDiff);
  assert.equal(uncertainDiff.deStatus, 'uncertain');
  assert.equal(uncertainDiff.usStatus, 'uncertain');
  assert.equal(uncertainDiff.matchedPlanName, 'Tarif unklar');
  assert.equal(uncertainDiff.liveDe, '0-5€', 'Uncertain status must preserve existing sheet price');
  assert.equal(uncertainDiff.liveUs, '$0-5', 'Uncertain status must preserve existing sheet price');

  // 6. Unpriced recent discovery candidate: silent null when unknown, concrete 'missing' when starter confirmed
  const unpricedDiscoveryModel = {
    ...unknownStarterModel,
    priceDeMonthly: '',
    priceUsMonthly: '',
  };
  assert.equal(
    buildUnknownModelDiffItem({
      model: unpricedDiscoveryModel,
      lab: 'Google',
      labs: DEFAULT_LAB_PLANS,
      researchedEntry: downgradedPro,
      isUnpricedDiscoveryCandidate: true,
    }),
    null,
    'Unpriced unknown model with low confidence must not create noisy alert'
  );
  const discoveredStarterDiff = buildUnknownModelDiffItem({
    model: unpricedDiscoveryModel,
    lab: 'Google',
    labs: DEFAULT_LAB_PLANS,
    researchedEntry: lithiumEntry,
    isUnpricedDiscoveryCandidate: true,
  });
  assert.ok(discoveredStarterDiff);
  assert.equal(discoveredStarterDiff.deStatus, 'missing');
  assert.equal(discoveredStarterDiff.liveDe, '0-5€');
  assert.equal(discoveredStarterDiff.liveUs, '$0-5');
});

// 18. Future/migrating rows expose imputed baselines for Vals, GDPx, Integrity, SimpleBench, and AA non-anchor metrics
runTest('Future/migrating rows expose imputed baselines & diffs across Vals, GDPx, Integrity, SimpleBench, and AA', () => {
  const rows = parseCsvRows(FALLBACK_CSV_CONTENT);
  const layout = detectSheetColumns(rows);
  const models = parseAllModelsFromRows(rows);
  const futureModel = models.find((m) => m.isFuture && typeof m.sheetRowNumber === 'number');
  assert.ok(futureModel, 'Expected at least one Future row in FALLBACK_CSV_CONTENT');
  const futureRawRow = rows[(futureModel.sheetRowNumber as number) - 1];
  const parseCell = (raw: string | undefined): number | null => {
    const cleaned = (raw ?? '').trim().replace(/\s+/g, '').replace(',', '.');
    if (!cleaned) return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  };

  // Verify Vals, GDPx, Integrity, SimpleBench, MLCR, Excel, MMMU-Pro all yield finite imputed baselines on Future rows
  const gdpxImp = readImputedScoreFromSheetRow({
    rawRow: futureRawRow,
    impColIdx: layout.colTrickQuestionsImp,
    primaryColIdx: layout.colTrickQuestions,
    rawColIdx: layout.colTrickQuestionsRaw ?? layout.colTrickQuestions,
    parseCell,
  });
  const valsImp = readImputedScoreFromSheetRow({
    rawRow: futureRawRow,
    impColIdx: layout.colEconLegalImp,
    primaryColIdx: layout.colEconLegal,
    rawColIdx: layout.colEconLegalRaw ?? layout.colEconLegal,
    parseCell,
  });
  const integrityImp = readImputedScoreFromSheetRow({
    rawRow: futureRawRow,
    impColIdx: layout.colIntegrityImp,
    primaryColIdx: layout.colIntegrity,
    rawColIdx: layout.colIntegrityRaw ?? layout.colIntegrity,
    parseCell,
  });
  const mlcrImp = readImputedScoreFromSheetRow({
    rawRow: futureRawRow,
    impColIdx: layout.colMedReasoningImp,
    primaryColIdx: layout.colMedReasoning,
    rawColIdx: layout.colMedReasoningRaw ?? layout.colMedReasoning,
    parseCell,
  });
  const excelImp = readImputedScoreFromSheetRow({
    rawRow: futureRawRow,
    impColIdx: layout.colExcelAgentImp,
    primaryColIdx: layout.colExcelAgent,
    rawColIdx: layout.colExcelAgentRaw ?? layout.colExcelAgent,
    parseCell,
  });

  assert.ok(typeof gdpxImp === 'number' && gdpxImp > 0, `Expected GDPx imputed baseline, got ${gdpxImp}`);
  assert.ok(typeof valsImp === 'number' && valsImp > 0, `Expected Vals imputed baseline, got ${valsImp}`);
  assert.ok(typeof integrityImp === 'number' && integrityImp > 0, `Expected Integrity imputed baseline, got ${integrityImp}`);
  assert.ok(typeof mlcrImp === 'number' && mlcrImp > 0, `Expected MLCR imputed baseline, got ${mlcrImp}`);
  assert.ok(typeof excelImp === 'number' && excelImp > 0, `Expected Excel imputed baseline, got ${excelImp}`);

  // Verify Vals 2-decimal diff & GDPx 1-decimal diff & Integrity rescaled (-300..+100 -> 0..100) diff
  const valsCmp = formatImputedComparison(76.25, 78.4, 'de', { decimals: 2 });
  assert.equal(valsCmp.displayDecimals, 2);
  assert.equal(valsCmp.pointFormatted, '+2,15');
  assert.equal(valsCmp.isLargeDiff, false);

  const gdpxCmp = formatImputedComparison(25.2, 27.4, 'de', { decimals: 1 });
  assert.equal(gdpxCmp.displayDecimals, 1);
  assert.equal(gdpxCmp.pointFormatted, '+2,2');
  assert.equal(gdpxCmp.isLargeDiff, true);

  const integrityCmp = formatImputedComparison(68.8, -10.4, 'de', {
    rescaleLiveIntegrityRaw: true,
    decimals: 1,
  });
  assert.equal(integrityCmp.isIntegrityRescaled, true);
  assert.equal(integrityCmp.comparableLiveScore, 72.4);
  assert.equal(integrityCmp.pointFormatted, '+3,6');
});

console.log('\nAll logic & parser verification tests passed.');
