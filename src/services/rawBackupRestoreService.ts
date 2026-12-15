import { SheetColumnLayout } from '../types';
import { AaCheckReport, AaMetricKey } from '../types/aaMonitor';
import { GdpxCheckReport } from '../types/gdpxMonitor';
import { IntegrityCheckReport } from '../types/integrityMonitor';
import { ValsCheckReport } from '../types/valsMonitor';
import { detectSheetColumns } from '../utils/csvParser';
import {
  batchUpdateCellsGrid,
  columnIndexToA1,
  fetchSheetGridWithFormatting,
  fetchSheetValues,
  fetchSpreadsheetMetadata,
  GridRangeCellBlock,
  MAIN_SHEET_GID,
  resolveSheetTab,
} from './googleSheetsService';
import {
  IMPUTATION_VARIABLE_SPECS,
  ImputationVariableKey,
  ImputationVariableSpec,
} from './imputationSetupService';

/**
 * Default pre-selected columns affected by the historical Test->Live Raw backfill bug.
 */
export const DEFAULT_RESTORE_VAR_KEYS: ImputationVariableKey[] = [
  'nonHallu',
  'science',
  'diagnostics',
  'dataAnalysis',
  'plotReadingOld',
];

export interface ParsedSpreadsheetTarget {
  spreadsheetId: string;
  gid?: number;
}

/**
 * Extracts a Google Spreadsheet ID and optional sheet tab gid from either a full
 * Google Sheets URL or a bare Spreadsheet ID.
 */
export function parseGoogleSpreadsheetInput(rawInput: string): ParsedSpreadsheetTarget | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,})/);
  if (urlMatch) {
    const gidMatch = trimmed.match(/[?#&]gid=(\d+)/);
    return {
      spreadsheetId: urlMatch[1],
      gid: gidMatch ? Number(gidMatch[1]) : undefined,
    };
  }

  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) {
    return { spreadsheetId: trimmed };
  }

  return null;
}

function parseSheetNumericValue(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith('=')) return null;
  const cleaned = trimmed
    .replace(/%/g, '')
    .replace(/\s+/g, '')
    .replace(/,/g, '.');
  if (!/^-?\d+(?:\.\d+)?$/.test(cleaned)) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

function parseReleaseIsoDate(raw: string | undefined): string | null {
  if (!raw) return null;
  const s = raw.trim();
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?/);
  if (iso) {
    const y = iso[1];
    const m = iso[2].padStart(2, '0');
    const d = (iso[3] || '01').padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  const de = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (de) {
    return `${de[3]}-${de[2].padStart(2, '0')}-${de[1].padStart(2, '0')}`;
  }
  return null;
}

function normalizeFormulaPrefix(formula: string | undefined): string {
  return (formula || '').trim().replace(/\s+/g, '').toUpperCase();
}

