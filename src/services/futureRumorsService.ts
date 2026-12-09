import { ModelRecord, SheetColumnLayout } from '../types';
import {
  FutureEstimatedScores,
  FutureRumorModel,
  FutureRumorsReport,
  FutureRumorsResearchRequest,
  LabTrajectoryBaseline,
} from '../types/futureRumors';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { buildAuthJsonHeaders, parseMonitorJsonResponse } from './monitorApiClient';
import {
  CellUpdateSpec,
  columnIndexToA1,
  fetchSheetValues,
  quoteSheetTitle,
  replaceAndInsertMultipleRows,
} from './googleSheetsService';

function normalizeEstimatedScoreTo0100(
  key: keyof FutureEstimatedScores,
  val: number | null | undefined
): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  if (key === 'integrity' && val < 0) {
    return Math.round(Math.max(0, Math.min(100, (val + 300) / 4)) * 10) / 10;
  }
  return Math.max(0, Math.min(100, val));
}

export function computeEstimatedNewScore(s: FutureEstimatedScores): number | null {
  const weightedTerms: Array<{ val: number; weight: number }> = [];
  const add = (key: keyof FutureEstimatedScores, weight: number) => {
    const norm = normalizeEstimatedScoreTo0100(key, s[key]);
    if (norm !== null) {
      weightedTerms.push({ val: norm, weight });
    }
  };
  add('iq', 0.5);
  add('nonHallucination', 1.0);
  add('scienceKnowledge', 1.0);
  add('integrity', 1.0);
  add('diagnostics', 1.0);
  add('excelAnalyst', 1.0);
  add('gdpx', 1.0);
  add('vals', 0.5);

  const totalWeight = weightedTerms.reduce((acc, t) => acc + t.weight, 0);
  if (totalWeight <= 0) return null;
  const weightedSum = weightedTerms.reduce((acc, t) => acc + t.val * t.weight, 0);
  return Math.round((weightedSum / totalWeight) * 10) / 10;
}

/**
 * Removes legacy `ISNUMBER(SEARCH("🔮", x_lbl&""))` guards from existing Row 35 `=MAP(...)` formulas
 * so that future rumor rows written into the `Raw` columns automatically spill through the `=MAP(...)`
 * formulas in Row 35 without returning blank `""`.
 */
export function stripFutureEmojiSkipFromMapFormula(formula: string): string {
  if (!formula || !formula.includes('🔮')) return formula;
  return formula
    .replace(
      /OR\(\s*([A-Za-z0-9_]+="")\s*[,;]\s*ISNUMBER\(SEARCH\("🔮"\s*[,;]\s*[A-Za-z0-9_]+&""\)\)\s*\)/gi,
      '$1'
    )
    .replace(
      /ISNUMBER\(SEARCH\("🔮"\s*[,;]\s*[A-Za-z0-9_]+&""\)\)/gi,
      'FALSE'
    );
}

export async function requestFutureRumorsResearch(
  models: ModelRecord[],
  rawRows?: string[][],
  columnLayout?: SheetColumnLayout,
  targetCount = 10
): Promise<FutureRumorsReport> {
  const releasedModels = models
    .filter((m) => !m.isFuture)
    .sort((a, b) => (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999));

  // Collect already-released model names (newest first) so the researcher strictly excludes them
  const existingModelNames = releasedModels
    .map((m) => m.displayName || m.name)
    .filter(Boolean);

  // Build compact trajectory baselines (latest 2 frontier models per company, top 30 overall)
  const labTrajectories: LabTrajectoryBaseline[] = [];
  const countPerCompany = new Map<string, number>();
  const scoredRecent = [...releasedModels]
    .filter((m) => m.hasConcreteReleaseDate && (m.scoreNew ?? m.scoreNewReported ?? 0) > 0)
    .sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''));

  for (const m of scoredRecent) {
    const compKey = (m.companyName || '').toLowerCase();
    const seen = countPerCompany.get(compKey) ?? 0;
    if (seen >= 2) continue;
    countPerCompany.set(compKey, seen + 1);
    labTrajectories.push({
      modelName: m.displayName || m.name,
      companyName: m.companyName,
      releaseDate: m.releaseDate,
      scoreNew: m.scoreNew ?? m.scoreNewReported ?? null,
      scores: {
        iq: m.rawScores.actCodeReason,
        nonHallucination: m.rawScores.nonHallucination,
        scienceKnowledge: m.rawScores.scienceKnowledge,
        integrity: m.rawScores.integrity,
        diagnostics: m.rawScores.medReasoning,
        excelAnalyst: m.rawScores.excelAgent,
        gdpx: m.rawScores.trickQuestions,
        vals: m.rawScores.econLegal,
      },
    });
    if (labTrajectories.length >= 30) break;
  }

  // Extract optional existing Row 36 "Expectations for the next months" storyline note as extra watchlist context
  let existingExpectationsNote: string | undefined;
  if (rawRows && columnLayout) {
    const startIdx = Math.max(2, (columnLayout.historyStartRow || 36) - 1);
    for (let r = startIdx; r < Math.min(rawRows.length, startIdx + 5); r++) {
      const row = rawRows[r] || [];
      const b = (row[columnLayout.colNameLabel] || '').trim().toLowerCase();
      if (b.includes('expectations')) {
        const note = (row[columnLayout.colStoryline] || '').trim();
        if (note) existingExpectationsNote = note;
        break;
      }
    }
  }

  const payload: FutureRumorsResearchRequest = {
    existingModelNames,
    existingExpectationsNote,
    labTrajectories,
    targetCount,
  };

  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    '/api/future-rumors/research',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    110_000
  );

  const data = await parseMonitorJsonResponse<{ report?: FutureRumorsReport; error?: string }>(res);
  if (!data.report) {
    throw new Error(data.error || 'No future rumors report returned.');
  }
  return data.report;
}

