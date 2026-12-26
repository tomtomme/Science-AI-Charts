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
  fetchSheetConditionalFormatRules,
  fetchSheetGridWithFormatting,
  fetchSheetValues,
  fetchSpreadsheetMetadata,
  GridRangeCellBlock,
  ImputationColumnFormatSpec,
  insertColumnsBatch,
  SheetConditionalFormatRuleSummary,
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
    labelDe: 'IQ (AA Intelligence Index)',
    labelEn: 'IQ (AA Intelligence Index)',
    impHeader: 'IQ Imp',
    rawHeader: 'IQ Raw',
    sourceLabelRaw: 'AA-Intelligence-Index (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'Archivbrücken v5.0 (R²=0,997) & v4.3→v5.0 quadratisch (R²=0,944) · zirkelfrei',
    loocvSummaryEn: 'Archive bridges v5.0 (R²=0.997) & v4.3→v5.0 quadratic (R²=0.944) · acyclic',
    qualityTier: 'excellent',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colActCodeReason,
    getImpCol: (l) => l.colActCodeReasonImp,
    getRawCol: (l) => l.colActCodeReasonRaw,
  },
  {
    key: 'nonHallu',
    group: 'prepared',
    labelDe: 'Non-Hallucination-Rate (AA Omniscience)',
    labelEn: 'Non-Hallucination-Rate (AA Omniscience)',
    impHeader: 'Non-Hallu Imp',
    rawHeader: 'Non-Hallu Raw',
    sourceLabelRaw: 'AA-Omniscience (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'Archivbrücke v1 → v1.1 (R²=0,80 · MAE 5,3 · ohne Fremdprädiktoren)',
    loocvSummaryEn: 'Archive bridge v1 → v1.1 (R²=0.80 · MAE 5.3 · no cross-predictors)',
    qualityTier: 'good',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colNonHallucination,
    getImpCol: (l) => l.colNonHallucinationImp,
    getRawCol: (l) => l.colNonHallucinationRaw,
  },
  {
    key: 'science',
    group: 'prepared',
    labelDe: 'Scientific Knowledge (AA Omniscience)',
    labelEn: 'Scientific Knowledge (AA Omniscience)',
    impHeader: 'Scientific Know Imp',
    rawHeader: 'Scientific Know Raw',
    sourceLabelRaw: 'AA-Omniscience Accuracy (Raw)',
    numberFormatPattern: '0.0',
    decimals: 1,
    loocvSummaryDe: 'Archivbrücke v1 → v1.1 (R²=0,88 · MAE 3,0) · Fallback IQ + Labor-EB k=3',
    loocvSummaryEn: 'Archive bridge v1 → v1.1 (R²=0.88 · MAE 3.0) · Fallback IQ + Lab EB k=3',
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
    loocvSummaryDe: 'Archiv + Reasoning-Split (None / <2025-04-15) + rel. IQ + Blind + LN(GDPx Raw/Archiv) + Labor-EB k=2',
    loocvSummaryEn: 'Archive + Reasoning split (None / <2025-04-15) + rel. IQ + Blind + LN(GDPx Raw/Archive) + Lab EB k=2',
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
    loocvSummaryDe: 'Archiv + IQ + Sci (Raw/Archiv) + Labor-EB k=3',
    loocvSummaryEn: 'Archive + IQ + Sci (Raw/Archive) + Lab EB k=3',
    qualityTier: 'good',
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
    loocvSummaryDe: 'Archiv + LN(IQ) + Labor-EB k=4',
    loocvSummaryEn: 'Archive + LN(IQ) + Lab EB k=4',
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
    loocvSummaryDe: 'Archiv + Log-linear EXP(IQ + Sci Raw/Archiv + Labor-EB k=3, Huber-robust)',
    loocvSummaryEn: 'Archive + Log-linear EXP(IQ + Sci Raw/Archive + Lab EB k=3, Huber-robust)',
    qualityTier: 'good',
    defaultWriteFormula: true,
    getPrimaryCol: (l) => l.colTrickQuestions,
    getImpCol: (l) => l.colTrickQuestionsImp,
    getRawCol: (l) => l.colTrickQuestionsRaw,
  },
  {
    key: 'vals',
    group: 'primary',
    labelDe: 'Economic & Legal Work (Vals Index)',
    labelEn: 'Economic & Legal Work (Vals Index)',
    impHeader: 'Vals Imp',
    rawHeader: 'Vals Raw',
    sourceLabelRaw: 'Vals AI Index (Raw)',
    numberFormatPattern: '0.00',
    decimals: 2,
    loocvSummaryDe: 'Archivbrücken v2.2–v1 (R²=0,90–1,00) + Fallback LN(IQ) + Sci (Raw/Archiv) + Labor-EB k=3',
    loocvSummaryEn: 'Archive bridges v2.2–v1 (R²=0.90–1.00) + Fallback LN(IQ) + Sci (Raw/Archive) + Lab EB k=3',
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
    loocvSummaryDe: 'Archiv + Logit(IQ + Sci Raw/Archiv + Reasoning + Labor-EB k=3)',
    loocvSummaryEn: 'Archive + Logit(IQ + Sci Raw/Archive + Reasoning + Lab EB k=3)',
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
    loocvSummaryDe: 'Archiv + Logit(LN(IQ) + Sci + DA Raw/Archiv + Reasoning + Labor-EB k=3 · Blind=0)',
    loocvSummaryEn: 'Archive + Logit(LN(IQ) + Sci + DA Raw/Archive + Reasoning + Lab EB k=3 · Blind=0)',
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

export type CompositeScoreUpdateKey = 'finalScore';

export interface CompositeScoreSelection {
  finalScore: boolean;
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

export function findHistoryRowBounds(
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
function solveSmallRidgeOls(
  X: number[][],
  y: number[],
  ridge = 1e-4,
  weights?: number[]
): number[] {
  const n = X.length;
  const p = (X[0]?.length ?? 0) + 1;
  const A: number[][] = Array.from({ length: p }, () => new Array(p).fill(0));
  const b: number[] = new Array(p).fill(0);
  for (let i = 0; i < n; i++) {
    const wi = weights ? weights[i] : 1;
    const row = [1, ...X[i]];
    for (let j = 0; j < p; j++) {
      b[j] += wi * row[j] * y[i];
      for (let k = 0; k < p; k++) {
        A[j][k] += wi * row[j] * row[k];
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
/**
 * Parses the Sheet's Reasoning Level column (`colReasoning`):
 * - `false` for explicit non-reasoning markers (`None`, `No`, `Non-Reasoning`, `Nein`, `False`, `0`)
 * - `true` for any active reasoning level (`Minimal`, `Low`, `Medium`, `High`, `Xhigh`, `Max`, `Reasoning`, `Yes`, etc.)
 * - `null` when empty/missing (caller falls back to the release-date heuristic `< 2025-04-15`).
 */
export function parseSheetIsReasoning(raw: string | undefined): boolean | null {
  const clean = (raw || '').trim().toLowerCase();
  if (!clean) return null;
  if (
    clean === 'none' ||
    clean === 'no' ||
    clean === 'non-reasoning' ||
    clean === 'non reasoning' ||
    clean === 'nein' ||
    clean === 'false' ||
    clean === '0'
  ) {
    return false;
  }
  return true;
}

function fitIntegrityEmpiricalBayes(
  rows: string[][],
  layout: SheetColumnLayout,
  modelRowNumbers: number[],
  resolveIq?: (row: string[]) => number | null,
  resolveGdpx?: (row: string[]) => number | null,
  resolveIntegrityTarget?: (row: string[]) => number | null
): IntegrityEmpiricalBayesParams {
  const rawCol = layout.colIntegrityRaw !== layout.colIntegrity ? layout.colIntegrityRaw : undefined;
  if (rawCol === undefined || rawCol < 0) {
    return DEFAULT_INTEGRITY_EB_PARAMS;
  }

  // Round numeric inputs consistently to 1 decimal place (matching Google Sheets' displayed precision)
  // so checkLiveImputationFormulaUpdates (FORMATTED_VALUE) and executeImputationColumnsSetup
  // (fetchSheetGridWithFormatting / effectiveValue.numberValue) ALWAYS produce identical EB fits.
  const round1 = (v: number): number => Math.round(v * 10) / 10;

  // Collect (releaseIso, iq) across all released history rows to mirror sheet MAXIFS(IQ, Date <= rowDate)
  const iqCol = layout.colActCodeReason;
  const readIq = (row: string[]): number | null => {
    if (resolveIq) return resolveIq(row);
    const iqRawVal = iqCol >= 0 ? parseSheetNumericValue(row[iqCol]) : null;
    return iqRawVal !== null ? round1(iqRawVal) : null;
  };
  const allIqDates: Array<{ iso: string; iq: number }> = [];
  if (iqCol >= 0 && layout.colReleaseDate >= 0) {
    for (const rowNum of modelRowNumbers) {
      const row = rows[rowNum - 1];
      if (!row) continue;
      const iso = parseReleaseIsoDate(row[layout.colReleaseDate]);
      const iqVal = readIq(row);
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
    const parsedRawVal = parseSheetNumericValue(row[rawCol]);
    let y: number;
    if (parsedRawVal !== null) {
      const rawVal = round1(parsedRawVal);
      y = Math.min(100, Math.max(0, (rawVal + 300) / 4));
    } else if (resolveIntegrityTarget) {
      const bridgedY = resolveIntegrityTarget(row);
      if (bridgedY === null) continue;
      y = bridgedY;
    } else {
      continue;
    }
    const relIso =
      layout.colReleaseDate >= 0 ? parseReleaseIsoDate(row[layout.colReleaseDate]) : null;
    const isReas =
      layout.colReasoning !== undefined && layout.colReasoning >= 0
        ? parseSheetIsReasoning(row[layout.colReasoning])
        : null;
    const isNonReasoningRegime =
      isReas !== null ? !isReas : Boolean(relIso && relIso < '2025-04-15');
    if (isNonReasoningRegime) {
      preValues.push(y);
    } else {
      const creator =
        layout.colModelCreator >= 0 ? (row[layout.colModelCreator] || '').trim().toLowerCase() : '';
      const iqVal = readIq(row);
      const frontierIq = frontierIqAt(relIso);
      const relIq =
        iqVal !== null && frontierIq !== null && frontierIq > 0
          ? Math.min(1, Math.max(0, iqVal / frontierIq))
          : 0.75;
      const mmmuRawVal = mmmuRawCol !== undefined && mmmuRawCol >= 0 ? parseSheetNumericValue(row[mmmuRawCol]) : null;
      const mmmuLiveVal = mmmuLiveCol >= 0 ? parseSheetNumericValue(row[mmmuLiveCol]) : null;
      const isBlind = mmmuRawVal === 0 || mmmuLiveVal === 0 ? 1 : 0;
      const gdpxVal = resolveGdpx
        ? resolveGdpx(row)
        : (() => {
            const parsed =
              gdpxRawCol !== undefined && gdpxRawCol >= 0
                ? parseSheetNumericValue(row[gdpxRawCol])
                : null;
            return parsed !== null ? round1(parsed) : null;
          })();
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

export interface LiveImputationFits {
  integrity: IntegrityEmpiricalBayesParams;
  vals: {
    lnIqSciIntercept: number;
    lnIqSciBetaLnIq: number;
    lnIqSciBetaSci: number;
    lnIqIntercept: number;
    lnIqSlope: number;
    creatorOffsets: Array<[string, number]>;
  };
  dataAnalysis: {
    lnIqIntercept: number;
    lnIqSlope: number;
    creatorOffsets: Array<[string, number]>;
  };
  gdpx: {
    iqSciIntercept: number;
    iqSciBetaIq: number;
    iqSciBetaSci: number;
    iqIntercept: number;
    iqBetaIq: number;
    creatorOffsets: Array<[string, number]>;
  };
  science: {
    iqIntercept: number;
    iqBetaIq: number;
    creatorOffsets: Array<[string, number]>;
  };
  diagnostics: {
    iqSciIntercept: number;
    iqSciBetaIq: number;
    iqSciBetaSci: number;
    iqIntercept: number;
    iqBetaIq: number;
    creatorOffsets: Array<[string, number]>;
  };
  trickQuestionsOld: {
    // Logit-space (LN(p/(100-p))) mixed-effects fit: 100 / (1 + EXP(-(z)))
    iqSciIntercept: number;
    iqSciBetaIq: number;
    iqSciBetaSci: number;
    iqSciBetaReas: number;
    iqIntercept: number;
    iqBetaIq: number;
    iqBetaReas: number;
    iqOldIntercept: number;
    iqOldBetaLnIq: number;
    creatorOffsets: Array<[string, number]>;
  };
  plotReadingOld: {
    // Logit-space (LN(p/(100-p))) mixed-effects fit: 100 / (1 + EXP(-(z)))
    iqSciDaIntercept: number;
    iqSciDaBetaLnIq: number;
    iqSciDaBetaSci: number;
    iqSciDaBetaDa: number;
    iqSciDaBetaReas: number;
    iqSciIntercept: number;
    iqSciBetaLnIq: number;
    iqSciBetaSci: number;
    iqSciBetaReas: number;
    iqIntercept: number;
    iqBetaLnIq: number;
    iqBetaReas: number;
    iqOldSciOldIntercept: number;
    iqOldSciOldBetaLnIq: number;
    iqOldSciOldBetaSci: number;
    iqOldIntercept: number;
    iqOldBetaLnIq: number;
    creatorOffsets: Array<[string, number]>;
  };
  archiveBridges?: Partial<Record<ImputationVariableKey, FittedArchiveBridge[]>>;
}

export interface FittedArchiveBridge {
  colIndex: number;
  header: string;
  versionTag: string;
  intercept: number;
  slope: number;
  quad?: number;
  n: number;
  r2: number;
  mae: number;
  chainedVia?: string;
  /** True when an Integrity archive column stores raw -300..+100 scores that must be rescaled via (x+300)/4. */
  rescaleIntegrityRaw?: boolean;
}

const DEFAULT_LIVE_IMPUTATION_FITS: LiveImputationFits = {
  integrity: DEFAULT_INTEGRITY_EB_PARAMS,
  vals: {
    lnIqSciIntercept: -26.5,
    lnIqSciBetaLnIq: 22.3,
    lnIqSciBetaSci: 0.075,
    lnIqIntercept: -27.2,
    lnIqSlope: 23.42,
    creatorOffsets: [],
  },
  dataAnalysis: {
    lnIqIntercept: -23.32,
    lnIqSlope: 19.211,
    creatorOffsets: [],
  },
  gdpx: {
    iqSciIntercept: 0.01,
    iqSciBetaIq: 0.0326,
    iqSciBetaSci: 0.0084,
    iqIntercept: 0.25,
    iqBetaIq: 0.0376,
    creatorOffsets: [
      ['openai', 0.093],
      ['deepseek', 0.072],
      ['alibaba', 0.024],
      ['thinking machines', 0.022],
      ['moonshot ai', -0.024],
      ['minimax', -0.031],
      ['spacexsi', -0.04],
      ['google', -0.055],
      ['z ai', -0.07],
    ],
  },
  science: {
    iqIntercept: 12.9,
    iqBetaIq: 0.735,
    creatorOffsets: [],
  },
  diagnostics: {
    iqSciIntercept: -0.27,
    iqSciBetaIq: 0.3838,
    iqSciBetaSci: 0.1971,
    iqIntercept: 2.16,
    iqBetaIq: 0.5343,
    creatorOffsets: [],
  },
  trickQuestionsOld: {
    iqSciIntercept: -2.389,
    iqSciBetaIq: 0.0285,
    iqSciBetaSci: 0.0431,
    iqSciBetaReas: 0.4446,
    iqIntercept: -1.342,
    iqBetaIq: 0.0442,
    iqBetaReas: 0.8357,
    iqOldIntercept: -4.224,
    iqOldBetaLnIq: 1.418,
    creatorOffsets: [],
  },
  plotReadingOld: {
    iqSciDaIntercept: -0.073,
    iqSciDaBetaLnIq: 0.2559,
    iqSciDaBetaSci: 0.0119,
    iqSciDaBetaDa: 0.0042,
    iqSciDaBetaReas: 0,
    iqSciIntercept: -0.665,
    iqSciBetaLnIq: 0.3393,
    iqSciBetaSci: 0.0118,
    iqSciBetaReas: 0.484,
    iqIntercept: -0.694,
    iqBetaLnIq: 0.4743,
    iqBetaReas: 0.5421,
    iqOldSciOldIntercept: -1.834,
    iqOldSciOldBetaLnIq: 0.8145,
    iqOldSciOldBetaSci: 0.004,
    iqOldIntercept: -2.35,
    iqOldBetaLnIq: 1.12,
    creatorOffsets: [],
  },
};

function logitPercent(pct: number): number {
  const clamped = Math.max(0.5, Math.min(99.5, pct));
  return Math.log(clamped / (100 - clamped));
}

function invLogitPercent(z: number): number {
  return 100 / (1 + Math.exp(-z));
}

function fitMixedEffectsCreatorModel(
  obs: Array<{ creator: string; y: number; features: number[] }>,
  kShrinkage: number,
  minOffsetAbs = 0.2,
  offsetDecimals = 1
): { beta: number[]; creatorOffsets: Array<[string, number]> } {
  const creatorU = new Map<string, number>();
  let beta: number[] = [];
  for (let iter = 0; iter < 30; iter++) {
    const yAdj = obs.map((o) => o.y - (creatorU.get(o.creator) ?? 0));
    beta = solveSmallRidgeOls(
      obs.map((o) => o.features),
      yAdj,
      1e-4
    );
    const resByCreator = new Map<string, number[]>();
    for (const o of obs) {
      if (!o.creator) continue;
      let pred = beta[0];
      for (let j = 0; j < o.features.length; j++) {
        pred += beta[j + 1] * o.features[j];
      }
      const list = resByCreator.get(o.creator) ?? [];
      list.push(o.y - pred);
      resByCreator.set(o.creator, list);
    }
    creatorU.clear();
    for (const [creator, residuals] of resByCreator.entries()) {
      const sumRes = residuals.reduce((a, b) => a + b, 0);
      creatorU.set(creator, sumRes / (residuals.length + kShrinkage));
    }
  }
  const creatorOffsets: Array<[string, number]> = [];
  for (const [creator, deltaRaw] of creatorU.entries()) {
    const delta = Number(deltaRaw.toFixed(offsetDecimals));
    if (Math.abs(delta) >= minOffsetAbs) {
      creatorOffsets.push([creator, delta]);
    }
  }
  creatorOffsets.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { beta, creatorOffsets };
}

/**
 * Huber-weighted (IRLS) Empirical Bayes mixed-effects fitter on log-transformed targets (e.g. LN(GDPx))
 * so frontier exponential scaling and lab specialization are captured without single extreme outliers
 * distorting the global curve for all labs.
 */
function fitRobustMixedEffectsCreatorModel(
  obs: Array<{ creator: string; y: number; features: number[] }>,
  kShrinkage: number,
  huberDelta = 0.3,
  minOffsetAbs = 0.02,
  offsetDecimals = 3
): { beta: number[]; weights: number[]; creatorOffsets: Array<[string, number]>; creatorMap: Map<string, number> } {
  const creatorU = new Map<string, number>();
  let weights = obs.map(() => 1);
  let beta: number[] = [];

  for (let iter = 0; iter < 30; iter++) {
    const yAdj = obs.map((o) => o.y - (creatorU.get(o.creator) ?? 0));
    beta = solveSmallRidgeOls(
      obs.map((o) => o.features),
      yAdj,
      1e-4,
      weights
    );
    const resByCreator = new Map<string, { wSum: number; wrSum: number }>();
    weights = obs.map((o) => {
      let fixed = beta[0];
      for (let j = 0; j < o.features.length; j++) {
        fixed += beta[j + 1] * o.features[j];
      }
      const u = creatorU.get(o.creator) ?? 0;
      const absRes = Math.abs(o.y - (fixed + u));
      const wi = absRes <= huberDelta ? 1 : huberDelta / absRes;
      if (o.creator) {
        const entry = resByCreator.get(o.creator) ?? { wSum: 0, wrSum: 0 };
        entry.wSum += wi;
        entry.wrSum += wi * (o.y - fixed);
        resByCreator.set(o.creator, entry);
      }
      return wi;
    });
    creatorU.clear();
    for (const [creator, { wSum, wrSum }] of resByCreator.entries()) {
      creatorU.set(creator, wrSum / (wSum + kShrinkage));
    }
  }

  const creatorOffsets: Array<[string, number]> = [];
  for (const [creator, deltaRaw] of creatorU.entries()) {
    const delta = Number(deltaRaw.toFixed(offsetDecimals));
    if (Math.abs(delta) >= minOffsetAbs) {
      creatorOffsets.push([creator, delta]);
    }
  }
  creatorOffsets.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return { beta, weights, creatorOffsets, creatorMap: creatorU };
}

/**
 * Dynamically fits active cross-benchmark score imputation parameters directly from the live Sheet's
 * released `Raw` measured cells (excluding unreleased future models, rounded consistently to 1 decimal).
 * Frozen legacy benchmark branches (IQ Old, Non-Hallu Old, Science Old, Vals v2/v2.1) stay static.
 */
export function fitAllLiveImputations(
  rows: string[][],
  layout: SheetColumnLayout,
  modelRowNumbers: number[]
): LiveImputationFits {
  const round1 = (v: number): number => Math.round(v * 10) / 10;
  const readNum1 = (row: string[], col: number | undefined): number | null => {
    if (col === undefined || col < 0) return null;
    const v = parseSheetNumericValue(row[col]);
    return v !== null ? round1(v) : null;
  };
  const distinctRaw = (rawCol: number | undefined, primaryCol: number): number | undefined =>
    rawCol !== undefined && rawCol >= 0 && rawCol !== primaryCol ? rawCol : undefined;

  const iqRawCol = distinctRaw(layout.colActCodeReasonRaw, layout.colActCodeReason);
  const nhRawCol = distinctRaw(layout.colNonHallucinationRaw, layout.colNonHallucination);
  const sciRawCol = distinctRaw(layout.colScienceKnowledgeRaw, layout.colScienceKnowledge);
  const intRawCol = distinctRaw(layout.colIntegrityRaw, layout.colIntegrity);
  const diagRawCol = distinctRaw(layout.colMedReasoningRaw, layout.colMedReasoning);
  const daRawCol = distinctRaw(layout.colExcelAgentRaw, layout.colExcelAgent);
  const gdpxRawCol = distinctRaw(layout.colTrickQuestionsRaw, layout.colTrickQuestions);
  const valsRawCol = distinctRaw(layout.colEconLegalRaw, layout.colEconLegal);
  const trickOldRawCol = distinctRaw(layout.colTrickOldRaw, layout.colTrickOld);
  const mmmuOldRawCol = distinctRaw(layout.colMmmuProOldRaw, layout.colMmmuProOld);
  const iqOldCol = layout.colIqOld >= 0 ? layout.colIqOld : undefined;
  const sciOldCol = layout.colScienceOld >= 0 ? layout.colScienceOld : undefined;

  // 1. Dynamically fit archive bridges (linear or guarded quadratic, direct or chained through newer archives)
  //    FIRST so every cross-benchmark regression can use calibrated multi-version IQ & Science predictors.
  const rawColByKey: Record<ImputationVariableKey, number | undefined> = {
    iq: iqRawCol,
    nonHallu: nhRawCol,
    science: sciRawCol,
    integrity: intRawCol,
    diagnostics: diagRawCol,
    dataAnalysis: daRawCol,
    gdpx: gdpxRawCol,
    vals: valsRawCol,
    trickQuestionsOld: trickOldRawCol,
    plotReadingOld: mmmuOldRawCol,
  };

  const fittedArchives: Partial<Record<ImputationVariableKey, FittedArchiveBridge[]>> = {};
  if (layout.archiveColumns) {
    // Detect per-column whether an Integrity archive column stores raw (-300..+100) vs rescaled (0..100) scores
    const integrityRawArchiveCols = new Set<number>();
    for (const archCol of layout.archiveColumns.integrity ?? []) {
      for (const rowNum of modelRowNumbers) {
        const row = rows[rowNum - 1];
        if (!row) continue;
        const v = parseSheetNumericValue(row[archCol.colIndex]);
        if (v !== null && v < 0) {
          integrityRawArchiveCols.add(archCol.colIndex);
          break;
        }
      }
    }
    const normalizeArchiveVal = (key: ImputationVariableKey, val: number, colIdx: number): number =>
      key === 'integrity' && integrityRawArchiveCols.has(colIdx) ? (val + 300) / 4 : val;
    const normalizeTargetVal = (key: ImputationVariableKey, val: number): number =>
      key === 'integrity' ? (val + 300) / 4 : val;

    const collectPairs = (
      colX: number,
      colY: number,
      key: ImputationVariableKey,
      yIsTargetRaw: boolean
    ): Array<{ x: number; y: number }> => {
      const obs: Array<{ x: number; y: number }> = [];
      for (const rowNum of modelRowNumbers) {
        const row = rows[rowNum - 1];
        if (!row) continue;
        const xRaw = parseSheetNumericValue(row[colX]);
        const yRawVal = parseSheetNumericValue(row[colY]);
        if (xRaw === null || yRawVal === null) continue;
        const xVal = round1(xRaw);
        const yRaw = round1(yRawVal);
        obs.push({
          x: normalizeArchiveVal(key, xVal, colX),
          y: yIsTargetRaw ? normalizeTargetVal(key, yRaw) : normalizeArchiveVal(key, yRaw, colY),
        });
      }
      return obs;
    };

    type CurveFit = {
      intercept: number;
      slope: number;
      quad: number;
      n: number;
      r2: number;
      mae: number;
    };

    const evaluateCurve = (
      obs: Array<{ x: number; y: number }>,
      intercept: number,
      slope: number,
      quad: number
    ): { r2: number; mae: number } => {
      const meanY = obs.reduce((s, o) => s + o.y, 0) / obs.length;
      let ssTot = 0;
      let ssRes = 0;
      let sumAbs = 0;
      for (const o of obs) {
        const pred = intercept + slope * o.x + quad * o.x * o.x;
        const err = o.y - pred;
        ssTot += (o.y - meanY) * (o.y - meanY);
        ssRes += err * err;
        sumAbs += Math.abs(err);
      }
      const r2 = ssTot > 1e-6 ? 1 - ssRes / ssTot : 0;
      const mae = sumAbs / obs.length;
      return { r2, mae };
    };

    const fitBridgeCurve = (
      obs: Array<{ x: number; y: number }>,
      minN: number,
      allowQuadratic: boolean
    ): CurveFit | null => {
      if (obs.length < minN) return null;
      const bLin = solveSmallRidgeOls(
        obs.map((o) => [o.x]),
        obs.map((o) => o.y),
        1e-4
      );
      const linIntercept = bLin[0];
      const linSlope = bLin[1];
      if (!Number.isFinite(linIntercept) || !Number.isFinite(linSlope)) return null;
      if (linSlope < 0.3 || linSlope > 2.2) return null;

      const linStats = evaluateCurve(obs, linIntercept, linSlope, 0);
      if (linStats.r2 < 0.5) return null;

      let best: CurveFit = {
        intercept: linIntercept,
        slope: linSlope,
        quad: 0,
        n: obs.length,
        r2: linStats.r2,
        mae: linStats.mae,
      };

      // Upgrade to a monotone convex quadratic bridge (e.g. IQ v4.3 -> v5.0) only when curvature
      // delivers a clear, statistically robust gain over linear and avoids negative low-end extrapolation.
      if (allowQuadratic && obs.length >= 20) {
        const bQuad = solveSmallRidgeOls(
          obs.map((o) => [o.x, o.x * o.x]),
          obs.map((o) => o.y),
          1e-4
        );
        const q0 = bQuad[0];
        const q1 = bQuad[1];
        const q2 = bQuad[2];
        const vertexX = q2 > 0 ? -q1 / (2 * q2) : Infinity;
        if (
          Number.isFinite(q0) &&
          Number.isFinite(q1) &&
          Number.isFinite(q2) &&
          q2 > 0.0005 &&
          q2 < 0.05 &&
          vertexX <= 6 &&
          q0 + q1 * 5 + q2 * 25 >= 0
        ) {
          const quadStats = evaluateCurve(obs, q0, q1, q2);
          if (quadStats.r2 >= linStats.r2 + 0.015 && quadStats.mae < linStats.mae * 0.9) {
            best = {
              intercept: q0,
              slope: q1,
              quad: q2,
              n: obs.length,
              r2: quadStats.r2,
              mae: quadStats.mae,
            };
          }
        }
      }

      return best;
    };

    for (const key of Object.keys(layout.archiveColumns) as ImputationVariableKey[]) {
      const cols = layout.archiveColumns[key];
      const targetRawCol = rawColByKey[key];
      if (!cols || cols.length === 0 || targetRawCol === undefined) continue;

      const allowQuadratic = key === 'iq';
      // Columns are sorted newest-first (e.g. IQ v5.0 -> v4.3; Vals v2.2 -> v2.1 -> v2 -> v1).
      // Evaluate both direct fit and chained fits through newer linear bridges, then pick the
      // strongest bridge so older versions with huge overlap to an intermediate version (e.g.
      // IQ v4.3 -> v5.0 n=56 -> v5.1 R²=0.997) automatically beat sparse direct fits.
      const bridges: FittedArchiveBridge[] = [];
      for (const archCol of cols) {
        if (archCol.colIndex === targetRawCol) continue;

        const isRescaledIntegrityArchive =
          key === 'integrity' && integrityRawArchiveCols.has(archCol.colIndex);
        const directObs = collectPairs(archCol.colIndex, targetRawCol, key, true);
        const directFit = fitBridgeCurve(directObs, 8, allowQuadratic);
        const directBridge: FittedArchiveBridge | null = directFit
          ? {
              colIndex: archCol.colIndex,
              header: archCol.header,
              versionTag: archCol.versionTag,
              intercept: Number(directFit.intercept.toFixed(2)),
              slope: Number(directFit.slope.toFixed(4)),
              ...(directFit.quad !== 0 ? { quad: Number(directFit.quad.toFixed(5)) } : {}),
              n: directFit.n,
              r2: Number(directFit.r2.toFixed(3)),
              mae: Number(directFit.mae.toFixed(2)),
              ...(isRescaledIntegrityArchive ? { rescaleIntegrityRaw: true } : {}),
            }
          : null;

        // Try chaining through each already-fitted newer linear archive bridge
        let bestChained: (FittedArchiveBridge & { _score: number }) | null = null;
        for (const prevBridge of bridges) {
          if (prevBridge.quad && prevBridge.quad !== 0) continue;
          const stepObs = collectPairs(archCol.colIndex, prevBridge.colIndex, key, false);
          const stepFit = fitBridgeCurve(stepObs, 8, allowQuadratic);
          if (!stepFit) continue;

          const composedIntercept = prevBridge.intercept + prevBridge.slope * stepFit.intercept;
          const composedSlope = prevBridge.slope * stepFit.slope;
          const composedQuad = prevBridge.slope * stepFit.quad;
          if (
            !Number.isFinite(composedIntercept) ||
            !Number.isFinite(composedSlope) ||
            !Number.isFinite(composedQuad)
          ) {
            continue;
          }
          if (composedQuad === 0 && (composedSlope < 0.3 || composedSlope > 2.5)) {
            continue;
          }
          const composedR2 = prevBridge.r2 * stepFit.r2;
          if (composedR2 < 0.45) continue;

          const composedMae = Math.hypot(prevBridge.mae, Math.abs(prevBridge.slope) * stepFit.mae);
          const qualityScore =
            composedR2 +
            (stepFit.n >= 12 ? 0.05 : 0) +
            Math.min(stepFit.n, 60) * 0.0008 +
            (composedQuad > 0 ? 0.01 : 0);
          if (!bestChained || qualityScore > bestChained._score) {
            bestChained = {
              colIndex: archCol.colIndex,
              header: archCol.header,
              versionTag: archCol.versionTag,
              intercept: Number(composedIntercept.toFixed(2)),
              slope: Number(composedSlope.toFixed(4)),
              ...(composedQuad !== 0 ? { quad: Number(composedQuad.toFixed(5)) } : {}),
              n: stepFit.n,
              r2: Number(composedR2.toFixed(3)),
              mae: Number(composedMae.toFixed(2)),
              chainedVia: prevBridge.chainedVia
                ? `${prevBridge.versionTag} → ${prevBridge.chainedVia}`
                : prevBridge.versionTag,
              ...(isRescaledIntegrityArchive ? { rescaleIntegrityRaw: true } : {}),
              _score: qualityScore,
            };
          }
        }

        const preferChained = (() => {
          if (!bestChained) return false;
          if (!directBridge) return true;
          if (directBridge.n < 12) return true;
          if (directBridge.n >= 25 && directBridge.r2 >= bestChained.r2 - 0.01) return false;
          if (bestChained.r2 >= directBridge.r2 + 0.015) return true;
          if (bestChained.n >= directBridge.n * 1.5 && bestChained.r2 >= directBridge.r2 - 0.005) {
            return true;
          }
          return false;
        })();

        if (preferChained && bestChained) {
          const { _score: _ignored, ...cleanBridge } = bestChained;
          bridges.push(cleanBridge);
        } else if (directBridge) {
          bridges.push(directBridge);
        }
      }
      if (bridges.length > 0) {
        fittedArchives[key] = bridges;
      }
    }
  }

  const evalBridgeVal = (bridge: FittedArchiveBridge, x: number): number =>
    bridge.intercept + bridge.slope * x + (bridge.quad ? bridge.quad * x * x : 0);

  const iqBridges = fittedArchives.iq ?? [];
  const iqOldCoveredByArchive =
    iqOldCol !== undefined && iqBridges.some((b) => b.colIndex === iqOldCol);

  // Generic real-measured + calibrated-archive reader for ANY benchmark (never reads cross-imputed columns)
  const readBridgedMetric = (
    row: string[],
    key: ImputationVariableKey,
    rawCol: number | undefined,
    minVal: number,
    maxVal: number
  ): number | null => {
    const raw = readNum1(row, rawCol);
    if (raw !== null) {
      return key === 'integrity'
        ? round1(Math.min(maxVal, Math.max(minVal, (raw + 300) / 4)))
        : raw;
    }
    const bridges = fittedArchives[key] ?? [];
    for (const bridge of bridges) {
      const avRawParsed = parseSheetNumericValue(row[bridge.colIndex]);
      if (avRawParsed !== null) {
        const avRaw = round1(avRawParsed);
        const av = bridge.rescaleIntegrityRaw ? (avRaw + 300) / 4 : avRaw;
        return round1(Math.min(maxVal, Math.max(minVal, evalBridgeVal(bridge, av))));
      }
    }
    return null;
  };

  // Unified v5.1-scale IQ predictor: Raw IQ -> calibrated IQ archive bridge(s) -> legacy IQ old -> main IQ col
  const readBridgedIq = (row: string[]): number | null => {
    const bridged = readBridgedMetric(row, 'iq', iqRawCol, 1, 95);
    if (bridged !== null) return bridged;
    if (!iqOldCoveredByArchive && iqOldCol !== undefined) {
      const legacyRaw = parseSheetNumericValue(row[iqOldCol]);
      if (legacyRaw !== null && legacyRaw > 0) {
        const legacy = round1(legacyRaw);
        return round1(Math.min(95, Math.max(1, 1.63 + 0.07 * legacy + 0.015 * legacy * legacy)));
      }
    }
    return readNum1(row, layout.colActCodeReason >= 0 ? layout.colActCodeReason : undefined);
  };

  // Unified real-measured predictors across all benchmarks (Raw -> calibrated archive bridge(s))
  const readBridgedSci = (row: string[]): number | null =>
    readBridgedMetric(row, 'science', sciRawCol, 0, 100);
  const readBridgedDa = (row: string[]): number | null =>
    readBridgedMetric(row, 'dataAnalysis', daRawCol, 1, 95);
  const readBridgedGdpx = (row: string[]): number | null =>
    readBridgedMetric(row, 'gdpx', gdpxRawCol, 0, 95);
  const readBridgedDiag = (row: string[]): number | null =>
    readBridgedMetric(row, 'diagnostics', diagRawCol, 0, 95);
  const readBridgedSb = (row: string[]): number | null =>
    readBridgedMetric(row, 'trickQuestionsOld', trickOldRawCol, 1, 99);
  const readBridgedMmmu = (row: string[]): number | null =>
    readBridgedMetric(row, 'plotReadingOld', mmmuOldRawCol, 1, 99);
  const readBridgedIntegrityTarget = (row: string[]): number | null =>
    readBridgedMetric(row, 'integrity', intRawCol, 0, 100);

  const daObs: Array<{ creator: string; y: number; features: number[] }> = [];
  const gdpx2Obs: Array<{ creator: string; y: number; features: number[] }> = [];
  const gdpx1Obs: Array<{ creator: string; y: number; features: number[] }> = [];
  const sciObs: Array<{ creator: string; y: number; features: number[] }> = [];
  const diag2Obs: Array<{ creator: string; y: number; features: number[] }> = [];
  const diag1Obs: Array<{ creator: string; y: number; features: number[] }> = [];
  const sb2Obs: Array<{ creator: string; y: number; features: number[]; isReas: number }> = [];
  const sb1Obs: Array<{ creator: string; y: number; features: number[]; isReas: number }> = [];
  const sbOldObs: Array<{ creator: string; y: number; features: number[] }> = [];
  const mmmu3Obs: Array<{ creator: string; y: number; features: number[]; isReas: number }> = [];
  const mmmu2Obs: Array<{ creator: string; y: number; features: number[]; isReas: number }> = [];
  const mmmu1Obs: Array<{ creator: string; y: number; features: number[]; isReas: number }> = [];
  const mmmuOld2Obs: Array<{ creator: string; y: number; features: number[] }> = [];
  const mmmuOld1Obs: Array<{ creator: string; y: number; features: number[] }> = [];
  const hasReasoningCol = layout.colReasoning !== undefined && layout.colReasoning >= 0;

  for (const rowNum of modelRowNumbers) {
    const row = rows[rowNum - 1];
    if (!row) continue;
    const creator =
      layout.colModelCreator >= 0 ? (row[layout.colModelCreator] || '').trim().toLowerCase() : '';
    const iq = readBridgedIq(row);
    const sci = readBridgedSci(row);
    const diag = readBridgedDiag(row);
    const da = readBridgedDa(row);
    const gdpx = readBridgedGdpx(row);
    const sb = readBridgedSb(row);
    const mmmu = readBridgedMmmu(row);
    const iqOld = readNum1(row, iqOldCol);
    const sciOld = readNum1(row, sciOldCol);
    const reasParsed = hasReasoningCol ? parseSheetIsReasoning(row[layout.colReasoning!]) : null;
    const relIsoRow =
      layout.colReleaseDate >= 0 ? parseReleaseIsoDate(row[layout.colReleaseDate]) : null;
    const isReasFlag =
      reasParsed !== null ? (reasParsed ? 1 : 0) : relIsoRow && relIsoRow >= '2025-04-15' ? 1 : 0;

    if (da !== null && iq !== null && iq > 0) {
      daObs.push({ creator, y: da, features: [Math.log(iq)] });
    }
    if (gdpx !== null && gdpx > 0 && iq !== null) {
      const logGdpx = Math.log(gdpx);
      gdpx1Obs.push({ creator, y: logGdpx, features: [iq] });
      if (sci !== null) gdpx2Obs.push({ creator, y: logGdpx, features: [iq, sci] });
    }
    if (sci !== null && iq !== null) {
      sciObs.push({ creator, y: sci, features: [iq] });
    }
    if (diag !== null && iq !== null) {
      diag1Obs.push({ creator, y: diag, features: [iq] });
      if (sci !== null) diag2Obs.push({ creator, y: diag, features: [iq, sci] });
    }
    if (sb !== null && sb > 0) {
      const logitSb = logitPercent(sb);
      if (iq !== null && iq > 0) {
        sb1Obs.push({ creator, y: logitSb, features: [iq], isReas: isReasFlag });
        if (sci !== null) {
          sb2Obs.push({ creator, y: logitSb, features: [iq, sci], isReas: isReasFlag });
        }
      }
      if (iqOld !== null && iqOld > 0) {
        sbOldObs.push({ creator, y: logitSb, features: [Math.log(iqOld)] });
      }
    }
    // Exclude text-only blind models (mmmu === 0); logit curve handles full IQ > 0 range cleanly
    if (mmmu !== null && mmmu > 0) {
      const logitMmmu = logitPercent(mmmu);
      if (iq !== null && iq > 0) {
        mmmu1Obs.push({ creator, y: logitMmmu, features: [Math.log(iq)], isReas: isReasFlag });
        if (sci !== null) {
          mmmu2Obs.push({ creator, y: logitMmmu, features: [Math.log(iq), sci], isReas: isReasFlag });
          if (da !== null) {
            mmmu3Obs.push({
              creator,
              y: logitMmmu,
              features: [Math.log(iq), sci, da],
              isReas: isReasFlag,
            });
          }
        }
      }
      if (iqOld !== null && iqOld > 0) {
        mmmuOld1Obs.push({ creator, y: logitMmmu, features: [Math.log(iqOld)] });
        if (sciOld !== null) {
          mmmuOld2Obs.push({ creator, y: logitMmmu, features: [Math.log(iqOld), sciOld] });
        }
      }
    }
  }

  const fits: LiveImputationFits = {
    integrity: fitIntegrityEmpiricalBayes(
      rows,
      layout,
      modelRowNumbers,
      readBridgedIq,
      readBridgedGdpx,
      readBridgedIntegrityTarget
    ),
    vals: {
      ...DEFAULT_LIVE_IMPUTATION_FITS.vals,
      creatorOffsets: [...DEFAULT_LIVE_IMPUTATION_FITS.vals.creatorOffsets],
    },
    dataAnalysis: {
      ...DEFAULT_LIVE_IMPUTATION_FITS.dataAnalysis,
      creatorOffsets: [...DEFAULT_LIVE_IMPUTATION_FITS.dataAnalysis.creatorOffsets],
    },
    gdpx: {
      ...DEFAULT_LIVE_IMPUTATION_FITS.gdpx,
      creatorOffsets: [...DEFAULT_LIVE_IMPUTATION_FITS.gdpx.creatorOffsets],
    },
    science: {
      ...DEFAULT_LIVE_IMPUTATION_FITS.science,
      creatorOffsets: [...DEFAULT_LIVE_IMPUTATION_FITS.science.creatorOffsets],
    },
    diagnostics: {
      ...DEFAULT_LIVE_IMPUTATION_FITS.diagnostics,
      creatorOffsets: [...DEFAULT_LIVE_IMPUTATION_FITS.diagnostics.creatorOffsets],
    },
    trickQuestionsOld: {
      ...DEFAULT_LIVE_IMPUTATION_FITS.trickQuestionsOld,
      creatorOffsets: [...DEFAULT_LIVE_IMPUTATION_FITS.trickQuestionsOld.creatorOffsets],
    },
    plotReadingOld: {
      ...DEFAULT_LIVE_IMPUTATION_FITS.plotReadingOld,
      creatorOffsets: [...DEFAULT_LIVE_IMPUTATION_FITS.plotReadingOld.creatorOffsets],
    },
  };

  if (Object.keys(fittedArchives).length > 0) {
    fits.archiveBridges = fittedArchives;
  }

  if (daObs.length >= 10) {
    const res = fitMixedEffectsCreatorModel(daObs, 4, 0.2);
    if (
      res.beta.length === 2 &&
      Number.isFinite(res.beta[0]) &&
      Number.isFinite(res.beta[1]) &&
      res.beta[1] > 5 &&
      res.beta[1] < 50
    ) {
      fits.dataAnalysis = {
        lnIqIntercept: Number(res.beta[0].toFixed(2)),
        lnIqSlope: Number(res.beta[1].toFixed(3)),
        creatorOffsets: res.creatorOffsets,
      };
    }
  }

  if (gdpx2Obs.length >= 10) {
    const res = fitRobustMixedEffectsCreatorModel(gdpx2Obs, 3, 0.3, 0.02, 3);
    if (
      res.beta.length === 3 &&
      Number.isFinite(res.beta[0]) &&
      Number.isFinite(res.beta[1]) &&
      Number.isFinite(res.beta[2]) &&
      res.beta[1] > 0.005 &&
      res.beta[1] < 0.12 &&
      res.beta[2] >= -0.02 &&
      res.beta[2] < 0.08
    ) {
      fits.gdpx.iqSciIntercept = Number(res.beta[0].toFixed(3));
      fits.gdpx.iqSciBetaIq = Number(res.beta[1].toFixed(4));
      fits.gdpx.iqSciBetaSci = Number(res.beta[2].toFixed(4));
      fits.gdpx.creatorOffsets = res.creatorOffsets;

      if (gdpx1Obs.length >= 10) {
        const offsetMap = new Map(res.creatorOffsets);
        const y1Adj = gdpx1Obs.map((o) => o.y - (offsetMap.get(o.creator) ?? 0));
        // Reuse Huber weighting on the 1-predictor log fallback too
        let w1 = gdpx1Obs.map(() => 1);
        let b1: number[] = [];
        for (let iter = 0; iter < 15; iter++) {
          b1 = solveSmallRidgeOls(
            gdpx1Obs.map((o) => o.features),
            y1Adj,
            1e-4,
            w1
          );
          w1 = gdpx1Obs.map((o, idx) => {
            const absRes = Math.abs(y1Adj[idx] - (b1[0] + b1[1] * o.features[0]));
            return absRes <= 0.3 ? 1 : 0.3 / absRes;
          });
        }
        if (Number.isFinite(b1[0]) && Number.isFinite(b1[1]) && b1[1] > 0.005 && b1[1] < 0.12) {
          fits.gdpx.iqIntercept = Number(b1[0].toFixed(3));
          fits.gdpx.iqBetaIq = Number(b1[1].toFixed(4));
        }
      }
    }
  }

  if (sciObs.length >= 15) {
    const res = fitMixedEffectsCreatorModel(sciObs, 3, 0.2);
    if (
      res.beta.length === 2 &&
      Number.isFinite(res.beta[0]) &&
      Number.isFinite(res.beta[1]) &&
      res.beta[1] > 0.2 &&
      res.beta[1] < 2.0
    ) {
      fits.science = {
        iqIntercept: Number(res.beta[0].toFixed(1)),
        iqBetaIq: Number(res.beta[1].toFixed(3)),
        creatorOffsets: res.creatorOffsets,
      };
    }
  }

  if (diag2Obs.length >= 10) {
    const res = fitMixedEffectsCreatorModel(diag2Obs, 3, 0.2);
    if (
      res.beta.length === 3 &&
      Number.isFinite(res.beta[0]) &&
      Number.isFinite(res.beta[1]) &&
      Number.isFinite(res.beta[2]) &&
      res.beta[1] + res.beta[2] > 0.1
    ) {
      fits.diagnostics.iqSciIntercept = Number(res.beta[0].toFixed(2));
      fits.diagnostics.iqSciBetaIq = Number(res.beta[1].toFixed(4));
      fits.diagnostics.iqSciBetaSci = Number(res.beta[2].toFixed(4));
      fits.diagnostics.creatorOffsets = res.creatorOffsets;

      if (diag1Obs.length >= 10) {
        const offsetMap = new Map(res.creatorOffsets);
        const b1 = solveSmallRidgeOls(
          diag1Obs.map((o) => o.features),
          diag1Obs.map((o) => o.y - (offsetMap.get(o.creator) ?? 0)),
          1e-4
        );
        if (Number.isFinite(b1[0]) && Number.isFinite(b1[1]) && b1[1] > 0.1 && b1[1] < 2.0) {
          fits.diagnostics.iqIntercept = Number(b1[0].toFixed(2));
          fits.diagnostics.iqBetaIq = Number(b1[1].toFixed(4));
        }
      }
    }
  }

  if (sb2Obs.length >= 12) {
    const sb2ReasCount = sb2Obs.filter((o) => o.isReas === 1).length;
    const sb2NonReasCount = sb2Obs.length - sb2ReasCount;
    const useSb2Reas = hasReasoningCol && sb2ReasCount >= 3 && sb2NonReasCount >= 3;

    let res = fitMixedEffectsCreatorModel(
      useSb2Reas
        ? sb2Obs.map((o) => ({ creator: o.creator, y: o.y, features: [...o.features, o.isReas] }))
        : sb2Obs,
      3,
      0.02,
      3
    );
    let fittedBetaReas =
      useSb2Reas && res.beta.length === 4 && Number.isFinite(res.beta[3]) && res.beta[3] > 0 && res.beta[3] < 3
        ? res.beta[3]
        : 0;
    if (useSb2Reas && fittedBetaReas === 0) {
      // Fallback to 2-predictor fit if Reasoning adds no positive signal in this dataset
      res = fitMixedEffectsCreatorModel(sb2Obs, 3, 0.02, 3);
    }

    if (
      res.beta.length >= 3 &&
      Number.isFinite(res.beta[0]) &&
      res.beta[1] > 0.005 &&
      res.beta[1] < 0.2
    ) {
      fits.trickQuestionsOld.iqSciIntercept = Number(res.beta[0].toFixed(3));
      fits.trickQuestionsOld.iqSciBetaIq = Number(res.beta[1].toFixed(4));
      fits.trickQuestionsOld.iqSciBetaSci = Number(res.beta[2].toFixed(4));
      fits.trickQuestionsOld.iqSciBetaReas = Number(fittedBetaReas.toFixed(4));
      fits.trickQuestionsOld.creatorOffsets = res.creatorOffsets;

      const offsetMap = new Map(res.creatorOffsets);
      const sb1ReasCount = sb1Obs.filter((o) => o.isReas === 1).length;
      const sb1NonReasCount = sb1Obs.length - sb1ReasCount;
      const useSb1Reas = hasReasoningCol && sb1ReasCount >= 3 && sb1NonReasCount >= 3;
      const sb1YAdj = sb1Obs.map((o) => o.y - (offsetMap.get(o.creator) ?? 0));
      let b1 = solveSmallRidgeOls(
        useSb1Reas ? sb1Obs.map((o) => [...o.features, o.isReas]) : sb1Obs.map((o) => o.features),
        sb1YAdj,
        1e-4
      );
      let fittedIqBetaReas =
        useSb1Reas && b1.length === 3 && Number.isFinite(b1[2]) && b1[2] > 0 && b1[2] < 3
          ? b1[2]
          : 0;
      if (useSb1Reas && fittedIqBetaReas === 0) {
        b1 = solveSmallRidgeOls(sb1Obs.map((o) => o.features), sb1YAdj, 1e-4);
      }
      if (Number.isFinite(b1[0]) && Number.isFinite(b1[1]) && b1[1] > 0.005 && b1[1] < 0.2) {
        fits.trickQuestionsOld.iqIntercept = Number(b1[0].toFixed(3));
        fits.trickQuestionsOld.iqBetaIq = Number(b1[1].toFixed(4));
        fits.trickQuestionsOld.iqBetaReas = Number(fittedIqBetaReas.toFixed(4));
      }
      if (sbOldObs.length >= 12) {
        const bOld = solveSmallRidgeOls(
          sbOldObs.map((o) => o.features),
          sbOldObs.map((o) => o.y - (offsetMap.get(o.creator) ?? 0)),
          1e-4
        );
        if (Number.isFinite(bOld[0]) && Number.isFinite(bOld[1]) && bOld[1] > 0.2 && bOld[1] < 5) {
          fits.trickQuestionsOld.iqOldIntercept = Number(bOld[0].toFixed(3));
          fits.trickQuestionsOld.iqOldBetaLnIq = Number(bOld[1].toFixed(4));
        }
      }
    }
  }

  if (mmmu2Obs.length >= 15) {
    const mmmu2ReasCount = mmmu2Obs.filter((o) => o.isReas === 1).length;
    const mmmu2NonReasCount = mmmu2Obs.length - mmmu2ReasCount;
    const useMmmu2Reas = hasReasoningCol && mmmu2ReasCount >= 3 && mmmu2NonReasCount >= 3;

    let res = fitMixedEffectsCreatorModel(
      useMmmu2Reas
        ? mmmu2Obs.map((o) => ({ creator: o.creator, y: o.y, features: [...o.features, o.isReas] }))
        : mmmu2Obs,
      3,
      0.02,
      3
    );
    let fittedMmmu2BetaReas =
      useMmmu2Reas && res.beta.length === 4 && Number.isFinite(res.beta[3]) && res.beta[3] > 0 && res.beta[3] < 3
        ? res.beta[3]
        : 0;
    if (useMmmu2Reas && fittedMmmu2BetaReas === 0) {
      res = fitMixedEffectsCreatorModel(mmmu2Obs, 3, 0.02, 3);
    }

    if (res.beta.length >= 3 && Number.isFinite(res.beta[0]) && res.beta[1] > 0.05) {
      fits.plotReadingOld.iqSciIntercept = Number(res.beta[0].toFixed(3));
      fits.plotReadingOld.iqSciBetaLnIq = Number(res.beta[1].toFixed(4));
      fits.plotReadingOld.iqSciBetaSci = Number(res.beta[2].toFixed(4));
      fits.plotReadingOld.iqSciBetaReas = Number(fittedMmmu2BetaReas.toFixed(4));
      fits.plotReadingOld.creatorOffsets = res.creatorOffsets;

      const offsetMap = new Map(res.creatorOffsets);
      if (mmmu1Obs.length >= 15) {
        const mmmu1ReasCount = mmmu1Obs.filter((o) => o.isReas === 1).length;
        const mmmu1NonReasCount = mmmu1Obs.length - mmmu1ReasCount;
        const useMmmu1Reas = hasReasoningCol && mmmu1ReasCount >= 3 && mmmu1NonReasCount >= 3;
        const mmmu1YAdj = mmmu1Obs.map((o) => o.y - (offsetMap.get(o.creator) ?? 0));
        let b1 = solveSmallRidgeOls(
          useMmmu1Reas
            ? mmmu1Obs.map((o) => [...o.features, o.isReas])
            : mmmu1Obs.map((o) => o.features),
          mmmu1YAdj,
          1e-4
        );
        let fittedMmmu1BetaReas =
          useMmmu1Reas && b1.length === 3 && Number.isFinite(b1[2]) && b1[2] > 0 && b1[2] < 3
            ? b1[2]
            : 0;
        if (useMmmu1Reas && fittedMmmu1BetaReas === 0) {
          b1 = solveSmallRidgeOls(mmmu1Obs.map((o) => o.features), mmmu1YAdj, 1e-4);
        }
        if (Number.isFinite(b1[0]) && Number.isFinite(b1[1]) && b1[1] > 0.1 && b1[1] < 5) {
          fits.plotReadingOld.iqIntercept = Number(b1[0].toFixed(3));
          fits.plotReadingOld.iqBetaLnIq = Number(b1[1].toFixed(4));
          fits.plotReadingOld.iqBetaReas = Number(fittedMmmu1BetaReas.toFixed(4));
        }
      }
      if (mmmu3Obs.length >= 15) {
        const mmmu3ReasCount = mmmu3Obs.filter((o) => o.isReas === 1).length;
        const mmmu3NonReasCount = mmmu3Obs.length - mmmu3ReasCount;
        const useMmmu3Reas = hasReasoningCol && mmmu3ReasCount >= 3 && mmmu3NonReasCount >= 3;
        const mmmu3YAdj = mmmu3Obs.map((o) => o.y - (offsetMap.get(o.creator) ?? 0));
        let b3 = solveSmallRidgeOls(
          useMmmu3Reas
            ? mmmu3Obs.map((o) => [...o.features, o.isReas])
            : mmmu3Obs.map((o) => o.features),
          mmmu3YAdj,
          1e-4
        );
        let fittedMmmu3BetaReas =
          useMmmu3Reas && b3.length === 5 && Number.isFinite(b3[4]) && b3[4] > 0 && b3[4] < 3
            ? b3[4]
            : 0;
        if (useMmmu3Reas && fittedMmmu3BetaReas === 0) {
          b3 = solveSmallRidgeOls(mmmu3Obs.map((o) => o.features), mmmu3YAdj, 1e-4);
        }
        if (
          Number.isFinite(b3[0]) &&
          Number.isFinite(b3[1]) &&
          Number.isFinite(b3[2]) &&
          Number.isFinite(b3[3]) &&
          b3[1] > 0.05 &&
          b3[3] > 0
        ) {
          fits.plotReadingOld.iqSciDaIntercept = Number(b3[0].toFixed(3));
          fits.plotReadingOld.iqSciDaBetaLnIq = Number(b3[1].toFixed(4));
          fits.plotReadingOld.iqSciDaBetaSci = Number(b3[2].toFixed(4));
          fits.plotReadingOld.iqSciDaBetaDa = Number(b3[3].toFixed(4));
          fits.plotReadingOld.iqSciDaBetaReas = Number(fittedMmmu3BetaReas.toFixed(4));
        } else {
          // If Data Analysis adds no positive marginal signal in the smaller subset, mirror the 2-predictor fit
          fits.plotReadingOld.iqSciDaIntercept = fits.plotReadingOld.iqSciIntercept;
          fits.plotReadingOld.iqSciDaBetaLnIq = fits.plotReadingOld.iqSciBetaLnIq;
          fits.plotReadingOld.iqSciDaBetaSci = fits.plotReadingOld.iqSciBetaSci;
          fits.plotReadingOld.iqSciDaBetaDa = 0;
          fits.plotReadingOld.iqSciDaBetaReas = fits.plotReadingOld.iqSciBetaReas;
        }
      } else {
        fits.plotReadingOld.iqSciDaIntercept = fits.plotReadingOld.iqSciIntercept;
        fits.plotReadingOld.iqSciDaBetaLnIq = fits.plotReadingOld.iqSciBetaLnIq;
        fits.plotReadingOld.iqSciDaBetaSci = fits.plotReadingOld.iqSciBetaSci;
        fits.plotReadingOld.iqSciDaBetaDa = 0;
        fits.plotReadingOld.iqSciDaBetaReas = fits.plotReadingOld.iqSciBetaReas;
      }

      if (mmmuOld1Obs.length >= 15) {
        const bOld1 = solveSmallRidgeOls(
          mmmuOld1Obs.map((o) => o.features),
          mmmuOld1Obs.map((o) => o.y - (offsetMap.get(o.creator) ?? 0)),
          1e-4
        );
        if (Number.isFinite(bOld1[0]) && Number.isFinite(bOld1[1]) && bOld1[1] > 0.1 && bOld1[1] < 5) {
          fits.plotReadingOld.iqOldIntercept = Number(bOld1[0].toFixed(3));
          fits.plotReadingOld.iqOldBetaLnIq = Number(bOld1[1].toFixed(4));
        }
      }
      if (mmmuOld2Obs.length >= 15) {
        const bOld2 = solveSmallRidgeOls(
          mmmuOld2Obs.map((o) => o.features),
          mmmuOld2Obs.map((o) => o.y - (offsetMap.get(o.creator) ?? 0)),
          1e-4
        );
        if (
          Number.isFinite(bOld2[0]) &&
          Number.isFinite(bOld2[1]) &&
          Number.isFinite(bOld2[2]) &&
          bOld2[1] > 0.1 &&
          bOld2[2] >= 0
        ) {
          fits.plotReadingOld.iqOldSciOldIntercept = Number(bOld2[0].toFixed(3));
          fits.plotReadingOld.iqOldSciOldBetaLnIq = Number(bOld2[1].toFixed(4));
          fits.plotReadingOld.iqOldSciOldBetaSci = Number(bOld2[2].toFixed(4));
        } else {
          fits.plotReadingOld.iqOldSciOldIntercept = fits.plotReadingOld.iqOldIntercept;
          fits.plotReadingOld.iqOldSciOldBetaLnIq = fits.plotReadingOld.iqOldBetaLnIq;
          fits.plotReadingOld.iqOldSciOldBetaSci = 0;
        }
      } else {
        fits.plotReadingOld.iqOldSciOldIntercept = fits.plotReadingOld.iqOldIntercept;
        fits.plotReadingOld.iqOldSciOldBetaLnIq = fits.plotReadingOld.iqOldBetaLnIq;
        fits.plotReadingOld.iqOldSciOldBetaSci = 0;
      }
    }
  }

  // Fit Vals non-archive fallback (`LN(IQ) + Sci + Lab-EB` and 1-predictor `LN(IQ) + Lab-EB`)
  // across ALL models with either Vals Raw OR a calibrated Vals archive bridge (v2.2 -> v2.1 -> v2 -> v1),
  // using bridged IQ and real-measured Science across the full spectrum.
  const valsBridges = fittedArchives.vals ?? [];
  const vals2Obs: Array<{ creator: string; y: number; features: number[] }> = [];
  const vals1Obs: Array<{ creator: string; y: number; features: number[] }> = [];
  for (const rowNum of modelRowNumbers) {
    const row = rows[rowNum - 1];
    if (!row) continue;
    const iq = readBridgedIq(row);
    if (iq === null || iq <= 0) continue;
    const creator =
      layout.colModelCreator >= 0 ? (row[layout.colModelCreator] || '').trim().toLowerCase() : '';
    const sci = readBridgedSci(row);
    let yVals =
      valsRawCol !== undefined && valsRawCol >= 0 ? parseSheetNumericValue(row[valsRawCol]) : null;
    if (yVals === null) {
      for (const bridge of valsBridges) {
        const av = parseSheetNumericValue(row[bridge.colIndex]);
        if (av !== null) {
          yVals = Math.min(95, Math.max(5, evalBridgeVal(bridge, av)));
          break;
        }
      }
    }
    if (yVals === null) continue;
    const lnIq = Math.log(iq);
    vals1Obs.push({ creator, y: yVals, features: [lnIq] });
    if (sci !== null) {
      vals2Obs.push({ creator, y: yVals, features: [lnIq, sci] });
    }
  }

  if (vals2Obs.length >= 12) {
    const res = fitMixedEffectsCreatorModel(vals2Obs, 3, 0.2);
    if (
      res.beta.length === 3 &&
      Number.isFinite(res.beta[0]) &&
      Number.isFinite(res.beta[1]) &&
      Number.isFinite(res.beta[2]) &&
      res.beta[1] > 5 &&
      res.beta[1] < 60
    ) {
      fits.vals.lnIqSciIntercept = Number(res.beta[0].toFixed(2));
      fits.vals.lnIqSciBetaLnIq = Number(res.beta[1].toFixed(2));
      fits.vals.lnIqSciBetaSci = Number(res.beta[2].toFixed(4));
      fits.vals.creatorOffsets = res.creatorOffsets;

      const offsetMap = new Map(res.creatorOffsets);
      const b1 = solveSmallRidgeOls(
        vals1Obs.map((o) => o.features),
        vals1Obs.map((o) => o.y - (offsetMap.get(o.creator) ?? 0)),
        1e-4
      );
      if (Number.isFinite(b1[0]) && Number.isFinite(b1[1]) && b1[1] > 5 && b1[1] < 60) {
        fits.vals.lnIqIntercept = Number(b1[0].toFixed(2));
        fits.vals.lnIqSlope = Number(b1[1].toFixed(2));
      }
    }
  } else if (vals1Obs.length >= 10) {
    const res = fitMixedEffectsCreatorModel(vals1Obs, 3, 0.2);
    if (res.beta.length === 2 && Number.isFinite(res.beta[0]) && res.beta[1] > 5 && res.beta[1] < 60) {
      fits.vals.lnIqIntercept = Number(res.beta[0].toFixed(2));
      fits.vals.lnIqSlope = Number(res.beta[1].toFixed(2));
      fits.vals.lnIqSciIntercept = fits.vals.lnIqIntercept;
      fits.vals.lnIqSciBetaLnIq = fits.vals.lnIqSlope;
      fits.vals.lnIqSciBetaSci = 0;
      fits.vals.creatorOffsets = res.creatorOffsets;
    }
  }

  return fits;
}

export interface LiveImputationContext {
  fits: LiveImputationFits;
  frontierIq: number;
}

/**
 * Fits all live imputation parameters + current released Frontier IQ directly from Sheet rows,
 * using the exact same released-row subset as the Sheet's `=MAP(...)` formulas.
 */
export function fitLiveImputationsFromRows(
  rows: string[][],
  layout?: SheetColumnLayout
): LiveImputationContext {
  const effectiveLayout = layout ?? detectSheetColumns(rows);
  const { modelRowNumbers } = findHistoryRowBounds(rows, effectiveLayout);
  const fits = fitAllLiveImputations(rows, effectiveLayout, modelRowNumbers);

  let frontierIq = 60;
  const iqCol = effectiveLayout.colActCodeReason;
  const iqRawCol =
    effectiveLayout.colActCodeReasonRaw !== undefined &&
    effectiveLayout.colActCodeReasonRaw >= 0
      ? effectiveLayout.colActCodeReasonRaw
      : iqCol;
  for (const rowNum of modelRowNumbers) {
    const row = rows[rowNum - 1];
    if (!row) continue;
    const v =
      (iqRawCol >= 0 ? parseSheetNumericValue(row[iqRawCol]) : null) ??
      (iqCol >= 0 ? parseSheetNumericValue(row[iqCol]) : null);
    if (v !== null && v > frontierIq && v <= 100) {
      frontierIq = v;
    }
  }

  return { fits, frontierIq };
}

export interface FutureImputableScores {
  iq: number | null;
  nonHallucination: number | null;
  scienceKnowledge: number | null;
  integrity: number | null;
  diagnostics: number | null;
  excelAnalyst: number | null;
  gdpx: number | null;
  vals: number | null;
  trickQuestions?: number | null;
  plotReading?: number | null;
}

export const DEFAULT_FUTURE_CORE_ANCHOR_KEYS: ReadonlyArray<keyof FutureImputableScores> = [
  'iq',
  'nonHallucination',
  'scienceKnowledge',
];

/**
 * Evaluates dependent future benchmark scores from the 3 core anchors (`iq`, `nonHallucination`,
 * `scienceKnowledge`) + optional user-overridden raw anchors using the Sheet's live-fitted
 * regressions & Lab Empirical Bayes offsets (1:1 parity with `buildImputationCoreExpr`).
 */
export function evaluateLiveImputedFutureScores(params: {
  scores: FutureImputableScores;
  rawAnchorKeys?: ReadonlyArray<keyof FutureImputableScores>;
  companyName: string;
  context: LiveImputationContext;
  isReasoning?: boolean;
}): { scores: FutureImputableScores; rawAnchorKeys: Array<keyof FutureImputableScores> } {
  const { scores, companyName, context } = params;
  const isReasoningModel = params.isReasoning !== false;
  const { fits, frontierIq } = context;

  const anchorSet = new Set<keyof FutureImputableScores>(
    params.rawAnchorKeys && params.rawAnchorKeys.length > 0
      ? params.rawAnchorKeys
      : DEFAULT_FUTURE_CORE_ANCHOR_KEYS
  );
  // Core anchors are always kept as Raw when numeric
  for (const k of DEFAULT_FUTURE_CORE_ANCHOR_KEYS) anchorSet.add(k);
  // Strictly text-only / blind models (plotReading === 0) must stay explicitly anchored at 0
  if (scores.plotReading === 0) {
    anchorSet.add('plotReading');
  }

  const clampRound = (val: number, minVal: number, maxVal: number, decimals: number): number => {
    const clamped = Math.min(maxVal, Math.max(minVal, val));
    const factor = Math.pow(10, decimals);
    return Math.round(clamped * factor) / factor;
  };
  const creatorKey = (companyName || '').trim().toLowerCase();
  const findCreatorOffset = (entries: Array<[string, number]>): number => {
    for (const [fam, delta] of entries) {
      if (fam === creatorKey) return delta;
    }
    return 0;
  };

  const iq = typeof scores.iq === 'number' && Number.isFinite(scores.iq) ? scores.iq : null;
  const nh =
    typeof scores.nonHallucination === 'number' && Number.isFinite(scores.nonHallucination)
      ? scores.nonHallucination
      : null;

  // Science: core anchor when provided, otherwise falls back to IQ + Creator EB regression
  let sci =
    typeof scores.scienceKnowledge === 'number' && Number.isFinite(scores.scienceKnowledge)
      ? scores.scienceKnowledge
      : null;
  if (sci === null && iq !== null) {
    const sciOffset = findCreatorOffset(fits.science.creatorOffsets);
    sci = clampRound(fits.science.iqIntercept + fits.science.iqBetaIq * iq + sciOffset, 0, 100, 1);
  }

  const keepRaw = (k: keyof FutureImputableScores): number | null => {
    if (!anchorSet.has(k)) return null;
    const v = scores[k];
    return typeof v === 'number' && Number.isFinite(v) ? v : null;
  };

  // Diagnostics (MLCR-AA + Creator EB)
  let diagnostics = keepRaw('diagnostics');
  if (diagnostics === null && iq !== null) {
    const diagOffset = findCreatorOffset(fits.diagnostics.creatorOffsets);
    diagnostics =
      sci !== null
        ? clampRound(
            fits.diagnostics.iqSciIntercept +
              fits.diagnostics.iqSciBetaIq * iq +
              fits.diagnostics.iqSciBetaSci * sci +
              diagOffset,
            0,
            95,
            1
          )
        : clampRound(
            fits.diagnostics.iqIntercept + fits.diagnostics.iqBetaIq * iq + diagOffset,
            0,
            95,
            1
          );
  }

  // Excel Analyst (Data Analysis + Creator EB)
  let excelAnalyst = keepRaw('excelAnalyst');
  if (excelAnalyst === null && iq !== null && iq > 0) {
    const daOffset = findCreatorOffset(fits.dataAnalysis.creatorOffsets);
    excelAnalyst = clampRound(
      fits.dataAnalysis.lnIqIntercept + fits.dataAnalysis.lnIqSlope * Math.log(iq) + daOffset,
      1,
      95,
      1
    );
  }

  // GDPx (Huber-robust Log-Linear EXP(IQ + Sci + Creator EB))
  const gdpxRawOverride = keepRaw('gdpx');
  let gdpx = gdpxRawOverride;
  if (gdpx === null && iq !== null) {
    const gdpxOffset = findCreatorOffset(fits.gdpx.creatorOffsets);
    gdpx =
      sci !== null
        ? clampRound(
            Math.exp(
              fits.gdpx.iqSciIntercept +
                fits.gdpx.iqSciBetaIq * iq +
                fits.gdpx.iqSciBetaSci * sci +
                gdpxOffset
            ),
            0,
            95,
            1
          )
        : clampRound(
            Math.exp(fits.gdpx.iqIntercept + fits.gdpx.iqBetaIq * iq + gdpxOffset),
            0,
            95,
            1
          );
  }

  // Vals Index (Unified Raw+Archive LN(IQ) + Sci + Creator EB fallback)
  let vals = keepRaw('vals');
  if (vals === null && iq !== null && iq > 0) {
    const valsOffset = findCreatorOffset(fits.vals.creatorOffsets);
    vals =
      sci !== null
        ? clampRound(
            fits.vals.lnIqSciIntercept +
              fits.vals.lnIqSciBetaLnIq * Math.log(iq) +
              fits.vals.lnIqSciBetaSci * sci +
              valsOffset,
            5,
            95,
            2
          )
        : clampRound(
            fits.vals.lnIqIntercept + fits.vals.lnIqSlope * Math.log(iq) + valsOffset,
            5,
            95,
            2
          );
  }

  // SimpleBench (Trick Questions) — Logit + Reasoning + Empirical Bayes Lab Mixed-Effects (k=3)
  let trickQuestions = keepRaw('trickQuestions');
  if (trickQuestions === null && iq !== null && iq > 0) {
    const sbOffset = findCreatorOffset(fits.trickQuestionsOld.creatorOffsets);
    const sbLogit =
      sci !== null
        ? fits.trickQuestionsOld.iqSciIntercept +
          fits.trickQuestionsOld.iqSciBetaIq * iq +
          fits.trickQuestionsOld.iqSciBetaSci * sci +
          (isReasoningModel ? fits.trickQuestionsOld.iqSciBetaReas : 0) +
          sbOffset
        : fits.trickQuestionsOld.iqIntercept +
          fits.trickQuestionsOld.iqBetaIq * iq +
          (isReasoningModel ? fits.trickQuestionsOld.iqBetaReas : 0) +
          sbOffset;
    trickQuestions = clampRound(invLogitPercent(sbLogit), 1, 99, 1);
  }

  // Plot Reading (MMMU-Pro) — Logit + Reasoning + Empirical Bayes Lab Mixed-Effects (k=3)
  const daRawOverride = keepRaw('excelAnalyst');
  let plotReading = keepRaw('plotReading');
  if (plotReading === null && iq !== null && iq > 0) {
    const mOffset = findCreatorOffset(fits.plotReadingOld.creatorOffsets);
    const mLogit =
      sci !== null
        ? daRawOverride !== null && fits.plotReadingOld.iqSciDaBetaDa > 0
          ? fits.plotReadingOld.iqSciDaIntercept +
            fits.plotReadingOld.iqSciDaBetaLnIq * Math.log(iq) +
            fits.plotReadingOld.iqSciDaBetaSci * sci +
            fits.plotReadingOld.iqSciDaBetaDa * daRawOverride +
            (isReasoningModel ? fits.plotReadingOld.iqSciDaBetaReas : 0) +
            mOffset
          : fits.plotReadingOld.iqSciIntercept +
            fits.plotReadingOld.iqSciBetaLnIq * Math.log(iq) +
            fits.plotReadingOld.iqSciBetaSci * sci +
            (isReasoningModel ? fits.plotReadingOld.iqSciBetaReas : 0) +
            mOffset
        : fits.plotReadingOld.iqIntercept +
          fits.plotReadingOld.iqBetaLnIq * Math.log(iq) +
          (isReasoningModel ? fits.plotReadingOld.iqBetaReas : 0) +
          mOffset;
    plotReading = clampRound(invLogitPercent(mLogit), 1, 99, 1);
  }

  // Integrity (Reasoning-regime Empirical Bayes mixed-effects model)
  let integrity = keepRaw('integrity');
  if (integrity === null && iq !== null) {
    const eb = fits.integrity;
    if (!isReasoningModel) {
      integrity = clampRound(eb.preMean, 0, 100, 1);
    } else {
      const effectiveFrontier = Math.max(frontierIq, iq, 1);
      const relIq = Math.min(1, Math.max(0, iq / effectiveFrontier));
      const isBlind = plotReading === 0;
      const gdpxTerm =
        gdpxRawOverride !== null && gdpxRawOverride > 0 && eb.betaLogGdpx !== 0
          ? eb.betaLogGdpx * (Math.log(Math.max(0.5, gdpxRawOverride)) - eb.meanLogGdpx)
          : 0;
      const intOffset = findCreatorOffset(eb.creatorOffsets);
      integrity = clampRound(
        eb.intercept + eb.betaRelIq * relIq + (isBlind ? eb.betaBlind : 0) + gdpxTerm + intOffset,
        0,
        100,
        1
      );
    }
  }

  return {
    scores: {
      iq,
      nonHallucination: nh,
      scienceKnowledge: sci,
      integrity,
      diagnostics,
      excelAnalyst,
      gdpx,
      vals,
      trickQuestions,
      plotReading,
    },
    rawAnchorKeys: Array.from(anchorSet),
  };
}

export interface RowPredictorAvailability {
  useIqOld?: boolean;
  useNonHalluOld?: boolean;
  useScienceOld?: boolean;
  useValsV21?: boolean;
  useValsV2?: boolean;
  integrityEb?: IntegrityEmpiricalBayesParams;
  liveFits?: LiveImputationFits;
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
  reasoningCell: string | null;
  iqOld: string | null;
  nhOld: string | null;
  sciOld: string | null;
  valsV21: string | null;
  valsV2: string | null;
  archiveRefs?: Array<{ param: string; bridge: FittedArchiveBridge }>;
  sciArchiveRefs?: Array<{ param: string; bridge: FittedArchiveBridge }>;
  daArchiveRefs?: Array<{ param: string; bridge: FittedArchiveBridge }>;
  gdpxArchiveRefs?: Array<{ param: string; bridge: FittedArchiveBridge }>;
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
    reasoningCell,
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

  const fits = options?.liveFits ?? DEFAULT_LIVE_IMPUTATION_FITS;
  const fmtTerm = (coeff: number, expr: string): string =>
    `${coeff >= 0 ? '+' : ''}${coeff}*${expr}`;

  const formatBridgeExpr = (bridge: FittedArchiveBridge, param: string): string => {
    const valExpr = bridge.rescaleIntegrityRaw ? `((${param}+300)/4)` : param;
    const linear = `${bridge.intercept}${fmtTerm(bridge.slope, valExpr)}`;
    return bridge.quad && bridge.quad !== 0
      ? `${linear}${fmtTerm(bridge.quad, `${valExpr}*${valExpr}`)}`
      : linear;
  };

  const archiveRefs = refs.archiveRefs ?? [];
  const sciArchiveRefs = refs.sciArchiveRefs ?? [];
  const daArchiveRefs = refs.daArchiveRefs ?? [];
  const gdpxArchiveRefs = refs.gdpxArchiveRefs ?? [];
  const coveredArchiveCols = new Set(archiveRefs.map((a) => a.bridge.colIndex));

  const pushArchiveBranches = (
    branches: Array<{ cond: string; expr: string }>,
    minVal: number,
    maxVal: number,
    decimals: number
  ) => {
    for (const ar of archiveRefs) {
      branches.push({
        cond: `ISNUMBER(${ar.param})`,
        expr: clampRound(formatBridgeExpr(ar.bridge, ar.param), minVal, maxVal, decimals),
      });
    }
  };

  // Generic helper to wrap a cross-benchmark predictor (Raw -> calibrated archive bridge(s))
  // in a compact LET binding ONLY when archive columns actually exist (zero overhead otherwise).
  const wrapWithEffectivePredictor = (
    varName: string,
    rawParam: string | null,
    predArchiveRefs: Array<{ param: string; bridge: FittedArchiveBridge }>,
    minVal: number,
    maxVal: number,
    decimals: number,
    buildWithPred: (effParam: string | null) => string
  ): string => {
    if (!rawParam && predArchiveRefs.length === 0) return buildWithPred(null);
    if (predArchiveRefs.length === 0) return buildWithPred(rawParam);
    const predBranches: Array<{ cond: string; expr: string }> = [];
    if (rawParam) predBranches.push({ cond: `ISNUMBER(${rawParam})`, expr: rawParam });
    for (const ar of predArchiveRefs) {
      predBranches.push({
        cond: `ISNUMBER(${ar.param})`,
        expr: clampRound(formatBridgeExpr(ar.bridge, ar.param), minVal, maxVal, decimals),
      });
    }
    const predEffExpr = buildChainExpr(predBranches, '""');
    return `LET(${varName},${predEffExpr},${buildWithPred(varName)})`;
  };

  const wrapWithEffectiveSci = (buildWithSci: (sciEff: string | null) => string): string =>
    wrapWithEffectivePredictor('x_sci_eff', sciRaw, sciArchiveRefs, 0, 100, 1, buildWithSci);

  const wrapWithEffectiveDa = (buildWithDa: (daEff: string | null) => string): string =>
    wrapWithEffectivePredictor('x_da_eff', daRaw, daArchiveRefs, 1, 95, 1, buildWithDa);

  const wrapWithEffectiveGdpx = (buildWithGdpx: (gdpxEff: string | null) => string): string =>
    wrapWithEffectivePredictor('x_gdpx_eff', gdpxRawStrict, gdpxArchiveRefs, 0, 95, 1, buildWithGdpx);

  // Unified v5.1-scale IQ predictor (column D = Raw IQ or bridged IQ archives — strictly acyclic)
  const iqPred = iqLive ?? iqRaw;

  switch (key) {
    case 'vals': {
      // Dynamic multi-version Vals calibration (newest archive first: e.g. v2.2 -> v2.1 -> v2 -> v1,
      // then unified Raw+Archive LN(IQ) + Sci + Lab-EB -> LN(IQ) + Lab-EB)
      const vFit = fits.vals;
      const creatorExpr = buildFamilyOffsetExpr(vFit.creatorOffsets);
      const creatorTerm = creatorExpr !== '0' ? `+${creatorExpr}` : '';
      return wrapWithEffectiveSci((sciPred) => {
        const branches: Array<{ cond: string; expr: string }> = [];
        if (valsRaw) branches.push({ cond: `ISNUMBER(${valsRaw})`, expr: valsRaw });
        pushArchiveBranches(branches, 5, 95, 2);
        if (valsV21 && (layout.colValsV21 === undefined || !coveredArchiveCols.has(layout.colValsV21))) {
          branches.push({
            cond: `ISNUMBER(${valsV21})`,
            expr: clampRound(`1.62+0.9926*${valsV21}`, 5, 95, 2),
          });
        }
        if (valsV2 && (layout.colValsV2 === undefined || !coveredArchiveCols.has(layout.colValsV2))) {
          branches.push({
            cond: `ISNUMBER(${valsV2})`,
            expr: clampRound(`-5.09+1.0115*${valsV2}`, 5, 95, 2),
          });
        }
        if (iqPred && sciPred) {
          branches.push({
            cond: `AND(ISNUMBER(${iqPred}),${iqPred}>0,ISNUMBER(${sciPred}))`,
            expr: clampRound(
              `${vFit.lnIqSciIntercept}${fmtTerm(vFit.lnIqSciBetaLnIq, `LN(${iqPred})`)}${fmtTerm(vFit.lnIqSciBetaSci, sciPred)}${creatorTerm}`,
              5,
              95,
              2
            ),
          });
        }
        if (iqPred) {
          branches.push({
            cond: `AND(ISNUMBER(${iqPred}),${iqPred}>0)`,
            expr: clampRound(
              `${vFit.lnIqIntercept}${fmtTerm(vFit.lnIqSlope, `LN(${iqPred})`)}${creatorTerm}`,
              5,
              95,
              2
            ),
          });
        }
        if (!iqLive && iqOld) {
          branches.push({
            cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0)`,
            expr: clampRound(`9.72+1.0219*${iqOld}`, 5, 95, 2),
          });
        }
        return buildChainExpr(branches);
      });
    }

    case 'dataAnalysis': {
      const daFit = fits.dataAnalysis;
      const creatorExpr = buildFamilyOffsetExpr(daFit.creatorOffsets);
      const creatorTerm = creatorExpr !== '0' ? `+${creatorExpr}` : '';
      const branches: Array<{ cond: string; expr: string }> = [];
      if (daRaw) branches.push({ cond: `ISNUMBER(${daRaw})`, expr: daRaw });
      pushArchiveBranches(branches, 1, 95, 1);
      if (iqPred) {
        branches.push({
          cond: `AND(ISNUMBER(${iqPred}),${iqPred}>0)`,
          expr: clampRound(
            `${daFit.lnIqIntercept}${fmtTerm(daFit.lnIqSlope, `LN(${iqPred})`)}${creatorTerm}`,
            1,
            95,
            1
          ),
        });
      }
      if (!iqLive && iqOld && sciOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0,ISNUMBER(${sciOld}))`,
          expr: clampRound(`-17.85+0.6727*${iqOld}+0.4754*${sciOld}`, 1, 95, 1),
        });
      }
      if (!iqLive && iqOld) {
        branches.push({
          cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0)`,
          expr: clampRound(`-3.51+1.0212*${iqOld}`, 1, 95, 1),
        });
      }
      return buildChainExpr(branches);
    }

    case 'gdpx': {
      const gFit = fits.gdpx;
      const creatorExpr = buildFamilyOffsetExpr(gFit.creatorOffsets);
      const creatorTerm = creatorExpr !== '0' ? `+${creatorExpr}` : '';
      return wrapWithEffectiveSci((sciPred) => {
        const branches: Array<{ cond: string; expr: string }> = [];
        if (gdpxRaw) branches.push({ cond: `ISNUMBER(${gdpxRaw})`, expr: gdpxRaw });
        pushArchiveBranches(branches, 0, 95, 1);
        if (iqPred && sciPred) {
          branches.push({
            cond: `AND(ISNUMBER(${iqPred}),ISNUMBER(${sciPred}))`,
            expr: clampRound(
              `EXP(${gFit.iqSciIntercept}${fmtTerm(gFit.iqSciBetaIq, iqPred)}${fmtTerm(gFit.iqSciBetaSci, sciPred)}${creatorTerm})`,
              0,
              95,
              1
            ),
          });
        }
        if (iqPred) {
          branches.push({
            cond: `ISNUMBER(${iqPred})`,
            expr: clampRound(
              `EXP(${gFit.iqIntercept}${fmtTerm(gFit.iqBetaIq, iqPred)}${creatorTerm})`,
              0,
              95,
              1
            ),
          });
        }
        if (!iqLive && iqOld && sciOld) {
          branches.push({
            cond: `AND(ISNUMBER(${iqOld}),ISNUMBER(${sciOld}))`,
            expr: clampRound(`-10.54+0.2488*${iqOld}+0.0729*${sciOld}`, 0, 95, 1),
          });
        }
        if (!iqLive && iqOld) {
          branches.push({
            cond: `ISNUMBER(${iqOld})`,
            expr: clampRound(`-8+0.2983*${iqOld}`, 0, 95, 1),
          });
        }
        return buildChainExpr(branches);
      });
    }

    case 'iq': {
      const branches: Array<{ cond: string; expr: string }> = [];
      if (iqRaw) branches.push({ cond: `ISNUMBER(${iqRaw})`, expr: iqRaw });
      pushArchiveBranches(branches, 1, 95, 1);
      if (iqOld && !coveredArchiveCols.has(layout.colIqOld)) {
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
      pushArchiveBranches(branches, 0, 100, 1);
      if (nhOld && !coveredArchiveCols.has(layout.colNonHalluOld)) {
        branches.push({
          cond: `ISNUMBER(${nhOld})`,
          expr: clampRound(`0.3+1.032*${nhOld}`, 0, 100, 1),
        });
      }
      return buildChainExpr(branches);
    }

    case 'science': {
      const sFit = fits.science;
      const creatorExpr = buildFamilyOffsetExpr(sFit.creatorOffsets);
      const creatorTerm = creatorExpr !== '0' ? `+${creatorExpr}` : '';
      const branches: Array<{ cond: string; expr: string }> = [];
      if (sciRaw) branches.push({ cond: `ISNUMBER(${sciRaw})`, expr: sciRaw });
      pushArchiveBranches(branches, 0, 100, 1);
      if (sciOld && !coveredArchiveCols.has(layout.colScienceOld)) {
        if (iqPred) {
          branches.push({
            cond: `AND(ISNUMBER(${sciOld}),ISNUMBER(${iqPred}))`,
            expr: clampRound(`-3.68+0.597*${sciOld}+0.224*${iqPred}`, 0, 100, 1),
          });
        }
        if (!iqLive && iqOld) {
          branches.push({
            cond: `AND(ISNUMBER(${sciOld}),ISNUMBER(${iqOld}))`,
            expr: clampRound(`-7.06+0.631*${sciOld}+0.211*${iqOld}`, 0, 100, 1),
          });
        }
        branches.push({
          cond: `ISNUMBER(${sciOld})`,
          expr: clampRound(`-7.64+0.783*${sciOld}`, 0, 100, 1),
        });
      }
      if (iqPred) {
        branches.push({
          cond: `ISNUMBER(${iqPred})`,
          expr: clampRound(
            `${sFit.iqIntercept}${fmtTerm(sFit.iqBetaIq, iqPred)}${creatorTerm}`,
            0,
            100,
            1
          ),
        });
      }
      return buildChainExpr(branches);
    }

    case 'diagnostics': {
      const dFit = fits.diagnostics;
      const creatorExpr = buildFamilyOffsetExpr(dFit.creatorOffsets);
      const creatorTerm = creatorExpr !== '0' ? `+${creatorExpr}` : '';
      return wrapWithEffectiveSci((sciPred) => {
        const branches: Array<{ cond: string; expr: string }> = [];
        if (diagRaw) branches.push({ cond: `ISNUMBER(${diagRaw})`, expr: diagRaw });
        pushArchiveBranches(branches, 0, 95, 1);
        if (iqPred && sciPred) {
          branches.push({
            cond: `AND(ISNUMBER(${iqPred}),ISNUMBER(${sciPred}))`,
            expr: clampRound(
              `${dFit.iqSciIntercept}${fmtTerm(dFit.iqSciBetaIq, iqPred)}${fmtTerm(dFit.iqSciBetaSci, sciPred)}${creatorTerm}`,
              0,
              95,
              1
            ),
          });
        }
        if (iqPred) {
          branches.push({
            cond: `ISNUMBER(${iqPred})`,
            expr: clampRound(
              `${dFit.iqIntercept}${fmtTerm(dFit.iqBetaIq, iqPred)}${creatorTerm}`,
              0,
              95,
              1
            ),
          });
        }
        if (!iqLive && iqOld && sciOld) {
          branches.push({
            cond: `AND(ISNUMBER(${iqOld}),ISNUMBER(${sciOld}))`,
            expr: clampRound(`-7.62+0.3706*${iqOld}+0.2025*${sciOld}`, 0, 95, 1),
          });
        }
        if (!iqLive && iqOld) {
          branches.push({
            cond: `ISNUMBER(${iqOld})`,
            expr: clampRound(`-2.47+0.5275*${iqOld}`, 0, 95, 1),
          });
        }
        return buildChainExpr(branches);
      });
    }

    case 'trickQuestionsOld': {
      // SimpleBench (Trick Questions) — Logit + Reasoning + live Empirical Bayes Lab offsets (k=3)
      const sbFit = fits.trickQuestionsOld;
      const famOffset = buildFamilyOffsetExpr(sbFit.creatorOffsets);
      const wrapLogit = (zExpr: string) => clampRound(`100/(1+EXP(-(${zExpr})))`, 1, 99, 1);
      const isReasCond = reasoningCell
        ? releaseCell
          ? `OR(AND(TRIM(${reasoningCell})<>"",LOWER(TRIM(${reasoningCell}))<>"none",LOWER(TRIM(${reasoningCell}))<>"no",LOWER(TRIM(${reasoningCell}))<>"non-reasoning"),AND(TRIM(${reasoningCell})="",${releaseCell}<>"",IFERROR(${releaseCell}+0,0)>=DATE(2025,4,15)))`
          : `AND(TRIM(${reasoningCell})<>"",LOWER(TRIM(${reasoningCell}))<>"none",LOWER(TRIM(${reasoningCell}))<>"no",LOWER(TRIM(${reasoningCell}))<>"non-reasoning")`
        : null;
      const reasTerm = (beta: number): string =>
        isReasCond && beta !== 0 ? `+IF(${isReasCond},${beta},0)` : '';
      return wrapWithEffectiveSci((sciPred) => {
        const branches: Array<{ cond: string; expr: string }> = [];
        if (trickOldRaw) branches.push({ cond: `ISNUMBER(${trickOldRaw})`, expr: trickOldRaw });
        pushArchiveBranches(branches, 1, 99, 1);
        if (iqPred && sciPred) {
          branches.push({
            cond: `AND(ISNUMBER(${iqPred}),${iqPred}>0,ISNUMBER(${sciPred}))`,
            expr: wrapLogit(
              `${sbFit.iqSciIntercept}${fmtTerm(sbFit.iqSciBetaIq, iqPred)}${fmtTerm(sbFit.iqSciBetaSci, sciPred)}${reasTerm(sbFit.iqSciBetaReas)}+${famOffset}`
            ),
          });
        }
        if (iqPred) {
          branches.push({
            cond: `AND(ISNUMBER(${iqPred}),${iqPred}>0)`,
            expr: wrapLogit(
              `${sbFit.iqIntercept}${fmtTerm(sbFit.iqBetaIq, iqPred)}${reasTerm(sbFit.iqBetaReas)}+${famOffset}`
            ),
          });
        }
        if (!iqLive && iqOld) {
          branches.push({
            cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0)`,
            expr: wrapLogit(
              `${sbFit.iqOldIntercept}${fmtTerm(sbFit.iqOldBetaLnIq, `LN(${iqOld})`)}+${famOffset}`
            ),
          });
        }
        return buildChainExpr(branches);
      });
    }

    case 'plotReadingOld': {
      // MMMU-Pro (Plot Reading) — Logit + Reasoning + live Empirical Bayes Lab offsets (k=3)
      const mFit = fits.plotReadingOld;
      const famOffset = buildFamilyOffsetExpr(mFit.creatorOffsets);
      const wrapLogit = (zExpr: string) => clampRound(`100/(1+EXP(-(${zExpr})))`, 1, 99, 1);
      const isReasCond = reasoningCell
        ? releaseCell
          ? `OR(AND(TRIM(${reasoningCell})<>"",LOWER(TRIM(${reasoningCell}))<>"none",LOWER(TRIM(${reasoningCell}))<>"no",LOWER(TRIM(${reasoningCell}))<>"non-reasoning"),AND(TRIM(${reasoningCell})="",${releaseCell}<>"",IFERROR(${releaseCell}+0,0)>=DATE(2025,4,15)))`
          : `AND(TRIM(${reasoningCell})<>"",LOWER(TRIM(${reasoningCell}))<>"none",LOWER(TRIM(${reasoningCell}))<>"no",LOWER(TRIM(${reasoningCell}))<>"non-reasoning")`
        : null;
      const reasTerm = (beta: number): string =>
        isReasCond && beta !== 0 ? `+IF(${isReasCond},${beta},0)` : '';
      return wrapWithEffectiveSci((sciPred) =>
        wrapWithEffectiveDa((daPred) => {
          const branches: Array<{ cond: string; expr: string }> = [];
          if (mmmuOldRaw) branches.push({ cond: `ISNUMBER(${mmmuOldRaw})`, expr: mmmuOldRaw });
          pushArchiveBranches(branches, 1, 99, 1);
          if (iqPred && sciPred && daPred && mFit.iqSciDaBetaDa > 0) {
            branches.push({
              cond: `AND(ISNUMBER(${iqPred}),${iqPred}>0,ISNUMBER(${sciPred}),ISNUMBER(${daPred}))`,
              expr: wrapLogit(
                `${mFit.iqSciDaIntercept}${fmtTerm(mFit.iqSciDaBetaLnIq, `LN(${iqPred})`)}${fmtTerm(mFit.iqSciDaBetaSci, sciPred)}${fmtTerm(mFit.iqSciDaBetaDa, daPred)}${reasTerm(mFit.iqSciDaBetaReas)}+${famOffset}`
              ),
            });
          }
          if (iqPred && sciPred) {
            branches.push({
              cond: `AND(ISNUMBER(${iqPred}),${iqPred}>0,ISNUMBER(${sciPred}))`,
              expr: wrapLogit(
                `${mFit.iqSciIntercept}${fmtTerm(mFit.iqSciBetaLnIq, `LN(${iqPred})`)}${fmtTerm(mFit.iqSciBetaSci, sciPred)}${reasTerm(mFit.iqSciBetaReas)}+${famOffset}`
              ),
            });
          }
          if (iqPred) {
            branches.push({
              cond: `AND(ISNUMBER(${iqPred}),${iqPred}>0)`,
              expr: wrapLogit(
                `${mFit.iqIntercept}${fmtTerm(mFit.iqBetaLnIq, `LN(${iqPred})`)}${reasTerm(mFit.iqBetaReas)}+${famOffset}`
              ),
            });
          }
          if (!iqLive && iqOld && sciOld && mFit.iqOldSciOldBetaSci > 0) {
            branches.push({
              cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0,ISNUMBER(${sciOld}))`,
              expr: wrapLogit(
                `${mFit.iqOldSciOldIntercept}${fmtTerm(mFit.iqOldSciOldBetaLnIq, `LN(${iqOld})`)}${fmtTerm(mFit.iqOldSciOldBetaSci, sciOld)}+${famOffset}`
              ),
            });
          }
          if (!iqLive && iqOld) {
            branches.push({
              cond: `AND(ISNUMBER(${iqOld}),${iqOld}>0)`,
              expr: wrapLogit(
                `${mFit.iqOldIntercept}${fmtTerm(mFit.iqOldBetaLnIq, `LN(${iqOld})`)}+${famOffset}`
              ),
            });
          }
          return buildChainExpr(branches);
        })
      );
    }

    case 'integrity': {
      // Integrity-Bench (-300..+100 Raw -> 0..100 via (Raw+300)/4) with:
      // 1) Archive bridges if Integrity ever gets versioned
      // 2) Active-model guard: ISNUMBER(IQ) so empty / unreleased rows stay blank
      // 3) Era-Split (< 2025-04-15 -> preMean)
      // 4) Post-Era mixed-effects model: intercept + betaRelIq * (IQ / MAXIFS(IQ, Date <= rowDate))
      //    + betaBlind * (MMMU-Pro = 0) + betaLogGdpx * centered LN(GDPx Raw/Archive) + Creator Empirical Bayes (k=2)
      const eb = options?.integrityEb ?? fits.integrity;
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

      const famOffset = buildFamilyOffsetExpr(eb.creatorOffsets);

      return wrapWithEffectiveGdpx((gdpxPred) => {
        const gdpxExpr =
          gdpxPred && eb.betaLogGdpx !== 0
            ? `IF(AND(ISNUMBER(${gdpxPred}),${gdpxPred}>0),${eb.betaLogGdpx}*(LN(MAX(0.5,${gdpxPred}))-${eb.meanLogGdpx}),0)`
            : '0';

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
        pushArchiveBranches(branches, 0, 100, 1);
        if (iqLive) {
          branches.push({
            cond: `NOT(ISNUMBER(${iqLive}))`,
            expr: '""',
          });
        }
        if (reasoningCell) {
          const explicitNonReas = `AND(TRIM(${reasoningCell})<>"",OR(LOWER(TRIM(${reasoningCell}))="none",LOWER(TRIM(${reasoningCell}))="no",LOWER(TRIM(${reasoningCell}))="non-reasoning"))`;
          const cond = releaseCell
            ? `OR(${explicitNonReas},AND(TRIM(${reasoningCell})="",${releaseCell}<>"",IFERROR(${releaseCell}+0,0)>0,IFERROR(${releaseCell}+0,999999)<DATE(2025,4,15)))`
            : explicitNonReas;
          branches.push({
            cond,
            expr: `${eb.preMean}`,
          });
        } else if (releaseCell) {
          branches.push({
            cond: `AND(${releaseCell}<>"",IFERROR(${releaseCell}+0,0)>0,IFERROR(${releaseCell}+0,999999)<DATE(2025,4,15))`,
            expr: `${eb.preMean}`,
          });
        }
        return buildChainExpr(branches, postFallback);
      });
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
        reasoningCell: null,
        iqOld: null,
        nhOld: null,
        sciOld: null,
        valsV21: null,
        valsV2: null,
        archiveRefs: [],
        sciArchiveRefs: [],
        daArchiveRefs: [],
        gdpxArchiveRefs: [],
      };

      const fittedKeyBridges = options?.liveFits?.archiveBridges?.[key] ?? [];
      if (fittedKeyBridges.length > 0) {
        refs.archiveRefs = fittedKeyBridges
          .map((bridge, idx) => {
            const param = need(bridge.colIndex, `x_ar${idx}`);
            return param ? { param, bridge } : null;
          })
          .filter((item): item is { param: string; bridge: FittedArchiveBridge } => item !== null);
      }
      const coveredArchiveCols = new Set((refs.archiveRefs ?? []).map((a) => a.bridge.colIndex));

      const bindArchivePredictorList = (
        predKey: ImputationVariableKey,
        prefix: string
      ): Array<{ param: string; bridge: FittedArchiveBridge }> => {
        const bridges = options?.liveFits?.archiveBridges?.[predKey] ?? [];
        if (bridges.length === 0) return [];
        return bridges
          .map((bridge, idx) => {
            const param = need(bridge.colIndex, `${prefix}${idx}`);
            return param ? { param, bridge } : null;
          })
          .filter((item): item is { param: string; bridge: FittedArchiveBridge } => item !== null);
      };

      const bindSciencePredictor = () => {
        refs.sciRaw = need(sciRawCol, 'x_sci');
        refs.sciArchiveRefs = bindArchivePredictorList('science', 'x_sar');
      };

      const bindIqPredictor = () => {
        refs.iqLive = need(layout.colActCodeReason, 'x_iq');
        if (!refs.iqLive) {
          refs.iqRaw = need(iqRawCol, 'x_iq');
          if (useIqOld) refs.iqOld = need(layout.colIqOld, 'x_iq_old');
        }
      };

      switch (key) {
        case 'vals': {
          refs.valsRaw = need(valsRawCol, 'x_raw');
          if (useValsV21 && (layout.colValsV21 === undefined || !coveredArchiveCols.has(layout.colValsV21))) {
            refs.valsV21 = need(layout.colValsV21, 'x_v21');
          }
          if (useValsV2 && (layout.colValsV2 === undefined || !coveredArchiveCols.has(layout.colValsV2))) {
            refs.valsV2 = need(layout.colValsV2, 'x_v2');
          }
          bindIqPredictor();
          bindSciencePredictor();
          refs.creatorCell = need(layout.colModelCreator, 'x_lab');
          break;
        }
        case 'dataAnalysis':
          refs.daRaw = need(daRawCol, 'x_raw');
          bindIqPredictor();
          if (!refs.iqLive && useSciOld) refs.sciOld = need(layout.colScienceOld, 'x_sci_old');
          refs.creatorCell = need(layout.colModelCreator, 'x_lab');
          break;
        case 'gdpx':
          refs.gdpxRaw = need(gdpxRawCol, 'x_raw');
          bindIqPredictor();
          bindSciencePredictor();
          if (!refs.iqLive && useSciOld) refs.sciOld = need(layout.colScienceOld, 'x_sci_old');
          refs.creatorCell = need(layout.colModelCreator, 'x_lab');
          break;
        case 'iq':
          refs.iqRaw = need(iqRawCol, 'x_raw');
          if (useIqOld && !coveredArchiveCols.has(layout.colIqOld)) {
            refs.iqOld = need(layout.colIqOld, 'x_iq_old');
          }
          break;
        case 'nonHallu':
          refs.nhRaw = need(nhRawCol, 'x_raw');
          if (useNhOld && !coveredArchiveCols.has(layout.colNonHalluOld)) {
            refs.nhOld = need(layout.colNonHalluOld, 'x_nh_old');
          }
          break;
        case 'science':
          refs.sciRaw = need(sciRawCol, 'x_raw');
          if (useSciOld && !coveredArchiveCols.has(layout.colScienceOld)) {
            refs.sciOld = need(layout.colScienceOld, 'x_sci_old');
          }
          bindIqPredictor();
          refs.creatorCell = need(layout.colModelCreator, 'x_lab');
          break;
        case 'diagnostics':
          refs.diagRaw = need(diagRawCol, 'x_raw');
          bindIqPredictor();
          bindSciencePredictor();
          if (!refs.iqLive && useSciOld) refs.sciOld = need(layout.colScienceOld, 'x_sci_old');
          refs.creatorCell = need(layout.colModelCreator, 'x_lab');
          break;
        case 'trickQuestionsOld':
          refs.trickOldRaw = need(layout.colTrickOldRaw, 'x_raw');
          bindIqPredictor();
          bindSciencePredictor();
          refs.reasoningCell = need(layout.colReasoning, 'x_reas');
          if (refs.reasoningCell) {
            refs.releaseCell = need(layout.colReleaseDate, 'x_dt');
          }
          refs.creatorCell = need(layout.colModelCreator, 'x_lab');
          break;
        case 'plotReadingOld':
          refs.mmmuOldRaw = need(layout.colMmmuProOldRaw, 'x_raw');
          bindIqPredictor();
          bindSciencePredictor();
          refs.daRaw = need(daRawCol, 'x_da');
          refs.daArchiveRefs = bindArchivePredictorList('dataAnalysis', 'x_dar');
          refs.reasoningCell = need(layout.colReasoning, 'x_reas');
          if (refs.reasoningCell) {
            refs.releaseCell = need(layout.colReleaseDate, 'x_dt');
          }
          if (!refs.iqLive && useSciOld) refs.sciOld = need(layout.colScienceOld, 'x_sci_old');
          refs.creatorCell = need(layout.colModelCreator, 'x_lab');
          break;
        case 'integrity':
          refs.integrityRaw = need(intRawCol, 'x_raw');
          refs.iqLive = need(layout.colActCodeReason, 'x_iq');
          refs.releaseCell = need(layout.colReleaseDate, 'x_dt');
          refs.reasoningCell = need(layout.colReasoning, 'x_reas');
          refs.mmmuOldRaw = need(layout.colMmmuProOldRaw, 'x_mmmu_r');
          refs.mmmuLive = need(layout.colMmmuProOld, 'x_mmmu_l');
          if (
            layout.colTrickQuestionsRaw !== undefined &&
            layout.colTrickQuestionsRaw !== layout.colTrickQuestions
          ) {
            refs.gdpxRawStrict = need(layout.colTrickQuestionsRaw, 'x_gdpx');
            refs.gdpxArchiveRefs = bindArchivePredictorList('gdpx', 'x_gar');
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
 * 9-benchmark weighting (total weight = 7.5):
 * 0.5× AA-II IQ + 0.5× Data Analysis (Excel) + 0.5× Vals Index
 * + 1.0× (Non-Hallucination + Science Knowledge + Integrity + Diagnostics + GDPx + MMMU-Pro²/100).
 * Falls back to `colMmmuProOldImp` if `colMmmuProOld` is blank (e.g. Future forecast rows).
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
      const mmmu = bindCol(layout.colMmmuProOld, 'x_mmmu');
      const mmmuImp =
        layout.colMmmuProOldImp !== undefined && layout.colMmmuProOldImp !== layout.colMmmuProOld
          ? bindCol(layout.colMmmuProOldImp, 'x_mmmu_imp')
          : null;
      if (!iq || !nh || !sci || !intg || !diag || !da || !gdpx || !vals || !mmmu) return '""';
      const mSource = mmmuImp ? `IF(ISNUMBER(${mmmu}),${mmmu},${mmmuImp})` : mmmu;
      const allNum = `AND(ISNUMBER(${iq}),ISNUMBER(${nh}),ISNUMBER(${sci}),ISNUMBER(${intg}),ISNUMBER(${diag}),ISNUMBER(${da}),ISNUMBER(${gdpx}),ISNUMBER(${vals}),ISNUMBER(m))`;
      return `LET(m,${mSource},IF(${allNum},LET(mc,MIN(100,MAX(0,m)),ROUND((0.5*${iq}+${nh}+${sci}+${intg}+${diag}+0.5*${da}+${gdpx}+0.5*${vals}+(mc*mc)/100)/7.5,1)),""))`;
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
  };
}

export type ImputationFormulaDiffStatus =
  | 'missing_column'
  | 'formula_error'
  | 'formula_changed'
  | 'up_to_date';

export type ImpToLivePromoStatus =
  | 'synced'
  | 'ready_to_promote'
  | 'live_error'
  | 'imp_not_ready';

export interface ImputationLiveCheckResult {
  statusByVar: Record<ImputationVariableKey, ImputationFormulaDiffStatus>;
  changedKeys: ImputationVariableKey[];
  compositeScoreStatus: Record<CompositeScoreUpdateKey, ImputationFormulaDiffStatus>;
  changedCompositeKeys: CompositeScoreUpdateKey[];
  livePromoStatusByVar: Record<ImputationVariableKey, ImpToLivePromoStatus>;
  promotableLiveKeys: ImputationVariableKey[];
}

const GERMAN_TO_US_FUNC_MAP: Array<[RegExp, string]> = [
  [/\bWENNFEHLER\(/g, 'IFERROR('],
  [/\bMAXWENNS\(/g, 'MAXIFS('],
  [/\bWENN\(/g, 'IF('],
  [/\bISTZAHL\(/g, 'ISNUMBER('],
  [/\bRUNDEN\(/g, 'ROUND('],
  [/\bNICHT\(/g, 'NOT('],
  [/\bUND\(/g, 'AND('],
  [/\bODER\(/g, 'OR('],
  [/\bDATUM\(/g, 'DATE('],
  [/\bKLEIN\(/g, 'LOWER('],
  [/\bGLÄTTEN\(/g, 'TRIM('],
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

export function normalizeFormulaForDiff(formula: string): string {
  return canonicalizeFormulaLocale(formula)
    .replace(/\$(?=[A-Z]+\$?\d+|\d+)/g, '')
    .replace(/\+-/g, '-')
    .replace(/--/g, '+')
    .replace(/(\d+)\.0+(?![0-9])/g, '$1')
    .replace(/(\d+\.\d*[1-9])0+(?![0-9])/g, '$1');
}

/**
 * Strips ONLY the header string inside a canonicalized spilling MAP formula's
 * `IF(X_I=1,"...",` guard so Imp (Test) and Live columns can be compared purely on
 * their computation logic & range bounds while ignoring the column header title.
 */
export function stripMapHeaderForComparison(normFormula: string): string {
  return normFormula.replace(/IF\(X_I=1,"(?:[^"]|"")*",/, 'IF(X_I=1,"__HDR__",');
}

/**
 * Surgically replaces ONLY the header string literal inside a spilling `=MAP(...)` formula's
 * `IF(x_i=1,"<OldHeader>",...)` / `WENN(x_i=1;"<OldHeader>";...)` branch, preserving all
 * coefficients, cell ranges, and logic verbatim.
 */
export function rewriteMapHeaderLabel(formula: string, newHeaderLabel: string): string {
  const safeNew = escapeSheetsStringLiteral(newHeaderLabel);
  const match = /\b(?:IF|WENN)\s*\(\s*x_i\s*=\s*1\s*([,;])\s*"((?:[^"]|"")*)"/i.exec(formula);
  if (!match || match.index === undefined) {
    return formula;
  }
  const fullMatch = match[0];
  const sep = match[1];
  const prefix = fullMatch.slice(0, fullMatch.lastIndexOf(sep) + 1);
  const replacement = `${prefix}"${safeNew}"`;
  return formula.slice(0, match.index) + replacement + formula.slice(match.index + fullMatch.length);
}

interface ParsedIntegrityFormulaSignature {
  skeleton: string;
  preMean: number;
  intercept: number;
  betaRelIq: number;
  betaBlind: number;
  betaLogGdpx: number;
  meanLogGdpx: number;
  creatorOffsets: Map<string, number>;
}

/**
 * Parses a normalized Integrity MAP formula into an exact structural skeleton (preserving all ranges,
 * header labels, and functions verbatim) plus its live-fitted Empirical Bayes parameters so tiny
 * floating-point drifts (< 0.3 pts) do not repeatedly trigger unnecessary rewrites.
 */
function parseIntegrityFormulaSignature(normFormula: string): ParsedIntegrityFormulaSignature | null {
  if (!normFormula.startsWith('=MAP(') || !normFormula.includes('MAXIFS(')) return null;

  let skeleton = normFormula;
  let preMean = 0;
  let intercept = 0;
  let betaRelIq = 0;
  let betaBlind = 0;
  let betaLogGdpx = 0;
  let meanLogGdpx = 0;
  const creatorOffsets = new Map<string, number>();

  // 1. Non-reasoning / pre-era mean right before ,ROUND(
  const preMatch =
    /((?:<DATE\(2025,4,15\)\)\)?|="non-reasoning"\)\)),)(-?\d+(?:\.\d+)?)(,ROUND\()/i.exec(
      skeleton
    );
  if (!preMatch) return null;
  preMean = Number(preMatch[2]);
  skeleton = skeleton.replace(preMatch[0], `${preMatch[1]}__PRE__${preMatch[3]}`);

  // 2. Intercept + betaRelIq * IFERROR(
  const coreMatch = /(MAX\(0,)(-?\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)(\*IFERROR\()/.exec(skeleton);
  if (!coreMatch) return null;
  intercept = Number(coreMatch[2]);
  betaRelIq = Number(coreMatch[3]);
  skeleton = skeleton.replace(coreMatch[0], `${coreMatch[1]}__INT__+__BRELIQ__${coreMatch[4]}`);

  // 3. Optional blind penalty term
  const blindMatch = /(,X_MMMU_[RL]=0\)\)?,)(-?\d+(?:\.\d+)?)(,0\))/.exec(skeleton);
  if (blindMatch) {
    betaBlind = Number(blindMatch[2]);
    skeleton = skeleton.replace(blindMatch[0], `${blindMatch[1]}__BBLIND__${blindMatch[3]}`);
  }

  // 4. Optional centered log(GDPx Raw / Effective) term
  const gdpxMatch =
    /(X_GDPX(?:_EFF)?>0\),)(-?\d+(?:\.\d+)?)(\*\(LN\(MAX\(0\.5,X_GDPX(?:_EFF)?\)\)-)(-?\d+(?:\.\d+)?)(\),0\))/.exec(
      skeleton
    );
  if (gdpxMatch) {
    betaLogGdpx = Number(gdpxMatch[2]);
    meanLogGdpx = Number(gdpxMatch[4]);
    skeleton = skeleton.replace(
      gdpxMatch[0],
      `${gdpxMatch[1]}__BGDPX__${gdpxMatch[3]}__MGDPX__${gdpxMatch[5]}`
    );
  }

  // 5. Optional creator offset chain: +IF(LOWER(TRIM(X_LAB))="...",val,...,0))))
  const creatorStart = skeleton.indexOf('+IF(LOWER(TRIM(X_LAB))=');
  if (creatorStart !== -1) {
    let depth = 0;
    let endIdx = -1;
    for (let i = creatorStart + 1; i < skeleton.length; i++) {
      if (skeleton[i] === '(') depth += 1;
      else if (skeleton[i] === ')') {
        depth -= 1;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }
    if (endIdx === -1) return null;
    const chain = skeleton.slice(creatorStart + 1, endIdx);
    const pairRe = /IF\(LOWER\(TRIM\(X_LAB\)\)="([^"]+)",(-?\d+(?:\.\d+)?),/g;
    let m: RegExpExecArray | null;
    while ((m = pairRe.exec(chain)) !== null) {
      creatorOffsets.set(m[1], Number(m[2]));
    }
    skeleton = `${skeleton.slice(0, creatorStart)}+__CREATORS__${skeleton.slice(endIdx)}`;
  }

  return {
    skeleton,
    preMean,
    intercept,
    betaRelIq,
    betaBlind,
    betaLogGdpx,
    meanLogGdpx,
    creatorOffsets,
  };
}

function areIntegrityFormulasWithinTolerance(
  normLiveFormula: string,
  normExpectedFormula: string
): boolean {
  if (normLiveFormula === normExpectedFormula) return true;
  const live = parseIntegrityFormulaSignature(normLiveFormula);
  const exp = parseIntegrityFormulaSignature(normExpectedFormula);
  if (!live || !exp) return false;
  if (live.skeleton !== exp.skeleton) return false;

  if (Math.abs(live.preMean - exp.preMean) >= 0.3) return false;
  if (Math.abs(live.intercept - exp.intercept) >= 0.3) return false;
  if (Math.abs(live.betaRelIq - exp.betaRelIq) >= 0.3) return false;
  if (Math.abs(live.betaBlind - exp.betaBlind) >= 0.3) return false;
  if (Math.abs(live.betaLogGdpx - exp.betaLogGdpx) >= 0.25) return false;
  if (Math.abs(live.meanLogGdpx - exp.meanLogGdpx) >= 0.15) return false;

  const allCreators = new Set<string>([
    ...live.creatorOffsets.keys(),
    ...exp.creatorOffsets.keys(),
  ]);
  for (const creator of allCreators) {
    const liveVal = live.creatorOffsets.get(creator) ?? 0;
    const expVal = exp.creatorOffsets.get(creator) ?? 0;
    if (Math.abs(liveVal - expVal) >= 0.3) return false;
  }

  return true;
}

const SHEET_ERROR_TOKENS = new Set(['#ERROR!', '#NAME?', '#REF!', '#VALUE!', '#N/A', '#DIV/0!']);

const LIVE_FITTED_VARIABLE_KEYS = new Set<ImputationVariableKey>([
  'iq',
  'nonHallu',
  'vals',
  'dataAnalysis',
  'gdpx',
  'science',
  'diagnostics',
  'trickQuestionsOld',
  'plotReadingOld',
  'integrity',
]);

/**
 * Extracts all creator offset maps (`+IF(LOWER(TRIM(X_LAB))="...",val,...,0)`) and masks them,
 * then masks structural numeric constants (cell refs, DATE, clamp bounds, rounding digits) and
 * collects the remaining live-fitted regression coefficients so Option A drift tolerance works
 * uniformly across ALL live-fitted score imputations while keeping structure & ranges 100% exact.
 */
function decomposeLiveFittedFormula(normFormula: string): {
  skeleton: string;
  coeffs: number[];
  creatorOffsets: Map<string, number>;
} | null {
  if (!normFormula.startsWith('=MAP(')) return null;

  let work = normFormula;
  const creatorOffsets = new Map<string, number>();

  // 1. Replace every +IF(LOWER(TRIM(X_LAB))=... chain with +__CREATORS__
  let searchPos = 0;
  while (true) {
    const start = work.indexOf('+IF(LOWER(TRIM(X_LAB))=', searchPos);
    if (start === -1) break;
    let depth = 0;
    let endIdx = -1;
    for (let i = start + 1; i < work.length; i++) {
      if (work[i] === '(') depth += 1;
      else if (work[i] === ')') {
        depth -= 1;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }
    if (endIdx === -1) return null;
    const chain = work.slice(start + 1, endIdx);
    const pairRe = /IF\(LOWER\(TRIM\(X_LAB\)\)="([^"]+)",(-?\d+(?:\.\d+)?),/g;
    let m: RegExpExecArray | null;
    while ((m = pairRe.exec(chain)) !== null) {
      creatorOffsets.set(m[1], Number(m[2]));
    }
    work = `${work.slice(0, start)}+__CREATORS__${work.slice(endIdx)}`;
    searchPos = start + '+__CREATORS__'.length;
  }

  // 2. Protect non-fitted structural numeric literals so they MUST match 100% verbatim.
  // Use non-identifier delimiters (§H0§) instead of underscores so an immediately following
  // positive intercept (e.g. MAX(0,3.42+...)) never collides with the identifier lookbehind!
  const protectedTokens: string[] = [];
  const hold = (token: string): string => {
    const id = `§H${protectedTokens.length}§`;
    protectedTokens.push(token);
    return id;
  };

  // Quoted strings (header labels, "<=", etc.)
  work = work.replace(/"(?:""|[^"])*"/g, (s) => hold(s));
  // Cell references & ranges (e.g. AI35:AI310, D35)
  work = work.replace(/\b[A-Z]{1,3}\d+\b/g, (s) => hold(s));
  // Structural calls & constants: DATE(...), MAX(0.5,, (X_RAW+300)/4, logit 100/(1+EXP(-, ^2 exponents, clamp bounds, guards, ROUND(...,d)
  work = work.replace(/DATE\(\d+,\d+,\d+\)/g, (s) => hold(s));
  work = work.replace(/\((?:X_RAW|X_AR\d+)\+300\)\/4/g, (s) => hold(s));
  work = work.replace(/100\/\(1\+EXP\(-/g, (s) => hold(s));
  work = work.replace(/\^2\b/g, (s) => hold(s));
  work = work.replace(/X_I=1/g, (s) => hold(s));
  work = work.replace(/X_DT\+0,(?:0|999999)\)/g, (s) => hold(s));
  work = work.replace(/,0\.75\)/g, (s) => hold(s));
  work = work.replace(/MAX\(0\.5,/g, (s) => hold(s));
  work = work.replace(/(?:MIN\((?:100|99|95|1),|MAX\((?:0|1|5|15),)/g, (s) => hold(s));
  work = work.replace(/(?:>=12|>0|<0|=0)/g, (s) => hold(s));
  work = work.replace(/,0\)/g, () => `,${hold('0)')}`);
  work = work.replace(/,([012])\)/g, (_, d: string) => `,${hold(`${d})`)}`);

  // 3. Extract remaining numeric literals (strictly the fitted regression coefficients!).
  // Allow explicit +/- signs right after identifiers (e.g. X_IQ-0.0012*X_SCI_EFF) so near-zero
  // slopes flipping sign across 0 still produce an identical skeleton and signed numeric comparison.
  const coeffs: number[] = [];
  const skeleton = work.replace(
    /([+-]\d+(?:\.\d+)?|(?<![A-Z0-9_.])\d+(?:\.\d+)?)(?![A-Z0-9_.])/g,
    (full) => {
      const val = Number(full);
      if (!Number.isFinite(val)) return full;
      coeffs.push(val);
      // Normalize explicit leading '+' vs '-' into canonical '+__C__' so sign flips still compare numerically
      return full.startsWith('+') || full.startsWith('-') ? '+__C__' : '__C__';
    }
  );

  // Restore protected tokens into skeleton so exact structural equality is checked;
  // also normalize unary '+__C__' right after ',' or '(' so intercepts crossing 0 still match structurally.
  const restoredSkeleton = skeleton
    .replace(/§H(\d+)§/g, (_, idx) => protectedTokens[Number(idx)] ?? '')
    .replace(/([,(])\+__C__/g, '$1__C__');

  return { skeleton: restoredSkeleton, coeffs, creatorOffsets };
}

export function areLiveFittedFormulasWithinTolerance(
  normLiveFormula: string,
  normExpectedFormula: string
): boolean {
  if (normLiveFormula === normExpectedFormula) return true;
  // Prefer dedicated Integrity parser first, then fall back to generic live-fitted comparator
  if (areIntegrityFormulasWithinTolerance(normLiveFormula, normExpectedFormula)) return true;

  const live = decomposeLiveFittedFormula(normLiveFormula);
  const exp = decomposeLiveFittedFormula(normExpectedFormula);
  if (!live || !exp) return false;
  if (live.skeleton !== exp.skeleton) return false;
  if (live.coeffs.length !== exp.coeffs.length) return false;

  for (let i = 0; i < exp.coeffs.length; i++) {
    const lv = live.coeffs[i];
    const ev = exp.coeffs[i];
    const tol = Math.abs(ev) < 2 && Math.abs(lv) < 2 ? 0.03 : 0.35;
    if (Math.abs(lv - ev) >= tol) return false;
  }

  const allCreators = new Set<string>([
    ...live.creatorOffsets.keys(),
    ...exp.creatorOffsets.keys(),
  ]);
  const isLogScale = exp.skeleton.includes('EXP(');
  const creatorTol = isLogScale ? 0.05 : 0.35;
  for (const creator of allCreators) {
    const lv = live.creatorOffsets.get(creator) ?? 0;
    const ev = exp.creatorOffsets.get(creator) ?? 0;
    if (Math.abs(lv - ev) >= creatorTol) return false;
  }

  return true;
}

/**
 * Compares the live Google Sheet formulas in each Imp column (and Final Score / Worst Case columns)
 * against the checker's current spilling `MAP(...)` formulas so the UI can pre-select ONLY
 * variables/scores with new/changed formulas, missing columns, or formula errors.
 */
export async function checkLiveImputationFormulaUpdates(params: {
  spreadsheetId: string;
  sheetId?: number;
  sheetTitle: string;
  accessToken: string;
  rawRows: string[][];
  layout?: SheetColumnLayout;
}): Promise<ImputationLiveCheckResult> {
  const { spreadsheetId, sheetId, sheetTitle, accessToken, rawRows, layout } = params;
  const [liveFormulas, liveFormattedValues, existingConditionalRules] = await Promise.all([
    fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMULA'),
    fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMATTED_VALUE').catch(
      () => [] as string[][]
    ),
    typeof sheetId === 'number'
      ? fetchSheetConditionalFormatRules(spreadsheetId, sheetId, accessToken).catch(
          () => null as SheetConditionalFormatRuleSummary[] | null
        )
      : Promise.resolve(null as SheetConditionalFormatRuleSummary[] | null),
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
  const liveFits = fitAllLiveImputations(effectiveRows, effectiveLayout, modelRowNumbers);

  const checkColumnSpillingFormula = (
    col0Based: number,
    expectedFormula: string,
    useLiveFitDriftTolerance = false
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
    const exactMatch = normAnchor === normExpectedUs || normAnchor === normExpectedDe;
    const tolerantMatch =
      !exactMatch &&
      useLiveFitDriftTolerance &&
      (areLiveFittedFormulasWithinTolerance(normAnchor, normExpectedUs) ||
        areLiveFittedFormulasWithinTolerance(normAnchor, normExpectedDe));
    if (!exactMatch && !tolerantMatch) {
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
  const livePromoStatusByVar = {} as Record<ImputationVariableKey, ImpToLivePromoStatus>;
  const promotableLiveKeys: ImputationVariableKey[] = [];

  for (const spec of IMPUTATION_VARIABLE_SPECS) {
    const primaryCol = spec.getPrimaryCol(effectiveLayout);
    const impCol = spec.getImpCol(effectiveLayout);
    const rawCol = spec.getRawCol(effectiveLayout);
    if (impCol === undefined || rawCol === undefined) {
      statusByVar[spec.key] = 'missing_column';
      changedKeys.push(spec.key);
      livePromoStatusByVar[spec.key] = 'imp_not_ready';
      continue;
    }

    const headerLabel = hasHeaderAnchor
      ? resolveAnchorHeaderLabel(effectiveRows, anchorRow, impCol, spec.impHeader)
      : undefined;

    const expectedFormula = spec.defaultWriteFormula
      ? buildImputationArrayFormula(spec.key, anchorRow, lastHistoryRow, effectiveLayout, {
          integrityEb: liveFits.integrity,
          liveFits,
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

    const status = checkColumnSpillingFormula(
      impCol,
      expectedFormula,
      spec.defaultWriteFormula && LIVE_FITTED_VARIABLE_KEYS.has(spec.key)
    );
    statusByVar[spec.key] = status;
    if (status !== 'up_to_date') {
      changedKeys.push(spec.key);
    }

    // Compare Imp (Test) vs Live (primaryCol) to detect formulas ready for 1-click Live promotion
    if (primaryCol === undefined || primaryCol < 0) {
      livePromoStatusByVar[spec.key] = 'imp_not_ready';
    } else {
      const impAnchorCell = liveFormulas[anchorRow - 1]?.[impCol] ?? '';
      const normImp = normalizeFormulaForDiff(impAnchorCell);
      let impHasError = false;
      let impHasLegacySubFormula = false;
      for (let rowNum = anchorRow; rowNum <= lastHistoryRow; rowNum++) {
        const val = (effectiveRows[rowNum - 1]?.[impCol] || '').trim().toUpperCase();
        if (SHEET_ERROR_TOKENS.has(val)) {
          impHasError = true;
          break;
        }
        if (rowNum > anchorRow && (liveFormulas[rowNum - 1]?.[impCol] ?? '').trim().startsWith('=')) {
          impHasLegacySubFormula = true;
          break;
        }
      }

      if (!normImp.startsWith('=MAP(') || impHasError || impHasLegacySubFormula) {
        livePromoStatusByVar[spec.key] = 'imp_not_ready';
      } else {
        let liveHasError = false;
        let liveHasLegacySubFormula = false;
        for (let rowNum = anchorRow; rowNum <= lastHistoryRow; rowNum++) {
          const val = (effectiveRows[rowNum - 1]?.[primaryCol] || '').trim().toUpperCase();
          if (SHEET_ERROR_TOKENS.has(val)) {
            liveHasError = true;
            break;
          }
          if (
            rowNum > anchorRow &&
            (liveFormulas[rowNum - 1]?.[primaryCol] ?? '').trim().startsWith('=')
          ) {
            liveHasLegacySubFormula = true;
          }
        }

        if (liveHasError) {
          livePromoStatusByVar[spec.key] = 'live_error';
          promotableLiveKeys.push(spec.key);
        } else {
          const liveAnchorCell = liveFormulas[anchorRow - 1]?.[primaryCol] ?? '';
          const normLive = normalizeFormulaForDiff(liveAnchorCell);
          const sameMapBody =
            normLive.startsWith('=MAP(') &&
            !liveHasLegacySubFormula &&
            stripMapHeaderForComparison(normImp) === stripMapHeaderForComparison(normLive);
          const hasCompleteBoldRule =
            existingConditionalRules === null
              ? true
              : hasBoldConditionalRuleForColumn(
                  existingConditionalRules,
                  primaryCol,
                  columnIndexToA1(rawCol),
                  minHistoryRow,
                  lastHistoryRow
                );
          if (sameMapBody && hasCompleteBoldRule) {
            livePromoStatusByVar[spec.key] = 'synced';
          } else {
            livePromoStatusByVar[spec.key] = 'ready_to_promote';
            promotableLiveKeys.push(spec.key);
          }
        }
      }
    }
  }

  const compositeScoreStatus: Record<CompositeScoreUpdateKey, ImputationFormulaDiffStatus> = {
    finalScore: 'missing_column',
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

  return {
    statusByVar,
    changedKeys,
    compositeScoreStatus,
    changedCompositeKeys,
    livePromoStatusByVar,
    promotableLiveKeys,
  };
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
  if (
    selectedSpecs.length === 0 &&
    !updateFinalScore &&
    !repairCompositeScores
  ) {
    return {
      insertedColumnsCount: 0,
      updatedVariablesCount: 0,
      updatedCompositeScoresCount: 0,
      rawValuesWrittenCount: 0,
      formulaCellsWrittenCount: 0,
      repairedScoreFormulasCount: 0,
      repairedScoreBreakdown: { old: 0, new: 0 },
      createdHeaders: [],
    };
  }

  // 1. Fresh read from Google Sheets API (spreadsheet locale + grid values + exact boldMask + formulas)
  const [spreadsheetMeta, freshGrid, preFormulas] = await Promise.all([
    fetchSpreadsheetMetadata(spreadsheetId, accessToken),
    fetchSheetGridWithFormatting(spreadsheetId, sheetTitle, accessToken),
    fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMULA'),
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
    const primaryAnchorFormula = (preFormulas[anchorRow - 1]?.[primaryCol] ?? '').trim();
    const primaryUsesArrayFormula = /^=(?:MAP|ARRAYFORMULA)\(/i.test(
      normalizeFormulaForDiff(primaryAnchorFormula)
    );
    const liveMap = liveByVar[spec.key];
    const rowMap = new Map<number, number>();

    for (const rowNum of modelRowNumbers) {
      const rIdx = rowNum - 1;
      // Copy confirmed bold literal measured value from the old column — NEVER copy formula-computed/imputed cells!
      const cellFormula = (preFormulas[rIdx]?.[primaryCol] ?? '').trim();
      const isFormulaCell = primaryUsesArrayFormula || cellFormula.startsWith('=');
      const oldVal = parseSheetNumericValue(freshGrid.rows[rIdx]?.[primaryCol]);
      const isBold = freshGrid.boldMask[rIdx]?.[primaryCol] === true;
      if (!isFormulaCell && oldVal !== null && isBold) {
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

  const liveFits = fitAllLiveImputations(freshGrid.rows, preLayout, modelRowNumbers);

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
    ...(preLayout.archiveColumns
      ? {
          archiveColumns: Object.fromEntries(
            Object.entries(preLayout.archiveColumns).map(([k, list]) => [
              k,
              (list ?? []).map((c) => ({ ...c, colIndex: shiftIndex(c.colIndex)! })),
            ])
          ),
        }
      : {}),
    colCompany: shiftIndex(preLayout.colCompany)!,
    colDomain: shiftIndex(preLayout.colDomain)!,
    colFlag: shiftIndex(preLayout.colFlag)!,
    colAaModelName: shiftIndex(preLayout.colAaModelName),
    colReasoning: shiftIndex(preLayout.colReasoning),
    colArchitecture: shiftIndex(preLayout.colArchitecture),
    colArchitectureDepth: shiftIndex(preLayout.colArchitectureDepth),
    colArchitectureDecoding: shiftIndex(preLayout.colArchitectureDecoding),
    colArchitectureAttention: shiftIndex(preLayout.colArchitectureAttention),
    colOpenWeights: shiftIndex(preLayout.colOpenWeights),
    colApiModelName: shiftIndex(preLayout.colApiModelName),
    colApiModelSource: shiftIndex(preLayout.colApiModelSource),
    colApiEndpointUrl: shiftIndex(preLayout.colApiEndpointUrl),
  };

  const postLiveFits: LiveImputationFits =
    totalInsertedCols > 0 && liveFits.archiveBridges
      ? {
          ...liveFits,
          archiveBridges: Object.fromEntries(
            Object.entries(liveFits.archiveBridges).map(([k, bridges]) => [
              k,
              (bridges ?? []).map((b) => ({ ...b, colIndex: shiftIndex(b.colIndex)! })),
            ])
          ),
        }
      : liveFits;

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
          integrityEb: postLiveFits.integrity,
          liveFits: postLiveFits,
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

  // 4b. Optional spilling MAP formula for Final Score (9 active benchmarks: 0.5× IQ/Excel/Vals, 1.0× rest incl. MMMU-Pro²/100 -> /7.5)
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

    const lookupStartCol =
      postLayout.colCompany >= 40 ? postLayout.colCompany : 57; // BF = 57
    const totalHeaderCols = Math.min(
      lookupStartCol,
      Math.max(row2Post.length, anchorFormulaRow.length)
    );
    for (let c = 1; c < totalHeaderCols; c++) {
      if (managedMapCols.has(c)) continue;
      const curCell = (anchorFormulaRow[c] || '').trim();
      const row2Title = (row2Post[c] || '').trim();

      const isSpillingFormula = /^=\s*(MAP|ARRAYFORMULA|BYROW)\s*\(/i.test(curCell);
      if (isSpillingFormula) {
        // Keep existing spilling MAP formulas intact (e.g. M35 Integrity & Honesty, S35 Data Analysis),
        // but extend truncated end-rows (e.g. :285 -> :292) and strip any legacy 🔮 skip guard.
        // Never touch Lookup Table column references (BF, BG, BH).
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
          updated.matchAll(
            new RegExp(`(\\$?(?!B[FGH]\\b)[A-Z]{1,3}\\$?${anchorRow}:\\$?(?!B[FGH]\\b)[A-Z]{1,3}\\$?)(\\d+)`, 'gi')
          )
        );
        if (rangeEndMatches.length > 0) {
          const endNums = new Set(rangeEndMatches.map((m) => Number(m[2])));
          if (endNums.size === 1) {
            const existingEnd = Array.from(endNums)[0];
            if (existingEnd >= 100 && existingEnd < lastHistoryRow) {
              updated = updated.replace(
                new RegExp(
                  `(\\$?(?!B[FGH]\\b)[A-Z]{1,3}\\$?${anchorRow}:\\$?(?!B[FGH]\\b)[A-Z]{1,3}\\$?)${existingEnd}\\b`,
                  'gi'
                ),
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

  // 5. Inspect remaining live OLD / Final Score formulas (post-insertion), strip any swallowed Imp/Raw sidecar columns,
  //    and ensure formulas match the spreadsheet's locale (skipping columns just upgraded to spilling MAP formulas).
  const repairedScoreBreakdown = { old: 0, new: 0 };
  let repairedScoreFormulasCount = 0;

  if (repairCompositeScores) {
    const sidecarCols = collectSidecarColumns(postLayout);
    if (sidecarCols.size > 0) {
      const liveFormulas = await loadPostFormulas();
      const scoreCols: Array<{ key: 'old' | 'new'; colIdx: number }> = [
        ...(postLayout.colOldScore !== undefined && postLayout.colOldScore >= 0
          ? [{ key: 'old' as const, colIdx: postLayout.colOldScore }]
          : []),
        ...(!updateFinalScore ? [{ key: 'new' as const, colIdx: postLayout.colNewScore }] : []),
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

export interface PromoteImpToLiveResult {
  promotedCount: number;
  backfilledRawCount: number;
  promotedLabels: string[];
  addedConditionalRulesCount: number;
}

function hasBoldConditionalRuleForColumn(
  rules: SheetConditionalFormatRuleSummary[],
  targetCol0Based: number,
  rawColLetter: string,
  minHistoryRow1Based?: number,
  lastHistoryRow1Based?: number
): boolean {
  const rawColUpper = rawColLetter.toUpperCase();
  const refRegex = new RegExp(`\\$?${rawColUpper}\\$?(\\d+)`, 'i');
  return rules.some((rule) => {
    if (!rule.bold) return false;
    const matchingRanges = rule.ranges.filter((r) => {
      const startCol = r.startColumnIndex ?? 0;
      const endCol = r.endColumnIndex ?? startCol + 1;
      if (targetCol0Based < startCol || targetCol0Based >= endCol) return false;
      if (minHistoryRow1Based !== undefined && lastHistoryRow1Based !== undefined) {
        const startRow = r.startRowIndex ?? 0;
        const endRow = r.endRowIndex;
        if (startRow > minHistoryRow1Based - 1) return false;
        if (endRow !== undefined && endRow < lastHistoryRow1Based) return false;
      }
      return true;
    });
    if (matchingRanges.length === 0) return false;
    return rule.formulaValues.some((f) => {
      const upper = f.toUpperCase();
      if (!upper.includes('ISNUMBER') && !upper.includes('ISTZAHL')) return false;
      const match = upper.match(refRegex);
      if (!match) return false;
      const formulaRow1Based = parseInt(match[1], 10);
      return matchingRanges.some((r) => formulaRow1Based === (r.startRowIndex ?? 0) + 1);
    });
  });
}

function resolveLiveHeaderLabel(
  rows: string[][],
  anchorRow1Based: number,
  primaryCol0Based: number,
  fallback: string
): string {
  const anchorText = (rows[anchorRow1Based - 1]?.[primaryCol0Based] || '').trim();
  if (
    anchorText &&
    !anchorText.startsWith('=') &&
    !SHEET_ERROR_TOKENS.has(anchorText.toUpperCase()) &&
    !/\bimp$/i.test(anchorText)
  ) {
    return anchorText;
  }
  const row2Text = (rows[1]?.[primaryCol0Based] || '').trim();
  if (
    row2Text &&
    !row2Text.startsWith('=') &&
    !SHEET_ERROR_TOKENS.has(row2Text.toUpperCase()) &&
    !/\bimp$/i.test(row2Text)
  ) {
    return row2Text;
  }
  return fallback;
}

/**
 * Safely promotes verified spilling `=MAP(...)` formulas from `Imp` (Test) columns into their
 * corresponding `Live` (`primaryCol`) columns in a single atomic batch:
 * 1. Backfills any bold measured values (or `🔮` future forecast values) present in `Live` but
 *    missing from `Raw` BEFORE clearing `Live` so zero measurements can ever be lost.
 * 2. Copies the exact verified `=MAP(...)` formula from `impCol` Row 35 into `primaryCol` Row 35,
 *    rewriting ONLY the header string literal (`x_i=1,"<Live Header>"`).
 * 3. Atomically clears `anchorRow+1..lastHistoryRow` in `primaryCol` so `=MAP(...)` spills
 *    cleanly with zero `#REF!` collisions.
 * 4. Applies number formatting (`0.0` / `0.00`), non-bold base styling, and adds the conditional
 *    bold rule (`=ISNUMBER($<RawCol>36)`) ONLY if no equivalent rule already exists on that column.
 */
export async function promoteImpFormulasToLive(params: {
  spreadsheetId: string;
  sheetId: number;
  sheetTitle: string;
  accessToken: string;
  keys: ImputationVariableKey[];
}): Promise<PromoteImpToLiveResult> {
  const { spreadsheetId, sheetId, sheetTitle, accessToken, keys } = params;
  const uniqueKeys = Array.from(new Set(keys));
  if (uniqueKeys.length === 0) {
    throw new Error('Keine Spalten für die Live-Schaltung ausgewählt.');
  }

  const [meta, freshGrid, liveFormulas, existingRules] = await Promise.all([
    fetchSpreadsheetMetadata(spreadsheetId, accessToken),
    fetchSheetGridWithFormatting(spreadsheetId, sheetTitle, accessToken),
    fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMULA'),
    fetchSheetConditionalFormatRules(spreadsheetId, sheetId, accessToken).catch(
      () => [] as SheetConditionalFormatRuleSummary[]
    ),
  ]);

  const useCommaDecimalSyntax = isCommaDecimalLocale(meta.locale);
  const layout = detectSheetColumns(freshGrid.rows);
  const { minHistoryRow, lastHistoryRow } = findHistoryRowBounds(freshGrid.rows, layout);
  const { histHeaderRow1Based, anchorRow } = findHistoryHeaderRows(
    freshGrid.rows,
    layout,
    minHistoryRow
  );
  const hasHeaderAnchor = histHeaderRow1Based > 0 && anchorRow === histHeaderRow1Based;

  const cellBlocks: GridRangeCellBlock[] = [];
  const formatSpecs: ImputationColumnFormatSpec[] = [];
  const promotedLabels: string[] = [];
  let backfilledRawCount = 0;
  let addedConditionalRulesCount = 0;

  for (const key of uniqueKeys) {
    const spec = IMPUTATION_VARIABLE_SPECS.find((s) => s.key === key);
    if (!spec) continue;

    const primaryCol = spec.getPrimaryCol(layout);
    const impCol = spec.getImpCol(layout);
    const rawCol = spec.getRawCol(layout);

    if (
      primaryCol === undefined ||
      primaryCol < 0 ||
      impCol === undefined ||
      impCol < 0 ||
      rawCol === undefined ||
      rawCol < 0
    ) {
      throw new Error(
        `Für ${spec.labelDe} fehlen Live-, Imp- oder Raw-Spalten im Sheet.`
      );
    }

    const impAnchorFormula = (liveFormulas[anchorRow - 1]?.[impCol] ?? '').trim();
    const normImp = normalizeFormulaForDiff(impAnchorFormula);
    if (!normImp.startsWith('=MAP(')) {
      throw new Error(
        `In ${spec.impHeader} (Zeile ${anchorRow}) liegt noch keine gültige MAP-Formel vor. Bitte zuerst die Imp-Formel schreiben.`
      );
    }

    for (let rowNum = anchorRow; rowNum <= lastHistoryRow; rowNum++) {
      const val = (freshGrid.rows[rowNum - 1]?.[impCol] || '').trim().toUpperCase();
      if (SHEET_ERROR_TOKENS.has(val)) {
        throw new Error(
          `In ${spec.impHeader} (Zeile ${rowNum}) steht ein Formelfehler (${val}). Live-Schaltung zur Sicherheit abgebrochen.`
        );
      }
    }

    // 1. Safety backfill: ONLY when Live does NOT already run a spilling =MAP/=ARRAYFORMULA formula!
    // If Live already uses an array formula, every empty-Raw row in Live is a formula-imputed value
    // and MUST NEVER be copied back into Raw (even if static/conditional bold formatting is present).
    const primaryAnchorFormula = (liveFormulas[anchorRow - 1]?.[primaryCol] ?? '').trim();
    const primaryAlreadyUsesArrayFormula = /^=(?:MAP|ARRAYFORMULA)\(/i.test(
      normalizeFormulaForDiff(primaryAnchorFormula)
    );
    let rawBackfilledForCol = 0;
    if (!primaryAlreadyUsesArrayFormula) {
      for (let rowNum = minHistoryRow; rowNum <= lastHistoryRow; rowNum++) {
        const rIdx = rowNum - 1;
        const existingRaw = (freshGrid.rows[rIdx]?.[rawCol] || '').trim();
        if (existingRaw !== '') continue;

        // Never backfill formula-computed cells (only literal typed measurements)
        const cellFormula = (liveFormulas[rIdx]?.[primaryCol] ?? '').trim();
        if (cellFormula.startsWith('=')) continue;

        const primaryNum = parseSheetNumericValue(freshGrid.rows[rIdx]?.[primaryCol]);
        if (primaryNum === null) continue;

        const isBoldMeasured = Boolean(freshGrid.boldMask[rIdx]?.[primaryCol]);
        const nameLabel = (freshGrid.rows[rIdx]?.[layout.colNameLabel] || '').trim();
        const modelName = (freshGrid.rows[rIdx]?.[layout.colModelName] || '').trim();
        const isFutureRow = nameLabel.includes('🔮') || modelName.includes('🔮');

        if (!isBoldMeasured && !isFutureRow) continue;

        let valueToWrite = primaryNum;
        if (spec.key === 'integrity' && primaryNum >= 0 && primaryNum <= 100) {
          valueToWrite = Math.round((4 * primaryNum - 300) * 10) / 10;
        }

        cellBlocks.push({
          startRow0Based: rIdx,
          startCol0Based: rawCol,
          rows: [[valueToWrite]],
        });
        rawBackfilledForCol += 1;
        backfilledRawCount += 1;
      }
    }

    // 2. Rewrite ONLY the header literal in the exact verified Imp MAP formula
    const fallbackLiveTitle = spec.impHeader.replace(/\s+Imp$/i, '').trim();
    const liveHeaderLabel = resolveLiveHeaderLabel(
      freshGrid.rows,
      anchorRow,
      primaryCol,
      fallbackLiveTitle
    );
    const rewrittenFormula = hasHeaderAnchor
      ? rewriteMapHeaderLabel(impAnchorFormula, liveHeaderLabel)
      : impAnchorFormula;
    const localizedPromotedFormula = localizeFormulaForLocale(
      rewrittenFormula,
      useCommaDecimalSyntax
    );

    // 3. Atomically write promoted MAP formula in anchorRow + clear anchorRow+1..lastHistoryRow
    const liveColMatrix: Array<Array<string | number | null>> = [[localizedPromotedFormula]];
    for (let rowNum = anchorRow + 1; rowNum <= lastHistoryRow; rowNum++) {
      liveColMatrix.push([null]);
    }
    cellBlocks.push({
      startRow0Based: anchorRow - 1,
      startCol0Based: primaryCol,
      rows: liveColMatrix,
    });

    // 4. Deduplicated conditional bold formatting + clean number format on Live column
    const rawColLetter = columnIndexToA1(rawCol);
    const alreadyHasBoldRule = hasBoldConditionalRuleForColumn(
      existingRules,
      primaryCol,
      rawColLetter,
      minHistoryRow,
      lastHistoryRow
    );
    if (!alreadyHasBoldRule) {
      addedConditionalRulesCount += 1;
    }

    formatSpecs.push({
      impCol0Based: primaryCol,
      rawCol0Based: rawCol,
      startRow1Based: minHistoryRow,
      endRow1Based: lastHistoryRow,
      numberFormatPattern: spec.numberFormatPattern,
      headerRows1Based: [],
      addBoldConditionalRule: !alreadyHasBoldRule,
      skipRawFormatting: rawBackfilledForCol === 0,
      skipImpHeaderFormatting: true,
    });

    promotedLabels.push(
      `${columnIndexToA1(impCol)} → ${columnIndexToA1(primaryCol)} (${liveHeaderLabel})`
    );
  }

  if (cellBlocks.length === 0) {
    throw new Error('Keine gültigen Spalten für die Live-Schaltung gefunden.');
  }

  await batchUpdateCellsGrid(spreadsheetId, sheetId, cellBlocks, accessToken);
  if (formatSpecs.length > 0) {
    await applyImputationColumnFormatting(spreadsheetId, sheetId, formatSpecs, accessToken);
  }

  return {
    promotedCount: promotedLabels.length,
    backfilledRawCount,
    promotedLabels,
    addedConditionalRulesCount,
  };
}

export interface SyncImpTestFormulasResult {
  updatedCount: number;
  updatedKeys: ImputationVariableKey[];
  updatedLabels: string[];
  anchorRow: number;
  lastHistoryRow: number;
}

/**
 * Strictly updates ONLY existing `Imp` test-column spilling `=MAP(...)` formulas for the requested keys.
 * Safety guarantees (designed for automated weekly test-column refreshes):
 * - NEVER inserts or deletes columns
 * - NEVER modifies Live primary columns, Raw measured columns, or the Final Score column
 * - NEVER modifies headers outside the Imp column's own MAP anchor output
 * - Skips any variable whose dedicated Imp or Raw column does not already exist
 */
export async function syncImpTestFormulasOnly(params: {
  spreadsheetId: string;
  sheetId: number;
  sheetTitle: string;
  accessToken: string;
  keys: ImputationVariableKey[];
}): Promise<SyncImpTestFormulasResult> {
  const { spreadsheetId, sheetId, sheetTitle, accessToken, keys } = params;
  const uniqueKeys = Array.from(new Set(keys));
  if (uniqueKeys.length === 0) {
    return {
      updatedCount: 0,
      updatedKeys: [],
      updatedLabels: [],
      anchorRow: 35,
      lastHistoryRow: 35,
    };
  }

  const [spreadsheetMeta, freshRows] = await Promise.all([
    fetchSpreadsheetMetadata(spreadsheetId, accessToken),
    fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMATTED_VALUE'),
  ]);
  const useCommaDecimalSyntax = isCommaDecimalLocale(spreadsheetMeta.locale);
  const layout = detectSheetColumns(freshRows);
  const { minHistoryRow, lastHistoryRow, modelRowNumbers } = findHistoryRowBounds(
    freshRows,
    layout
  );
  const { histHeaderRow1Based, anchorRow } = findHistoryHeaderRows(
    freshRows,
    layout,
    minHistoryRow
  );
  const hasHeaderAnchor = histHeaderRow1Based > 0 && anchorRow === histHeaderRow1Based;
  const liveFits = fitAllLiveImputations(freshRows, layout, modelRowNumbers);

  const cellBlocks: GridRangeCellBlock[] = [];
  const updatedKeys: ImputationVariableKey[] = [];
  const updatedLabels: string[] = [];

  for (const key of uniqueKeys) {
    const spec = IMPUTATION_VARIABLE_SPECS.find((s) => s.key === key);
    if (!spec) continue;
    const impCol = spec.getImpCol(layout);
    const rawCol = spec.getRawCol(layout);
    // Strict guard: only touch pre-existing dedicated Imp test columns (never create columns or touch Live/Raw)
    if (impCol === undefined || rawCol === undefined || impCol < 0 || rawCol < 0) continue;

    const impHeaderLabel = hasHeaderAnchor
      ? resolveAnchorHeaderLabel(freshRows, anchorRow, impCol, spec.impHeader)
      : undefined;

    const rawArrayFormula = spec.defaultWriteFormula
      ? buildImputationArrayFormula(spec.key, anchorRow, lastHistoryRow, layout, {
          integrityEb: liveFits.integrity,
          liveFits,
          minHistoryRow: anchorRow,
          maxHistoryRow: lastHistoryRow,
          headerLabel: impHeaderLabel,
        })
      : spec.key === 'integrity'
      ? buildIntegrityRawRescaleArrayFormula(
          rawCol,
          anchorRow,
          lastHistoryRow,
          layout,
          impHeaderLabel
        )
      : buildRawPassthroughArrayFormula(
          rawCol,
          anchorRow,
          lastHistoryRow,
          layout,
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
    updatedKeys.push(spec.key);
    updatedLabels.push(`${columnIndexToA1(impCol)} (${spec.impHeader})`);
  }

  if (cellBlocks.length > 0) {
    await batchUpdateCellsGrid(spreadsheetId, sheetId, cellBlocks, accessToken);
  }

  return {
    updatedCount: updatedKeys.length,
    updatedKeys,
    updatedLabels,
    anchorRow,
    lastHistoryRow,
  };
}