function isArrayFormulaCell(formula: string | undefined): boolean {
  const norm = normalizeFormulaPrefix(formula);
  return /^=(?:MAP|ARRAYFORMULA)\(/.test(norm);
}

/**
 * Normalizes a model name for robust cross-sheet matching regardless of flags, badges,
 * whitespace, or minor punctuation differences.
 */
export function normalizeModelMatchKey(raw: string): string {
  let s = (raw || '').toLowerCase();
  // Strip common status markers, flags, and badge glyphs
  s = s.replace(/✦\s*(?:new|neu)\s*✦/gi, ' ');
  s = s.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, ' ');
  s = s.replace(/[🌐💲🕶️🔮⭐★✦•|]/g, ' ');
  // Normalize common naming aliases
  s = s.replace(/\bchatgpt[\s-]*(\d)/g, 'gpt-$1');
  s = s.replace(/\bdeepseek[\s-]*v(\d)/g, 'deepseek-$1');
  // Strip parenthetical noise like "(Non-reasoning)" vs keep meaningful tokens compact
  s = s.replace(/[_/]+/g, ' ');
  s = s.replace(/[^a-z0-9.+-]+/g, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  return s;
}

function normalizeCompactKey(raw: string): string {
  return normalizeModelMatchKey(raw).replace(/[\s.-]+/g, '');
}

function extractReleasedModelRows(
  rows: string[][],
  layout: SheetColumnLayout
): number[] {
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
    if (low === 'model name & version' || low === 'history' || low.includes('expectations')) {
      continue;
    }

    const storylineCell = (row[layout.colStoryline] || '').trim();
    const releaseCell = (row[layout.colReleaseDate] || '').trim();
    const releaseIso = parseReleaseIsoDate(releaseCell);
    const isFutureReleaseDate = releaseIso !== null && releaseIso > todayIso;
    const hasFutureMarker =
      nameLabelCell.includes('🔮') ||
      modelNameCell.includes('🔮') ||
      /\b(est\.|forecast|rumor|prognose)\b/i.test(creatorYearCell) ||
      /^\s*\[(prognose|forecast|rumor)\]/i.test(storylineCell);

    if (isFutureReleaseDate || hasFutureMarker) continue;

    if (!seenFirstReleased) {
      const hasDate = releaseIso !== null;
      const hasScore =
        parseSheetNumericValue(row[layout.colActCodeReason]) !== null ||
        parseSheetNumericValue(row[layout.colNonHallucination]) !== null ||
        parseSheetNumericValue(row[layout.colNewScore]) !== null ||
        (layout.colOldScore !== undefined &&
          parseSheetNumericValue(row[layout.colOldScore]) !== null);
      if (!hasDate && !hasScore) continue;
      seenFirstReleased = true;
    }

    modelRowNumbers.push(r + 1);
  }

  return modelRowNumbers;
}

function getRowDisplayName(row: string[], layout: SheetColumnLayout): string {
  const canonical = (row[layout.colModelName] || '').trim();
  if (canonical) return canonical;
  const aa =
    layout.colAaModelName !== undefined ? (row[layout.colAaModelName] || '').trim() : '';
  if (aa) return aa;
  return (row[layout.colNameLabel] || '').trim();
}

function getRowMatchKeys(row: string[], layout: SheetColumnLayout): {
  exact: string[];
  normalized: string[];
  compact: string[];
} {
  const rawCandidates = [
    (row[layout.colModelName] || '').trim(),
    layout.colAaModelName !== undefined ? (row[layout.colAaModelName] || '').trim() : '',
    (row[layout.colNameLabel] || '').trim(),
  ].filter(Boolean);

  const exact: string[] = [];
  const normalized: string[] = [];
  const compact: string[] = [];

  for (const c of rawCandidates) {
    const low = c.toLowerCase();
    if (low && !exact.includes(low)) exact.push(low);
    const norm = normalizeModelMatchKey(c);
    if (norm && !normalized.includes(norm)) normalized.push(norm);
    const comp = normalizeCompactKey(c);
    if (comp && !compact.includes(comp)) compact.push(comp);
  }

  return { exact, normalized, compact };
}

function detectColumnHasArrayFormula(
  formulas: string[][],
  col0Based: number,
  firstModelRow1Based: number
): boolean {
  if (col0Based < 0) return false;
  const maxCheckRow = Math.min(formulas.length, Math.max(2, firstModelRow1Based));
  for (let r = 0; r < maxCheckRow; r++) {
    if (isArrayFormulaCell(formulas[r]?.[col0Based])) return true;
  }
  return false;
}

const VAR_TO_AA_METRIC: Partial<Record<ImputationVariableKey, AaMetricKey>> = {
  iq: 'iq',
  nonHallu: 'nonHallucination',
  science: 'accuracy',
  diagnostics: 'mlcr',
  dataAnalysis: 'excelAgent',
  plotReadingOld: 'mmmuPro',
};

interface LiveReportLookup {
  scoresByVar: Record<ImputationVariableKey, Map<number, number>>;
  matchedRowsByVar: Record<ImputationVariableKey, Set<number>>;
}