/**
 * Finds any existing Future Rumor rows currently sitting directly above the first released History row,
 * so re-running the researcher can cleanly replace them without touching released models or Row 36's summary note.
 */
export function findExistingFutureRowRange(
  models: ModelRecord[],
  firstReleasedHistoryRow: number
): { startRow1Based: number; endRow1BasedInclusive: number; count: number } | null {
  const futureRows = models
    .filter(
      (m) =>
        Boolean(m.isFuture) &&
        typeof m.sheetRowNumber === 'number' &&
        m.sheetRowNumber < firstReleasedHistoryRow
    )
    .map((m) => m.sheetRowNumber as number)
    .sort((a, b) => a - b);

  if (futureRows.length === 0) return null;

  return {
    startRow1Based: futureRows[0],
    endRow1BasedInclusive: futureRows[futureRows.length - 1],
    count: futureRows.length,
  };
}

export interface WriteFutureRumorsToSheetParams {
  spreadsheetId: string;
  sheetId: number;
  sheetTitle: string;
  layout: SheetColumnLayout;
  firstReleasedHistoryRow: number;
  existingFutureRange: { startRow1Based: number; endRow1BasedInclusive: number; count: number } | null;
  replaceExisting: boolean;
  rumors: FutureRumorModel[];
  accessToken: string;
}

/**
 * Inserts the selected Future Rumor forecast models into Google Sheets directly above the newest released model.
 * - Inspects live formulas in the History header / anchor rows (e.g. Row 35) to detect which columns are
 *   controlled by spilling `=MAP(...)` / `=ARRAYFORMULA(...)` formulas.
 * - Never writes static values or copies per-row formulas into any column controlled by a Row 35 `=MAP(...)`
 *   formula (eliminating `#REF!` spill collisions at Row 37+). Instead, writes the 8 forecast scores into the
 *   non-formula `Raw` sidecar columns (and any non-MAP primary columns) so Row 35's `=MAP(...)` formulas
 *   automatically spill the 8 scores, Final Score, and Worst-Case Score through Row 37+.
 * - Also automatically upgrades any existing Row 35 `=MAP(...)` formulas that still contain the legacy
 *   `ISNUMBER(SEARCH("🔮", ...))` blanking guard so `🔮` rows pass their `Raw` values through seamlessly.
 */
