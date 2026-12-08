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
  quoteSheetTitle,
  replaceAndInsertMultipleRows,
} from './googleSheetsService';

export function computeEstimatedNewScore(s: FutureEstimatedScores): number | null {
  const transformed: number[] = [];
  if (typeof s.iq === 'number' && Number.isFinite(s.iq)) {
    transformed.push(Math.max(0, Math.min(100, s.iq)));
  }
  if (typeof s.nonHallucination === 'number' && Number.isFinite(s.nonHallucination)) {
    transformed.push(Math.max(0, Math.min(100, s.nonHallucination)));
  }
  if (typeof s.scienceKnowledge === 'number' && Number.isFinite(s.scienceKnowledge)) {
    transformed.push(Math.max(0, Math.min(100, (s.scienceKnowledge + 100) / 2)));
  }
  if (typeof s.integrity === 'number' && Number.isFinite(s.integrity)) {
    transformed.push(Math.max(0, Math.min(100, (s.integrity + 300) / 4)));
  }
  if (typeof s.diagnostics === 'number' && Number.isFinite(s.diagnostics)) {
    transformed.push(Math.max(0, Math.min(100, s.diagnostics)));
  }
  if (typeof s.excelAnalyst === 'number' && Number.isFinite(s.excelAnalyst)) {
    transformed.push(Math.max(0, Math.min(100, s.excelAnalyst)));
  }
  if (typeof s.gdpx === 'number' && Number.isFinite(s.gdpx)) {
    transformed.push(Math.max(0, Math.min(100, s.gdpx)));
  }
  if (typeof s.vals === 'number' && Number.isFinite(s.vals)) {
    transformed.push(Math.max(0, Math.min(100, s.vals)));
  }
  if (transformed.length === 0) return null;
  const avg = transformed.reduce((acc, v) => acc + v, 0) / transformed.length;
  return Math.round(avg * 10) / 10;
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
 * - Writes flag + 🔮 name label, Company · Est. window, estimated YYYY-MM-DD release date, all 8 estimated
 *   benchmark scores, and Storyline (embedding the clickable rumor source URL while intentionally leaving
 *   Chat Link & API Link blank so Google Sheets' Top-30 ISURL(ChatLink) formula never pulls rumored models into Present!).
 * - Copies Col A (Logo), NEW Score, and Worst-Case Score formulas from the first real release row below.
 * - Styles the inserted Future block with a distinctive pale violet-silver tint, italic non-bold text,
 *   clean decimal formatting, and a silver-violet separator border below the block.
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
  const colNameLetter = columnIndexToA1(layout.colNameLabel);
  const colCreatorYearLetter = columnIndexToA1(layout.colCreatorYear);
  const colStorylineLetter = columnIndexToA1(layout.colStoryline);
  const colModelNameLetter = columnIndexToA1(layout.colModelName);
  const colReleaseDateLetter = columnIndexToA1(layout.colReleaseDate);
  const colModelCreatorLetter = columnIndexToA1(layout.colModelCreator);

  const benchmarkColPairs: Array<{
    key: keyof FutureEstimatedScores;
    colIdx: number;
    pattern: string;
  }> = [
    { key: 'iq', colIdx: layout.colActCodeReasonRaw ?? layout.colActCodeReason, pattern: '0.0' },
    { key: 'nonHallucination', colIdx: layout.colNonHallucinationRaw ?? layout.colNonHallucination, pattern: '0.0' },
    { key: 'scienceKnowledge', colIdx: layout.colScienceKnowledgeRaw ?? layout.colScienceKnowledge, pattern: '0.0' },
    { key: 'integrity', colIdx: layout.colIntegrityRaw ?? layout.colIntegrity, pattern: '0.0' },
    { key: 'diagnostics', colIdx: layout.colMedReasoningRaw ?? layout.colMedReasoning, pattern: '0.0' },
    { key: 'excelAnalyst', colIdx: layout.colExcelAgentRaw ?? layout.colExcelAgent, pattern: '0.0' },
    { key: 'gdpx', colIdx: layout.colTrickQuestionsRaw ?? layout.colTrickQuestions, pattern: '0.0' },
    { key: 'vals', colIdx: layout.colEconLegalRaw ?? layout.colEconLegal, pattern: '0.00' },
  ];

  const cellUpdates: CellUpdateSpec[] = [];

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

    // Write all 8 estimated benchmark scores (non-bold italic via rowStyle)
    for (const bm of benchmarkColPairs) {
      const val = rumor.estimatedScores?.[bm.key];
      if (typeof val === 'number' && Number.isFinite(val)) {
        cellUpdates.push({
          range: `${quotedTab}!${columnIndexToA1(bm.colIdx)}${rowNum}`,
          value: val,
        });
      }
    }
  });

  // Copy Col A (Logo formula) + NEW Score & Worst-Case composite formulas from the first released row below
  // (skip Col L Old Score because modern/future models don't use legacy benchmarks)
  const copyFormulaCols = Array.from(
    new Set([0, layout.colNewScore, layout.colWorstCaseScore].filter((c) => typeof c === 'number' && c >= 0))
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
          ...benchmarkColPairs.map((b) => ({ col0Based: b.colIdx, pattern: b.pattern })),
          { col0Based: layout.colNewScore, pattern: '0.0' },
          { col0Based: layout.colWorstCaseScore, pattern: '0.0' },
        ],
      },
    },
    accessToken
  );
}