function buildLiveReportLookup(params: {
  aaReport?: AaCheckReport | null;
  integrityReport?: IntegrityCheckReport | null;
  gdpxReport?: GdpxCheckReport | null;
  valsReport?: ValsCheckReport | null;
}): LiveReportLookup {
  const scoresByVar = {} as Record<ImputationVariableKey, Map<number, number>>;
  const matchedRowsByVar = {} as Record<ImputationVariableKey, Set<number>>;
  for (const spec of IMPUTATION_VARIABLE_SPECS) {
    scoresByVar[spec.key] = new Map();
    matchedRowsByVar[spec.key] = new Set();
  }

  if (params.aaReport?.diffs) {
    for (const diff of params.aaReport.diffs) {
      const rowNum = diff.sheetRowNumber;
      if (typeof rowNum !== 'number' || rowNum < 2) continue;
      for (const [varKey, aaMetric] of Object.entries(VAR_TO_AA_METRIC) as Array<
        [ImputationVariableKey, AaMetricKey]
      >) {
        matchedRowsByVar[varKey].add(rowNum);
        const mDiff = (diff.metricDiffs || []).find((m) => m.metric === aaMetric);
        const liveScore =
          typeof mDiff?.liveScore === 'number' && Number.isFinite(mDiff.liveScore)
            ? mDiff.liveScore
            : typeof diff.liveScores?.[aaMetric] === 'number' &&
              Number.isFinite(diff.liveScores[aaMetric]!)
            ? diff.liveScores[aaMetric]!
            : null;
        if (liveScore !== null) {
          scoresByVar[varKey].set(rowNum, liveScore);
        }
      }
    }
  }

  if (params.integrityReport?.diffs) {
    for (const diff of params.integrityReport.diffs) {
      if (typeof diff.sheetRowNumber !== 'number' || diff.sheetRowNumber < 2) continue;
      matchedRowsByVar.integrity.add(diff.sheetRowNumber);
      if (typeof diff.liveScore === 'number' && Number.isFinite(diff.liveScore)) {
        scoresByVar.integrity.set(diff.sheetRowNumber, diff.liveScore);
      }
    }
  }

  if (params.gdpxReport?.diffs) {
    for (const diff of params.gdpxReport.diffs) {
      if (typeof diff.sheetRowNumber !== 'number' || diff.sheetRowNumber < 2) continue;
      matchedRowsByVar.gdpx.add(diff.sheetRowNumber);
      if (typeof diff.liveScore === 'number' && Number.isFinite(diff.liveScore)) {
        scoresByVar.gdpx.set(diff.sheetRowNumber, diff.liveScore);
      }
    }
  }

  if (params.valsReport?.diffs) {
    for (const diff of params.valsReport.diffs) {
      if (typeof diff.sheetRowNumber !== 'number' || diff.sheetRowNumber < 2) continue;
      matchedRowsByVar.vals.add(diff.sheetRowNumber);
      if (typeof diff.liveScore === 'number' && Number.isFinite(diff.liveScore)) {
        scoresByVar.vals.set(diff.sheetRowNumber, diff.liveScore);
      }
    }
  }

  return { scoresByVar, matchedRowsByVar };
}

export type BackupColumnSourceMode =
  | 'backup_raw_col'
  | 'backup_primary_bold'
  | 'unsupported_array_formula'
  | 'missing_in_current'
  | 'missing_in_backup';

export interface RawRestoreColumnMeta {
  spec: ImputationVariableSpec;
  currentRawCol0Based: number | null;
  currentRawColLetter: string | null;
  backupCol0Based: number | null;
  backupColLetter: string | null;
  backupSourceMode: BackupColumnSourceMode;
  currentNonEmptyCount: number;
  backupMeasuredCount: number;
}

export interface RawRestoreCellCandidate {
  id: string;
  varKey: ImputationVariableKey;
  colLetter: string;
  col0Based: number;
  row1Based: number;
  modelName: string;
  releaseDate: string;
  currentValue: number | null;
  backupValue: number | null;
  matchedInBackup: boolean;
  backupModelName: string | null;
  liveReportValue: number | null;
  matchedInLiveReport: boolean;
}

export interface RawBackupRestorePlan {
  backupSpreadsheetId: string;
  backupSpreadsheetTitle: string;
  backupSheetTitle: string;
  currentModelCount: number;
  backupModelCount: number;
  matchedModelCount: number;
  unmatchedNewModelCount: number;
  unmatchedNewModels: Array<{ row1Based: number; modelName: string; releaseDate: string }>;
  columns: Record<ImputationVariableKey, RawRestoreColumnMeta>;
  candidates: RawRestoreCellCandidate[];
  hasLoadedAaReport: boolean;
}

