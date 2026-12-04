import assert from 'node:assert/strict';
import { FALLBACK_CSV_CONTENT } from '../src/data/rawCsvFallback';
import {
  buildScoreDatasetFromAll,
  detectSheetColumns,
  extractHeaderMetadataFromRows,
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
    integrity: 0,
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
runTest('Fallback CSV auto-detects Col G Integrity + Col AO Raw Integrity + Col Z MMMU-Pro and exposes 16 correlation dimensions', () => {
  const rows = parseCsvRows(FALLBACK_CSV_CONTENT);
  const layout = detectSheetColumns(rows);
  const headerMeta = extractHeaderMetadataFromRows(rows);
  const all = parseAllModelsFromRows(rows);

  assert.equal(layout.colIntegrity, 6);
  assert.equal(layout.colIntegrityRaw, 40);
  assert.equal(layout.colMmmuProOld, 25);
  assert.equal(layout.colApiModelName, 41);
  assert.equal(layout.colApiEndpointUrl, 43);
  assert.equal(headerMeta.categoryNames?.length, 8);
  assert.equal(headerMeta.retiredCategoryNames?.length, 5);
  assert.equal(RETIRED_TIMELINE_BENCHMARKS.length, 5);
  assert.equal(CORRELATION_DIMENSIONS.length, 16);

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
  assert.equal(headerMeta.retiredCategoryNames?.length, 5);
  assert.ok(headerMeta.retiredCategoryNames?.[4]?.toLowerCase().includes('plot reading'));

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
  // NEW = round((80 + 90 + 70 + 83.4 + 60 + 50 + 40 + 60) / 8) = round(66.675) = 67
  assert.equal(m.scoreNewCalculated, 67);
  // Worst-Case = round(((80 + 70 + 83.4 + 60 + 50 + 40 + 60) / 7) * 0.90) = round(57.008) = 57
  assert.equal(m.scoreWorstCaseCalculated, 57);
  // OLD = round((75 + 85 + 65 + 71.8335 + 39.996) / 5) = round(67.3659) = 67
  assert.equal(m.scoreOldCalculated, 67);
  // Weighted NEW score keeps 1-decimal precision (66.7)
  assert.equal(computeWeightedNewScore(m.rawScores, DEFAULT_BENCHMARK_WEIGHTS), 66.7);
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

console.log('\nAll logic & parser verification tests passed.');
