import { SheetColumnLayout } from '../types';
import { AaCheckReport } from '../types/aaMonitor';
import { GdpxCheckReport } from '../types/gdpxMonitor';
import { IntegrityCheckReport } from '../types/integrityMonitor';
import { ValsCheckReport } from '../types/valsMonitor';
import { detectSheetColumns } from '../utils/csvParser';
import {
  a1ColToIndex,
  applyImputationColumnFormatting,
  batchUpdateCellsGrid,
  columnIndexToA1,
  ColumnInsertSpec,
  fetchSheetGridWithFormatting,
  fetchSheetValues,
  fetchSpreadsheetMetadata,
  GridRangeCellBlock,
  ImputationColumnFormatSpec,
  insertColumnsBatch,
} from './googleSheetsService';

export type ImputationVariableKey =
  | 'vals'
  | 'dataAnalysis'
  | 'gdpx'
  | 'iq'
  | 'nonHallu'
  | 'science'
  | 'integrity'
  | 'diagnostics'
  | 'trickQuestionsOld'
  | 'plotReadingOld';

export interface ImputationVariableSpec {
  key: ImputationVariableKey;
  group: 'primary' | 'prepared';
  labelDe: string;
  labelEn: string;
  impHeader: string;
  rawHeader: string;
  sourceLabelRaw: string;
  numberFormatPattern: string;
  decimals: number;
  loocvSummaryDe: string;
  loocvSummaryEn: string;
  qualityTier: 'excellent' | 'good' | 'moderate';
  defaultWriteFormula: boolean;
  getPrimaryCol: (layout: SheetColumnLayout) => number;
  getImpCol: (layout: SheetColumnLayout) => number | undefined;
  getRawCol: (layout: SheetColumnLayout) => number | undefined;
}

export const IMPUTATION_VARIABLE_SPECS: ImputationVariableSpec[] = [
  {
    key: 'iq',
    group: 'prepared',
    labelDe: 'IQ (AA Intelligence Index v5)',
    labelEn: 'IQ (AA Intelligence Index v5)',
    impHeader: 'IQ Imp',
    rawHeader: 'IQ Raw',
    sourceLabelRaw: 'AA-Intelligence-Index v5 (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'n=59 · LOOCV R²=0,94 · MAE 2,8 (IQ old quadratisch)',
    loocvSummaryEn: 'n=59 · LOOCV R²=0.94 · MAE 2.8 (IQ old quadratic)',
    qualityTier: 'excellent',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colActCodeReason,
    getImpCol: (l) => l.colActCodeReasonImp,
    getRawCol: (l) => l.colActCodeReasonRaw,
  },
  {
    key: 'nonHallu',
    group: 'prepared',
    labelDe: 'Non-Hallucination-Rate (v1.1)',
    labelEn: 'Non-Hallucination-Rate (v1.1)',
    impHeader: 'Non-Hallu Imp',
    rawHeader: 'Non-Hallu Raw',
    sourceLabelRaw: 'AA-Omniscience v1.1 (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'n=59 · LOOCV R²=0,95 · MAE 3,9 (Non-Hallu old)',
    loocvSummaryEn: 'n=59 · LOOCV R²=0.95 · MAE 3.9 (Non-Hallu old)',
    qualityTier: 'excellent',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colNonHallucination,
    getImpCol: (l) => l.colNonHallucinationImp,
    getRawCol: (l) => l.colNonHallucinationRaw,
  },
  {
    key: 'science',
    group: 'prepared',
    labelDe: 'Scientific Knowledge (v1.1)',
    labelEn: 'Scientific Knowledge (v1.1)',
    impHeader: 'Scientific Know Imp',
    rawHeader: 'Scientific Know Raw',
    sourceLabelRaw: 'AA-Omniscience Accuracy v1.1 (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'n=59 · LOOCV R²=0,92 · MAE 2,7 (Science old + IQ)',
    loocvSummaryEn: 'n=59 · LOOCV R²=0.92 · MAE 2.7 (Science old + IQ)',
    qualityTier: 'excellent',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colScienceKnowledge,
    getImpCol: (l) => l.colScienceKnowledgeImp,
    getRawCol: (l) => l.colScienceKnowledgeRaw,
  },
  {
    key: 'integrity',
    group: 'prepared',
    labelDe: 'Integrity & Honesty (Integrity-Bench)',
    labelEn: 'Integrity & Honesty (Integrity-Bench)',
    impHeader: 'Integrity & Honesty Imp',
    rawHeader: 'Integrity & Honesty Raw',
    sourceLabelRaw: 'Integrity-Bench.com (Raw -300..+100)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'n=49 · LOOCV R²=0,87 · MAE 4,4 (Era + rel. IQ + Blind + GDPx Raw + Labor-EB k=2)',
    loocvSummaryEn: 'n=49 · LOOCV R²=0.87 · MAE 4.4 (Era + rel. IQ + Blind + GDPx Raw + Lab EB k=2)',
    qualityTier: 'good',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colIntegrity,
    getImpCol: (l) => l.colIntegrityImp,
    getRawCol: (l) => (l.colIntegrityRaw !== l.colIntegrity ? l.colIntegrityRaw : undefined),
  },
  {
    key: 'diagnostics',
    group: 'prepared',
    labelDe: 'Diagnostics (AA MLCR)',
    labelEn: 'Diagnostics (AA MLCR)',
    impHeader: 'Diagnostics Imp',
    rawHeader: 'Diagnostics Raw',
    sourceLabelRaw: 'AA-MLCR (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'n=53 · LOOCV R²=0,62 · MAE 5,8 (moderat: IQ + Sci)',
    loocvSummaryEn: 'n=53 · LOOCV R²=0.62 · MAE 5.8 (moderate: IQ + Sci)',
    qualityTier: 'moderate',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colMedReasoning,
    getImpCol: (l) => l.colMedReasoningImp,
    getRawCol: (l) => l.colMedReasoningRaw,
  },
  {
    key: 'dataAnalysis',
    group: 'primary',
    labelDe: 'Data Analysis (AA Analyst Agent)',
    labelEn: 'Data Analysis (AA Analyst Agent)',
    impHeader: 'Data Analysis Imp',
    rawHeader: 'Data Analysis Raw',
    sourceLabelRaw: 'AA-AnalystAgent (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'n=21 · LOOCV R²=0,75 · MAE 7,3 (sparsam: LN(IQ) / IQ old)',
    loocvSummaryEn: 'n=21 · LOOCV R²=0.75 · MAE 7.3 (parsimonious: LN(IQ) / IQ old)',
    qualityTier: 'good',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colExcelAgent,
    getImpCol: (l) => l.colExcelAgentImp,
    getRawCol: (l) => l.colExcelAgentRaw,
  },
  {
    key: 'gdpx',
    group: 'primary',
    labelDe: 'Experimenting & Engineering (GDPx)',
    labelEn: 'Experimenting & Engineering (GDPx)',
    impHeader: 'GDPx Imp',
    rawHeader: 'GDPx Raw',
    sourceLabelRaw: 'SemiAnalysis GDPx v1 (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'n=27 · LOOCV R²=0,77–0,82 · MAE 1,0–1,6 (IQ + Sci)',
    loocvSummaryEn: 'n=27 · LOOCV R²=0.77–0.82 · MAE 1.0–1.6 (IQ + Sci)',
    qualityTier: 'good',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colTrickQuestions,
    getImpCol: (l) => l.colTrickQuestionsImp,
    getRawCol: (l) => l.colTrickQuestionsRaw,
  },
  {
    key: 'vals',
    group: 'primary',
    labelDe: 'Economic & Legal Work (Vals v2.2)',
    labelEn: 'Economic & Legal Work (Vals v2.2)',
    impHeader: 'Vals Imp',
    rawHeader: 'Vals Raw',
    sourceLabelRaw: 'Vals AI Index v2.2 (Raw)',
    numberFormatPattern: '0.00',
    decimals: 2,
    loocvSummaryDe: 'n=44 · LOOCV R²=0,91–0,96 · MAE 1,7–2,8 (v2.1/v2 fett + IQ)',
    loocvSummaryEn: 'n=44 · LOOCV R²=0.91–0.96 · MAE 1.7–2.8 (bold v2.1/v2 + IQ)',
    qualityTier: 'excellent',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colEconLegal,
    getImpCol: (l) => l.colEconLegalImp,
    getRawCol: (l) => l.colEconLegalRaw,
  },
  {
    key: 'trickQuestionsOld',
    group: 'prepared',
    labelDe: 'Trick Questions (SimpleBench)',
    labelEn: 'Trick Questions (SimpleBench)',
    impHeader: 'Trick Questions Imp',
    rawHeader: 'Trick Questions Raw',
    sourceLabelRaw: 'SimpleBench.com (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'n=109 · LOOCV R²=0,81–0,83 · MAE 7,6 (IQ/Sci Raw + V fett + EB)',
    loocvSummaryEn: 'n=109 · LOOCV R²=0.81–0.83 · MAE 7.6 (IQ/Sci Raw + bold V + EB)',
    qualityTier: 'good',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colTrickOld,
    getImpCol: (l) => l.colTrickOldImp,
    getRawCol: (l) => (l.colTrickOldRaw !== l.colTrickOld ? l.colTrickOldRaw : undefined),
  },
  {
    key: 'plotReadingOld',
    group: 'prepared',
    labelDe: 'Plot Reading (MMMU-Pro)',
    labelEn: 'Plot Reading (MMMU-Pro)',
    impHeader: 'Plot Reading Imp',
    rawHeader: 'Plot Reading Raw',
    sourceLabelRaw: 'AA-MMMU-Pro (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'n=119 · LOOCV R²=0,88 · MAE 3,5 (IQ/Sci/DA Raw + V/X fett + EB)',
    loocvSummaryEn: 'n=119 · LOOCV R²=0.88 · MAE 3.5 (IQ/Sci/DA Raw + bold V/X + EB)',
    qualityTier: 'excellent',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colMmmuProOld,
    getImpCol: (l) => l.colMmmuProOldImp,
    getRawCol: (l) => (l.colMmmuProOldRaw !== l.colMmmuProOld ? l.colMmmuProOldRaw : undefined),
  },
];

export interface ImputationSelectionOption {
  enabled: boolean;
  writeFormula: boolean;
}

export type ImputationSelectionMap = Record<ImputationVariableKey, ImputationSelectionOption>;

export interface LiveMonitorReportsBundle {
  aaReport?: AaCheckReport | null;
  integrityReport?: IntegrityCheckReport | null;
  gdpxReport?: GdpxCheckReport | null;
  valsReport?: ValsCheckReport | null;
}

export interface ImputationVariablePreview {
  spec: ImputationVariableSpec;
  primaryCol0Based: number;
  primaryColLetter: string;
  hasImpCol: boolean;
  hasRawCol: boolean;
  existingImpColLetter?: string;
  existingRawColLetter?: string;
  newColumnsToInsert: number;
  boldMeasuredCount: number;
  liveMonitorExtraCount: number;
  totalHistoryModels: number;
}

export type CompositeScoreUpdateKey = 'finalScore' | 'worstCase';

export interface CompositeScoreSelection {
  finalScore: boolean;
  worstCase: boolean;
}

export interface ImputationSetupPlanSummary {
  previews: ImputationVariablePreview[];
  totalNewColumns: number;
  totalRawCellsToWrite: number;
  totalFormulaCellsToWrite: number;
  anchorRow: number;
  minHistoryRow: number;
  lastHistoryRow: number;
  finalScoreColLetter?: string;
  worstCaseColLetter?: string;
}

function parseSheetNumericValue(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed.startsWith('#')) return null;
  const clean = trimmed.replace(/\s+/g, '').replace(/%$/, '').replace(',', '.');
  if (!/^-?\d+(?:\.\d+)?$/.test(clean)) return null;
  const val = Number(clean);
  return Number.isFinite(val) ? val : null;
}

function findHistoryRowBounds(
  rows: string[][],
  layout: SheetColumnLayout
): { minHistoryRow: number; lastHistoryRow: number; modelRowNumbers: number[] } {
  const rawStartRow = Math.max(2, layout.historyStartRow || 36);
  const todayIso = new Date().toISOString().slice(0, 10);
  const modelRowNumbers: number[] = [];
  let seenFirstReleased = false;
  for (let r = rawStartRow - 1; r < rows.length; r++) {
    const row = rows[r] || [];
    const modelNameCell = (row[layout.colModelName] || '').trim();
    const aaNameCell =
      layout.colAaModelName !== undefined ? (row[layout.colAaModelName] || '').trim() : '';
    const nameLabelCell = (row[layout.colNameLabel] || '').trim();
    const creatorYearCell = (row[layout.colCreatorYear] || '').trim();

    // Stop cleanly before bottom footer / summary statistics rows (e.g. "Sources & Notes", "min"/"mean"/"median"/"max"/"count")
    if (seenFirstReleased) {
      const creatorLow = creatorYearCell.toLowerCase();
      const firstScoreLow = (row[layout.colActCodeReason] || '').trim().toLowerCase();
      const isBottomSourcesFooter =
        creatorLow.includes('sources & notes') ||
        creatorLow === 'how to read this' ||
        firstScoreLow.startsWith('aa-intel');
      const isSummaryStatRow =
        !modelNameCell &&
        !aaNameCell &&
        /^(min|mean|median|max|count|avg|average|sum|std|stdev|sd)$/i.test(nameLabelCell);
      if (isBottomSourcesFooter || isSummaryStatRow) {
        break;
      }
    }

    const name = modelNameCell || aaNameCell || nameLabelCell;
    if (!name) continue;
    const low = name.toLowerCase();
    if (low === 'model name & version' || low === 'history' || low.includes('expectations')) continue;

    // Skip unreleased future rumor / forecast rows placed above the newest release
    if (!seenFirstReleased) {
      const nameLabelCell = (row[layout.colNameLabel] || '').trim();
      const creatorYearCell = (row[layout.colCreatorYear] || '').trim();
      const storylineCell = (row[layout.colStoryline] || '').trim();
      const releaseCell = (row[layout.colReleaseDate] || '').trim();
      const releaseIso = parseReleaseIsoDate(releaseCell);
      const isFutureReleaseDate = releaseIso !== null && releaseIso > todayIso;
      const hasFutureMarker =
        nameLabelCell.includes('🔮') ||
        /\b(est\.|forecast|rumor|prognose)\b/i.test(creatorYearCell) ||
        /^\s*\[(prognose|forecast|rumor)\]/i.test(storylineCell);
      const hasDate = releaseIso !== null;
      const hasScore =
        parseSheetNumericValue(row[layout.colActCodeReason]) !== null ||
        parseSheetNumericValue(row[layout.colNonHallucination]) !== null ||
        parseSheetNumericValue(row[layout.colNewScore]) !== null ||
        (layout.colOldScore !== undefined &&
          parseSheetNumericValue(row[layout.colOldScore]) !== null);
      if (isFutureReleaseDate || hasFutureMarker || (!hasDate && !hasScore)) continue;
      seenFirstReleased = true;
    }

    modelRowNumbers.push(r + 1);
  }
  const minHistoryRow = modelRowNumbers.length > 0 ? modelRowNumbers[0] : rawStartRow;
  const lastHistoryRow =
    modelRowNumbers.length > 0 ? modelRowNumbers[modelRowNumbers.length - 1] : minHistoryRow;
  return { minHistoryRow, lastHistoryRow, modelRowNumbers };
}