export type RawRestoreActionType =
  | 'clear'
  | 'restore_backup'
  | 'apply_live_aa'
  | 'clear_new_no_live';

export interface RawRestoreCellChange {
  id: string;
  varKey: ImputationVariableKey;
  colLetter: string;
  col0Based: number;
  row1Based: number;
  modelName: string;
  releaseDate: string;
  currentValue: number | null;
  targetValue: number | null;
  action: RawRestoreActionType;
  sourceNoteDe: string;
  sourceNoteEn: string;
}

export interface RawRestoreFilterOptions {
  selectedVarKeys: Set<ImputationVariableKey>;
  protectMmmuZeros: boolean;
  supplementWithLoadedAa: boolean;
  clearNewModelsWithoutAa: boolean;
}

export interface DerivedRestorePlanSummary {
  changes: RawRestoreCellChange[];
  byVar: Record<
    ImputationVariableKey,
    {
      clearCount: number;
      restoreBackupCount: number;
      applyLiveAaCount: number;
      clearNewNoLiveCount: number;
      totalCount: number;
    }
  >;
  totalClear: number;
  totalRestoreBackup: number;
  totalApplyLiveAa: number;
  totalClearNewNoLive: number;
  protectedMmmuZeroCount: number;
  keptFresherLiveCount: number;
}