export async function writeFutureRumorsToSheet(
  params: WriteFutureRumorsToSheetParams
): Promise<{ totalUpdatedCells: number; insertedStartRow: number; insertedEndRow: number }> {
  const {
    spreadsheetId,
    sheetId,
    sheetTitle,
    layout,
    firstReleasedHistoryRow,
    existingFutureRange,
    replaceExisting,
    rumors,
    accessToken,
  } = params;

  if (rumors.length === 0) {
    throw new Error('No future models selected to write.');
  }

  const deleteRange1Based =
    replaceExisting && existingFutureRange
      ? {
          startRow1Based: existingFutureRange.startRow1Based,
          endRow1BasedInclusive: existingFutureRange.endRow1BasedInclusive,
        }
      : null;

  const deletedCount = deleteRange1Based
    ? deleteRange1Based.endRow1BasedInclusive - deleteRange1Based.startRow1Based + 1
    : 0;
  const insertAtRow1Based = Math.max(
    layout.historyStartRow || 36,
    firstReleasedHistoryRow - deletedCount
  );

  const quotedTab = quoteSheetTitle(sheetTitle);
  const cellUpdates: CellUpdateSpec[] = [];

  // Inspect live formulas in header/anchor rows (Row 32 .. insertAtRow1Based - 1) to avoid #REF! collisions
  // with spilling =MAP(...) / =ARRAYFORMULA(...) / =BYROW(...) formulas anchored above Row 37.
  const spillingFormulaCols = new Set<number>();
  try {
    const formulaRows = await fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMULA');
    const scanStart0 = Math.max(0, (layout.historyStartRow || 36) - 5);
    const scanEnd0 = Math.min(formulaRows.length - 1, insertAtRow1Based - 2);
    for (let r0 = scanStart0; r0 <= scanEnd0; r0++) {
      const fRow = formulaRows[r0] || [];
      for (let c = 0; c < fRow.length; c++) {
        const cellFormula = (fRow[c] || '').trim();
        if (/^=\s*(MAP|ARRAYFORMULA|BYROW)\s*\(/i.test(cellFormula)) {
          spillingFormulaCols.add(c);
          if (cellFormula.includes('🔮')) {
            const upgraded = stripFutureEmojiSkipFromMapFormula(cellFormula);
            if (upgraded !== cellFormula) {
              cellUpdates.push({
                range: `${quotedTab}!${columnIndexToA1(c)}${r0 + 1}`,
                value: upgraded,
              });
            }
          }
        }
      }
    }
  } catch {
    // If formula inspection fails, fall back safely to writing only into Raw sidecar columns where available
  }

  const colNameLetter = columnIndexToA1(layout.colNameLabel);
  const colCreatorYearLetter = columnIndexToA1(layout.colCreatorYear);
  const colStorylineLetter = columnIndexToA1(layout.colStoryline);
  const colModelNameLetter = columnIndexToA1(layout.colModelName);
  const colReleaseDateLetter = columnIndexToA1(layout.colReleaseDate);
  const colModelCreatorLetter = columnIndexToA1(layout.colModelCreator);

  const benchmarkSpecs: Array<{
    key: keyof FutureEstimatedScores;
    liveCol: number;
    rawCol: number | undefined;
    pattern: string;
    isIntegrity?: boolean;
  }> = [
    { key: 'iq', liveCol: layout.colActCodeReason, rawCol: layout.colActCodeReasonRaw, pattern: '0.0' },
    { key: 'nonHallucination', liveCol: layout.colNonHallucination, rawCol: layout.colNonHallucinationRaw, pattern: '0.0' },
    { key: 'scienceKnowledge', liveCol: layout.colScienceKnowledge, rawCol: layout.colScienceKnowledgeRaw, pattern: '0.0' },
    {
      key: 'integrity',
      liveCol: layout.colIntegrity,
      rawCol: layout.colIntegrityRaw !== layout.colIntegrity ? layout.colIntegrityRaw : undefined,
      pattern: '0.0',
      isIntegrity: true,
    },
    { key: 'diagnostics', liveCol: layout.colMedReasoning, rawCol: layout.colMedReasoningRaw, pattern: '0.0' },
    { key: 'excelAnalyst', liveCol: layout.colExcelAgent, rawCol: layout.colExcelAgentRaw, pattern: '0.0' },
    { key: 'gdpx', liveCol: layout.colTrickQuestions, rawCol: layout.colTrickQuestionsRaw, pattern: '0.0' },
    { key: 'vals', liveCol: layout.colEconLegal, rawCol: layout.colEconLegalRaw, pattern: '0.00' },
  ];

  const formattedBenchmarkCols = new Map<number, string>();

  rumors.forEach((rumor, idx) => {
    const rowNum = insertAtRow1Based + idx;
    const cleanFlag = (rumor.flag || '').trim();
    const nameLabel = `${cleanFlag ? `${cleanFlag} ` : ''}🔮 ${rumor.modelName.trim()}`;
    const windowTag = rumor.expectedWindow.trim()
      ? `Est. ${rumor.expectedWindow.trim()}`
      : rumor.estimatedReleaseDate
      ? `Est. ${rumor.estimatedReleaseDate.slice(0, 7)}`
      : 'Forecast';
    const creatorWindow = `${rumor.companyName.trim()} · ${windowTag}`;

    const sourceSuffix = rumor.sourceUrl.trim()
      ? ` [${rumor.sourceName.trim() || 'Source'}: ${rumor.sourceUrl.trim()}]`
      : rumor.sourceName.trim()
      ? ` [${rumor.sourceName.trim()}]`
      : '';
    const storylineWithSource = `[Prognose] ${rumor.storyline.trim()}${sourceSuffix}`;

    cellUpdates.push(
      { range: `${quotedTab}!${colNameLetter}${rowNum}`, value: nameLabel },
      { range: `${quotedTab}!${colCreatorYearLetter}${rowNum}`, value: creatorWindow },
      { range: `${quotedTab}!${colStorylineLetter}${rowNum}`, value: storylineWithSource },
      { range: `${quotedTab}!${colModelNameLetter}${rowNum}`, value: rumor.modelName.trim() },
      { range: `${quotedTab}!${colModelCreatorLetter}${rowNum}`, value: rumor.companyName.trim() }
    );

    if (/^\d{4}-\d{2}-\d{2}$/.test((rumor.estimatedReleaseDate || '').trim())) {
      cellUpdates.push({
        range: `${quotedTab}!${colReleaseDateLetter}${rowNum}`,
        value: rumor.estimatedReleaseDate.trim(),
      });
    }

    // Write estimated benchmark scores strictly into non-MAP columns (Raw sidecar columns + any non-MAP primary column)
    for (const bm of benchmarkSpecs) {
      const norm0100 = normalizeEstimatedScoreTo0100(bm.key, rumor.estimatedScores?.[bm.key]);
      if (norm0100 === null) continue;

      const hasDistinctRaw = typeof bm.rawCol === 'number' && bm.rawCol >= 0 && bm.rawCol !== bm.liveCol;
      if (hasDistinctRaw && !spillingFormulaCols.has(bm.rawCol!)) {
        // Integrity Raw lives on [-300, +100] so the Row 35 MAP formula `(x_raw + 300) / 4` outputs `norm0100`
        const rawScaleValue = bm.isIntegrity
          ? Math.round((4 * norm0100 - 300) * 10) / 10
          : norm0100;
        cellUpdates.push({
          range: `${quotedTab}!${columnIndexToA1(bm.rawCol!)}${rowNum}`,
          value: rawScaleValue,
        });
        formattedBenchmarkCols.set(bm.rawCol!, bm.pattern);
      }

      if (typeof bm.liveCol === 'number' && bm.liveCol >= 0 && !spillingFormulaCols.has(bm.liveCol)) {
        cellUpdates.push({
          range: `${quotedTab}!${columnIndexToA1(bm.liveCol)}${rowNum}`,
          value: norm0100,
        });
        formattedBenchmarkCols.set(bm.liveCol, bm.pattern);
      }
    }
  });

  // Copy Col A (Logo formula) + Final Score & Worst-Case composite formulas from the first released row below
  // ONLY for columns that are NOT driven by a spilling Row 35 `=MAP(...)` formula!
  const copyFormulaCols = Array.from(
    new Set(
      [0, layout.colNewScore, layout.colWorstCaseScore].filter(
        (c) => typeof c === 'number' && c >= 0 && !spillingFormulaCols.has(c)
      )
    )
  );

  const maxStyledCol = Math.max(
    layout.colModelCreator + 1,
    layout.colReleaseDate + 1,
    layout.colStoryline + 1,
    layout.colWorstCaseScore + 1,
    30
  );

  return replaceAndInsertMultipleRows(
    spreadsheetId,
    sheetId,
    {
      deleteRange1Based,
      insertAtRow1Based,
      rowCount: rumors.length,
      copyFormulaColsFromRowBelow: copyFormulaCols,
      cellUpdates,
      rowStyle: {
        maxColumnExclusive: maxStyledCol,
        // Pale silver-lavender tint (#F1EEFC) so Future Forecast rows stand out immediately in Google Sheets
        backgroundColor: { red: 0.945, green: 0.933, blue: 0.988 },
        // Deep muted indigo-violet text + italic non-bold (clearly marks estimates vs bold official scores)
        textForegroundColor: { red: 0.28, green: 0.21, blue: 0.54 },
        italic: true,
        bold: false,
        bottomSeparatorBorderColor: { red: 0.55, green: 0.46, blue: 0.88 },
        numberFormatCols: [
          ...Array.from(formattedBenchmarkCols.entries()).map(([col0Based, pattern]) => ({
            col0Based,
            pattern,
          })),
          { col0Based: layout.colNewScore, pattern: '0.0' },
          { col0Based: layout.colWorstCaseScore, pattern: '0.0' },
        ],
      },
    },
    accessToken
  );
}