function findHistoryHeaderRows(
  rows: string[][],
  layout: SheetColumnLayout,
  minHistoryRow: number
): { sourcesRow1Based: number; histHeaderRow1Based: number; anchorRow: number } {
  let sourcesRow1Based = 33;
  for (let r = 0; r < Math.min(60, rows.length); r++) {
    const rowText = (rows[r] || []).slice(0, 6).join(' ').toLowerCase();
    if (
      rowText.includes('sources & notes') ||
      (rowText.includes('current') && rowText.includes('history')) ||
      (rowText.includes('present') && rowText.includes('timeline'))
    ) {
      sourcesRow1Based = r + 1;
      break;
    }
  }

  // Locate the "How to read this" notes row (typically Row 34) strictly after sourcesRow1Based
  let notesRow1Based = sourcesRow1Based + 1;
  for (let r = sourcesRow1Based; r < Math.min(rows.length, minHistoryRow - 1); r++) {
    const row = rows[r] || [];
    const hasNotesCue = row
      .slice(0, 6)
      .some((cell) => {
        const s = (cell || '').trim();
        return s.toLowerCase().includes('how to read') || s.length > 450;
      });
    if (hasNotesCue) {
      notesRow1Based = r + 1;
      break;
    }
  }

  const row2Headers = new Set<string>(
    (rows[1] || [])
      .map((cell) => (cell || '').replace(/\s+/g, ' ').trim().toLowerCase())
      .filter((h) => h.length >= 4 && h !== 'logo')
  );

  // Search for the History Header Row (typically Row 35) strictly AFTER notesRow1Based and BEFORE minHistoryRow
  const searchStart0 = Math.max(sourcesRow1Based, notesRow1Based);
  let histHeaderRow1Based = -1;
  for (let r = searchStart0; r < Math.min(rows.length, minHistoryRow - 1); r++) {
    const row = rows[r] || [];
    const nameCell = (row[layout.colModelName] || '').trim().toLowerCase();
    const labelCell = (row[layout.colNameLabel] || '').trim().toLowerCase();
    const creatorCell = (row[layout.colCreatorYear] || '').trim().toLowerCase();
    if (
      nameCell === 'model name & version' ||
      labelCell === 'model name & version' ||
      labelCell === 'full ai timeline' ||
      labelCell === 'history' ||
      creatorCell === 'full ai timeline' ||
      creatorCell === 'history' ||
      creatorCell === 'creator | release'
    ) {
      histHeaderRow1Based = r + 1;
      break;
    }

    // Even if text headers in B/C/AI were temporarily cleared, Row 35 still matches if >=2 cells mirror Row 2 headers
    // (e.g., primary MAP columns outputting "Integrity & Honesty" and "Data Analysis" in Row 35)
    let matchedHeaders = 0;
    for (let c = 1; c < Math.min(48, row.length); c++) {
      const val = (row[c] || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (val && row2Headers.has(val)) {
        matchedHeaders += 1;
        if (matchedHeaders >= 2) break;
      }
    }
    if (matchedHeaders >= 2) {
      histHeaderRow1Based = r + 1;
      break;
    }
  }

  // Recovery fallback: if Row 35 was completely cleared (0 headers left), still anchor at Row `notesRow1Based + 1` (Row 35)
  // as long as that row sits strictly between the notes row and the first released model and is NOT a model/future row.
  if (histHeaderRow1Based < 0 && notesRow1Based >= sourcesRow1Based && notesRow1Based + 1 < minHistoryRow) {
    const candIdx = notesRow1Based; // 0-based index of notesRow1Based + 1
    const candRow = rows[candIdx] || [];
    const candLabel = (candRow[layout.colNameLabel] || '').trim();
    const candModel = (candRow[layout.colModelName] || '').trim();
    const candRelease = (candRow[layout.colReleaseDate] || '').trim();
    const looksLikeModelRow =
      candLabel.includes('🔮') ||
      parseReleaseIsoDate(candRelease) !== null ||
      (Boolean(candModel) && candModel.toLowerCase() !== 'model name & version');
    if (!looksLikeModelRow) {
      histHeaderRow1Based = candIdx + 1;
    }
  }

  const anchorRow =
    histHeaderRow1Based > sourcesRow1Based && histHeaderRow1Based < minHistoryRow
      ? histHeaderRow1Based
      : minHistoryRow;
  return { sourcesRow1Based, histHeaderRow1Based, anchorRow };
}

function escapeSheetsStringLiteral(text: string): string {
  return text.replace(/"/g, '""');
}

function resolveAnchorHeaderLabel(
  rows: string[][] | undefined,
  anchorRow1Based: number,
  col0Based: number | undefined,
  fallback: string
): string {
  if (rows && col0Based !== undefined && col0Based >= 0 && anchorRow1Based >= 1) {
    const raw = (rows[anchorRow1Based - 1]?.[col0Based] || '').trim();
    if (raw && !raw.startsWith('=') && !SHEET_ERROR_TOKENS.has(raw.toUpperCase())) {
      return raw;
    }
    const row2 = (rows[1]?.[col0Based] || '').trim();
    if (row2 && !row2.startsWith('=') && !SHEET_ERROR_TOKENS.has(row2.toUpperCase())) {
      return row2;
    }
  }
  return fallback;
}

function extractLiveScoresByVariable(
  reports?: LiveMonitorReportsBundle
): Record<ImputationVariableKey, Map<number, number>> {
  const result: Record<ImputationVariableKey, Map<number, number>> = {
    vals: new Map(),
    dataAnalysis: new Map(),
    gdpx: new Map(),
    iq: new Map(),
    nonHallu: new Map(),
    science: new Map(),
    integrity: new Map(),
    diagnostics: new Map(),
    trickQuestionsOld: new Map(),
    plotReadingOld: new Map(),
  };

  if (reports?.aaReport?.diffs) {
    for (const diff of reports.aaReport.diffs) {
      const rowNum = diff.sheetRowNumber;
      if (typeof rowNum !== 'number' || rowNum < 2) continue;
      for (const m of diff.metricDiffs || []) {
        if (typeof m.liveScore !== 'number' || !Number.isFinite(m.liveScore)) continue;
        if (m.metric === 'iq') result.iq.set(rowNum, m.liveScore);
        else if (m.metric === 'nonHallucination') result.nonHallu.set(rowNum, m.liveScore);
        else if (m.metric === 'accuracy') result.science.set(rowNum, m.liveScore);
        else if (m.metric === 'mlcr') result.diagnostics.set(rowNum, m.liveScore);
        else if (m.metric === 'excelAgent') result.dataAnalysis.set(rowNum, m.liveScore);
      }
    }
  }

  if (reports?.integrityReport?.diffs) {
    for (const diff of reports.integrityReport.diffs) {
      if (
        typeof diff.sheetRowNumber === 'number' &&
        diff.sheetRowNumber >= 2 &&
        typeof diff.liveScore === 'number' &&
        Number.isFinite(diff.liveScore)
      ) {
        result.integrity.set(diff.sheetRowNumber, diff.liveScore);
      }
    }
  }

  if (reports?.gdpxReport?.diffs) {
    for (const diff of reports.gdpxReport.diffs) {
      if (
        typeof diff.sheetRowNumber === 'number' &&
        diff.sheetRowNumber >= 2 &&
        typeof diff.liveScore === 'number' &&
        Number.isFinite(diff.liveScore)
      ) {
        result.gdpx.set(diff.sheetRowNumber, diff.liveScore);
      }
    }
  }

  if (reports?.valsReport?.diffs) {
    for (const diff of reports.valsReport.diffs) {
      if (
        typeof diff.sheetRowNumber === 'number' &&
        diff.sheetRowNumber >= 2 &&
        typeof diff.liveScore === 'number' &&
        Number.isFinite(diff.liveScore)
      ) {
        result.vals.set(diff.sheetRowNumber, diff.liveScore);
      }
    }
  }

  return result;
}

/**
 * Generates canonical English Google Sheets API formulas (automatically localized to German WENN/ISTZAHL/;
 * when viewed in German Google Sheets). Every formula strictly references Raw / historical / auxiliary columns
 * so deleting the old manual-estimate columns later causes zero #REF! errors and zero circular references.
 */
export interface IntegrityEmpiricalBayesParams {
  intercept: number;
  betaRelIq: number;
  betaBlind: number;
  betaLogGdpx: number;
  meanLogGdpx: number;
  preMean: number;
  creatorOffsets: Array<[string, number]>;
}

const DEFAULT_INTEGRITY_EB_PARAMS: IntegrityEmpiricalBayesParams = {
  intercept: 64.9,
  betaRelIq: 10.15,
  betaBlind: -31.44,
  betaLogGdpx: 6.56,
  meanLogGdpx: 1.89,
  preMean: 14.6,
  creatorOffsets: [
    ['meta', 5.8],
    ['alibaba', 4.6],
    ['anthropic', 2.4],
    ['spacexsi', 2.0],
    ['deepseek', 0.2],
    ['kimi', 0.2],
    ['thinking machines', -1.8],
    ['openai', -2.6],
    ['google', -5.4],
    ['z ai', -5.8],
  ],
};

function parseReleaseIsoDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  const iso = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
  }
  const dmy = trimmed.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return null;
}

/**
 * Small ridge-regularized OLS solver (intercept + p features) for dynamic mixed-effects refitting.
 */
function solveSmallRidgeOls(X: number[][], y: number[], ridge = 1e-4): number[] {
  const n = X.length;
  const p = (X[0]?.length ?? 0) + 1;
  const A: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const b: number[] = new Array(p).fill(0);
  for (let i = 0; i < n; i++) {
    const row = [1, ...X[i]];
    for (let j = 0; j < p; j++) {
      b[j] += row[j] * y[i];
      for (let k = 0; k < p; k++) {
        A[j][k] += row[j] * row[k];
      }
    }
  }
  for (let j = 1; j < p; j++) {
    A[j][j] += ridge;
  }
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < p; i++) {
    let piv = i;
    for (let r = i + 1; r < p; r++) {
      if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    }
    [M[i], M[piv]] = [M[piv], M[i]];
    const diag = M[i][i];
    if (Math.abs(diag) < 1e-12) continue;
    for (let k = i; k <= p; k++) M[i][k] /= diag;
    for (let r = 0; r < p; r++) {
      if (r === i) continue;
      const factor = M[r][i];
      for (let k = i; k <= p; k++) M[r][k] -= factor * M[i][k];
    }
  }
  return M.map((r) => r[p]);
}

/**
 * Fits the Era-Split (>= 2025-04-15) + Frontier-Relative IQ (IQ / MAXIFS(IQ, date <= rowDate))
 * + Blind (MMMU-Pro = 0) + Creator Empirical Bayes (k=2) mixed-effects model directly from
 * live Integrity Raw (-300..+100) cells so monthly updates automatically incorporate newly measured models.
 */
function fitIntegrityEmpiricalBayes(
  rows: string[][],
  layout: SheetColumnLayout,
  modelRowNumbers: number[]
): IntegrityEmpiricalBayesParams {
  const rawCol = layout.colIntegrityRaw !== layout.colIntegrity ? layout.colIntegrityRaw : undefined;
  if (rawCol === undefined || rawCol < 0) {
    return DEFAULT_INTEGRITY_EB_PARAMS;
  }

  // Collect (releaseIso, iq) across all released history rows to mirror sheet MAXIFS(IQ, Date <= rowDate)
  const iqCol = layout.colActCodeReason;
  const allIqDates: Array<{ iso: string; iq: number }> = [];
  if (iqCol >= 0 && layout.colReleaseDate >= 0) {
    for (const rowNum of modelRowNumbers) {
      const row = rows[rowNum - 1];
      if (!row) continue;
      const iso = parseReleaseIsoDate(row[layout.colReleaseDate]);
      const iqVal = parseSheetNumericValue(row[iqCol]);
      if (iso && iqVal !== null && iqVal > 0) {
        allIqDates.push({ iso, iq: iqVal });
      }
    }
  }
  const frontierIqAt = (iso: string | null): number | null => {
    if (!iso || allIqDates.length === 0) return null;
    let maxIq = 0;
    for (const item of allIqDates) {
      if (item.iso <= iso && item.iq > maxIq) {
        maxIq = item.iq;
      }
    }
    return maxIq > 0 ? maxIq : null;
  };

  const mmmuLiveCol = layout.colMmmuProOld;
  const mmmuRawCol =
    layout.colMmmuProOldRaw !== layout.colMmmuProOld ? layout.colMmmuProOldRaw : undefined;
  const gdpxRawCol =
    layout.colTrickQuestionsRaw !== undefined && layout.colTrickQuestionsRaw !== layout.colTrickQuestions
      ? layout.colTrickQuestionsRaw
      : undefined;

  const postValues: Array<{
    creator: string;
    y: number;
    relIq: number;
    isBlind: number;
    gdpxRaw: number | null;
  }> = [];
  const preValues: number[] = [];

  for (const rowNum of modelRowNumbers) {
    const row = rows[rowNum - 1];
    if (!row) continue;
    const rawVal = parseSheetNumericValue(row[rawCol]);
    if (rawVal === null) continue;
    const y = Math.min(100, Math.max(0, (rawVal + 300) / 4));
    const relIso =
      layout.colReleaseDate >= 0 ? parseReleaseIsoDate(row[layout.colReleaseDate]) : null;
    if (relIso && relIso < '2025-04-15') {
      preValues.push(y);
    } else {
      const creator =
        layout.colModelCreator >= 0 ? (row[layout.colModelCreator] || '').trim().toLowerCase() : '';
      const iqVal = iqCol >= 0 ? parseSheetNumericValue(row[iqCol]) : null;
      const frontierIq = frontierIqAt(relIso);
      const relIq =
        iqVal !== null && frontierIq !== null && frontierIq > 0
          ? Math.min(1, Math.max(0, iqVal / frontierIq))
          : 0.75;
      const mmmuRawVal = mmmuRawCol !== undefined && mmmuRawCol >= 0 ? parseSheetNumericValue(row[mmmuRawCol]) : null;
      const mmmuLiveVal = mmmuLiveCol >= 0 ? parseSheetNumericValue(row[mmmuLiveCol]) : null;
      const isBlind = mmmuRawVal === 0 || mmmuLiveVal === 0 ? 1 : 0;
      const gdpxVal =
        gdpxRawCol !== undefined && gdpxRawCol >= 0 ? parseSheetNumericValue(row[gdpxRawCol]) : null;
      const gdpxRaw = gdpxVal !== null && gdpxVal > 0 ? gdpxVal : null;
      postValues.push({ creator, y, relIq, isBlind, gdpxRaw });
    }
  }

  if (postValues.length < 8) {
    return DEFAULT_INTEGRITY_EB_PARAMS;
  }

  const preMean =
    preValues.length > 0
      ? Number((preValues.reduce((sum, v) => sum + v, 0) / preValues.length).toFixed(1))
      : DEFAULT_INTEGRITY_EB_PARAMS.preMean;

  const hasBlindObs = postValues.some((p) => p.isBlind === 1);
  const gdpxLogValues = postValues
    .filter((p) => p.gdpxRaw !== null)
    .map((p) => Math.log(Math.max(0.5, p.gdpxRaw!)));
  const hasGdpxObs = gdpxLogValues.length >= 6;
  const meanLogGdpxRaw = hasGdpxObs
    ? gdpxLogValues.reduce((sum, v) => sum + v, 0) / gdpxLogValues.length
    : DEFAULT_INTEGRITY_EB_PARAMS.meanLogGdpx;

  const k = 2;
  const creatorU = new Map<string, number>();
  let interceptRaw = DEFAULT_INTEGRITY_EB_PARAMS.intercept;
  let betaRelIqRaw = DEFAULT_INTEGRITY_EB_PARAMS.betaRelIq;
  let betaBlindRaw = hasBlindObs ? DEFAULT_INTEGRITY_EB_PARAMS.betaBlind : 0;
  let betaLogGdpxRaw = hasGdpxObs ? DEFAULT_INTEGRITY_EB_PARAMS.betaLogGdpx : 0;

  // Iterative alternating mixed-effects (BLUP / EB shrinkage k=2)
  // Centered log(GDPx Raw) term is 0 whenever GDPx Raw is absent so models without GDPx remain unbiased.
  for (let iter = 0; iter < 30; iter++) {
    const yAdj = postValues.map((item) => item.y - (creatorU.get(item.creator) ?? 0));
    const features = postValues.map((item) => {
      const f: number[] = [item.relIq];
      if (hasBlindObs) f.push(item.isBlind);
      if (hasGdpxObs) {
        f.push(item.gdpxRaw !== null ? Math.log(Math.max(0.5, item.gdpxRaw)) - meanLogGdpxRaw : 0);
      }
      return f;
    });
    const beta = solveSmallRidgeOls(features, yAdj, 1e-4);
    let idx = 0;
    interceptRaw = beta[idx++];
    betaRelIqRaw = beta[idx++];
    betaBlindRaw = hasBlindObs ? beta[idx++] : 0;
    betaLogGdpxRaw = hasGdpxObs ? beta[idx++] : 0;

    const resByCreator = new Map<string, number[]>();
    for (const item of postValues) {
      if (!item.creator) continue;
      const gdpxCentered =
        hasGdpxObs && item.gdpxRaw !== null
          ? Math.log(Math.max(0.5, item.gdpxRaw)) - meanLogGdpxRaw
          : 0;
      const fixedPred =
        interceptRaw +
        betaRelIqRaw * item.relIq +
        betaBlindRaw * item.isBlind +
        betaLogGdpxRaw * gdpxCentered;
      const list = resByCreator.get(item.creator) ?? [];
      list.push(item.y - fixedPred);
      resByCreator.set(item.creator, list);
    }
    creatorU.clear();
    for (const [creator, residuals] of resByCreator.entries()) {
      const sumRes = residuals.reduce((a, b) => a + b, 0);
      creatorU.set(creator, sumRes / (residuals.length + k));
    }
  }

  const intercept = Number(interceptRaw.toFixed(1));
  const betaRelIq = Number(betaRelIqRaw.toFixed(2));
  const betaBlind = Number(betaBlindRaw.toFixed(2));
  const betaLogGdpx = Number(betaLogGdpxRaw.toFixed(2));
  const meanLogGdpx = Number(meanLogGdpxRaw.toFixed(2));
  const creatorOffsets: Array<[string, number]> = [];
  for (const [creator, deltaRaw] of creatorU.entries()) {
    const delta = Number(deltaRaw.toFixed(1));
    if (delta !== 0) {
      creatorOffsets.push([creator, delta]);
    }
  }
  creatorOffsets.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

  return { intercept, betaRelIq, betaBlind, betaLogGdpx, meanLogGdpx, preMean, creatorOffsets };
}