export async function loadRawBackupRestorePlan(params: {
  backupInput: string;
  currentSpreadsheetId: string;
  currentSheetTitle: string;
  accessToken: string;
  aaReport?: AaCheckReport | null;
  integrityReport?: IntegrityCheckReport | null;
  gdpxReport?: GdpxCheckReport | null;
  valsReport?: ValsCheckReport | null;
}): Promise<RawBackupRestorePlan> {
  const parsed = parseGoogleSpreadsheetInput(params.backupInput);
  if (!parsed) {
    throw new Error(
      'Ungültiger Google-Sheets-Link oder Spreadsheet-ID. Bitte den Link deiner Backup-Kopie einfügen.'
    );
  }
  if (parsed.spreadsheetId === params.currentSpreadsheetId) {
    throw new Error(
      'Der eingefügte Link zeigt auf das aktuell geöffnete Live-Sheet selbst. Bitte zuerst in Google Sheets unter „Datei → Versionsverlauf → Kopie erstellen“ eine eigene Kopie vom 13. Dezember anlegen und deren Link hier einfügen.'
    );
  }

  const backupMeta = await fetchSpreadsheetMetadata(parsed.spreadsheetId, params.accessToken);
  const backupTab = resolveSheetTab(backupMeta, parsed.gid ?? MAIN_SHEET_GID);

  const [currentGrid, currentFormulas, backupGrid, backupFormulas] = await Promise.all([
    fetchSheetGridWithFormatting(
      params.currentSpreadsheetId,
      params.currentSheetTitle,
      params.accessToken
    ),
    fetchSheetValues(
      params.currentSpreadsheetId,
      params.currentSheetTitle,
      params.accessToken,
      'FORMULA'
    ),
    fetchSheetGridWithFormatting(parsed.spreadsheetId, backupTab.title, params.accessToken),
    fetchSheetValues(parsed.spreadsheetId, backupTab.title, params.accessToken, 'FORMULA'),
  ]);

  const currentLayout = detectSheetColumns(currentGrid.rows);
  const backupLayout = detectSheetColumns(backupGrid.rows);

  const currentModelRows = extractReleasedModelRows(currentGrid.rows, currentLayout);
  const backupModelRows = extractReleasedModelRows(backupGrid.rows, backupLayout);

  if (currentModelRows.length === 0) {
    throw new Error('Im aktuellen Sheet wurden keine veröffentlichten Modellzeilen gefunden.');
  }
  if (backupModelRows.length === 0) {
    throw new Error(
      `Im Backup-Tab „${backupTab.title}“ wurden keine veröffentlichten Modellzeilen gefunden. Prüfe, ob der Link auf das richtige Tabellenblatt zeigt.`
    );
  }

  // Build multi-key lookup index for backup rows
  interface BackupRowEntry {
    row1Based: number;
    rIdx: number;
    displayName: string;
    releaseDate: string;
  }
  const exactMap = new Map<string, BackupRowEntry[]>();
  const normMap = new Map<string, BackupRowEntry[]>();
  const compactMap = new Map<string, BackupRowEntry[]>();

  const pushMap = (map: Map<string, BackupRowEntry[]>, key: string, entry: BackupRowEntry) => {
    const arr = map.get(key);
    if (arr) arr.push(entry);
    else map.set(key, [entry]);
  };

  for (const bRowNum of backupModelRows) {
    const rIdx = bRowNum - 1;
    const row = backupGrid.rows[rIdx] || [];
    const entry: BackupRowEntry = {
      row1Based: bRowNum,
      rIdx,
      displayName: getRowDisplayName(row, backupLayout),
      releaseDate: (row[backupLayout.colReleaseDate] || '').trim(),
    };
    const keys = getRowMatchKeys(row, backupLayout);
    for (const k of keys.exact) pushMap(exactMap, k, entry);
    for (const k of keys.normalized) pushMap(normMap, k, entry);
    for (const k of keys.compact) pushMap(compactMap, k, entry);
  }

  const pickBestEntry = (
    entries: BackupRowEntry[] | undefined,
    targetReleaseDate: string
  ): BackupRowEntry | null => {
    if (!entries || entries.length === 0) return null;
    if (entries.length === 1) return entries[0];
    if (targetReleaseDate) {
      const targetIso = parseReleaseIsoDate(targetReleaseDate);
      if (targetIso) {
        const sameDate = entries.find((e) => parseReleaseIsoDate(e.releaseDate) === targetIso);
        if (sameDate) return sameDate;
      }
    }
    return entries[0];
  };

  const matchBackupRow = (row: string[]): BackupRowEntry | null => {
    const releaseDate = (row[currentLayout.colReleaseDate] || '').trim();
    const keys = getRowMatchKeys(row, currentLayout);
    for (const k of keys.exact) {
      const m = pickBestEntry(exactMap.get(k), releaseDate);
      if (m) return m;
    }
    for (const k of keys.normalized) {
      const m = pickBestEntry(normMap.get(k), releaseDate);
      if (m) return m;
    }
    for (const k of keys.compact) {
      const m = pickBestEntry(compactMap.get(k), releaseDate);
      if (m) return m;
    }
    return null;
  };

  // Determine column modes on current and backup sheets
  const backupFirstRow = backupModelRows[0];
  const columns = {} as Record<ImputationVariableKey, RawRestoreColumnMeta>;

  for (const spec of IMPUTATION_VARIABLE_SPECS) {
    const curRawCol = spec.getRawCol(currentLayout);
    const hasCurRaw = curRawCol !== undefined && curRawCol >= 0;

    const bRawCol = spec.getRawCol(backupLayout);
    const bPrimaryCol = spec.getPrimaryCol(backupLayout);

    let backupSourceMode: BackupColumnSourceMode;
    let backupCol0Based: number | null = null;

    if (!hasCurRaw) {
      backupSourceMode = 'missing_in_current';
    } else if (bRawCol !== undefined && bRawCol >= 0) {
      backupSourceMode = 'backup_raw_col';
      backupCol0Based = bRawCol;
    } else if (bPrimaryCol !== undefined && bPrimaryCol >= 0) {
      const hasArray = detectColumnHasArrayFormula(backupFormulas, bPrimaryCol, backupFirstRow);
      backupSourceMode = hasArray ? 'unsupported_array_formula' : 'backup_primary_bold';
      backupCol0Based = bPrimaryCol;
    } else {
      backupSourceMode = 'missing_in_backup';
    }

    columns[spec.key] = {
      spec,
      currentRawCol0Based: hasCurRaw ? curRawCol : null,
      currentRawColLetter: hasCurRaw ? columnIndexToA1(curRawCol) : null,
      backupCol0Based,
      backupColLetter: backupCol0Based !== null ? columnIndexToA1(backupCol0Based) : null,
      backupSourceMode,
      currentNonEmptyCount: 0,
      backupMeasuredCount: 0,
    };
  }

  const liveLookup = buildLiveReportLookup({
    aaReport: params.aaReport,
    integrityReport: params.integrityReport,
    gdpxReport: params.gdpxReport,
    valsReport: params.valsReport,
  });

  const readBackupMeasuredValue = (
    spec: ImputationVariableSpec,
    colMeta: RawRestoreColumnMeta,
    bIdx: number
  ): number | null => {
    if (colMeta.backupCol0Based === null) return null;
    if (
      colMeta.backupSourceMode !== 'backup_raw_col' &&
      colMeta.backupSourceMode !== 'backup_primary_bold'
    ) {
      return null;
    }

    const col = colMeta.backupCol0Based;
    const rawFormula = (backupFormulas[bIdx]?.[col] || '').trim();
    if (rawFormula.startsWith('=')) return null;

    const num = parseSheetNumericValue(backupGrid.rows[bIdx]?.[col]);
    if (num === null) return null;

    if (colMeta.backupSourceMode === 'backup_raw_col') {
      return num;
    }

    // Backup predates Raw/Imp split: accept ONLY bold cells (plus verified 0s in MMMU-Pro)
    const isBold = Boolean(backupGrid.boldMask[bIdx]?.[col]);
    const isVerifiedZeroMmmu = spec.key === 'plotReadingOld' && num === 0;
    if (!isBold && !isVerifiedZeroMmmu) return null;

    if (spec.key === 'integrity' && num >= 0 && num <= 100) {
      return Math.round((4 * num - 300) * 10) / 10;
    }

    return num;
  };

  let matchedModelCount = 0;
  const unmatchedNewModels: Array<{ row1Based: number; modelName: string; releaseDate: string }> =
    [];
  const candidates: RawRestoreCellCandidate[] = [];

  for (const row1Based of currentModelRows) {
    const rIdx = row1Based - 1;
    const row = currentGrid.rows[rIdx] || [];
    const modelName = getRowDisplayName(row, currentLayout);
    const releaseDate = (row[currentLayout.colReleaseDate] || '').trim();
    const matchedBackup = matchBackupRow(row);

    if (matchedBackup) {
      matchedModelCount += 1;
    } else {
      unmatchedNewModels.push({ row1Based, modelName, releaseDate });
    }

    for (const spec of IMPUTATION_VARIABLE_SPECS) {
      const colMeta = columns[spec.key];
      if (colMeta.currentRawCol0Based === null || !colMeta.currentRawColLetter) continue;
      if (
        colMeta.backupSourceMode !== 'backup_raw_col' &&
        colMeta.backupSourceMode !== 'backup_primary_bold'
      ) {
        continue;
      }

      const curCol = colMeta.currentRawCol0Based;
      const curFormula = (currentFormulas[rIdx]?.[curCol] || '').trim();
      // Safety guard: never touch formula cells inside a Raw column
      if (curFormula.startsWith('=')) continue;

      const currentValue = parseSheetNumericValue(row[curCol]);
      if (currentValue !== null) {
        colMeta.currentNonEmptyCount += 1;
      }

      const backupValue = matchedBackup
        ? readBackupMeasuredValue(spec, colMeta, matchedBackup.rIdx)
        : null;
      if (backupValue !== null) {
        colMeta.backupMeasuredCount += 1;
      }

      const liveReportValue = liveLookup.scoresByVar[spec.key].get(row1Based) ?? null;
      const matchedInLiveReport = liveLookup.matchedRowsByVar[spec.key].has(row1Based);

      candidates.push({
        id: `${spec.key}:${row1Based}`,
        varKey: spec.key,
        colLetter: colMeta.currentRawColLetter,
        col0Based: curCol,
        row1Based,
        modelName,
        releaseDate,
        currentValue,
        backupValue,
        matchedInBackup: matchedBackup !== null,
        backupModelName: matchedBackup?.displayName ?? null,
        liveReportValue,
        matchedInLiveReport,
      });
    }
  }

  return {
    backupSpreadsheetId: parsed.spreadsheetId,
    backupSpreadsheetTitle: backupMeta.title,
    backupSheetTitle: backupTab.title,
    currentModelCount: currentModelRows.length,
    backupModelCount: backupModelRows.length,
    matchedModelCount,
    unmatchedNewModelCount: unmatchedNewModels.length,
    unmatchedNewModels,
    columns,
    candidates,
    hasLoadedAaReport: Boolean(params.aaReport?.diffs?.length),
  };
}