export interface RowPredictorAvailability {
  useIqOld?: boolean;
  useNonHalluOld?: boolean;
  useScienceOld?: boolean;
  useValsV21?: boolean;
  useValsV2?: boolean;
  integrityEb?: IntegrityEmpiricalBayesParams;
  minHistoryRow?: number;
  maxHistoryRow?: number;
  headerLabel?: string;
}

interface ImputationCoreRefs {
  iqRaw: string | null;
  iqLive: string | null;
  nhRaw: string | null;
  sciRaw: string | null;
  integrityRaw: string | null;
  diagRaw: string | null;
  daRaw: string | null;
  gdpxRaw: string | null;
  gdpxRawStrict: string | null;
  valsRaw: string | null;
  trickOldRaw: string | null;
  mmmuOldRaw: string | null;
  mmmuLive: string | null;
  creatorCell: string | null;
  releaseCell: string | null;
  iqOld: string | null;
  nhOld: string | null;
  sciOld: string | null;
  valsV21: string | null;
  valsV2: string | null;
}

function buildImputationCoreExpr(
  key: ImputationVariableKey,
  refs: ImputationCoreRefs,
  layout: SheetColumnLayout,
  options?: RowPredictorAvailability
): string {
  const {
    iqRaw,
    iqLive,
    nhRaw,
    sciRaw,
    integrityRaw,
    diagRaw,
    daRaw,
    gdpxRaw,
    gdpxRawStrict,
    valsRaw,
    trickOldRaw,
    mmmuOldRaw,
    mmmuLive,
    creatorCell,
    releaseCell,
    iqOld,
    nhOld,
    sciOld,
    valsV21,
    valsV2,
  } = refs;

  const buildChainExpr = (branches: Array<{ cond: string; expr: string }>, fallback = '""'): string => {
    let acc = fallback;
    for (let i = branches.length - 1; i >= 0; i--) {
      acc = `IF(${branches[i].cond},${branches[i].expr},${acc})`;
    }
    return acc;
  };

  const clampRound = (expr: string, minVal: number, maxVal: number, decimals: number) =>
    `ROUND(MIN(${maxVal},MAX(${minVal},${expr})),${decimals})`;

  const buildFamilyOffsetExpr = (entries: Array<[string, number]>): string => {
    if (!creatorCell || entries.length === 0) return '0';
    let acc = '0';
    for (let i = entries.length - 1; i >= 0; i--) {
      const [fam, delta] = entries[i];
      acc = `IF(LOWER(TRIM(${creatorCell}))="${fam}",${delta},${acc})`;
    }
    return acc;
  };

  switch (key) {
    case 'vals': {
      // Pure official vals.ai calibration (v2.1 -> v2.2: LOOCV R²=0.963 MAE=1.70, n=23;
      // chained v2 -> v2.1 -> v2.2: R²=0.914 MAE=2.76, n=40+23).
      const branches: Array<{ cond: string; expr: string }> = [];
      if (valsRaw) branches.push({ cond: `ISNUMBER(${valsRaw})`, expr: valsRaw });
      if (valsV21) {
        branches.push({
          cond: `ISNUMBER(${valsV21})`,
          expr: clampRound(`1.62+0.9926*${valsV21}`, 5, 95, 2),
        });
      }
      if (valsV2) {
        branches.push({
          cond: `ISNUMBER(${valsV2})`,
          expr: clampRound(`-5.09+1.0115*${valsV2}`, 5, 95, 2),
        });
      }
      if (iqRaw) {
        branches.push({
          cond: `AND(ISNUMBER(${iqRaw}),${iqRaw}>0)`,
          expr: clampRound(`-26.31+23.25*LN(${iqRaw})`, 5, 95, 2),
        });
      }
      if (iqOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0)`,
          expr: clampRound(`9.72+1.0219*${iqOld}`, 5, 95, 2),
        });
      }
      return buildChainExpr(branches);
    }

    case 'dataAnalysis': {
      const branches: Array<{ cond: string; expr: string }> = [];
      if (daRaw) branches.push({ cond: `ISNUMBER(${daRaw})`, expr: daRaw });
      if (iqRaw) {
        branches.push({
          cond: `AND(ISNUMBER(${iqRaw}),${iqRaw}>0)`,
          expr: clampRound(`-23.32+19.211*LN(${iqRaw})`, 1, 95, 1),
        });
      }
      if (iqOld && sciOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0,ISNUMBER(${sciOld}))`,
          expr: clampRound(`-17.85+0.6727*${iqOld}+0.4754*${sciOld}`, 1, 95, 1),
        });
      }
      if (iqOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0)`,
          expr: clampRound(`-3.51+1.0212*${iqOld}`, 1, 95, 1),
        });
      }
      return buildChainExpr(branches);
    }

    case 'gdpx': {
      const branches: Array<{ cond: string; expr: string }> = [];
      if (gdpxRaw) branches.push({ cond: `ISNUMBER(${gdpxRaw})`, expr: gdpxRaw });
      if (iqRaw && sciRaw) {
        branches.push({
          cond: `AND(ISNUMBER(${iqRaw}),ISNUMBER(${sciRaw}))`,
          expr: clampRound(`-7.87+0.1361*${iqRaw}+0.1949*${sciRaw}`, 0, 95, 1),
        });
      }
      if (iqRaw) {
        branches.push({
          cond: `ISNUMBER(${iqRaw})`,
          expr: clampRound(`-3.91+0.2613*${iqRaw}`, 0, 95, 1),
        });
      }
      if (iqOld && sciOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),ISNUMBER(${sciOld}))`,
          expr: clampRound(`-10.54+0.2488*${iqOld}+0.0729*${sciOld}`, 0, 95, 1),
        });
      }
      if (iqOld) {
        branches.push({
          cond: `ISNUMBER(${iqOld})`,
          expr: clampRound(`-8+0.2983*${iqOld}`, 0, 95, 1),
        });
      }
      return buildChainExpr(branches);
    }

    case 'iq': {
      const branches: Array<{ cond: string; expr: string }> = [];
      if (iqRaw) branches.push({ cond: `ISNUMBER(${iqRaw})`, expr: iqRaw });
      if (iqOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0)`,
          expr: clampRound(`1.63+0.07*${iqOld}+0.015*${iqOld}*${iqOld}`, 1, 95, 1),
        });
      }
      return buildChainExpr(branches);
    }

    case 'nonHallu': {
      const branches: Array<{ cond: string; expr: string }> = [];
      if (nhRaw) branches.push({ cond: `ISNUMBER(${nhRaw})`, expr: nhRaw });
      if (nhOld) {
        branches.push({
          cond: `ISNUMBER(${nhOld})`,
          expr: clampRound(`0.3+1.032*${nhOld}`, 0, 100, 1),
        });
      }
      return buildChainExpr(branches);
    }

    case 'science': {
      const branches: Array<{ cond: string; expr: string }> = [];
      if (sciRaw) branches.push({ cond: `ISNUMBER(${sciRaw})`, expr: sciRaw });
      if (sciOld && iqRaw) {
        branches.push({
          cond: `AND(ISNUMBER(${sciOld}),ISNUMBER(${iqRaw}))`,
          expr: clampRound(`-3.68+0.597*${sciOld}+0.224*${iqRaw}`, 0, 100, 1),
        });
      }
      if (sciOld && iqOld) {
        branches.push({
          cond: `AND(ISNUMBER(${sciOld}),ISNUMBER(${iqOld}))`,
          expr: clampRound(`-7.06+0.631*${sciOld}+0.211*${iqOld}`, 0, 100, 1),
        });
      }
      if (sciOld) {
        branches.push({
          cond: `ISNUMBER(${sciOld})`,
          expr: clampRound(`-7.64+0.783*${sciOld}`, 0, 100, 1),
        });
      }
      if (iqRaw) {
        branches.push({
          cond: `ISNUMBER(${iqRaw})`,
          expr: clampRound(`12.9+0.735*${iqRaw}`, 0, 100, 1),
        });
      }
      return buildChainExpr(branches);
    }

    case 'diagnostics': {
      const branches: Array<{ cond: string; expr: string }> = [];
      if (diagRaw) branches.push({ cond: `ISNUMBER(${diagRaw})`, expr: diagRaw });
      if (iqRaw && sciRaw) {
        branches.push({
          cond: `AND(ISNUMBER(${iqRaw}),ISNUMBER(${sciRaw}))`,
          expr: clampRound(`-0.27+0.3838*${iqRaw}+0.1971*${sciRaw}`, 0, 95, 1),
        });
      }
      if (iqRaw) {
        branches.push({
          cond: `ISNUMBER(${iqRaw})`,
          expr: clampRound(`2.16+0.5343*${iqRaw}`, 0, 95, 1),
        });
      }
      if (iqOld && sciOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),ISNUMBER(${sciOld}))`,
          expr: clampRound(`-7.62+0.3706*${iqOld}+0.2025*${sciOld}`, 0, 95, 1),
        });
      }
      if (iqOld) {
        branches.push({
          cond: `ISNUMBER(${iqOld})`,
          expr: clampRound(`-2.47+0.5275*${iqOld}`, 0, 95, 1),
        });
      }
      return buildChainExpr(branches);
    }

    case 'trickQuestionsOld': {
      // SimpleBench (Trick Questions) with Empirical Bayes family offsets (k=5, n=109 pure measured)
      const famOffset = buildFamilyOffsetExpr([
        ['google', 8],
        ['meta', 2.3],
        ['spacexsi', 2.3],
        ['anthropic', 1.5],
        ['alibaba', 1.3],
        ['z ai', -1.8],
        ['deepseek', -2.1],
        ['openai', -3.3],
        ['kimi', -3.7],
        ['minimax', -6.4],
      ]);
      const branches: Array<{ cond: string; expr: string }> = [];
      if (trickOldRaw) branches.push({ cond: `ISNUMBER(${trickOldRaw})`, expr: trickOldRaw });
      if (iqRaw && sciRaw) {
        branches.push({
          cond: `AND(ISNUMBER(${iqRaw}),${iqRaw}>0,ISNUMBER(${sciRaw}))`,
          expr: clampRound(`-7.1+18.895*LN(${iqRaw})+0.2375*${sciRaw}+${famOffset}`, 5, 95, 1),
        });
      }
      if (iqRaw) {
        branches.push({
          cond: `AND(ISNUMBER(${iqRaw}),${iqRaw}>0)`,
          expr: clampRound(`-11.41+23.367*LN(${iqRaw})+${famOffset}`, 5, 95, 1),
        });
      }
      if (iqOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0)`,
          expr: clampRound(`-32.67+27.174*LN(${iqOld})+${famOffset}`, 5, 95, 1),
        });
      }
      return buildChainExpr(branches);
    }

    case 'plotReadingOld': {
      // MMMU-Pro (Plot Reading) Empirical Bayes model (LOOCV R²=0.882, n=107+ pure AA scores)
      const famOffset = buildFamilyOffsetExpr([
        ['google', 3.3],
        ['alibaba', 2.8],
        ['meta', 1.9],
        ['kimi', 0.8],
        ['minimax', 0.5],
        ['amazon', -0.7],
        ['xiaomi', -1.0],
        ['openai', -1.1],
        ['z ai', -1.2],
        ['deepseek', -1.6],
        ['anthropic', -3.4],
      ]);
      const branches: Array<{ cond: string; expr: string }> = [];
      if (mmmuOldRaw) branches.push({ cond: `ISNUMBER(${mmmuOldRaw})`, expr: mmmuOldRaw });
      if (iqRaw && sciRaw && daRaw) {
        branches.push({
          cond: `AND(ISNUMBER(${iqRaw}),${iqRaw}>=12,ISNUMBER(${sciRaw}),ISNUMBER(${daRaw}))`,
          expr: clampRound(`55.51+4.39*LN(${iqRaw})+0.131*${sciRaw}+0.114*${daRaw}+${famOffset}`, 15, 95, 1),
        });
      }
      if (iqRaw && sciRaw) {
        branches.push({
          cond: `AND(ISNUMBER(${iqRaw}),${iqRaw}>=12,ISNUMBER(${sciRaw}))`,
          expr: clampRound(`54.3+6.09*LN(${iqRaw})+0.134*${sciRaw}+${famOffset}`, 15, 95, 1),
        });
      }
      if (iqOld && sciOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0,ISNUMBER(${sciOld}))`,
          expr: clampRound(`12.25+17.53*LN(${iqOld})+0.078*${sciOld}+${famOffset}`, 15, 95, 1),
        });
      }
      if (iqOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0)`,
          expr: clampRound(`10.46+19.38*LN(${iqOld})+${famOffset}`, 15, 95, 1),
        });
      }
      return buildChainExpr(branches);
    }

    case 'integrity': {
      // Integrity-Bench (-300..+100 Raw -> 0..100 via (Raw+300)/4) with:
      // 1) Active-model guard: ISNUMBER(IQ) so empty / unreleased rows stay blank
      // 2) Era-Split (< 2025-04-15 -> preMean)
      // 3) Post-Era mixed-effects model: intercept + betaRelIq * (IQ / MAXIFS(IQ, Date <= rowDate))
      //    + betaBlind * (MMMU-Pro = 0) + betaLogGdpx * centered LN(GDPx Raw) + Creator Empirical Bayes (k=2)
      const eb = options?.integrityEb ?? DEFAULT_INTEGRITY_EB_PARAMS;
      const startRow = Math.max(2, options?.minHistoryRow ?? layout.historyStartRow ?? 36);
      const endRowSuffix =
        typeof options?.maxHistoryRow === 'number' && options.maxHistoryRow >= startRow
          ? `$${options.maxHistoryRow}`
          : '';
      const iqColLetter = layout.colActCodeReason >= 0 ? columnIndexToA1(layout.colActCodeReason) : null;
      const relColLetter = layout.colReleaseDate >= 0 ? columnIndexToA1(layout.colReleaseDate) : null;

      const relIqExpr =
        iqLive && releaseCell && iqColLetter && relColLetter
          ? `IFERROR(MIN(1,MAX(0,${iqLive}/MAXIFS($${iqColLetter}$${startRow}:$${iqColLetter}${endRowSuffix},$${relColLetter}$${startRow}:$${relColLetter}${endRowSuffix},"<="&${releaseCell}))),0.75)`
          : '0.75';

      const blindChecks: string[] = [];
      if (mmmuOldRaw) blindChecks.push(`AND(ISNUMBER(${mmmuOldRaw}),${mmmuOldRaw}=0)`);
      if (mmmuLive && mmmuLive !== mmmuOldRaw) {
        blindChecks.push(`AND(ISNUMBER(${mmmuLive}),${mmmuLive}=0)`);
      }
      const blindCond =
        blindChecks.length > 1
          ? `OR(${blindChecks.join(',')})`
          : blindChecks.length === 1
          ? blindChecks[0]
          : null;
      const blindExpr =
        blindCond && eb.betaBlind !== 0 ? `IF(${blindCond},${eb.betaBlind},0)` : '0';

      const gdpxExpr =
        gdpxRawStrict && eb.betaLogGdpx !== 0
          ? `IF(AND(ISNUMBER(${gdpxRawStrict}),${gdpxRawStrict}>0),${eb.betaLogGdpx}*(LN(MAX(0.5,${gdpxRawStrict}))-${eb.meanLogGdpx}),0)`
          : '0';

      const famOffset = buildFamilyOffsetExpr(eb.creatorOffsets);
      const postExprParts = [`${eb.intercept}`, `${eb.betaRelIq}*${relIqExpr}`];
      if (blindExpr !== '0') postExprParts.push(blindExpr);
      if (gdpxExpr !== '0') postExprParts.push(gdpxExpr);
      if (famOffset !== '0') postExprParts.push(famOffset);
      const postFallback = clampRound(postExprParts.join('+'), 0, 100, 1);

      const branches: Array<{ cond: string; expr: string }> = [];
      if (integrityRaw) {
        branches.push({
          cond: `ISNUMBER(${integrityRaw})`,
          expr: clampRound(`(${integrityRaw}+300)/4`, 0, 100, 1),
        });
      }
      if (iqLive) {
        branches.push({
          cond: `NOT(ISNUMBER(${iqLive}))`,
          expr: '""',
        });
      }
      if (releaseCell) {
        branches.push({
          cond: `AND(${releaseCell}<>"",IFERROR(${releaseCell}+0,0)>0,IFERROR(${releaseCell}+0,999999)<DATE(2025,4,15))`,
          expr: `${eb.preMean}`,
        });
      }
      return buildChainExpr(branches, postFallback);
    }
  }
}


/**
 * Helper to construct a spilling Google Sheets `=MAP(...)` formula over `startRow1Based:endRow1Based`.
 * Automatically deduplicates column ranges, uses safe `x_*` LAMBDA parameter names (never colliding with A1 refs),
 * optionally outputs `headerLabel` on row 1 (via `SEQUENCE(ROWS(...))`) so anchoring in the History header row
 * automatically expands whenever new model rows are inserted directly beneath it.
 */
function buildSpillingMapFormula(params: {
  startRow1Based: number;
  endRow1Based: number;
  headerLabel?: string;
  guardCols?: { modelNameCol?: number; labelCol?: number };
  buildBody: (bindCol: (colIdx: number | undefined, preferredParam: string) => string | null) => string;
}): string {
  const { startRow1Based, endRow1Based, headerLabel, guardCols, buildBody } = params;
  const colToParam = new Map<number, string>();
  const mapRanges: string[] = [];
  const lambdaParams: string[] = [];

  const bindCol = (colIdx: number | undefined, preferredParam: string): string | null => {
    if (typeof colIdx !== 'number' || colIdx < 0) return null;
    const existing = colToParam.get(colIdx);
    if (existing) return existing;
    const colLetter = columnIndexToA1(colIdx);
    colToParam.set(colIdx, preferredParam);
    mapRanges.push(`$${colLetter}${startRow1Based}:$${colLetter}${endRow1Based}`);
    lambdaParams.push(preferredParam);
    return preferredParam;
  };

  const nmParam = guardCols ? bindCol(guardCols.modelNameCol, 'x_nm') : null;
  let bodyExpr = buildBody(bindCol);

  // Guard blank / spacer / expectations-note rows (where Model Name & Version is empty) cleanly inside the MAP body.
  // Future rumor (🔮) rows have x_nm populated and store their 8 forecast scores in the Raw columns,
  // so letting MAP pass x_raw through avoids any #REF! spill collision at row 37+.
  if (nmParam) {
    bodyExpr = `IF(${nmParam}="","",${bodyExpr})`;
  }

  if (headerLabel !== undefined && mapRanges.length > 0) {
    const anchorRange = mapRanges[0];
    const safeHeader = escapeSheetsStringLiteral(headerLabel);
    mapRanges.unshift(`SEQUENCE(ROWS(${anchorRange}))`);
    lambdaParams.unshift('x_i');
    bodyExpr = `IF(x_i=1,"${safeHeader}",${bodyExpr})`;
  }

  if (mapRanges.length === 0) {
    return headerLabel !== undefined ? `="${escapeSheetsStringLiteral(headerLabel)}"` : '=""';
  }

  return `=MAP(${mapRanges.join(',')},LAMBDA(${lambdaParams.join(',')},${bodyExpr}))`;
}

/**
 * Generates a single spilling `=MAP(...)` imputation formula covering `startRow1Based:endRow1Based`.
 * Anchoring in Row 35 (`headerLabel` provided) means inserting any new model row inside `36..endRow`
 * automatically expands every column range in Google Sheets without dragging formulas down.
 */
export function buildImputationArrayFormula(
  key: ImputationVariableKey,
  startRow1Based: number,
  endRow1Based: number,
  layout: SheetColumnLayout,
  options?: RowPredictorAvailability
): string {
  return buildSpillingMapFormula({
    startRow1Based,
    endRow1Based,
    headerLabel: options?.headerLabel,
    guardCols: {
      modelNameCol: layout.colModelName,
      labelCol: layout.colNameLabel,
    },
    buildBody: (bindCol) => {
      // Only bind columns actually referenced by the selected variable so MAP stays compact & fast
      const need = (colIdx: number | undefined, param: string) => bindCol(colIdx, param);
      const iqRawCol = layout.colActCodeReasonRaw ?? layout.colActCodeReason;
      const nhRawCol = layout.colNonHallucinationRaw ?? layout.colNonHallucination;
      const sciRawCol = layout.colScienceKnowledgeRaw ?? layout.colScienceKnowledge;
      const intRawCol = layout.colIntegrityRaw ?? layout.colIntegrity;
      const diagRawCol = layout.colMedReasoningRaw ?? layout.colMedReasoning;
      const daRawCol = layout.colExcelAgentRaw ?? layout.colExcelAgent;
      const gdpxRawCol = layout.colTrickQuestionsRaw ?? layout.colTrickQuestions;
      const valsRawCol = layout.colEconLegalRaw ?? layout.colEconLegal;

      const useIqOld = options?.useIqOld !== false;
      const useNhOld = options?.useNonHalluOld !== false;
      const useSciOld = options?.useScienceOld !== false;
      const useValsV21 = options?.useValsV21 !== false;
      const useValsV2 = options?.useValsV2 !== false;

      const refs: ImputationCoreRefs = {
        iqRaw: null,
        iqLive: null,
        nhRaw: null,
        sciRaw: null,
        integrityRaw: null,
        diagRaw: null,
        daRaw: null,
        gdpxRaw: null,
        gdpxRawStrict: null,
        valsRaw: null,
        trickOldRaw: null,
        mmmuOldRaw: null,
        mmmuLive: null,
        creatorCell: null,
        releaseCell: null,
        iqOld: null,
        nhOld: null,
        sciOld: null,
        valsV21: null,
        valsV2: null,
      };

      switch (key) {
        case 'vals':
          refs.valsRaw = need(valsRawCol, 'x_raw');
          if (useValsV21) refs.valsV21 = need(layout.colValsV21, 'x_v21');
          if (useValsV2) refs.valsV2 = need(layout.colValsV2, 'x_v2');
          refs.iqRaw = need(iqRawCol, 'x_iq');
          if (useIqOld) refs.iqOld = need(layout.colIqOld, 'x_iq_old');
          break;
        case 'dataAnalysis':
          refs.daRaw = need(daRawCol, 'x_raw');
          refs.iqRaw = need(iqRawCol, 'x_iq');
          if (useIqOld) refs.iqOld = need(layout.colIqOld, 'x_iq_old');
          if (useSciOld) refs.sciOld = need(layout.colScienceOld, 'x_sci_old');
          break;
        case 'gdpx':
          refs.gdpxRaw = need(gdpxRawCol, 'x_raw');
          refs.iqRaw = need(iqRawCol, 'x_iq');
          refs.sciRaw = need(sciRawCol, 'x_sci');
          if (useIqOld) refs.iqOld = need(layout.colIqOld, 'x_iq_old');
          if (useSciOld) refs.sciOld = need(layout.colScienceOld, 'x_sci_old');
          break;
        case 'iq':
          refs.iqRaw = need(iqRawCol, 'x_raw');
          if (useIqOld) refs.iqOld = need(layout.colIqOld, 'x_iq_old');
          break;
        case 'nonHallu':
          refs.nhRaw = need(nhRawCol, 'x_raw');
          if (useNhOld) refs.nhOld = need(layout.colNonHalluOld, 'x_nh_old');
          break;
        case 'science':
          refs.sciRaw = need(sciRawCol, 'x_raw');
          if (useSciOld) refs.sciOld = need(layout.colScienceOld, 'x_sci_old');
          refs.iqRaw = need(iqRawCol, 'x_iq');
          if (useIqOld) refs.iqOld = need(layout.colIqOld, 'x_iq_old');
          break;
        case 'diagnostics':
          refs.diagRaw = need(diagRawCol, 'x_raw');
          refs.iqRaw = need(iqRawCol, 'x_iq');
          refs.sciRaw = need(sciRawCol, 'x_sci');
          if (useIqOld) refs.iqOld = need(layout.colIqOld, 'x_iq_old');
          if (useSciOld) refs.sciOld = need(layout.colScienceOld, 'x_sci_old');
          break;
        case 'trickQuestionsOld':
          refs.trickOldRaw = need(layout.colTrickOldRaw, 'x_raw');
          refs.iqRaw = need(iqRawCol, 'x_iq');
          refs.sciRaw = need(sciRawCol, 'x_sci');
          if (useIqOld) refs.iqOld = need(layout.colIqOld, 'x_iq_old');
          refs.creatorCell = need(layout.colModelCreator, 'x_lab');
          break;
        case 'plotReadingOld':
          refs.mmmuOldRaw = need(layout.colMmmuProOldRaw, 'x_raw');
          refs.iqRaw = need(iqRawCol, 'x_iq');
          refs.sciRaw = need(sciRawCol, 'x_sci');
          refs.daRaw = need(daRawCol, 'x_da');
          if (useIqOld) refs.iqOld = need(layout.colIqOld, 'x_iq_old');
          if (useSciOld) refs.sciOld = need(layout.colScienceOld, 'x_sci_old');
          refs.creatorCell = need(layout.colModelCreator, 'x_lab');
          break;
        case 'integrity':
          refs.integrityRaw = need(intRawCol, 'x_raw');
          refs.iqLive = need(layout.colActCodeReason, 'x_iq');
          refs.releaseCell = need(layout.colReleaseDate, 'x_dt');
          refs.mmmuOldRaw = need(layout.colMmmuProOldRaw, 'x_mmmu_r');
          refs.mmmuLive = need(layout.colMmmuProOld, 'x_mmmu_l');
          if (
            layout.colTrickQuestionsRaw !== undefined &&
            layout.colTrickQuestionsRaw !== layout.colTrickQuestions
          ) {
            refs.gdpxRawStrict = need(layout.colTrickQuestionsRaw, 'x_gdpx');
          }
          refs.creatorCell = need(layout.colModelCreator, 'x_lab');
          break;
      }

      return buildImputationCoreExpr(key, refs, layout, {
        ...options,
        minHistoryRow: startRow1Based,
        maxHistoryRow: endRow1Based,
      });
    },
  });
}


export function buildRawPassthroughArrayFormula(
  rawCol0Based: number,
  startRow1Based: number,
  endRow1Based: number,
  layout: SheetColumnLayout,
  headerLabel?: string
): string {
  return buildSpillingMapFormula({
    startRow1Based,
    endRow1Based,
    headerLabel,
    guardCols: {
      modelNameCol: layout.colModelName,
      labelCol: layout.colNameLabel,
    },
    buildBody: (bindCol) => {
      const rawParam = bindCol(rawCol0Based, 'x_raw');
      return rawParam ? `IF(ISNUMBER(${rawParam}),${rawParam},"")` : '""';
    },
  });
}

export function buildIntegrityRawRescaleArrayFormula(
  rawCol0Based: number,
  startRow1Based: number,
  endRow1Based: number,
  layout: SheetColumnLayout,
  headerLabel?: string
): string {
  return buildSpillingMapFormula({
    startRow1Based,
    endRow1Based,
    headerLabel,
    guardCols: {
      modelNameCol: layout.colModelName,
      labelCol: layout.colNameLabel,
    },
    buildBody: (bindCol) => {
      const rawParam = bindCol(rawCol0Based, 'x_raw');
      return rawParam
        ? `IF(ISNUMBER(${rawParam}),ROUND(MIN(100,MAX(0,(${rawParam}+300)/4)),1),"")`
        : '""';
    },
  });
}

/**
 * Generates a spilling `=MAP(...)` formula for the Final Score (`colNewScore`) using the
 * standard weighting: 0.5× AA-II IQ + 0.5× Vals Index + 1.0× the other 6 active benchmarks (/ 7).
 */
export function buildFinalScoreArrayFormula(
  startRow1Based: number,
  endRow1Based: number,
  layout: SheetColumnLayout,
  headerLabel?: string
): string {
  return buildSpillingMapFormula({
    startRow1Based,
    endRow1Based,
    headerLabel,
    buildBody: (bindCol) => {
      const iq = bindCol(layout.colActCodeReason, 'x_iq');
      const nh = bindCol(layout.colNonHallucination, 'x_nh');
      const sci = bindCol(layout.colScienceKnowledge, 'x_sci');
      const intg = bindCol(layout.colIntegrity, 'x_int');
      const diag = bindCol(layout.colMedReasoning, 'x_diag');
      const da = bindCol(layout.colExcelAgent, 'x_da');
      const gdpx = bindCol(layout.colTrickQuestions, 'x_gdpx');
      const vals = bindCol(layout.colEconLegal, 'x_vals');
      if (!iq || !nh || !sci || !intg || !diag || !da || !gdpx || !vals) return '""';
      const allNum = `AND(ISNUMBER(${iq}),ISNUMBER(${nh}),ISNUMBER(${sci}),ISNUMBER(${intg}),ISNUMBER(${diag}),ISNUMBER(${da}),ISNUMBER(${gdpx}),ISNUMBER(${vals}))`;
      return `IF(${allNum},ROUND((0.5*${iq}+${nh}+${sci}+${intg}+${diag}+${da}+${gdpx}+0.5*${vals})/7,1),"")`;
    },
  });
}

/**
 * Generates a spilling `=MAP(...)` formula for the Worst Case Score (`colWorstCaseScore`) using
 * the standard weighting: ((0.5× IQ + Science + Integrity + Diag + Data Analysis + GDPx + 0.5× Vals) / 6) × (Non-Hallu / 100).
 */
export function buildWorstCaseScoreArrayFormula(
  startRow1Based: number,
  endRow1Based: number,
  layout: SheetColumnLayout,
  headerLabel?: string
): string {
  return buildSpillingMapFormula({
    startRow1Based,
    endRow1Based,
    headerLabel,
    buildBody: (bindCol) => {
      const iq = bindCol(layout.colActCodeReason, 'x_iq');
      const nh = bindCol(layout.colNonHallucination, 'x_nh');
      const sci = bindCol(layout.colScienceKnowledge, 'x_sci');
      const intg = bindCol(layout.colIntegrity, 'x_int');
      const diag = bindCol(layout.colMedReasoning, 'x_diag');
      const da = bindCol(layout.colExcelAgent, 'x_da');
      const gdpx = bindCol(layout.colTrickQuestions, 'x_gdpx');
      const vals = bindCol(layout.colEconLegal, 'x_vals');
      if (!iq || !nh || !sci || !intg || !diag || !da || !gdpx || !vals) return '""';
      const allNum = `AND(ISNUMBER(${iq}),ISNUMBER(${nh}),ISNUMBER(${sci}),ISNUMBER(${intg}),ISNUMBER(${diag}),ISNUMBER(${da}),ISNUMBER(${gdpx}),ISNUMBER(${vals}))`;
      return `IF(${allNum},ROUND(((0.5*${iq}+${sci}+${intg}+${diag}+${da}+${gdpx}+0.5*${vals})/6)*(${nh}/100),1),"")`;
    },
  });
}

const VARIADIC_AGGREGATE_FUNCS = new Set<string>([
  'SUM',
  'AVERAGE',
  'AVERAGEA',
  'COUNT',
  'COUNTA',
  'MIN',
  'MINA',
  'MAX',
  'MAXA',
  'MEDIAN',
  'PRODUCT',
  'STDEV',
  'STDEV.S',
  'STDEV.P',
  'STDEVA',
  'STDEVP',
  'VAR',
  'VAR.S',
  'VAR.P',
  'VARA',
  'VARP',
  'GEOMEAN',
  'HARMEAN',
  'AND',
  'OR',
]);

interface ParsedHorizontalRange {
  startColIdx: number;
  endColIdx: number;
  startColAbs: boolean;
  endColAbs: boolean;
  rowToken: string;
}

function parseSingleRowRangeToken(token: string): ParsedHorizontalRange | null {
  const m = token.trim().match(/^(\$?)([A-Z]{1,3})(\$?\d+):(\$?)([A-Z]{1,3})(\$?\d+)$/i);
  if (!m) return null;
  const row1 = m[3].replace('$', '');
  const row2 = m[6].replace('$', '');
  if (row1 !== row2) return null;
  const c1 = a1ColToIndex(m[2]);
  const c2 = a1ColToIndex(m[5]);
  if (c1 < 0 || c2 < 0) return null;
  const startColIdx = Math.min(c1, c2);
  const endColIdx = Math.max(c1, c2);
  if (startColIdx === endColIdx) return null;
  return {
    startColIdx,
    endColIdx,
    startColAbs: m[1] === '$',
    endColAbs: m[4] === '$',
    rowToken: m[3],
  };
}

function buildFilteredCellRefs(
  parsed: ParsedHorizontalRange,
  sidecarCols0Based: Set<number>
): string[] | null {
  let hasSidecar = false;
  const kept: string[] = [];
  for (let c = parsed.startColIdx; c <= parsed.endColIdx; c++) {
    if (sidecarCols0Based.has(c)) {
      hasSidecar = true;
    } else {
      const colPrefix = parsed.startColAbs && parsed.endColAbs ? '$' : '';
      kept.push(`${colPrefix}${columnIndexToA1(c)}${parsed.rowToken}`);
    }
  }
  if (!hasSidecar || kept.length === 0) return null;
  return kept;
}

const COMMA_DECIMAL_LANGS = new Set<string>([
  'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'cs', 'sk', 'hu', 'ro', 'bg',
  'hr', 'sl', 'sr', 'uk', 'ru', 'sv', 'da', 'nb', 'nn', 'no', 'fi', 'et',
  'lv', 'lt', 'el', 'tr', 'vi', 'id', 'ca', 'eu', 'gl', 'is', 'sq', 'az',
  'hy', 'ka', 'kk', 'ky', 'mn', 'be', 'bs', 'mk',
]);

const DOT_DECIMAL_LOCALE_EXCEPTIONS = new Set<string>([
  'de_ch', 'fr_ch', 'it_ch', 'es_mx', 'es_us', 'pt_us',
]);

/**
 * Returns true if the Google Sheet locale uses `,` as decimal separator and `;` as formula argument separator
 * (e.g. `de_DE`, `de_AT`, `fr_FR`, `es_ES`, `it_IT`, `nl_NL`).
 */
export function isCommaDecimalLocale(locale: string | undefined): boolean {
  if (!locale) return false;
  const norm = locale.trim().toLowerCase().replace('-', '_');
  if (DOT_DECIMAL_LOCALE_EXCEPTIONS.has(norm)) return false;
  const lang = norm.split('_')[0];
  return COMMA_DECIMAL_LANGS.has(lang);
}

/**
 * Converts a canonical US/EN formula (`,` arg separators, `.` decimals, `,` horizontal array separators)
 * into a comma-decimal locale formula (`;` arg separators, `,` decimals, `\` horizontal array separators)
 * while keeping English function names (`IF`, `ISNUMBER`, `ROUND`, `LN`, etc.) and string/sheet literals intact.
 * Also safely repairs hybrid formulas (containing `;` plus stray US `,` separators between cell refs).
 */
export function localizeFormulaForLocale(formula: string, commaDecimal: boolean): string {
  if (!commaDecimal || !formula || !formula.startsWith('=')) {
    return formula;
  }

  const body = formula.slice(1);

  // Detect whether the formula already uses `;` outside quotes and outside `{...}` array literals
  let hasArgSemicolon = false;
  {
    let inDoubleQ = false;
    let inSingleQ = false;
    let braceDepth = 0;
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (inDoubleQ) {
        if (ch === '"' && body[i + 1] === '"') i += 1;
        else if (ch === '"') inDoubleQ = false;
      } else if (inSingleQ) {
        if (ch === "'" && body[i + 1] === "'") i += 1;
        else if (ch === "'") inSingleQ = false;
      } else if (ch === '"') {
        inDoubleQ = true;
      } else if (ch === "'") {
        inSingleQ = true;
      } else if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === ';' && braceDepth === 0) {
        hasArgSemicolon = true;
        break;
      }
    }
  }

  let out = '';
  let inDoubleQ = false;
  let inSingleQ = false;
  let braceDepth = 0;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];

    if (inDoubleQ) {
      out += ch;
      if (ch === '"' && body[i + 1] === '"') {
        out += '"';
        i += 1;
      } else if (ch === '"') {
        inDoubleQ = false;
      }
      continue;
    }

    if (inSingleQ) {
      out += ch;
      if (ch === "'" && body[i + 1] === "'") {
        out += "'";
        i += 1;
      } else if (ch === "'") {
        inSingleQ = false;
      }
      continue;
    }

    if (ch === '"') {
      inDoubleQ = true;
      out += ch;
      continue;
    }

    if (ch === "'") {
      inSingleQ = true;
      out += ch;
      continue;
    }

    if (ch === '{') {
      braceDepth += 1;
      out += ch;
      continue;
    }

    if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
      out += ch;
      continue;
    }

    if (!hasArgSemicolon) {
      // Pure US syntax -> de_DE syntax
      if (ch === ',') {
        out += braceDepth > 0 ? '\\' : ';';
        continue;
      }
      if (ch === '.') {
        // Only convert decimal dots inside numeric literals (e.g. 1.62, 0.9926), NOT function names (STDEV.S)
        const prev = i > 0 ? body[i - 1] : '';
        const next = i + 1 < body.length ? body[i + 1] : '';
        if (/\d/.test(prev) && /\d/.test(next)) {
          // Ensure preceding token is a pure number, not a cell reference like A1.2
          let k = i - 1;
          while (k >= 0 && /\d/.test(body[k])) k -= 1;
          const beforeDigits = k >= 0 ? body[k] : '';
          if (!/[A-Za-z_$]/.test(beforeDigits)) {
            out += ',';
            continue;
          }
        }
      }
      out += ch;
      continue;
    }

    // Hybrid / already-localized de_DE formula:
    // Preserve decimal commas like `1,62` (pure number before `,` AND digit immediately after `,`),
    // while converting any stray US argument commas (e.g. `D37,G37` or `),"")`) to `;` (or `\` inside `{...}`).
    if (ch === ',') {
      const prev = i > 0 ? body[i - 1] : '';
      const next = i + 1 < body.length ? body[i + 1] : '';
      let isDecimalComma = false;
      if (/\d/.test(prev) && /\d/.test(next)) {
        let k = i - 1;
        while (k >= 0 && /\d/.test(body[k])) k -= 1;
        const beforeDigits = k >= 0 ? body[k] : '';
        if (!/[A-Za-z_$]/.test(beforeDigits)) {
          isDecimalComma = true;
        }
      }
      if (!isDecimalComma) {
        out += braceDepth > 0 ? '\\' : ';';
        continue;
      }
    }

    out += ch;
  }

  return `=${out}`;
}

/**
 * Splits a top-level argument list inside a function call, respecting quotes and nested parens/braces.
 * Supports both `,` (en_US) and `;` (de_DE) argument separators.
 */
function splitFormulaArgs(argString: string, argSep: ',' | ';'): string[] {
  const args: string[] = [];
  let cur = '';
  let depthParen = 0;
  let depthBrace = 0;
  let inQuotes = false;

  for (let i = 0; i < argString.length; i++) {
    const ch = argString[i];
    if (inQuotes) {
      cur += ch;
      if (ch === '"' && argString[i + 1] === '"') {
        cur += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
      cur += ch;
    } else if (ch === '(') {
      depthParen += 1;
      cur += ch;
    } else if (ch === ')') {
      depthParen = Math.max(0, depthParen - 1);
      cur += ch;
    } else if (ch === '{') {
      depthBrace += 1;
      cur += ch;
    } else if (ch === '}') {
      depthBrace = Math.max(0, depthBrace - 1);
      cur += ch;
    } else if (ch === argSep && depthParen === 0 && depthBrace === 0) {
      args.push(cur);
      cur = '';
    } else {
      cur += ch;
    }
  }
  args.push(cur);
  return args;
}

function detectFormulaArgSep(formula: string): ',' | ';' {
  let inDoubleQ = false;
  let inSingleQ = false;
  let braceDepth = 0;
  for (let i = 1; i < formula.length; i++) {
    const ch = formula[i];
    if (inDoubleQ) {
      if (ch === '"' && formula[i + 1] === '"') i += 1;
      else if (ch === '"') inDoubleQ = false;
    } else if (inSingleQ) {
      if (ch === "'" && formula[i + 1] === "'") i += 1;
      else if (ch === "'") inSingleQ = false;
    } else if (ch === '"') {
      inDoubleQ = true;
    } else if (ch === "'") {
      inSingleQ = true;
    } else if (ch === '{') {
      braceDepth += 1;
    } else if (ch === '}') {
      braceDepth = Math.max(0, braceDepth - 1);
    } else if (ch === ';' && braceDepth === 0) {
      return ';';
    }
  }
  return ',';
}

/**
 * Strips any newly inserted Imp/Raw sidecar columns out of single-row horizontal ranges
 * (e.g. `D37:W37` -> `D37,G37,J37,M37,N37,Q37,T37,W37`, `AJ65:AP65` -> `AJ65,AK65,AL65,AM65,AP65`)
 * inside canonical US/EN Google Sheets formulas returned by `valueRenderOption=FORMULA`.
 * Preserves 100% of the user's custom weights, rescaling, IF guards, and rounding.
 */
export function stripSidecarColsFromFormula(
  formula: string,
  sidecarCols0Based: Set<number>
): string {
  if (!formula || !formula.startsWith('=') || sidecarCols0Based.size === 0) {
    return formula;
  }

  const argSep = detectFormulaArgSep(formula);
  const arrayColSep = argSep === ';' ? '\\' : ',';

  const transformExpr = (expr: string): string => {
    let out = '';
    let i = 0;
    const len = expr.length;

    while (i < len) {
      const ch = expr[i];

      // 1. Preserve quoted string literals untouched
      if (ch === '"') {
        let j = i + 1;
        while (j < len) {
          if (expr[j] === '"' && expr[j + 1] === '"') {
            j += 2;
          } else if (expr[j] === '"') {
            j += 1;
            break;
          } else {
            j += 1;
          }
        }
        out += expr.slice(i, j);
        i = j;
        continue;
      }

      // 2. Detect function calls: IDENTIFIER(...)
      if (/[A-Za-z_]/.test(ch)) {
        const rest = expr.slice(i);
        const fnMatch = rest.match(/^([A-Za-z_][A-Za-z0-9_.]*)\s*\(/);
        if (fnMatch) {
          const fnName = fnMatch[1];
          const fnUpper = fnName.toUpperCase();
          const openIdx = i + fnMatch[0].length - 1;
          // Find matching closing paren
          let depth = 1;
          let j = openIdx + 1;
          let inQ = false;
          while (j < len && depth > 0) {
            const c = expr[j];
            if (inQ) {
              if (c === '"' && expr[j + 1] === '"') j += 2;
              else if (c === '"') {
                inQ = false;
                j += 1;
              } else j += 1;
            } else {
              if (c === '"') {
                inQ = true;
                j += 1;
              } else if (c === '(') {
                depth += 1;
                j += 1;
              } else if (c === ')') {
                depth -= 1;
                j += 1;
              } else {
                j += 1;
              }
            }
          }

          if (depth === 0) {
            const inner = expr.slice(openIdx + 1, j - 1);
            const rawArgs = splitFormulaArgs(inner, argSep);

            // Special single-range functions that cannot accept variadic cell arguments directly
            if (fnUpper === 'COUNTBLANK' && rawArgs.length === 1) {
              const parsed = parseSingleRowRangeToken(rawArgs[0]);
              const kept = parsed ? buildFilteredCellRefs(parsed, sidecarCols0Based) : null;
              if (kept) {
                out += `(${kept.map((c) => `COUNTBLANK(${c})`).join('+')})`;
                i = j;
                continue;
              }
            }
            if ((fnUpper === 'COUNTIF' || fnUpper === 'SUMIF') && rawArgs.length === 2) {
              const parsed = parseSingleRowRangeToken(rawArgs[0]);
              const kept = parsed ? buildFilteredCellRefs(parsed, sidecarCols0Based) : null;
              if (kept) {
                const crit = transformExpr(rawArgs[1].trim());
                out += `(${kept.map((c) => `${fnName}(${c}${argSep}${crit})`).join('+')})`;
                i = j;
                continue;
              }
            }
            if (fnUpper === 'AVERAGEIF' && rawArgs.length === 2) {
              const parsed = parseSingleRowRangeToken(rawArgs[0]);
              const kept = parsed ? buildFilteredCellRefs(parsed, sidecarCols0Based) : null;
              if (kept) {
                const crit = transformExpr(rawArgs[1].trim());
                const sumPart = kept.map((c) => `SUMIF(${c}${argSep}${crit})`).join('+');
                const cntPart = kept.map((c) => `COUNTIF(${c}${argSep}${crit})`).join('+');
                out += `IFERROR((${sumPart})/(${cntPart})${argSep}"")`;
                i = j;
                continue;
              }
            }

            // Variadic aggregate functions: expand Start:End directly into C1,C2,C3,... (or C1;C2;C3;...)
            if (VARIADIC_AGGREGATE_FUNCS.has(fnUpper)) {
              const transformedArgs: string[] = [];
              for (const arg of rawArgs) {
                const parsed = parseSingleRowRangeToken(arg);
                const kept = parsed ? buildFilteredCellRefs(parsed, sidecarCols0Based) : null;
                if (kept) {
                  transformedArgs.push(kept.join(argSep));
                } else {
                  transformedArgs.push(transformExpr(arg));
                }
              }
              out += `${fnName}(${transformedArgs.join(argSep)})`;
              i = j;
              continue;
            }

            // Any other function (IF, IFERROR, ROUND, SUMPRODUCT, FILTER, ARRAYFORMULA, etc.):
            // recurse into arguments (standalone ranges inside will be wrapped as horizontal array literals `{C1,C2,...}`).
            const transformedArgs = rawArgs.map((arg) => transformExpr(arg));
            out += `${fnName}(${transformedArgs.join(argSep)})`;
            i = j;
            continue;
          }
        }
      }

      // 3. Standalone single-row range outside a variadic function (e.g. inside SUMPRODUCT / ARRAYFORMULA / arithmetic):
      if (ch === '$' || /[A-Za-z]/.test(ch)) {
        const prevChar = i > 0 ? expr[i - 1] : '';
        if (!/[A-Za-z0-9_!]/.test(prevChar)) {
          const rangeMatch = expr
            .slice(i)
            .match(/^(\$?[A-Z]{1,3}\$?\d+:\$?[A-Z]{1,3}\$?\d+)(?![A-Za-z0-9_])/i);
          if (rangeMatch) {
            const parsed = parseSingleRowRangeToken(rangeMatch[1]);
            const kept = parsed ? buildFilteredCellRefs(parsed, sidecarCols0Based) : null;
            if (kept) {
              out += `{${kept.join(arrayColSep)}}`;
              i += rangeMatch[1].length;
              continue;
            }
          }
        }
      }

      out += ch;
      i += 1;
    }

    return out;
  };

  return `=${transformExpr(formula.slice(1))}`;
}

export function collectSidecarColumns(layout: SheetColumnLayout): Set<number> {
  const cols = new Set<number>();
  const maybeAdd = (c: number | undefined, primary?: number) => {
    if (typeof c === 'number' && c >= 0 && c !== primary) {
      cols.add(c);
    }
  };
  maybeAdd(layout.colActCodeReasonImp, layout.colActCodeReason);
  maybeAdd(layout.colActCodeReasonRaw, layout.colActCodeReason);
  maybeAdd(layout.colNonHallucinationImp, layout.colNonHallucination);
  maybeAdd(layout.colNonHallucinationRaw, layout.colNonHallucination);
  maybeAdd(layout.colScienceKnowledgeImp, layout.colScienceKnowledge);
  maybeAdd(layout.colScienceKnowledgeRaw, layout.colScienceKnowledge);
  maybeAdd(layout.colIntegrityImp, layout.colIntegrity);
  maybeAdd(layout.colIntegrityRaw, layout.colIntegrity);
  maybeAdd(layout.colMedReasoningImp, layout.colMedReasoning);
  maybeAdd(layout.colMedReasoningRaw, layout.colMedReasoning);
  maybeAdd(layout.colExcelAgentImp, layout.colExcelAgent);
  maybeAdd(layout.colExcelAgentRaw, layout.colExcelAgent);
  maybeAdd(layout.colTrickQuestionsImp, layout.colTrickQuestions);
  maybeAdd(layout.colTrickQuestionsRaw, layout.colTrickQuestions);
  maybeAdd(layout.colEconLegalImp, layout.colEconLegal);
  maybeAdd(layout.colEconLegalRaw, layout.colEconLegal);
  maybeAdd(layout.colTrickOldImp, layout.colTrickOld);
  maybeAdd(layout.colTrickOldRaw, layout.colTrickOld);
  maybeAdd(layout.colMmmuProOldImp, layout.colMmmuProOld);
  maybeAdd(layout.colMmmuProOldRaw, layout.colMmmuProOld);
  return cols;
}

/**
 * Computes an accurate dry-run preview of column insertions, Raw measured cell copies,
 * and Imputation formula rows before the user confirms writing to Google Sheets.
 */
export function planImputationColumnsSetup(
  rawRows: string[][] | undefined,
  boldMask: boolean[][] | undefined,
  layout: SheetColumnLayout | undefined,
  selection: ImputationSelectionMap,
  reports?: LiveMonitorReportsBundle,
  compositeScoreSelection?: CompositeScoreSelection
): ImputationSetupPlanSummary {
  const rows = rawRows ?? [];
  const effectiveLayout = layout ?? detectSheetColumns(rows);
  const { minHistoryRow, lastHistoryRow, modelRowNumbers } = findHistoryRowBounds(
    rows,
    effectiveLayout
  );
  const { anchorRow } = findHistoryHeaderRows(rows, effectiveLayout, minHistoryRow);
  const liveByVar = extractLiveScoresByVariable(reports);

  const previews: ImputationVariablePreview[] = [];
  let totalNewColumns = 0;
  let totalRawCellsToWrite = 0;
  let totalFormulaCellsToWrite = 0;

  for (const spec of IMPUTATION_VARIABLE_SPECS) {
    const primaryCol = spec.getPrimaryCol(effectiveLayout);
    const impCol = spec.getImpCol(effectiveLayout);
    const rawCol = spec.getRawCol(effectiveLayout);
    const hasImpCol = impCol !== undefined;
    const hasRawCol = rawCol !== undefined;
    const newCols = (hasImpCol ? 0 : 1) + (hasRawCol ? 0 : 1);

    let boldMeasuredCount = 0;
    let liveMonitorExtraCount = 0;
    const liveMap = liveByVar[spec.key];

    for (const rowNum of modelRowNumbers) {
      const rIdx = rowNum - 1;
      if (hasRawCol && rawCol !== undefined) {
        const existingRawVal = parseSheetNumericValue(rows[rIdx]?.[rawCol]);
        if (existingRawVal !== null) {
          boldMeasuredCount += 1;
        }
        continue;
      }
      const oldVal = parseSheetNumericValue(rows[rIdx]?.[primaryCol]);
      const isBold = boldMask?.[rIdx]?.[primaryCol] === true;
      if (oldVal !== null && isBold) {
        boldMeasuredCount += 1;
      } else if (liveMap.has(rowNum)) {
        liveMonitorExtraCount += 1;
      }
    }

    const sel = selection[spec.key];
    if (sel?.enabled) {
      totalNewColumns += newCols;
      if (!hasRawCol) {
        totalRawCellsToWrite += boldMeasuredCount + liveMonitorExtraCount;
      }
      totalFormulaCellsToWrite += 1;
    }

    previews.push({
      spec,
      primaryCol0Based: primaryCol,
      primaryColLetter: columnIndexToA1(primaryCol),
      hasImpCol,
      hasRawCol,
      ...(impCol !== undefined ? { existingImpColLetter: columnIndexToA1(impCol) } : {}),
      ...(rawCol !== undefined ? { existingRawColLetter: columnIndexToA1(rawCol) } : {}),
      newColumnsToInsert: newCols,
      boldMeasuredCount,
      liveMonitorExtraCount,
      totalHistoryModels: modelRowNumbers.length,
    });
  }

  if (compositeScoreSelection?.finalScore && effectiveLayout.colNewScore >= 0) {
    totalFormulaCellsToWrite += 1;
  }
  if (compositeScoreSelection?.worstCase && effectiveLayout.colWorstCaseScore >= 0) {
    totalFormulaCellsToWrite += 1;
  }

  previews.sort((a, b) => a.primaryCol0Based - b.primaryCol0Based);

  return {
    previews,
    totalNewColumns,
    totalRawCellsToWrite,
    totalFormulaCellsToWrite,
    anchorRow,
    minHistoryRow,
    lastHistoryRow,
    ...(effectiveLayout.colNewScore >= 0
      ? { finalScoreColLetter: columnIndexToA1(effectiveLayout.colNewScore) }
      : {}),
    ...(effectiveLayout.colWorstCaseScore >= 0
      ? { worstCaseColLetter: columnIndexToA1(effectiveLayout.colWorstCaseScore) }
      : {}),
  };
}

export type ImputationFormulaDiffStatus =
  | 'missing_column'
  | 'formula_error'
  | 'formula_changed'
  | 'up_to_date';

export interface ImputationLiveCheckResult {
  statusByVar: Record<ImputationVariableKey, ImputationFormulaDiffStatus>;
  changedKeys: ImputationVariableKey[];
  compositeScoreStatus: Record<CompositeScoreUpdateKey, ImputationFormulaDiffStatus>;
  changedCompositeKeys: CompositeScoreUpdateKey[];
}

const GERMAN_TO_US_FUNC_MAP: Array<[RegExp, string]> = [
  [/\bWENN\(/g, 'IF('],
  [/\bISTZAHL\(/g, 'ISNUMBER('],
  [/\bRUNDEN\(/g, 'ROUND('],
  [/\bUND\(/g, 'AND('],
  [/\bODER\(/g, 'OR('],
  [/\bZEILEN\(/g, 'ROWS('],
  [/\bSEQUENZ\(/g, 'SEQUENCE('],
  [/\bSUCHEN\(/g, 'SEARCH('],
];

function canonicalizeFormulaLocale(formula: string): string {
  const trimmed = (formula || '').trim();
  if (!trimmed.startsWith('=')) return trimmed;

  const body = trimmed.slice(1);
  // Detect whether ';' is used as argument separator outside quotes and array braces
  let usesSemicolonArgs = false;
  {
    let inDoubleQ = false;
    let inSingleQ = false;
    let braceDepth = 0;
    for (let i = 0; i < body.length; i++) {
      const ch = body[i];
      if (inDoubleQ) {
        if (ch === '"' && body[i + 1] === '"') i += 1;
        else if (ch === '"') inDoubleQ = false;
      } else if (inSingleQ) {
        if (ch === "'" && body[i + 1] === "'") i += 1;
        else if (ch === "'") inSingleQ = false;
      } else if (ch === '"') {
        inDoubleQ = true;
      } else if (ch === "'") {
        inSingleQ = true;
      } else if (ch === '{') {
        braceDepth += 1;
      } else if (ch === '}') {
        braceDepth = Math.max(0, braceDepth - 1);
      } else if (ch === ';' && braceDepth === 0) {
        usesSemicolonArgs = true;
        break;
      }
    }
  }

  let out = '';
  let inDoubleQ = false;
  let inSingleQ = false;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (inDoubleQ) {
      if (!/\s/.test(ch)) out += ch.toUpperCase();
      if (ch === '"' && body[i + 1] === '"') {
        out += '"';
        i += 1;
      } else if (ch === '"') {
        inDoubleQ = false;
      }
      continue;
    }
    if (inSingleQ) {
      if (!/\s/.test(ch)) out += ch.toUpperCase();
      if (ch === "'" && body[i + 1] === "'") {
        out += "'";
        i += 1;
      } else if (ch === "'") {
        inSingleQ = false;
      }
      continue;
    }

    if (ch === '"') {
      inDoubleQ = true;
      out += ch;
      continue;
    }
    if (ch === "'") {
      inSingleQ = true;
      out += ch;
      continue;
    }
    if (/\s/.test(ch)) continue;

    if (usesSemicolonArgs) {
      if (ch === ';') {
        out += ',';
        continue;
      }
      if (ch === '\\') {
        out += ',';
        continue;
      }
      if (ch === ',' && i > 0 && /\d/.test(body[i - 1]) && i + 1 < body.length && /\d/.test(body[i + 1])) {
        out += '.';
        continue;
      }
    }

    out += ch.toUpperCase();
  }

  let canonical = `=${out}`;
  for (const [re, replacement] of GERMAN_TO_US_FUNC_MAP) {
    canonical = canonical.replace(re, replacement);
  }
  return canonical;
}

function normalizeFormulaForDiff(formula: string): string {
  return canonicalizeFormulaLocale(formula)
    .replace(/\$(?=[A-Z]+\$?\d+|\d+)/g, '')
    .replace(/\+-/g, '-')
    .replace(/--/g, '+')
    .replace(/(\d+)\.0+(?![0-9])/g, '$1')
    .replace(/(\d+\.\d*[1-9])0+(?![0-9])/g, '$1');
}

const SHEET_ERROR_TOKENS = new Set(['#ERROR!', '#NAME?', '#REF!', '#VALUE!', '#N/A', '#DIV/0!']);

/**
 * Compares the live Google Sheet formulas in each Imp column (and Final Score / Worst Case columns)
 * against the checker's current spilling `MAP(...)` formulas so the UI can pre-select ONLY
 * variables/scores with new/changed formulas, missing columns, or formula errors.
 */
export async function checkLiveImputationFormulaUpdates(params: {
  spreadsheetId: string;
  sheetTitle: string;
  accessToken: string;
  rawRows: string[][];
  layout?: SheetColumnLayout;
}): Promise<ImputationLiveCheckResult> {
  const { spreadsheetId, sheetTitle, accessToken, rawRows, layout } = params;
  const [liveFormulas, liveFormattedValues] = await Promise.all([
    fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMULA'),
    fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMATTED_VALUE').catch(
      () => [] as string[][]
    ),
  ]);

  const effectiveRows = liveFormattedValues.length > 0 ? liveFormattedValues : rawRows;
  const effectiveLayout =
    liveFormattedValues.length > 0 ? detectSheetColumns(effectiveRows) : layout ?? detectSheetColumns(rawRows);
  const { minHistoryRow, lastHistoryRow, modelRowNumbers } = findHistoryRowBounds(
    effectiveRows,
    effectiveLayout
  );
  const { histHeaderRow1Based, anchorRow } = findHistoryHeaderRows(
    effectiveRows,
    effectiveLayout,
    minHistoryRow
  );
  const hasHeaderAnchor = histHeaderRow1Based > 0 && anchorRow === histHeaderRow1Based;
  const integrityEb = fitIntegrityEmpiricalBayes(effectiveRows, effectiveLayout, modelRowNumbers);

  const checkColumnSpillingFormula = (
    col0Based: number,
    expectedFormula: string
  ): ImputationFormulaDiffStatus => {
    for (let rowNum = anchorRow; rowNum <= lastHistoryRow; rowNum++) {
      const val = (effectiveRows[rowNum - 1]?.[col0Based] || '').trim().toUpperCase();
      if (SHEET_ERROR_TOKENS.has(val)) {
        return 'formula_error';
      }
    }

    const anchorCell = liveFormulas[anchorRow - 1]?.[col0Based] ?? '';
    const normAnchor = normalizeFormulaForDiff(anchorCell);
    const normExpectedUs = normalizeFormulaForDiff(expectedFormula);
    const normExpectedDe = normalizeFormulaForDiff(localizeFormulaForLocale(expectedFormula, true));
    if (normAnchor !== normExpectedUs && normAnchor !== normExpectedDe) {
      return 'formula_changed';
    }

    // Ensure no legacy per-row formulas remain below the anchor cell (spilled cells return values, not '=')
    for (let rowNum = anchorRow + 1; rowNum <= lastHistoryRow; rowNum++) {
      const cell = (liveFormulas[rowNum - 1]?.[col0Based] ?? '').trim();
      if (cell.startsWith('=')) {
        return 'formula_changed';
      }
    }
    return 'up_to_date';
  };

  const statusByVar = {} as Record<ImputationVariableKey, ImputationFormulaDiffStatus>;
  const changedKeys: ImputationVariableKey[] = [];

  for (const spec of IMPUTATION_VARIABLE_SPECS) {
    const impCol = spec.getImpCol(effectiveLayout);
    const rawCol = spec.getRawCol(effectiveLayout);
    if (impCol === undefined || rawCol === undefined) {
      statusByVar[spec.key] = 'missing_column';
      changedKeys.push(spec.key);
      continue;
    }

    const headerLabel = hasHeaderAnchor
      ? resolveAnchorHeaderLabel(effectiveRows, anchorRow, impCol, spec.impHeader)
      : undefined;

    const expectedFormula = spec.defaultWriteFormula
      ? buildImputationArrayFormula(spec.key, anchorRow, lastHistoryRow, effectiveLayout, {
          integrityEb,
          minHistoryRow: anchorRow,
          maxHistoryRow: lastHistoryRow,
          headerLabel,
        })
      : spec.key === 'integrity'
      ? buildIntegrityRawRescaleArrayFormula(
          rawCol,
          anchorRow,
          lastHistoryRow,
          effectiveLayout,
          headerLabel
        )
      : buildRawPassthroughArrayFormula(
          rawCol,
          anchorRow,
          lastHistoryRow,
          effectiveLayout,
          headerLabel
        );

    const status = checkColumnSpillingFormula(impCol, expectedFormula);
    statusByVar[spec.key] = status;
    if (status !== 'up_to_date') {
      changedKeys.push(spec.key);
    }
  }

  const compositeScoreStatus: Record<CompositeScoreUpdateKey, ImputationFormulaDiffStatus> = {
    finalScore: 'missing_column',
    worstCase: 'missing_column',
  };
  const changedCompositeKeys: CompositeScoreUpdateKey[] = [];

  if (effectiveLayout.colNewScore >= 0) {
    const headerLabel = hasHeaderAnchor
      ? resolveAnchorHeaderLabel(effectiveRows, anchorRow, effectiveLayout.colNewScore, 'Final Score')
      : undefined;
    const expectedFinal = buildFinalScoreArrayFormula(
      anchorRow,
      lastHistoryRow,
      effectiveLayout,
      headerLabel
    );
    const st = checkColumnSpillingFormula(effectiveLayout.colNewScore, expectedFinal);
    compositeScoreStatus.finalScore = st;
    if (st !== 'up_to_date') changedCompositeKeys.push('finalScore');
  }

  if (effectiveLayout.colWorstCaseScore >= 0) {
    const headerLabel = hasHeaderAnchor
      ? resolveAnchorHeaderLabel(
          effectiveRows,
          anchorRow,
          effectiveLayout.colWorstCaseScore,
          'Worst Case Score'
        )
      : undefined;
    const expectedWc = buildWorstCaseScoreArrayFormula(
      anchorRow,
      lastHistoryRow,
      effectiveLayout,
      headerLabel
    );
    const st = checkColumnSpillingFormula(effectiveLayout.colWorstCaseScore, expectedWc);
    compositeScoreStatus.worstCase = st;
    if (st !== 'up_to_date') changedCompositeKeys.push('worstCase');
  }

  return { statusByVar, changedKeys, compositeScoreStatus, changedCompositeKeys };
}

export interface ImputationSetupExecutionResult {
  insertedColumnsCount: number;
  updatedVariablesCount: number;
  updatedCompositeScoresCount: number;
  rawValuesWrittenCount: number;
  formulaCellsWrittenCount: number;
  repairedScoreFormulasCount: number;
  repairedScoreBreakdown: {
    old: number;
    new: number;
    worstCase: number;
  };
  createdHeaders: string[];
}

/**
 * Fully automates setting up Imp + Raw sidecar columns (and optional Final Score / Worst Case MAP formulas) in Google Sheets:
 * 1. Fetches live Sheet grid + bold formatting fresh from Sheets API v4
 * 2. Inserts any missing Imp/Raw columns immediately right of each selected variable (atomic right-to-left)
 * 3. Re-computes post-insertion column indices cleanly
 * 4. Writes headers, confirmed Raw values (bold/live only), and single spilling `=MAP(...)` array formulas
 *    (clearing legacy per-row cells below the anchor so Google Sheets spills cleanly without #REF!) in one atomic batch
 * 5. Optionally updates Final Score & Worst Case Score to spilling `=MAP(...)` formulas (0.5× IQ & Vals, 1.0× rest)
 * 6. Repairs remaining OLD / NEW / Worst Case formulas if requested and applies clean number formats.
 */
export async function executeImputationColumnsSetup(params: {
  spreadsheetId: string;
  sheetId: number;
  sheetTitle: string;
  accessToken: string;
  selection: ImputationSelectionMap;
  compositeScoreSelection?: CompositeScoreSelection;
  reports?: LiveMonitorReportsBundle;
  repairCompositeScores?: boolean;
}): Promise<ImputationSetupExecutionResult> {
  const {
    spreadsheetId,
    sheetId,
    sheetTitle,
    accessToken,
    selection,
    compositeScoreSelection,
    reports,
    repairCompositeScores = true,
  } = params;

  const selectedSpecs = IMPUTATION_VARIABLE_SPECS.filter((s) => selection[s.key]?.enabled);
  const updateFinalScore = Boolean(compositeScoreSelection?.finalScore);
  const updateWorstCase = Boolean(compositeScoreSelection?.worstCase);
  if (
    selectedSpecs.length === 0 &&
    !updateFinalScore &&
    !updateWorstCase &&
    !repairCompositeScores
  ) {
    return {
      insertedColumnsCount: 0,
      updatedVariablesCount: 0,
      updatedCompositeScoresCount: 0,
      rawValuesWrittenCount: 0,
      formulaCellsWrittenCount: 0,
      repairedScoreFormulasCount: 0,
      repairedScoreBreakdown: { old: 0, new: 0, worstCase: 0 },
      createdHeaders: [],
    };
  }

  // 1. Fresh read from Google Sheets API (spreadsheet locale + grid values + exact boldMask)
  const [spreadsheetMeta, freshGrid] = await Promise.all([
    fetchSpreadsheetMetadata(spreadsheetId, accessToken),
    fetchSheetGridWithFormatting(spreadsheetId, sheetTitle, accessToken),
  ]);
  const useCommaDecimalSyntax = isCommaDecimalLocale(spreadsheetMeta.locale);
  const preLayout = detectSheetColumns(freshGrid.rows);
  const { minHistoryRow, lastHistoryRow, modelRowNumbers } = findHistoryRowBounds(
    freshGrid.rows,
    preLayout
  );
  const modelRowSet = new Set<number>(modelRowNumbers);
  const liveByVar = extractLiveScoresByVariable(reports);

  // Locate Sources row (row 33), History header row (row 35), and spilling MAP anchor row dynamically
  const { sourcesRow1Based, histHeaderRow1Based, anchorRow } = findHistoryHeaderRows(
    freshGrid.rows,
    preLayout,
    minHistoryRow
  );
  const hasHeaderAnchor = histHeaderRow1Based > 0 && anchorRow === histHeaderRow1Based;

  // Snapshot confirmed measured values per selected variable BEFORE column insertion shifts indices.
  // If dedicated Imp or Raw columns already exist, preserve their headers (and curated Raw values) untouched.
  const rawValuesByVar = new Map<ImputationVariableKey, Map<number, number>>();
  const preExistingImpKeys = new Set<ImputationVariableKey>();
  const preExistingRawKeys = new Set<ImputationVariableKey>();
  for (const spec of selectedSpecs) {
    const primaryCol = spec.getPrimaryCol(preLayout);
    if (spec.getImpCol(preLayout) !== undefined) {
      preExistingImpKeys.add(spec.key);
    }
    const existingRawCol = spec.getRawCol(preLayout);
    if (existingRawCol !== undefined) {
      preExistingRawKeys.add(spec.key);
      continue;
    }
    const liveMap = liveByVar[spec.key];
    const rowMap = new Map<number, number>();

    for (const rowNum of modelRowNumbers) {
      const rIdx = rowNum - 1;
      // Copy confirmed bold measured value from the old column
      const oldVal = parseSheetNumericValue(freshGrid.rows[rIdx]?.[primaryCol]);
      const isBold = freshGrid.boldMask[rIdx]?.[primaryCol] === true;
      if (oldVal !== null && isBold) {
        rowMap.set(rowNum, oldVal);
        continue;
      }
      // Supplement with confirmed live monitor score if loaded
      const liveVal = liveMap.get(rowNum);
      if (typeof liveVal === 'number' && Number.isFinite(liveVal)) {
        rowMap.set(rowNum, liveVal);
      }
    }
    rawValuesByVar.set(spec.key, rowMap);
  }

  const integrityEb = fitIntegrityEmpiricalBayes(freshGrid.rows, preLayout, modelRowNumbers);

  // 2. Plan atomic column insertions immediately right of each primary column
  interface PendingInsertionAction {
    key: ImputationVariableKey;
    insertAt: number;
    addImp: boolean;
    addRaw: boolean;
    count: number;
  }
  const insertionActions: PendingInsertionAction[] = [];

  for (const spec of selectedSpecs) {
    const primaryCol = spec.getPrimaryCol(preLayout);
    const existingImp = spec.getImpCol(preLayout);
    const existingRaw = spec.getRawCol(preLayout);
    const addImp = existingImp === undefined;
    const addRaw = existingRaw === undefined;
    const count = (addImp ? 1 : 0) + (addRaw ? 1 : 0);
    if (count > 0) {
      // If Imp already exists and only Raw is missing, insert Raw right after Imp; otherwise right after primaryCol
      const insertAt =
        !addImp && addRaw && existingImp !== undefined ? existingImp + 1 : primaryCol + 1;
      insertionActions.push({ key: spec.key, insertAt, addImp, addRaw, count });
    }
  }

  const totalInsertedCols = insertionActions.reduce((s, a) => s + a.count, 0);
  if (totalInsertedCols > 0) {
    const insertSpecs: ColumnInsertSpec[] = insertionActions.map((a) => ({
      insertAtCol0Based: a.insertAt,
      count: a.count,
    }));
    await insertColumnsBatch(spreadsheetId, sheetId, insertSpecs, accessToken);
  }

  // 3. Compute exact post-insertion column layout deterministically (shift every pre-existing column
  //    by the sum of counts inserted at indices <= that column, and assign exact indices to newly inserted cols)
  const shiftIndex = (origIdx: number | undefined): number | undefined => {
    if (origIdx === undefined) return undefined;
    let delta = 0;
    for (const act of insertionActions) {
      if (act.insertAt <= origIdx) {
        delta += act.count;
      }
    }
    return origIdx + delta;
  };

  const postLayout: SheetColumnLayout = {
    ...preLayout,
    colNameLabel: shiftIndex(preLayout.colNameLabel)!,
    colCreatorYear: shiftIndex(preLayout.colCreatorYear)!,
    colActCodeReason: shiftIndex(preLayout.colActCodeReason)!,
    colActCodeReasonImp: shiftIndex(preLayout.colActCodeReasonImp),
    colActCodeReasonRaw: shiftIndex(preLayout.colActCodeReasonRaw),
    colNonHallucination: shiftIndex(preLayout.colNonHallucination)!,
    colNonHallucinationImp: shiftIndex(preLayout.colNonHallucinationImp),
    colNonHallucinationRaw: shiftIndex(preLayout.colNonHallucinationRaw),
    colScienceKnowledge: shiftIndex(preLayout.colScienceKnowledge)!,
    colScienceKnowledgeImp: shiftIndex(preLayout.colScienceKnowledgeImp),
    colScienceKnowledgeRaw: shiftIndex(preLayout.colScienceKnowledgeRaw),
    colIntegrity: shiftIndex(preLayout.colIntegrity)!,
    colIntegrityImp: shiftIndex(preLayout.colIntegrityImp),
    colIntegrityRaw: shiftIndex(preLayout.colIntegrityRaw)!,
    colMedReasoning: shiftIndex(preLayout.colMedReasoning)!,
    colMedReasoningImp: shiftIndex(preLayout.colMedReasoningImp),
    colMedReasoningRaw: shiftIndex(preLayout.colMedReasoningRaw),
    colExcelAgent: shiftIndex(preLayout.colExcelAgent)!,
    colExcelAgentImp: shiftIndex(preLayout.colExcelAgentImp),
    colExcelAgentRaw: shiftIndex(preLayout.colExcelAgentRaw),
    colTrickQuestions: shiftIndex(preLayout.colTrickQuestions)!,
    colTrickQuestionsImp: shiftIndex(preLayout.colTrickQuestionsImp),
    colTrickQuestionsRaw: shiftIndex(preLayout.colTrickQuestionsRaw),
    colEconLegal: shiftIndex(preLayout.colEconLegal)!,
    colEconLegalImp: shiftIndex(preLayout.colEconLegalImp),
    colEconLegalRaw: shiftIndex(preLayout.colEconLegalRaw),
    ...(preLayout.colOldScore !== undefined
      ? { colOldScore: shiftIndex(preLayout.colOldScore) }
      : {}),
    colNewScore: shiftIndex(preLayout.colNewScore)!,
    colWorstCaseScore: shiftIndex(preLayout.colWorstCaseScore)!,
    colStoryline: shiftIndex(preLayout.colStoryline)!,
    colChatLink: shiftIndex(preLayout.colChatLink)!,
    colApiLink: shiftIndex(preLayout.colApiLink)!,
    colModelName: shiftIndex(preLayout.colModelName)!,
    colAuthorMeta: shiftIndex(preLayout.colAuthorMeta)!,
    colDePrice: shiftIndex(preLayout.colDePrice)!,
    colUsPrice: preLayout.colUsPrice !== null ? shiftIndex(preLayout.colUsPrice)! : null,
    colIqOld: shiftIndex(preLayout.colIqOld)!,
    colNonHalluOld: shiftIndex(preLayout.colNonHalluOld)!,
    colScienceOld: shiftIndex(preLayout.colScienceOld)!,
    colTrickOld: shiftIndex(preLayout.colTrickOld)!,
    colTrickOldImp: shiftIndex(preLayout.colTrickOldImp),
    colTrickOldRaw: shiftIndex(preLayout.colTrickOldRaw)!,
    colMmmuProOld: shiftIndex(preLayout.colMmmuProOld)!,
    colMmmuProOldImp: shiftIndex(preLayout.colMmmuProOldImp),
    colMmmuProOldRaw: shiftIndex(preLayout.colMmmuProOldRaw)!,
    colReleaseDate: shiftIndex(preLayout.colReleaseDate)!,
    colModelCreator: shiftIndex(preLayout.colModelCreator)!,
    colValsV2: shiftIndex(preLayout.colValsV2),
    colValsV21: shiftIndex(preLayout.colValsV21),
    colValsV22: shiftIndex(preLayout.colValsV22),
    colCompany: shiftIndex(preLayout.colCompany)!,
    colDomain: shiftIndex(preLayout.colDomain)!,
    colFlag: shiftIndex(preLayout.colFlag)!,
    colAaModelName: shiftIndex(preLayout.colAaModelName),
    colApiModelName: shiftIndex(preLayout.colApiModelName),
    colApiModelSource: shiftIndex(preLayout.colApiModelSource),
    colApiEndpointUrl: shiftIndex(preLayout.colApiEndpointUrl),
  };

  // Assign exact post-insertion indices for each newly inserted Imp & Raw column
  const setImpRawOnPost = (key: ImputationVariableKey, impCol: number, rawCol: number) => {
    switch (key) {
      case 'iq':
        postLayout.colActCodeReasonImp = impCol;
        postLayout.colActCodeReasonRaw = rawCol;
        break;
      case 'nonHallu':
        postLayout.colNonHallucinationImp = impCol;
        postLayout.colNonHallucinationRaw = rawCol;
        break;
      case 'science':
        postLayout.colScienceKnowledgeImp = impCol;
        postLayout.colScienceKnowledgeRaw = rawCol;
        break;
      case 'integrity':
        postLayout.colIntegrityImp = impCol;
        postLayout.colIntegrityRaw = rawCol;
        break;
      case 'diagnostics':
        postLayout.colMedReasoningImp = impCol;
        postLayout.colMedReasoningRaw = rawCol;
        break;
      case 'dataAnalysis':
        postLayout.colExcelAgentImp = impCol;
        postLayout.colExcelAgentRaw = rawCol;
        break;
      case 'gdpx':
        postLayout.colTrickQuestionsImp = impCol;
        postLayout.colTrickQuestionsRaw = rawCol;
        break;
      case 'vals':
        postLayout.colEconLegalImp = impCol;
        postLayout.colEconLegalRaw = rawCol;
        break;
      case 'trickQuestionsOld':
        postLayout.colTrickOldImp = impCol;
        postLayout.colTrickOldRaw = rawCol;
        break;
      case 'plotReadingOld':
        postLayout.colMmmuProOldImp = impCol;
        postLayout.colMmmuProOldRaw = rawCol;
        break;
    }
  };

  const createdHeaders: string[] = [];
  for (const act of insertionActions) {
    const spec = IMPUTATION_VARIABLE_SPECS.find((s) => s.key === act.key)!;
    // Count how many columns were inserted strictly to the left of act.insertAt
    let leftDelta = 0;
    for (const other of insertionActions) {
      if (other.insertAt < act.insertAt) {
        leftDelta += other.count;
      }
    }
    const baseNewCol = act.insertAt + leftDelta;
    const finalImpCol = act.addImp ? baseNewCol : spec.getImpCol(postLayout)!;
    const finalRawCol = act.addRaw ? baseNewCol + (act.addImp ? 1 : 0) : spec.getRawCol(postLayout)!;
    setImpRawOnPost(act.key, finalImpCol, finalRawCol);
    if (act.addImp) {
      createdHeaders.push(`${spec.impHeader} (${columnIndexToA1(finalImpCol)})`);
    }
    if (act.addRaw) createdHeaders.push(`${spec.rawHeader} (${columnIndexToA1(finalRawCol)})`);
  }

  // 4. Build locale-independent GridRangeCellBlock updates (headers + Raw values + spilling MAP Imp & Score formulas)
  const cellBlocks: GridRangeCellBlock[] = [];
  const formatSpecs: ImputationColumnFormatSpec[] = [];

  let rawValuesWrittenCount = 0;
  let formulaCellsWrittenCount = 0;
  let updatedCompositeScoresCount = 0;

  for (const spec of selectedSpecs) {
    const impCol = spec.getImpCol(postLayout);
    const rawCol = spec.getRawCol(postLayout);
    if (impCol === undefined || rawCol === undefined) continue;

    const writeFormula = selection[spec.key]?.writeFormula ?? spec.defaultWriteFormula;
    const preserveExistingImp = preExistingImpKeys.has(spec.key);
    const preserveExistingRaw = preExistingRawKeys.has(spec.key);
    const rawMap = rawValuesByVar.get(spec.key) ?? new Map<number, number>();
    const preImpCol = spec.getImpCol(preLayout);

    // Only write header / title cells (Row 2, Sources row, Raw history header row) when newly creating a column.
    // Note: For Imp columns with `hasHeaderAnchor`, the spilling MAP formula itself sits in `anchorRow` (= histHeaderRow1Based)
    // and outputs the exact header text on row 1, so we never overwrite it with a static header string.
    if (!preserveExistingImp) {
      cellBlocks.push(
        { startRow0Based: 1, startCol0Based: impCol, rows: [[spec.impHeader]] },
        {
          startRow0Based: sourcesRow1Based - 1,
          startCol0Based: impCol,
          rows: [[writeFormula ? 'Imputation (Test)' : 'Raw-Spiegelung (Test)']],
        }
      );
    }
    if (!preserveExistingRaw) {
      cellBlocks.push(
        { startRow0Based: 1, startCol0Based: rawCol, rows: [[spec.rawHeader]] },
        {
          startRow0Based: sourcesRow1Based - 1,
          startCol0Based: rawCol,
          rows: [[spec.sourceLabelRaw]],
        }
      );
    }
    if (histHeaderRow1Based > sourcesRow1Based && histHeaderRow1Based < minHistoryRow) {
      if (!preserveExistingImp && !hasHeaderAnchor) {
        cellBlocks.push({
          startRow0Based: histHeaderRow1Based - 1,
          startCol0Based: impCol,
          rows: [[spec.impHeader]],
        });
      }
      if (!preserveExistingRaw) {
        cellBlocks.push({
          startRow0Based: histHeaderRow1Based - 1,
          startCol0Based: rawCol,
          rows: [[spec.rawHeader]],
        });
      }
    }

    // Raw measured values (minHistoryRow..lastHistoryRow) when creating a new Raw column
    if (!preserveExistingRaw) {
      const rawColMatrix: Array<Array<string | number | null>> = [];
      for (let rowNum = minHistoryRow; rowNum <= lastHistoryRow; rowNum++) {
        if (!modelRowSet.has(rowNum)) {
          rawColMatrix.push([null]);
          continue;
        }
        const measuredVal = rawMap.get(rowNum);
        if (measuredVal !== undefined) {
          rawColMatrix.push([measuredVal]);
          rawValuesWrittenCount += 1;
        } else {
          rawColMatrix.push([null]);
        }
      }
      if (rawColMatrix.length > 0) {
        cellBlocks.push({
          startRow0Based: minHistoryRow - 1,
          startCol0Based: rawCol,
          rows: rawColMatrix,
        });
      }
    }

    // Single spilling MAP formula at `anchorRow` + clear `anchorRow+1..lastHistoryRow` atomically so MAP spills with zero #REF!
    const impHeaderLabel = hasHeaderAnchor
      ? resolveAnchorHeaderLabel(freshGrid.rows, anchorRow, preImpCol, spec.impHeader)
      : undefined;
    const rawArrayFormula = writeFormula
      ? buildImputationArrayFormula(spec.key, anchorRow, lastHistoryRow, postLayout, {
          integrityEb,
          minHistoryRow: anchorRow,
          maxHistoryRow: lastHistoryRow,
          headerLabel: impHeaderLabel,
        })
      : spec.key === 'integrity'
      ? buildIntegrityRawRescaleArrayFormula(
          rawCol,
          anchorRow,
          lastHistoryRow,
          postLayout,
          impHeaderLabel
        )
      : buildRawPassthroughArrayFormula(
          rawCol,
          anchorRow,
          lastHistoryRow,
          postLayout,
          impHeaderLabel
        );
    const localizedArrayFormula = localizeFormulaForLocale(rawArrayFormula, useCommaDecimalSyntax);

    const impColMatrix: Array<Array<string | number | null>> = [[localizedArrayFormula]];
    for (let rowNum = anchorRow + 1; rowNum <= lastHistoryRow; rowNum++) {
      impColMatrix.push([null]);
    }
    cellBlocks.push({
      startRow0Based: anchorRow - 1,
      startCol0Based: impCol,
      rows: impColMatrix,
    });
    formulaCellsWrittenCount += 1;

    const headerRows =
      !preserveExistingImp || !preserveExistingRaw
        ? [
            2,
            ...(histHeaderRow1Based > sourcesRow1Based && histHeaderRow1Based < minHistoryRow
              ? [histHeaderRow1Based]
              : []),
          ]
        : [];
    formatSpecs.push({
      impCol0Based: impCol,
      rawCol0Based: rawCol,
      startRow1Based: minHistoryRow,
      endRow1Based: lastHistoryRow,
      numberFormatPattern: spec.numberFormatPattern,
      headerRows1Based: headerRows,
      addBoldConditionalRule: false,
      skipRawFormatting: preserveExistingRaw,
      skipImpHeaderFormatting: preserveExistingImp,
    });
  }

  // 4b. Optional spilling MAP formulas for Final Score (0.5× IQ & Vals, 1.0× rest -> /7) & Worst Case Score (/6 × Non-Hallu)
  if (updateFinalScore && postLayout.colNewScore >= 0) {
    const finalHeaderLabel = hasHeaderAnchor
      ? resolveAnchorHeaderLabel(freshGrid.rows, anchorRow, preLayout.colNewScore, 'Final Score')
      : undefined;
    const rawFinalFormula = buildFinalScoreArrayFormula(
      anchorRow,
      lastHistoryRow,
      postLayout,
      finalHeaderLabel
    );
    const localizedFinal = localizeFormulaForLocale(rawFinalFormula, useCommaDecimalSyntax);
    const finalMatrix: Array<Array<string | number | null>> = [[localizedFinal]];
    for (let rowNum = anchorRow + 1; rowNum <= lastHistoryRow; rowNum++) {
      finalMatrix.push([null]);
    }
    cellBlocks.push({
      startRow0Based: anchorRow - 1,
      startCol0Based: postLayout.colNewScore,
      rows: finalMatrix,
    });
    formulaCellsWrittenCount += 1;
    updatedCompositeScoresCount += 1;
  }

  if (updateWorstCase && postLayout.colWorstCaseScore >= 0) {
    const wcHeaderLabel = hasHeaderAnchor
      ? resolveAnchorHeaderLabel(
          freshGrid.rows,
          anchorRow,
          preLayout.colWorstCaseScore,
          'Worst Case Score'
        )
      : undefined;
    const rawWcFormula = buildWorstCaseScoreArrayFormula(
      anchorRow,
      lastHistoryRow,
      postLayout,
      wcHeaderLabel
    );
    const localizedWc = localizeFormulaForLocale(rawWcFormula, useCommaDecimalSyntax);
    const wcMatrix: Array<Array<string | number | null>> = [[localizedWc]];
    for (let rowNum = anchorRow + 1; rowNum <= lastHistoryRow; rowNum++) {
      wcMatrix.push([null]);
    }
    cellBlocks.push({
      startRow0Based: anchorRow - 1,
      startCol0Based: postLayout.colWorstCaseScore,
      rows: wcMatrix,
    });
    formulaCellsWrittenCount += 1;
    updatedCompositeScoresCount += 1;
  }

  // 4c. Auto-restore any vanished static column headers in the History Header Row (Row 35) from Row 2
  //     and extend any truncated primary-column spilling MAP formulas in Row 35 (e.g. M35/S35 stuck at :285 -> :lastHistoryRow).
  let cachedPostFormulas: string[][] | null = null;
  const loadPostFormulas = async (): Promise<string[][]> => {
    if (!cachedPostFormulas) {
      cachedPostFormulas = await fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMULA');
    }
    return cachedPostFormulas;
  };

  if (hasHeaderAnchor && anchorRow > sourcesRow1Based && anchorRow < minHistoryRow) {
    const postFormulas = await loadPostFormulas();
    const row2Post = postFormulas[1] || [];
    const anchorFormulaRow = postFormulas[anchorRow - 1] || [];
    const managedMapCols = new Set<number>();
    for (const spec of selectedSpecs) {
      const impCol = spec.getImpCol(postLayout);
      if (impCol !== undefined) managedMapCols.add(impCol);
    }
    if (updateFinalScore && postLayout.colNewScore >= 0) {
      managedMapCols.add(postLayout.colNewScore);
    }
    if (updateWorstCase && postLayout.colWorstCaseScore >= 0) {
      managedMapCols.add(postLayout.colWorstCaseScore);
    }

    const totalHeaderCols = Math.max(row2Post.length, anchorFormulaRow.length);
    for (let c = 1; c < totalHeaderCols; c++) {
      if (managedMapCols.has(c)) continue;
      const curCell = (anchorFormulaRow[c] || '').trim();
      const row2Title = (row2Post[c] || '').trim();

      const isSpillingFormula = /^=\s*(MAP|ARRAYFORMULA|BYROW)\s*\(/i.test(curCell);
      if (isSpillingFormula) {
        // Keep existing spilling MAP formulas intact (e.g. M35 Integrity & Honesty, S35 Data Analysis),
        // but extend truncated end-rows (e.g. :285 -> :292) and strip any legacy 🔮 skip guard.
        let updated = curCell;
        if (updated.includes('🔮')) {
          updated = updated
            .replace(
              /OR\(\s*([A-Za-z0-9_]+="")\s*[,;]\s*ISNUMBER\(SEARCH\("🔮"\s*[,;]\s*[A-Za-z0-9_]+&""\)\)\s*\)/gi,
              '$1'
            )
            .replace(/ISNUMBER\(SEARCH\("🔮"\s*[,;]\s*[A-Za-z0-9_]+&""\)\)/gi, 'FALSE');
        }
        const rangeEndMatches = Array.from(
          updated.matchAll(new RegExp(`(\\$?[A-Z]{1,3}\\$?${anchorRow}:\\$?[A-Z]{1,3}\\$?)(\\d+)`, 'gi'))
        );
        if (rangeEndMatches.length > 0) {
          const endNums = new Set(rangeEndMatches.map((m) => Number(m[2])));
          if (endNums.size === 1) {
            const existingEnd = Array.from(endNums)[0];
            if (existingEnd >= 100 && existingEnd < lastHistoryRow) {
              updated = updated.replace(
                new RegExp(`(\\$?[A-Z]{1,3}\\$?${anchorRow}:\\$?[A-Z]{1,3}\\$?)${existingEnd}\\b`, 'gi'),
                `$1${lastHistoryRow}`
              );
            }
          }
        }
        if (updated !== curCell) {
          cellBlocks.push({
            startRow0Based: anchorRow - 1,
            startCol0Based: c,
            rows: [[localizeFormulaForLocale(updated, useCommaDecimalSyntax)]],
          });
        }
        continue;
      }

      if (!row2Title || row2Title.startsWith('=')) continue;
      const isSimpleRef = /^=\s*\$?[A-Z]{1,3}\$?\d+\s*$/i.test(curCell);
      if (isSimpleRef) continue;

      const curFormattedVal = (freshGrid.rows[anchorRow - 1]?.[c] || '').trim();
      const isStrayBlankDataFormula = curCell.startsWith('=') && !curFormattedVal;
      if (!curCell || isStrayBlankDataFormula) {
        const restoredTitle = c === postLayout.colNameLabel ? 'Full AI Timeline' : row2Title;
        cellBlocks.push({
          startRow0Based: anchorRow - 1,
          startCol0Based: c,
          rows: [[restoredTitle]],
        });
      }
    }
  }

  // 5. Inspect remaining live OLD / NEW / Worst Case formulas (post-insertion), strip any swallowed Imp/Raw sidecar columns,
  //    and ensure formulas match the spreadsheet's locale (skipping columns just upgraded to spilling MAP formulas).
  const repairedScoreBreakdown = { old: 0, new: 0, worstCase: 0 };
  let repairedScoreFormulasCount = 0;

  if (repairCompositeScores) {
    const sidecarCols = collectSidecarColumns(postLayout);
    if (sidecarCols.size > 0) {
      const liveFormulas = await loadPostFormulas();
      const scoreCols: Array<{ key: 'old' | 'new' | 'worstCase'; colIdx: number }> = [
        ...(postLayout.colOldScore !== undefined && postLayout.colOldScore >= 0
          ? [{ key: 'old' as const, colIdx: postLayout.colOldScore }]
          : []),
        ...(!updateFinalScore ? [{ key: 'new' as const, colIdx: postLayout.colNewScore }] : []),
        ...(!updateWorstCase
          ? [{ key: 'worstCase' as const, colIdx: postLayout.colWorstCaseScore }]
          : []),
      ];

      const maxScanRowIdx = Math.max(liveFormulas.length - 1, lastHistoryRow - 1);
      for (const scoreCol of scoreCols) {
        if (scoreCol.colIdx < 0) continue;

        // Group consecutive repaired rows into compact vertical blocks
        let runStartRow = -1;
        let runRows: Array<Array<string | number | null>> = [];

        const flushRun = () => {
          if (runStartRow >= 0 && runRows.length > 0) {
            cellBlocks.push({
              startRow0Based: runStartRow,
              startCol0Based: scoreCol.colIdx,
              rows: runRows,
            });
          }
          runStartRow = -1;
          runRows = [];
        };

        for (let rIdx = 2; rIdx <= maxScanRowIdx; rIdx++) {
          // Skip Sources & History header divider rows
          if (rIdx >= sourcesRow1Based - 1 && rIdx < minHistoryRow - 1) {
            flushRun();
            continue;
          }
          const cellVal = liveFormulas[rIdx]?.[scoreCol.colIdx];
          if (typeof cellVal === 'string' && cellVal.startsWith('=')) {
            const stripped = stripSidecarColsFromFormula(cellVal, sidecarCols);
            const localized = localizeFormulaForLocale(stripped, useCommaDecimalSyntax);
            if (localized !== cellVal) {
              if (runStartRow < 0) {
                runStartRow = rIdx;
              }
              runRows.push([localized]);
              repairedScoreBreakdown[scoreCol.key] += 1;
              repairedScoreFormulasCount += 1;
              continue;
            }
          }
          flushRun();
        }
        flushRun();
      }
    }
  }

  await batchUpdateCellsGrid(spreadsheetId, sheetId, cellBlocks, accessToken);
  if (formatSpecs.length > 0) {
    await applyImputationColumnFormatting(spreadsheetId, sheetId, formatSpecs, accessToken);
  }

  return {
    insertedColumnsCount: totalInsertedCols,
    updatedVariablesCount: selectedSpecs.length,
    updatedCompositeScoresCount,
    rawValuesWrittenCount,
    formulaCellsWrittenCount,
    repairedScoreFormulasCount,
    repairedScoreBreakdown,
    createdHeaders,
  };
}