/**
 * Pure, instant derivation of exact cell changes based on the loaded backup plan and user options.
 */
export function deriveRestoreChanges(
  plan: RawBackupRestorePlan,
  options: RawRestoreFilterOptions
): DerivedRestorePlanSummary {
  const byVar = {} as DerivedRestorePlanSummary['byVar'];
  for (const spec of IMPUTATION_VARIABLE_SPECS) {
    byVar[spec.key] = {
      clearCount: 0,
      restoreBackupCount: 0,
      applyLiveAaCount: 0,
      clearNewNoLiveCount: 0,
      totalCount: 0,
    };
  }

  const changes: RawRestoreCellChange[] = [];
  let totalClear = 0;
  let totalRestoreBackup = 0;
  let totalApplyLiveAa = 0;
  let totalClearNewNoLive = 0;
  let protectedMmmuZeroCount = 0;
  let keptFresherLiveCount = 0;

  for (const c of plan.candidates) {
    if (!options.selectedVarKeys.has(c.varKey)) continue;

    // 1. Model NOT present in Dec 13 backup (newer post-backup model)
    if (!c.matchedInBackup) {
      if (
        options.clearNewModelsWithoutAa &&
        c.matchedInLiveReport &&
        c.liveReportValue === null &&
        c.currentValue !== null
      ) {
        if (options.protectMmmuZeros && c.varKey === 'plotReadingOld' && c.currentValue === 0) {
          protectedMmmuZeroCount += 1;
          continue;
        }
        changes.push({
          id: c.id,
          varKey: c.varKey,
          colLetter: c.colLetter,
          col0Based: c.col0Based,
          row1Based: c.row1Based,
          modelName: c.modelName,
          releaseDate: c.releaseDate,
          currentValue: c.currentValue,
          targetValue: null,
          action: 'clear_new_no_live',
          sourceNoteDe: 'Neu nach Backup, laut Live-Monitor ohne Messwert',
          sourceNoteEn: 'Added after backup; no measured value in live monitor',
        });
        byVar[c.varKey].clearNewNoLiveCount += 1;
        byVar[c.varKey].totalCount += 1;
        totalClearNewNoLive += 1;
      }
      continue;
    }

    // 2. Model matched in backup
    if (c.backupValue !== null) {
      // If current sheet already holds the fresher live-monitor score, do not revert backwards to backup!
      if (
        options.supplementWithLoadedAa &&
        c.liveReportValue !== null &&
        c.currentValue !== null &&
        Math.abs(c.currentValue - c.liveReportValue) <= 0.05
      ) {
        if (Math.abs(c.currentValue - c.backupValue) > 0.05) {
          keptFresherLiveCount += 1;
        }
        continue;
      }
      if (c.currentValue !== null && Math.abs(c.currentValue - c.backupValue) <= 0.05) {
        continue;
      }
      changes.push({
        id: c.id,
        varKey: c.varKey,
        colLetter: c.colLetter,
        col0Based: c.col0Based,
        row1Based: c.row1Based,
        modelName: c.modelName,
        releaseDate: c.releaseDate,
        currentValue: c.currentValue,
        targetValue: c.backupValue,
        action: 'restore_backup',
        sourceNoteDe: 'Messwert aus Backup wiederherstellen',
        sourceNoteEn: 'Restore measured value from backup',
      });
      byVar[c.varKey].restoreBackupCount += 1;
      byVar[c.varKey].totalCount += 1;
      totalRestoreBackup += 1;
      continue;
    }

    // Backup has NO measured value for this model & column
    if (options.protectMmmuZeros && c.varKey === 'plotReadingOld' && c.currentValue === 0) {
      protectedMmmuZeroCount += 1;
      continue;
    }

    if (options.supplementWithLoadedAa && c.liveReportValue !== null) {
      if (c.currentValue !== null && Math.abs(c.currentValue - c.liveReportValue) <= 0.05) {
        continue;
      }
      changes.push({
        id: c.id,
        varKey: c.varKey,
        colLetter: c.colLetter,
        col0Based: c.col0Based,
        row1Based: c.row1Based,
        modelName: c.modelName,
        releaseDate: c.releaseDate,
        currentValue: c.currentValue,
        targetValue: c.liveReportValue,
        action: 'apply_live_aa',
        sourceNoteDe: 'Leer im Backup → aktuellen Live-Messwert übernehmen',
        sourceNoteEn: 'Empty in backup → keep current live measured value',
      });
      byVar[c.varKey].applyLiveAaCount += 1;
      byVar[c.varKey].totalCount += 1;
      totalApplyLiveAa += 1;
      continue;
    }

    if (c.currentValue !== null) {
      changes.push({
        id: c.id,
        varKey: c.varKey,
        colLetter: c.colLetter,
        col0Based: c.col0Based,
        row1Based: c.row1Based,
        modelName: c.modelName,
        releaseDate: c.releaseDate,
        currentValue: c.currentValue,
        targetValue: null,
        action: 'clear',
        sourceNoteDe: 'Im Backup ohne Messwert → Raw-Zelle leeren',
        sourceNoteEn: 'No measured value in backup → clear Raw cell',
      });
      byVar[c.varKey].clearCount += 1;
      byVar[c.varKey].totalCount += 1;
      totalClear += 1;
    }
  }

  return {
    changes,
    byVar,
    totalClear,
    totalRestoreBackup,
    totalApplyLiveAa,
    totalClearNewNoLive,
    protectedMmmuZeroCount,
    keptFresherLiveCount,
  };
}

/**
 * Merges contiguous rows in the same column into rectangular GridRangeCellBlocks
 * so Google Sheets batchUpdate executes in a minimal number of updateCells requests.
 */
function buildCoalescedBlocks(changes: RawRestoreCellChange[]): GridRangeCellBlock[] {
  const byCol = new Map<number, RawRestoreCellChange[]>();
  for (const ch of changes) {
    const arr = byCol.get(ch.col0Based);
    if (arr) arr.push(ch);
    else byCol.set(ch.col0Based, [ch]);
  }

  const blocks: GridRangeCellBlock[] = [];
  for (const [col0Based, items] of byCol.entries()) {
    items.sort((a, b) => a.row1Based - b.row1Based);
    let runStartRow0 = items[0].row1Based - 1;
    let runRows: Array<Array<string | number | null>> = [[items[0].targetValue]];
    let prevRow1 = items[0].row1Based;

    for (let i = 1; i < items.length; i++) {
      const cur = items[i];
      if (cur.row1Based === prevRow1 + 1) {
        runRows.push([cur.targetValue]);
      } else {
        blocks.push({
          startRow0Based: runStartRow0,
          startCol0Based: col0Based,
          rows: runRows,
        });
        runStartRow0 = cur.row1Based - 1;
        runRows = [[cur.targetValue]];
      }
      prevRow1 = cur.row1Based;
    }

    blocks.push({
      startRow0Based: runStartRow0,
      startCol0Based: col0Based,
      rows: runRows,
    });
  }

  return blocks;
}

export async function executeRawBackupRestore(params: {
  spreadsheetId: string;
  sheetId: number;
  accessToken: string;
  changes: RawRestoreCellChange[];
}): Promise<{
  totalUpdatedCells: number;
  clearedCells: number;
  restoredCells: number;
}> {
  if (params.changes.length === 0) {
    return { totalUpdatedCells: 0, clearedCells: 0, restoredCells: 0 };
  }

  const blocks = buildCoalescedBlocks(params.changes);
  const CHUNK_SIZE = 350;
  let totalUpdatedCells = 0;

  for (let i = 0; i < blocks.length; i += CHUNK_SIZE) {
    const chunk = blocks.slice(i, i + CHUNK_SIZE);
    const res = await batchUpdateCellsGrid(
      params.spreadsheetId,
      params.sheetId,
      chunk,
      params.accessToken
    );
    totalUpdatedCells += res.totalUpdatedCells;
  }

  let clearedCells = 0;
  let restoredCells = 0;
  for (const ch of params.changes) {
    if (ch.targetValue === null) clearedCells += 1;
    else restoredCells += 1;
  }

  return { totalUpdatedCells, clearedCells, restoredCells };
}
