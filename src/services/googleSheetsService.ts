import type { AuthorSocialLink } from '../types';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

const SHEETS_API_TIMEOUT_MS = 25_000;
const sheetsFetch = (url: string, init?: RequestInit): Promise<Response> =>
  fetchWithTimeout(url, init, SHEETS_API_TIMEOUT_MS);

const RETRYABLE_SHEETS_STATUSES = new Set([429, 500, 502, 503, 504]);

/**
 * Retry wrapper strictly for IDEMPOTENT Google Sheets API requests (reads & coordinate-addressed
 * cell value writes). Retries transient 429/5xx responses and network timeouts with backoff.
 */
async function sheetsFetchIdempotent(
  url: string,
  init?: RequestInit,
  maxRetries = 2
): Promise<Response> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await sheetsFetch(url, init);
      if (!RETRYABLE_SHEETS_STATUSES.has(res.status) || attempt === maxRetries) {
        return res;
      }
    } catch (err) {
      lastErr = err;
      if (attempt === maxRetries) throw err;
    }
    const delayMs = attempt === 0 ? 800 : 1800;
    await new Promise((resolve) => setTimeout(resolve, delayMs));
  }
  throw lastErr instanceof Error ? lastErr : new Error('Google Sheets request failed after retries.');
}

import {
  DEFAULT_SPREADSHEET_ID,
  MAIN_SHEET_GID,
  LABS_SHEET_GID,
} from '../data/sheetConstants';

export { DEFAULT_SPREADSHEET_ID, MAIN_SHEET_GID, LABS_SHEET_GID };

export interface SheetTabInfo {
  sheetId: number;
  title: string;
  index: number;
  rowCount: number;
  columnCount: number;
}

export interface SpreadsheetMetadata {
  spreadsheetId: string;
  title: string;
  locale?: string;
  timeZone?: string;
  sheets: SheetTabInfo[];
}

export interface DriveSpreadsheetFile {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export class GoogleSheetsApiError extends Error {
  status: number;
  isAuthError: boolean;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'GoogleSheetsApiError';
    this.status = status;
    this.isAuthError = status === 401 || status === 403;
  }
}

/**
 * Escapes a Google Sheet tab title for A1 range notation (e.g. "Tab's" -> "'Tab''s'").
 */
export function quoteSheetTitle(title: string): string {
  return `'${title.replace(/'/g, "''")}'`;
}

/**
 * Formats an A1 cell reference qualified with the quoted sheet tab title when provided.
 */
export function formatCellRange(sheetTitle: string | undefined, cellA1: string): string {
  const trimmed = (sheetTitle || '').trim();
  if (!trimmed) return cellA1;
  return `${quoteSheetTitle(trimmed)}!${cellA1}`;
}

/**
 * Converts a 0-based column index into A1 column letters (0 -> A, 25 -> Z, 26 -> AA).
 */
export function columnIndexToA1(colIdx: number): string {
  let n = colIdx + 1;
  let letters = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    letters = String.fromCharCode(65 + rem) + letters;
    n = Math.floor((n - 1) / 26);
  }
  return letters;
}

/**
 * Converts A1 column letters into a 0-based column index ("A" -> 0, "Z" -> 25, "AA" -> 26).
 */
export function a1ColToIndex(letters: string): number {
  const upper = letters.trim().toUpperCase();
  let acc = 0;
  for (let i = 0; i < upper.length; i++) {
    const code = upper.charCodeAt(i);
    if (code < 65 || code > 90) return -1;
    acc = acc * 26 + (code - 64);
  }
  return acc - 1;
}

async function parseApiError(res: Response, context: string): Promise<GoogleSheetsApiError> {
  let msg = `${context} (HTTP ${res.status})`;
  try {
    const body = await res.json();
    if (body?.error?.message) {
      msg = `${context}: ${body.error.message}`;
    }
  } catch {
    // ignore JSON parse errors
  }
  return new GoogleSheetsApiError(msg, res.status);
}

/**
 * Fetches spreadsheet metadata (title + sheet tab list) without hardcoding sheet names.
 */
export async function fetchSpreadsheetMetadata(
  spreadsheetId: string,
  accessToken: string
): Promise<SpreadsheetMetadata> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=spreadsheetId,properties(title,locale,timeZone),sheets(properties(sheetId,title,index,gridProperties(rowCount,columnCount)))`;

  const res = await sheetsFetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw await parseApiError(res, 'Failed to read spreadsheet metadata');
  }

  const data = await res.json();
  const sheets: SheetTabInfo[] = Array.isArray(data.sheets)
    ? data.sheets.map((s: any) => ({
        sheetId: Number(s?.properties?.sheetId ?? 0),
        title: String(s?.properties?.title ?? ''),
        index: Number(s?.properties?.index ?? 0),
        rowCount: Number(s?.properties?.gridProperties?.rowCount ?? 1000),
        columnCount: Number(s?.properties?.gridProperties?.columnCount ?? 40),
      }))
    : [];

  return {
    spreadsheetId: String(data.spreadsheetId || spreadsheetId),
    title: String(data.properties?.title || 'Google Sheet'),
    locale: data.properties?.locale,
    timeZone: data.properties?.timeZone,
    sheets,
  };
}

/**
 * Resolves a sheet tab dynamically by gid (sheetId), falling back to the first tab if needed.
 */
export function resolveSheetTab(
  metadata: SpreadsheetMetadata,
  targetGid?: number
): SheetTabInfo {
  if (typeof targetGid === 'number') {
    const matched = metadata.sheets.find((s) => s.sheetId === targetGid);
    if (matched) return matched;
  }
  if (metadata.sheets.length > 0) {
    return metadata.sheets[0];
  }
  throw new Error('Spreadsheet contains no tabs.');
}

/**
 * Reads all rows from a specific tab via Google Sheets API v4.
 */
export async function fetchSheetValues(
  spreadsheetId: string,
  sheetTitle: string,
  accessToken: string,
  valueRenderOption: 'FORMATTED_VALUE' | 'UNFORMATTED_VALUE' | 'FORMULA' = 'FORMATTED_VALUE'
): Promise<string[][]> {
  const range = quoteSheetTitle(sheetTitle);
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=${valueRenderOption}`;

  const res = await sheetsFetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw await parseApiError(res, `Failed to read values from "${sheetTitle}"`);
  }

  const data = await res.json();
  if (!Array.isArray(data.values)) return [];
  return data.values.map((row: unknown) =>
    Array.isArray(row) ? row.map((cell) => (cell === null || cell === undefined ? '' : String(cell))) : []
  );
}

export interface SheetGridWithFormatting {
  rows: string[][];
  greenMask: boolean[][];
  boldMask: boolean[][];
  cellO1Links?: AuthorSocialLink[];
}

function extractCellRichLinks(cell: any): AuthorSocialLink[] {
  const formatted = typeof cell?.formattedValue === 'string' ? cell.formattedValue : '';
  const runs: any[] = Array.isArray(cell?.textFormatRuns) ? cell.textFormatRuns : [];
  const links: AuthorSocialLink[] = [];

  if (formatted && runs.length > 0) {
    for (let i = 0; i < runs.length; i++) {
      const uri = runs[i]?.format?.link?.uri;
      if (!uri || typeof uri !== 'string') continue;
      const start = Number(runs[i]?.startIndex ?? 0);
      const end =
        i + 1 < runs.length ? Number(runs[i + 1]?.startIndex ?? formatted.length) : formatted.length;
      const label = formatted
        .slice(start, end)
        .replace(/^[\s,:;·|-]+|[\s,:;·|-]+$/g, '')
        .trim();
      if (label && /^https?:\/\//i.test(uri)) {
        links.push({ label, url: uri });
      }
    }
  }

  if (links.length === 0 && typeof cell?.hyperlink === 'string' && /^https?:\/\//i.test(cell.hyperlink)) {
    const label = formatted.trim() || 'Link';
    links.push({ label, url: cell.hyperlink });
  }

  return links;
}

/**
 * Reads formatted values, cell background colors (e.g. mint green OpenWeights cells),
 * cell bold text formatting, and cell O1 hyperlinks directly from Google Sheets API v4 via includeGridData=true.
 */
export async function fetchSheetGridWithFormatting(
  spreadsheetId: string,
  sheetTitle: string,
  accessToken: string,
  options?: { expandHorizontalMerges?: boolean }
): Promise<SheetGridWithFormatting> {
  const range = encodeURIComponent(quoteSheetTitle(sheetTitle));
  const fields = encodeURIComponent(
    'sheets(merges,data(startRow,startColumn,rowData(values(formattedValue,effectiveValue(numberValue),hyperlink,textFormatRuns(startIndex,format(link(uri))),effectiveFormat(backgroundColor,textFormat(bold),numberFormat(type))))))'
  );
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?ranges=${range}&includeGridData=true&fields=${fields}`;

  const res = await sheetsFetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw await parseApiError(res, `Failed to read grid formatting from "${sheetTitle}"`);
  }

  const data = await res.json();
  const sheetObj = Array.isArray(data.sheets) ? data.sheets[0] : null;
  const gridData = Array.isArray(sheetObj?.data) ? sheetObj.data[0] : null;
  const rowData = Array.isArray(gridData?.rowData) ? gridData.rowData : [];
  const startRow = Math.max(0, Number(gridData?.startRow ?? 0));
  const startColumn = Math.max(0, Number(gridData?.startColumn ?? 0));

  const rows: string[][] = [];
  const greenMask: boolean[][] = [];
  const boldMask: boolean[][] = [];

  for (let rPad = 0; rPad < startRow; rPad++) {
    rows.push([]);
    greenMask.push([]);
    boldMask.push([]);
  }

  const row0Cells = Array.isArray(rowData[0]?.values) ? rowData[0].values : [];
  const authorCell =
    row0Cells.find((cell: any) => {
      const text = String(cell?.formattedValue || '').toLowerCase();
      if (
        text &&
        (text.includes('app &') ||
          text.includes('table by') ||
          text.includes('table from') ||
          text.includes('tabelle von') ||
          (text.includes('thomas') && (text.includes('youtube') || text.includes('github') || text.includes('orcid'))))
      ) {
        return true;
      }
      const links = extractCellRichLinks(cell);
      return links.some((l) => /orcid\.org|github\.com|youtube\.com|scholar\.google/i.test(l.url));
    }) ?? row0Cells[14];
  const cellO1Links = authorCell ? extractCellRichLinks(authorCell) : [];

  const linkColIndices = new Set<number>();
  const row1Cells = Array.isArray(rowData[1]?.values) ? rowData[1].values : [];
  row1Cells.forEach((cell: any, idx: number) => {
    const h = String(cell?.formattedValue || '').trim().toLowerCase();
    if (h.includes('link to chat') || h.includes('link to api')) {
      linkColIndices.add(startColumn + idx);
    }
  });
  if (linkColIndices.size === 0) {
    linkColIndices.add(15);
    linkColIndices.add(16);
  }

  for (let rowIdx = 0; rowIdx < rowData.length; rowIdx++) {
    const rowItem = rowData[rowIdx];
    const absRow = startRow + rowIdx;
    const cells = Array.isArray(rowItem?.values) ? rowItem.values : [];
    const rowVals: string[] = startColumn > 0 ? new Array(startColumn).fill('') : [];
    const rowGreens: boolean[] = startColumn > 0 ? new Array(startColumn).fill(false) : [];
    const rowBolds: boolean[] = startColumn > 0 ? new Array(startColumn).fill(false) : [];

    for (let colOffset = 0; colOffset < cells.length; colOffset++) {
      const cell = cells[colOffset];
      const absCol = startColumn + colOffset;
      const formattedStr =
        cell?.formattedValue !== undefined && cell?.formattedValue !== null
          ? String(cell.formattedValue)
          : '';
      const rawNumVal = cell?.effectiveValue?.numberValue;
      const fmtType = cell?.effectiveFormat?.numberFormat?.type;
      let cellVal = formattedStr;

      if (
        typeof rawNumVal === 'number' &&
        Number.isFinite(rawNumVal) &&
        (!fmtType || fmtType === 'NUMBER' || fmtType === 'SCIENTIFIC') &&
        !/[%$€£¥/:a-zA-Z]/.test(formattedStr) &&
        !/^\d{4}-\d{2}-\d{2}/.test(formattedStr.trim()) &&
        !/^\d{1,2}\.\d{1,2}\.\d{2,4}$/.test(formattedStr.trim())
      ) {
        const parsedFmt = parseFloat(formattedStr.trim().replace(',', '.'));
        if (formattedStr.trim() === '' || (Number.isFinite(parsedFmt) && Math.abs(parsedFmt - rawNumVal) <= 1)) {
          cellVal = String(rawNumVal);
        }
      }

      // Preserve rich cell hyperlinks in Link to Chat (Col P) and Link to API (Col Q)
      if (absRow >= 2 && linkColIndices.has(absCol) && !/https?:\/\//i.test(cellVal)) {
        let richUri =
          typeof cell?.hyperlink === 'string' && /^https?:\/\//i.test(cell.hyperlink)
            ? cell.hyperlink.trim()
            : '';
        if (!richUri && Array.isArray(cell?.textFormatRuns)) {
          for (const run of cell.textFormatRuns) {
            const uri = run?.format?.link?.uri;
            if (typeof uri === 'string' && /^https?:\/\//i.test(uri)) {
              richUri = uri.trim();
              break;
            }
          }
        }
        if (richUri) {
          cellVal = cellVal.trim() ? `${cellVal.trim()} ${richUri}` : richUri;
        }
      }

      rowVals.push(cellVal);
      const bg = cell?.effectiveFormat?.backgroundColor;
      let isGreen = false;
      if (bg && typeof bg === 'object') {
        const r = Number(bg.red ?? 0);
        const g = Number(bg.green ?? 0);
        const b = Number(bg.blue ?? 0);
        // Mint / light green background (#d9ead3 -> r≈0.851, g≈0.918, b≈0.827)
        isGreen = g > r + 0.03 && g > b + 0.03;
      }
      rowGreens.push(isGreen);
      rowBolds.push(Boolean(cell?.effectiveFormat?.textFormat?.bold));
    }

    rows.push(rowVals);
    greenMask.push(rowGreens);
    boldMask.push(rowBolds);
  }

  // Optionally propagate single-row horizontal merge values (e.g. merged country headers in the Labs sheet)
  if (options?.expandHorizontalMerges && Array.isArray(sheetObj?.merges)) {
    for (const merge of sheetObj.merges) {
      const rStart = Number(merge?.startRowIndex ?? -1);
      const rEnd = Number(merge?.endRowIndex ?? -1);
      const cStart = Number(merge?.startColumnIndex ?? -1);
      const cEnd = Number(merge?.endColumnIndex ?? -1);
      if (rStart >= 0 && rEnd === rStart + 1 && cStart >= 0 && cEnd > cStart + 1 && rows[rStart]) {
        const val = (rows[rStart][cStart] || '').trim();
        if (!val) continue;
        while (rows[rStart].length < cEnd) {
          rows[rStart].push('');
          greenMask[rStart]?.push(false);
          boldMask[rStart]?.push(false);
        }
        for (let c = cStart + 1; c < cEnd; c++) {
          if (!rows[rStart][c]) {
            rows[rStart][c] = val;
          }
        }
      }
    }
  }

  return { rows, greenMask, boldMask, cellO1Links };
}


/**
 * Reads raw formulas/values across a contiguous range of 1-based rows (Columns A..endColLetter)
 * so new row inserts can clone the user's existing composite formulas cleanly without modifying them.
 */
export async function fetchMultiRowFormulas(
  spreadsheetId: string,
  sheetTitle: string,
  startRow1Based: number,
  endRow1Based: number,
  accessToken: string,
  endColLetter = 'AZ'
): Promise<string[][]> {
  const range = `${quoteSheetTitle(sheetTitle)}!A${startRow1Based}:${endColLetter}${endRow1Based}`;
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(range)}?majorDimension=ROWS&valueRenderOption=FORMULA`;

  const res = await sheetsFetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw await parseApiError(
      res,
      `Failed to inspect formulas in rows ${startRow1Based}:${endRow1Based}`
    );
  }

  const data = await res.json();
  const rows: unknown[] = Array.isArray(data.values) ? data.values : [];
  return rows.map((row) =>
    Array.isArray(row)
      ? row.map((cell: unknown) => (cell === null || cell === undefined ? '' : String(cell)))
      : []
  );
}

export interface CellUpdateSpec {
  range: string; // Full A1 notation including quoted sheet title, e.g. "'Tab'!O42"
  value: string | number;
}

/**
 * Atomically updates one or more specific cells in the Google Sheet.
 * Pass `valueInputOption = 'RAW'` when writing multi-line plain text (e.g. documentation
 * cells starting with `- `) so Sheets never treats leading dashes as formulas while
 * preserving all existing cell-level formatting (`userEnteredFormat`).
 */
export async function batchUpdateSheetCells(
  spreadsheetId: string,
  updates: CellUpdateSpec[],
  accessToken: string,
  valueInputOption: 'USER_ENTERED' | 'RAW' = 'USER_ENTERED'
): Promise<{ totalUpdatedCells: number }> {
  if (updates.length === 0) {
    return { totalUpdatedCells: 0 };
  }

  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values:batchUpdate`;

  const res = await sheetsFetchIdempotent(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      valueInputOption,
      data: updates.map((u) => ({
        range: u.range,
        majorDimension: 'ROWS',
        values: [[u.value]],
      })),
    }),
  });

  if (!res.ok) {
    throw await parseApiError(res, 'Failed to write changes to Google Sheet');
  }

  const data = await res.json();
  return {
    totalUpdatedCells: Number(data.totalUpdatedCells ?? updates.length),
  };
}

/**
 * Ensures the target sheet tab has at least `minColumnCount` columns so writes to new rightmost
 * columns (e.g. AP, AQ) never fail with "exceeds grid limits".
 */
export async function ensureSheetColumnCount(
  spreadsheetId: string,
  sheetId: number,
  minColumnCount: number,
  accessToken: string
): Promise<void> {
  if (minColumnCount <= 0) return;

  const metaUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=sheets(properties(sheetId,gridProperties(columnCount)))`;
  const metaRes = await sheetsFetch(metaUrl, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });
  if (!metaRes.ok) {
    throw await parseApiError(metaRes, 'Failed to inspect sheet column count');
  }

  const metaData = await metaRes.json();
  const sheetsList: any[] = Array.isArray(metaData?.sheets) ? metaData.sheets : [];
  const target = sheetsList.find((s) => Number(s?.properties?.sheetId) === sheetId) ?? sheetsList[0];
  const currentCols = Number(target?.properties?.gridProperties?.columnCount ?? 0);
  if (currentCols >= minColumnCount) return;

  const extraCols = minColumnCount - currentCols;
  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;
  const appendRes = await sheetsFetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        {
          appendDimension: {
            sheetId: Number(target?.properties?.sheetId ?? sheetId),
            dimension: 'COLUMNS',
            length: extraCols,
          },
        },
      ],
    }),
  });

  if (!appendRes.ok) {
    throw await parseApiError(appendRes, 'Failed to expand sheet columns');
  }
}


export interface CellBoldSpec {
  row1Based: number;
  col0Based: number;
  bold?: boolean;
  numberFormatPattern?: string;
  /** When true (replacing a Future forecast cell with an official measured score), clears the lavender tint & violet italic forecast style. */
  clearForecastTint?: boolean;
}

/**
 * Sets userEnteredFormat.textFormat.bold and/or userEnteredFormat.numberFormat on explicit cells
 * without disturbing colors or unrelated formatting (unless clearForecastTint is requested for a graduated forecast cell).
 */
export async function applyCellsBoldFormatting(
  spreadsheetId: string,
  sheetId: number,
  cells: CellBoldSpec[],
  accessToken: string
): Promise<void> {
  if (cells.length === 0) return;

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;

  const requests = cells
    .map((c) => {
      const userEnteredFormat: Record<string, unknown> = {};
      const textFormat: Record<string, unknown> = {};
      const fieldPaths: string[] = [];

      if (typeof c.bold === 'boolean') {
        textFormat.bold = c.bold;
        fieldPaths.push('userEnteredFormat.textFormat.bold');
        if (c.bold) {
          textFormat.italic = false;
          fieldPaths.push('userEnteredFormat.textFormat.italic');
        }
      }
      if (c.clearForecastTint) {
        textFormat.italic = false;
        textFormat.foregroundColor = { red: 0, green: 0, blue: 0 };
        userEnteredFormat.backgroundColor = { red: 1, green: 1, blue: 1 };
        if (!fieldPaths.includes('userEnteredFormat.textFormat.italic')) {
          fieldPaths.push('userEnteredFormat.textFormat.italic');
        }
        fieldPaths.push('userEnteredFormat.textFormat.foregroundColor');
        fieldPaths.push('userEnteredFormat.backgroundColor');
      }
      if (Object.keys(textFormat).length > 0) {
        userEnteredFormat.textFormat = textFormat;
      }
      if (typeof c.numberFormatPattern === 'string' && c.numberFormatPattern) {
        userEnteredFormat.numberFormat = {
          type: 'NUMBER',
          pattern: c.numberFormatPattern,
        };
        fieldPaths.push('userEnteredFormat.numberFormat');
      }

      if (fieldPaths.length === 0) return null;

      return {
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: c.row1Based - 1,
            endRowIndex: c.row1Based,
            startColumnIndex: c.col0Based,
            endColumnIndex: c.col0Based + 1,
          },
          cell: {
            userEnteredFormat,
          },
          fields: fieldPaths.join(','),
        },
      };
    })
    .filter((req): req is NonNullable<typeof req> => req !== null);

  if (requests.length === 0) return;

  const res = await sheetsFetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
  });

  if (!res.ok) {
    throw await parseApiError(res, 'Failed to apply cell formatting in Google Sheet');
  }
}

export interface FormulaCopySpec {
  sourceRow1BasedAfterInsert: number;
  col0Based: number;
}

const TOP_BOUNDARY_FORMULA_REGEX =
  /^=\s*(?:\{|.*\b(?:MAP|ARRAYFORMULA|ARRAY_CONSTRAIN|BYROW|BYCOL|FILTER|SORT|SORTN|QUERY|VSTACK|HSTACK)\s*\()/i;

const MULTI_COL_RANGE_RE =
  /(\$?)([A-Za-z]{1,2})(\$?)(\d+)\s*:\s*(\$?)([A-Za-z]{1,2})(\$?)(\d+)/g;
const OPEN_COL_RANGE_RE =
  /(\$?)([A-Za-z]{1,2})(\$?)(\d+)\s*:\s*(\$?)([A-Za-z]{1,2})(?![A-Za-z0-9_])/g;

interface TopBoundaryFormulaSnapshot {
  row1Based: number;
  col0Based: number;
}

interface SheetRowShiftContext {
  resolvedTitle: string | null;
  sheetColumnCount: number;
  lookupStartCol: number;
  lookupEndColExclusive: number;
  spillingDataCols: Set<number>;
  topBoundaryFormulas: TopBoundaryFormulaSnapshot[];
}

/**
 * Resolves sheet tab title & column count (needed to counter-shift the Favicon & Link Lookup Table
 * in columns `lookupStartCol..lookupEndColExclusive` inside the same atomic batchUpdate as whole-row
 * `insertDimension` / `deleteDimension`), and records any Row 1..insertAtRow-1 spilling/FILTER/MAP
 * formulas (including Row 3 `A3` Top-30 FILTER and Row 35 `=MAP(...)`) whose top row boundary
 * (`insertAtRow1Based`) may get pushed down by Google Sheets when inserting right at that boundary.
 */
async function prepareWholeRowShiftContext(
  spreadsheetId: string,
  sheetId: number,
  sheetTitle: string | undefined,
  insertAtRow1Based: number,
  maxColExclusive: number,
  accessToken: string
): Promise<SheetRowShiftContext> {
  let resolvedTitle: string | null = sheetTitle || null;
  let sheetColumnCount = Math.max(64, maxColExclusive + 6);

  try {
    const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken);
    const tab = meta.sheets.find((s) => s.sheetId === sheetId) || meta.sheets[0];
    if (tab) {
      if (!resolvedTitle) resolvedTitle = tab.title;
      if (typeof tab.columnCount === 'number' && tab.columnCount > 0) {
        sheetColumnCount = tab.columnCount;
      }
    }
  } catch {
    // Fall back to default columnCount if metadata fetch fails
  }

  // Default lookup table span: Company..Flag (maxColExclusive..maxColExclusive+4), never spilling into far-right archive cols
  const defaultLookupEndCol = Math.min(sheetColumnCount, maxColExclusive + 4);

  if (!resolvedTitle) {
    return {
      resolvedTitle: null,
      sheetColumnCount,
      lookupStartCol: maxColExclusive,
      lookupEndColExclusive: defaultLookupEndCol,
      spillingDataCols: new Set(),
      topBoundaryFormulas: [],
    };
  }

  try {
    const formulaRows = await fetchSheetValues(spreadsheetId, resolvedTitle, accessToken, 'FORMULA');
    const spillingDataCols = new Set<number>();
    const topBoundaryFormulas: TopBoundaryFormulaSnapshot[] = [];

    // Dynamically detect the exact start (Company / Hersteller) and end (Flag / Flagge) of the
    // Favicon & Link Lookup Table in Row 2 so newly added benchmark columns directly before Company
    // (e.g., Vals v2.1 / v2.2 in BE:BF) ALWAYS shift in 100% lockstep with model rows even if a
    // caller passes an outdated maxColExclusive hint!
    const row2 = formulaRows[1] || [];
    let lookupStartCol = maxColExclusive;
    const companyScanStart = Math.max(30, maxColExclusive - 6);
    const companyScanEnd = Math.min(row2.length, maxColExclusive + 16);
    for (let c = companyScanStart; c < companyScanEnd; c++) {
      const h2 = String(row2[c] || '').trim().toLowerCase();
      if (h2 === 'company' || h2 === 'hersteller') {
        lookupStartCol = c;
        break;
      }
    }

    let lookupEndColExclusive = Math.min(sheetColumnCount, lookupStartCol + 4);
    const maxLookupScan = Math.min(row2.length, lookupStartCol + 10);
    for (let c = lookupStartCol; c < maxLookupScan; c++) {
      const h2 = String(row2[c] || '').trim().toLowerCase();
      if (h2 === 'flag' || h2 === 'flagge') {
        lookupEndColExclusive = Math.min(sheetColumnCount, c + 1);
        break;
      }
    }

    // Detect the history table header row (typically Row 35: "Full AI Timeline" / "Model Name")
    // so mid-table inserts (e.g. Row 120 for a 2025 model) still scan Row 1..35 for spilling MAP/FILTER
    // formulas and never wastefully scan data rows 36..119.
    let historyHeaderRow0 = 34;
    const headerDetectCap0 = Math.min(formulaRows.length - 1, 45);
    for (let r0 = 20; r0 <= headerDetectCap0; r0++) {
      const fRow = formulaRows[r0] || [];
      const rowJoined = fRow.slice(0, 10).join(' ').toLowerCase();
      if (rowJoined.includes('full ai timeline') || rowJoined.includes('creator | release')) {
        historyHeaderRow0 = r0;
        break;
      }
    }
    const maxScanRow0 = Math.min(
      formulaRows.length - 1,
      Math.max(0, Math.min(insertAtRow1Based - 2, historyHeaderRow0))
    );
    const headerFloor0 = Math.max(0, maxScanRow0 - 4);

    for (let r0 = 0; r0 <= maxScanRow0; r0++) {
      const fRow = formulaRows[r0] || [];
      for (let c = 0; c < Math.min(lookupStartCol, fRow.length); c++) {
        const fCell = (fRow[c] || '').trim();
        if (!TOP_BOUNDARY_FORMULA_REGEX.test(fCell)) continue;
        // Columns with Row 32..35 spilling MAP/ARRAYFORMULA should never receive PASTE_FORMULA
        if (r0 >= headerFloor0) {
          spillingDataCols.add(c);
        }
        topBoundaryFormulas.push({ row1Based: r0 + 1, col0Based: c });
      }
    }

    return {
      resolvedTitle,
      sheetColumnCount,
      lookupStartCol,
      lookupEndColExclusive,
      spillingDataCols,
      topBoundaryFormulas,
    };
  } catch {
    return {
      resolvedTitle,
      sheetColumnCount,
      lookupStartCol: maxColExclusive,
      lookupEndColExclusive: defaultLookupEndCol,
      spillingDataCols: new Set(),
      topBoundaryFormulas: [],
    };
  }
}

/**
 * When `insertDimension` inserts `insertedCount` rows right at `insertAtRow1Based` (e.g. Row 36),
 * Google Sheets shifts the top boundary of any formula referencing `COL36:COL290` (in Row 3 `A3`
 * or Row 35 `=MAP(...)`) down uniformly to `COL{36+N}:COL{290+N}`. This restores every table-column
 * top boundary (`col < maxColExclusive`) back to `insertAtRow1Based` (`36`) via locale-independent
 * `batchUpdateCellsGrid`, while never touching the Lookup Table (`BF:BH`).
 */
function restoreShiftedTopBoundaryInFormula(
  formula: string,
  insertAtRow1Based: number,
  insertedCount: number,
  maxColExclusive: number,
  lookupEndColExclusive: number = maxColExclusive + 4
): string {
  if (!formula || insertedCount <= 0) return formula;
  const shiftedTop = insertAtRow1Based + insertedCount;
  const isInLookupTable = (idx: number) => idx >= maxColExclusive && idx < lookupEndColExclusive;

  let updated = formula.replace(
    MULTI_COL_RANGE_RE,
    (
      fullMatch,
      d1: string,
      colA: string,
      d2: string,
      r1Str: string,
      d3: string,
      colB: string,
      d4: string,
      r2Str: string
    ) => {
      const idxA = a1ColToIndex(colA);
      const idxB = a1ColToIndex(colB);
      if (idxA < 0 || idxB < 0 || isInLookupTable(idxA) || isInLookupTable(idxB)) {
        return fullMatch;
      }
      const r1 = parseInt(r1Str, 10);
      const r2 = parseInt(r2Str, 10);
      if (r1 !== shiftedTop || !Number.isFinite(r2) || r2 <= r1) return fullMatch;
      return `${d1}${colA}${d2}${insertAtRow1Based}:${d3}${colB}${d4}${r2}`;
    }
  );

  updated = updated.replace(
    OPEN_COL_RANGE_RE,
    (fullMatch, d1: string, colA: string, d2: string, r1Str: string, d3: string, colB: string) => {
      const idxA = a1ColToIndex(colA);
      const idxB = a1ColToIndex(colB);
      if (idxA < 0 || idxB < 0 || isInLookupTable(idxA) || isInLookupTable(idxB)) {
        return fullMatch;
      }
      const r1 = parseInt(r1Str, 10);
      if (r1 !== shiftedTop) return fullMatch;
      return `${d1}${colA}${d2}${insertAtRow1Based}:${d3}${colB}`;
    }
  );

  return updated;
}

async function restoreTopBoundaryFormulasAfterInsert(
  spreadsheetId: string,
  sheetId: number,
  ctx: SheetRowShiftContext,
  insertAtRow1Based: number,
  insertedCount: number,
  maxColExclusive: number,
  accessToken: string,
  transformHeaderFormula?: (formula: string) => string
): Promise<void> {
  if (!ctx.resolvedTitle || ctx.topBoundaryFormulas.length === 0) return;

  try {
    const postFormulas = await fetchSheetValues(
      spreadsheetId,
      ctx.resolvedTitle,
      accessToken,
      'FORMULA'
    );
    const blocks: GridRangeCellBlock[] = [];

    for (const snap of ctx.topBoundaryFormulas) {
      const liveFormula = (postFormulas[snap.row1Based - 1]?.[snap.col0Based] || '').trim();
      if (!liveFormula.startsWith('=')) continue;

      let upgraded = restoreShiftedTopBoundaryInFormula(
        liveFormula,
        insertAtRow1Based,
        insertedCount,
        maxColExclusive,
        ctx.lookupEndColExclusive
      );
      if (transformHeaderFormula) {
        upgraded = transformHeaderFormula(upgraded);
      }

      if (upgraded !== liveFormula) {
        blocks.push({
          startRow0Based: snap.row1Based - 1,
          startCol0Based: snap.col0Based,
          rows: [[upgraded]],
        });
      }
    }

    if (blocks.length > 0) {
      await batchUpdateCellsGrid(spreadsheetId, sheetId, blocks, accessToken);
    }
  } catch {
    // Non-fatal: row insert and cell writes already succeeded
  }
}

/**
 * Inserts a new row at `insertAtRow1Based` via whole-row `insertDimension` (so Google Sheets keeps ALL
 * array formulas, Row 3 `A3` Top-30 FILTER, Row 35 `=MAP(...)`, and bottom summary footers in 100% lockstep
 * with ZERO array-formula errors!) and atomically counter-shifts columns `maxTableColumnExclusive..end`
 * (the Favicon & Link Lookup Table in `BF:BH`) right back up so `BF:BH` never moves by a single cell.
 */
export async function insertRowAndWriteSparseCells(
  spreadsheetId: string,
  sheetId: number,
  insertAtRow1Based: number,
  cellUpdates: CellUpdateSpec[],
  boldCells: CellBoldSpec[],
  accessToken: string,
  formulaCopySpecs: FormulaCopySpec[] = [],
  maxTableColumnExclusive = 59,
  sheetTitle?: string
): Promise<{ totalUpdatedCells: number }> {
  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;

  const safeEndCol = Math.max(30, maxTableColumnExclusive);
  const ctx = await prepareWholeRowShiftContext(
    spreadsheetId,
    sheetId,
    sheetTitle,
    insertAtRow1Based,
    safeEndCol,
    accessToken
  );
  const lookupStartCol = ctx.lookupStartCol;

  const safeFormulaCopySpecs = formulaCopySpecs.filter(
    (spec) => !ctx.spillingDataCols.has(spec.col0Based)
  );

  const requests: Array<Record<string, unknown>> = [
    // 1. Insert 1 full row at insertAtRow1Based (keeps all model & benchmark columns, MAPs, A3 FILTER & footers in lockstep)
    {
      insertDimension: {
        range: {
          sheetId,
          dimension: 'ROWS',
          startIndex: insertAtRow1Based - 1,
          endIndex: insertAtRow1Based,
        },
        inheritFromBefore: false,
      },
    },
  ];

  // 2. Immediately delete the inserted blank cell ONLY in the Lookup Table (Company..Flag),
  // leaving all benchmark columns before Company (including Vals v2.1/v2.2) and far-right archive columns shifting in lockstep!
  if (ctx.lookupEndColExclusive > lookupStartCol) {
    requests.push({
      deleteRange: {
        range: {
          sheetId,
          startRowIndex: insertAtRow1Based - 1,
          endRowIndex: insertAtRow1Based,
          startColumnIndex: lookupStartCol,
          endColumnIndex: ctx.lookupEndColExclusive,
        },
        shiftDimension: 'ROWS',
      },
    });
  }

  for (const spec of safeFormulaCopySpecs) {
    requests.push({
      copyPaste: {
        source: {
          sheetId,
          startRowIndex: spec.sourceRow1BasedAfterInsert - 1,
          endRowIndex: spec.sourceRow1BasedAfterInsert,
          startColumnIndex: spec.col0Based,
          endColumnIndex: spec.col0Based + 1,
        },
        destination: {
          sheetId,
          startRowIndex: insertAtRow1Based - 1,
          endRowIndex: insertAtRow1Based,
          startColumnIndex: spec.col0Based,
          endColumnIndex: spec.col0Based + 1,
        },
        pasteType: 'PASTE_FORMULA',
        pasteOrientation: 'NORMAL',
      },
    });
  }

  const insertRes = await sheetsFetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
  });

  if (!insertRes.ok) {
    throw await parseApiError(insertRes, `Failed to insert new row at row ${insertAtRow1Based}`);
  }

  await restoreTopBoundaryFormulasAfterInsert(
    spreadsheetId,
    sheetId,
    ctx,
    insertAtRow1Based,
    1,
    lookupStartCol,
    accessToken
  );

  let writeResult: { totalUpdatedCells: number };
  try {
    writeResult = await batchUpdateSheetCells(spreadsheetId, cellUpdates, accessToken);
  } catch (writeErr) {
    // Roll back the freshly inserted blank row if writing values fails after retries
    try {
      await deleteWholeRowPreservingLookupTable({
        spreadsheetId,
        sheetId,
        sheetTitle: ctx.resolvedTitle || sheetTitle || 'Sheet1',
        deleteRow1Based: insertAtRow1Based,
        maxTableColumnExclusive: lookupStartCol,
        accessToken,
      });
    } catch {
      // Best-effort cleanup; surface the original write error
    }
    throw writeErr;
  }
  if (boldCells.length > 0) {
    await applyCellsBoldFormatting(spreadsheetId, sheetId, boldCells, accessToken);
  }
  return writeResult;
}

export interface RgbColorSpec {
  red: number;
  green: number;
  blue: number;
}

export interface InsertedRowsVisualStyle {
  maxColumnExclusive: number;
  backgroundColor?: RgbColorSpec;
  textForegroundColor?: RgbColorSpec;
  italic?: boolean;
  bold?: boolean;
  bottomSeparatorBorderColor?: RgbColorSpec;
  clearBottomBorderOnRow1Based?: number;
  numberFormatCols?: Array<{ col0Based: number; pattern: string }>;
}

/**
 * Atomically inserts `rowCount` new rows at `insertAtRow1Based` (and optionally deletes `deleteRange1Based`
 * if explicitly requested) using whole-row `insertDimension` / `deleteDimension` paired with an exact
 * opposite-direction `deleteRange` / `insertRange` counter-shift strictly on the right-side Favicon & Link
 * Lookup Table (`maxTableColumnExclusive..sheetColumnCount`, i.e., `BF:BH`).
 *
 * This guarantees:
 * 1. ZERO `You cannot insert or delete cells over an array formula` errors.
 * 2. ZERO `FILTER has mismatched range sizes` (`A3`) or `MAP` `#VALUE!` mismatches.
 * 3. ZERO misaligned bottom summary rows (`Sources & Notes`, `min`, `mean`, `median`, `max`, `count`).
 * 4. Lookup Table `BF:BH` and all `$BF$35:$BH$...` formula references remain 100% untouched.
 */
export async function replaceAndInsertMultipleRows(
  spreadsheetId: string,
  sheetId: number,
  options: {
    sheetTitle?: string;
    deleteRange1Based?: { startRow1Based: number; endRow1BasedInclusive: number } | null;
    insertAtRow1Based: number;
    rowCount: number;
    copyFormulaColsFromRowBelow?: number[]; // 0-based column indices to PASTE_FORMULA from template row
    copyFormulaSourceRow1BasedAfterInsert?: number; // optional explicit 1-based post-insert template row (defaults to row immediately below inserted block)
    cellUpdates: CellUpdateSpec[];
    rowStyle?: InsertedRowsVisualStyle;
    maxTableColumnExclusive?: number;
    transformHeaderFormula?: (formula: string) => string;
  },
  accessToken: string
): Promise<{ totalUpdatedCells: number; insertedStartRow: number; insertedEndRow: number }> {
  const {
    sheetTitle,
    deleteRange1Based,
    insertAtRow1Based,
    rowCount,
    copyFormulaColsFromRowBelow = [],
    copyFormulaSourceRow1BasedAfterInsert,
    cellUpdates,
    rowStyle,
    maxTableColumnExclusive = 59,
    transformHeaderFormula,
  } = options;

  if (rowCount <= 0) {
    return {
      totalUpdatedCells: 0,
      insertedStartRow: insertAtRow1Based,
      insertedEndRow: insertAtRow1Based - 1,
    };
  }

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;

  const safeEndCol = Math.max(30, maxTableColumnExclusive);
  const hasDeleteRange = Boolean(
    deleteRange1Based &&
      deleteRange1Based.endRow1BasedInclusive >= deleteRange1Based.startRow1Based
  );
  const earliestRow1Based =
    hasDeleteRange && deleteRange1Based
      ? Math.min(deleteRange1Based.startRow1Based, insertAtRow1Based)
      : insertAtRow1Based;

  const ctx = await prepareWholeRowShiftContext(
    spreadsheetId,
    sheetId,
    sheetTitle,
    earliestRow1Based,
    safeEndCol,
    accessToken
  );
  const lookupStartCol = ctx.lookupStartCol;

  const requests: Array<Record<string, unknown>> = [];

  // Optional delete block: FIRST insert buffer rows ONLY in Lookup Table (Company..Flag), THEN deleteDimension whole rows
  if (hasDeleteRange && deleteRange1Based) {
    const delStart0 = deleteRange1Based.startRow1Based - 1;
    const delEnd0 = deleteRange1Based.endRow1BasedInclusive;
    if (ctx.lookupEndColExclusive > lookupStartCol) {
      requests.push({
        insertRange: {
          range: {
            sheetId,
            startRowIndex: delStart0,
            endRowIndex: delEnd0,
            startColumnIndex: lookupStartCol,
            endColumnIndex: ctx.lookupEndColExclusive,
          },
          shiftDimension: 'ROWS',
        },
      });
    }
    requests.push({
      deleteDimension: {
        range: {
          sheetId,
          dimension: 'ROWS',
          startIndex: delStart0,
          endIndex: delEnd0,
        },
      },
    });
  }

  // Insert block: FIRST insertDimension whole rows, THEN deleteRange the blank rows ONLY in Lookup Table (Company..Flag)
  const insStart0 = insertAtRow1Based - 1;
  const insEnd0 = insStart0 + rowCount;
  requests.push({
    insertDimension: {
      range: {
        sheetId,
        dimension: 'ROWS',
        startIndex: insStart0,
        endIndex: insEnd0,
      },
      inheritFromBefore: false,
    },
  });
  if (ctx.lookupEndColExclusive > lookupStartCol) {
    requests.push({
      deleteRange: {
        range: {
          sheetId,
          startRowIndex: insStart0,
          endRowIndex: insEnd0,
          startColumnIndex: lookupStartCol,
          endColumnIndex: ctx.lookupEndColExclusive,
        },
        shiftDimension: 'ROWS',
      },
    });
  }

  // Source template row (0-based index after insert; defaults to row directly below newly inserted block)
  const sourceRow0BasedAfterInsert =
    typeof copyFormulaSourceRow1BasedAfterInsert === 'number' &&
    copyFormulaSourceRow1BasedAfterInsert >= 1
      ? copyFormulaSourceRow1BasedAfterInsert - 1
      : insEnd0;
  for (const col0Based of copyFormulaColsFromRowBelow) {
    if (ctx.spillingDataCols.has(col0Based)) continue;
    requests.push({
      copyPaste: {
        source: {
          sheetId,
          startRowIndex: sourceRow0BasedAfterInsert,
          endRowIndex: sourceRow0BasedAfterInsert + 1,
          startColumnIndex: col0Based,
          endColumnIndex: col0Based + 1,
        },
        destination: {
          sheetId,
          startRowIndex: insStart0,
          endRowIndex: insEnd0,
          startColumnIndex: col0Based,
          endColumnIndex: col0Based + 1,
        },
        pasteType: 'PASTE_FORMULA',
        pasteOrientation: 'NORMAL',
      },
    });
  }

  if (rowStyle && rowStyle.maxColumnExclusive > 0) {
    const startRow0 = insStart0;
    const endRow0 = insEnd0;
    const userEnteredFormat: Record<string, unknown> = {};
    const textFormat: Record<string, unknown> = {};
    const fieldPaths: string[] = [];

    if (rowStyle.backgroundColor) {
      userEnteredFormat.backgroundColor = rowStyle.backgroundColor;
      fieldPaths.push('userEnteredFormat.backgroundColor');
    }
    if (rowStyle.textForegroundColor) {
      textFormat.foregroundColor = rowStyle.textForegroundColor;
      fieldPaths.push('userEnteredFormat.textFormat.foregroundColor');
    }
    if (typeof rowStyle.italic === 'boolean') {
      textFormat.italic = rowStyle.italic;
      fieldPaths.push('userEnteredFormat.textFormat.italic');
    }
    if (typeof rowStyle.bold === 'boolean') {
      textFormat.bold = rowStyle.bold;
      fieldPaths.push('userEnteredFormat.textFormat.bold');
    }
    if (Object.keys(textFormat).length > 0) {
      userEnteredFormat.textFormat = textFormat;
    }

    if (fieldPaths.length > 0) {
      requests.push({
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: startRow0,
            endRowIndex: endRow0,
            startColumnIndex: 0,
            endColumnIndex: rowStyle.maxColumnExclusive,
          },
          cell: { userEnteredFormat },
          fields: fieldPaths.join(','),
        },
      });
    }

    if (rowStyle.numberFormatCols && rowStyle.numberFormatCols.length > 0) {
      for (const fmt of rowStyle.numberFormatCols) {
        if (typeof fmt.col0Based !== 'number' || fmt.col0Based < 0 || !fmt.pattern) continue;
        requests.push({
          repeatCell: {
            range: {
              sheetId,
              startRowIndex: startRow0,
              endRowIndex: endRow0,
              startColumnIndex: fmt.col0Based,
              endColumnIndex: fmt.col0Based + 1,
            },
            cell: {
              userEnteredFormat: {
                numberFormat: {
                  type: 'NUMBER',
                  pattern: fmt.pattern,
                },
              },
            },
            fields: 'userEnteredFormat.numberFormat',
          },
        });
      }
    }

    if (
      typeof rowStyle.clearBottomBorderOnRow1Based === 'number' &&
      rowStyle.clearBottomBorderOnRow1Based >= 1
    ) {
      requests.push({
        updateBorders: {
          range: {
            sheetId,
            startRowIndex: rowStyle.clearBottomBorderOnRow1Based - 1,
            endRowIndex: rowStyle.clearBottomBorderOnRow1Based,
            startColumnIndex: 0,
            endColumnIndex: rowStyle.maxColumnExclusive,
          },
          bottom: {
            style: 'NONE',
          },
        },
      });
    }

    if (rowStyle.bottomSeparatorBorderColor) {
      requests.push({
        updateBorders: {
          range: {
            sheetId,
            startRowIndex: endRow0 - 1,
            endRowIndex: endRow0,
            startColumnIndex: 0,
            endColumnIndex: rowStyle.maxColumnExclusive,
          },
          bottom: {
            style: 'SOLID_MEDIUM',
            color: rowStyle.bottomSeparatorBorderColor,
          },
        },
      });
    }
  }

  const structRes = await sheetsFetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
  });

  if (!structRes.ok) {
    throw await parseApiError(
      structRes,
      `Failed to insert ${rowCount} future rumor rows at row ${insertAtRow1Based}`
    );
  }

  await restoreTopBoundaryFormulasAfterInsert(
    spreadsheetId,
    sheetId,
    ctx,
    insertAtRow1Based,
    rowCount,
    lookupStartCol,
    accessToken,
    transformHeaderFormula
  );

  let writeResult: { totalUpdatedCells: number };
  try {
    writeResult = await batchUpdateSheetCells(spreadsheetId, cellUpdates, accessToken);
  } catch (writeErr) {
    // If writing values into a newly inserted single row still fails after retries,
    // roll back the blank row so no orphan empty row is left behind.
    if (!hasDeleteRange && rowCount === 1) {
      try {
        await deleteWholeRowPreservingLookupTable({
          spreadsheetId,
          sheetId,
          sheetTitle: ctx.resolvedTitle || sheetTitle || 'Sheet1',
          deleteRow1Based: insertAtRow1Based,
          maxTableColumnExclusive: lookupStartCol,
          accessToken,
        });
      } catch {
        // Best-effort cleanup; surface the original write error
      }
    }
    throw writeErr;
  }
  return {
    totalUpdatedCells: writeResult.totalUpdatedCells,
    insertedStartRow: insertAtRow1Based,
    insertedEndRow: insertAtRow1Based + rowCount - 1,
  };
}

/**
 * Deletes a single whole row (e.g. a graduated 🔮 Future row that has just launched as a real released model)
 * while counter-shifting the right-hand Lookup Table (BF:BH) so it stays pinned to its exact rows
 * and optionally restoring the violet separator border onto the new last future row directly above.
 */
export async function deleteWholeRowPreservingLookupTable(options: {
  spreadsheetId: string;
  sheetId: number;
  sheetTitle: string;
  deleteRow1Based: number;
  maxTableColumnExclusive?: number;
  accessToken: string;
  restorePurpleBorderOnRow1Based?: number;
}): Promise<void> {
  const {
    spreadsheetId,
    sheetId,
    sheetTitle,
    deleteRow1Based,
    maxTableColumnExclusive = 59,
    accessToken,
    restorePurpleBorderOnRow1Based,
  } = options;

  if (!Number.isFinite(deleteRow1Based) || deleteRow1Based < 36) {
    throw new Error(`Refusing to delete protected row ${deleteRow1Based}.`);
  }

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;
  const safeEndCol = Math.max(30, maxTableColumnExclusive);

  const ctx = await prepareWholeRowShiftContext(
    spreadsheetId,
    sheetId,
    sheetTitle,
    deleteRow1Based,
    safeEndCol,
    accessToken
  );
  const lookupStartCol = ctx.lookupStartCol;

  const delStart0 = deleteRow1Based - 1;
  const delEnd0 = deleteRow1Based;
  const requests: Array<Record<string, unknown>> = [];

  // Counter-shift ONLY the Lookup Table (Company..Flag) down by 1 first so deleteDimension snaps it back while all model & benchmark cols shift in lockstep
  if (ctx.lookupEndColExclusive > lookupStartCol) {
    requests.push({
      insertRange: {
        range: {
          sheetId,
          startRowIndex: delStart0,
          endRowIndex: delEnd0,
          startColumnIndex: lookupStartCol,
          endColumnIndex: ctx.lookupEndColExclusive,
        },
        shiftDimension: 'ROWS',
      },
    });
  }

  requests.push({
    deleteDimension: {
      range: {
        sheetId,
        dimension: 'ROWS',
        startIndex: delStart0,
        endIndex: delEnd0,
      },
    },
  });

  if (
    typeof restorePurpleBorderOnRow1Based === 'number' &&
    restorePurpleBorderOnRow1Based >= 36
  ) {
    const borderRowAfterDelete1Based =
      restorePurpleBorderOnRow1Based > deleteRow1Based
        ? restorePurpleBorderOnRow1Based - 1
        : restorePurpleBorderOnRow1Based;
    requests.push({
      updateBorders: {
        range: {
          sheetId,
          startRowIndex: borderRowAfterDelete1Based - 1,
          endRowIndex: borderRowAfterDelete1Based,
          startColumnIndex: 0,
          endColumnIndex: lookupStartCol,
        },
        bottom: {
          style: 'SOLID_MEDIUM',
          color: { red: 0.486, green: 0.227, blue: 0.929 },
        },
      },
    });
  }

  const res = await sheetsFetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
  });

  if (!res.ok) {
    throw await parseApiError(res, `Failed to delete graduated future row ${deleteRow1Based}`);
  }
}

/**
 * Rewrites unanchored self-row references (e.g. `AI70` or `$AI70` -> `AI63` / `$AI63`) inside a
 * canonical Sheets formula while leaving `$`-anchored row refs (e.g. `$BF$35`, `A$36`) and
 * double-quoted string literals completely untouched.
 */
export function rewriteFormulaSelfRowRefs(
  formula: string,
  oldRow1Based: number,
  newRow1Based: number
): string {
  if (!formula || !formula.startsWith('=') || oldRow1Based === newRow1Based) {
    return formula;
  }
  const tokenRegex = new RegExp(`(?<![A-Za-z0-9_])(\\$?[A-Z]{1,3})(${oldRow1Based})(?!\\d)`, 'g');
  // Split preserving double-quoted string literals (including escaped "" pairs)
  const parts = formula.split(/("(?:[^"]|"")*")/g);
  return parts
    .map((part, idx) => {
      if (idx % 2 === 1) return part; // Inside string literal
      return part.replace(tokenRegex, `$1${newRow1Based}`);
    })
    .join('');
}

function normalizeSortDateCellValue(raw: string | undefined | null): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const slash = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
  if (slash) {
    return `${slash[1]}-${slash[2].padStart(2, '0')}-${slash[3].padStart(2, '0')}`;
  }
  const dmy = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
  }
  return null;
}

/**
 * Re-sorts an existing contiguous block of rows (e.g. Future rows 36..71) strictly descending by
 * release date (undated/TBA first, farthest future -> nearest future; ties preserve relative order)
 * IN-PLACE across columns `0 .. maxTableColumnExclusive - 1`.
 *
 * Zero `insertDimension` / `deleteDimension` calls are made, so:
 * - The right-hand Favicon & Link Lookup Table (`BF:BH`) is 100% untouched.
 * - Row 35 spilling `=MAP(...)` / `=ARRAYFORMULA(...)` columns are skipped (`{}` -> zero `#REF!`).
 * - Single-row formulas have unanchored self-row references cleanly rewritten to their new row number.
 * - Row borders (including the purple separator border on the last Future row) stay anchored cleanly.
 */
export async function reorderSheetBlockRowsInPlace(options: {
  spreadsheetId: string;
  sheetId: number;
  sheetTitle: string;
  startRow1Based: number;
  endRow1BasedInclusive: number;
  colReleaseDate0Based: number;
  maxTableColumnExclusive: number;
  accessToken: string;
  dateOverridesByRow1Based?: Map<number, string>;
}): Promise<{ reorderedRowCount: number }> {
  const {
    spreadsheetId,
    sheetId,
    sheetTitle,
    startRow1Based,
    endRow1BasedInclusive,
    colReleaseDate0Based,
    maxTableColumnExclusive,
    accessToken,
    dateOverridesByRow1Based,
  } = options;

  if (
    !Number.isFinite(startRow1Based) ||
    !Number.isFinite(endRow1BasedInclusive) ||
    startRow1Based < 36 ||
    endRow1BasedInclusive <= startRow1Based
  ) {
    return { reorderedRowCount: 0 };
  }

  const safeEndCol = Math.max(30, maxTableColumnExclusive);
  const lastColA1 = columnIndexToA1(safeEndCol - 1);
  const quotedTab = quoteSheetTitle(sheetTitle);
  const headerStart = Math.max(1, startRow1Based - 4);
  const headerEnd = Math.max(headerStart, startRow1Based - 1);

  const headerRange = `${quotedTab}!A${headerStart}:${lastColA1}${headerEnd}`;
  const blockRange = `${quotedTab}!A${startRow1Based}:${lastColA1}${endRow1BasedInclusive}`;

  const getUrl =
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}` +
    `?ranges=${encodeURIComponent(headerRange)}` +
    `&ranges=${encodeURIComponent(blockRange)}` +
    `&fields=${encodeURIComponent('sheets.data.rowData.values(userEnteredValue,formattedValue)')}`;

  const getRes = await sheetsFetch(getUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!getRes.ok) {
    throw await parseApiError(getRes, `Failed to inspect future rows ${startRow1Based}..${endRow1BasedInclusive} for sorting`);
  }

  type GridCellData = {
    userEnteredValue?: {
      numberValue?: number;
      stringValue?: string;
      boolValue?: boolean;
      formulaValue?: string;
    };
    formattedValue?: string;
  };
  type GridDataSection = { rowData?: Array<{ values?: GridCellData[] }> };
  const payload = (await getRes.json()) as {
    sheets?: Array<{ data?: GridDataSection[] }>;
  };

  const dataSections = payload.sheets?.[0]?.data || [];
  const headerRowData = dataSections[0]?.rowData || [];
  const blockRowData = dataSections[1]?.rowData || [];

  // Detect spilling =MAP / =ARRAYFORMULA / =BYROW columns from rows 32..35
  const spillingFormulaCols = new Set<number>();
  for (const rObj of headerRowData) {
    const vals = rObj.values || [];
    for (let c = 0; c < Math.min(safeEndCol, vals.length); c++) {
      const f = String(vals[c]?.userEnteredValue?.formulaValue || '').trim();
      if (/^=.*\b(MAP|ARRAYFORMULA|BYROW)\s*\(/i.test(f)) {
        spillingFormulaCols.add(c);
      }
    }
  }

  const rowCount = endRow1BasedInclusive - startRow1Based + 1;
  const entries = Array.from({ length: rowCount }, (_, idx) => {
    const origRow1Based = startRow1Based + idx;
    const cells = blockRowData[idx]?.values || [];
    const overrideIso = dateOverridesByRow1Based?.get(origRow1Based);
    const dateCell = colReleaseDate0Based >= 0 ? cells[colReleaseDate0Based] : undefined;
    const formattedDate =
      overrideIso ||
      dateCell?.formattedValue ||
      dateCell?.userEnteredValue?.stringValue ||
      '';
    const isoDate = normalizeSortDateCellValue(formattedDate);
    return {
      origRow1Based,
      isoDate,
      cells,
    };
  });

  // Sort descending: undated TBA first, then farthest future -> nearest future; stable on ties
  const sorted = [...entries].sort((a, b) => {
    if (!a.isoDate && !b.isoDate) return a.origRow1Based - b.origRow1Based;
    if (!a.isoDate) return -1;
    if (!b.isoDate) return 1;
    const cmp = b.isoDate.localeCompare(a.isoDate);
    return cmp !== 0 ? cmp : a.origRow1Based - b.origRow1Based;
  });

  const requests: Array<Record<string, unknown>> = [];
  let reorderedRowCount = 0;

  for (let targetIdx = 0; targetIdx < sorted.length; targetIdx++) {
    const entry = sorted[targetIdx];
    const newRow1Based = startRow1Based + targetIdx;
    if (entry.origRow1Based === newRow1Based) continue;

    reorderedRowCount += 1;
    const targetValues = Array.from({ length: safeEndCol }, (_, c) => {
      if (spillingFormulaCols.has(c)) {
        return {};
      }
      const rawUev = entry.cells[c]?.userEnteredValue;
      if (!rawUev) return {};
      if (typeof rawUev.formulaValue === 'string') {
        return {
          userEnteredValue: {
            formulaValue: rewriteFormulaSelfRowRefs(
              rawUev.formulaValue,
              entry.origRow1Based,
              newRow1Based
            ),
          },
        };
      }
      return { userEnteredValue: rawUev };
    });

    requests.push({
      updateCells: {
        range: {
          sheetId,
          startRowIndex: newRow1Based - 1,
          endRowIndex: newRow1Based,
          startColumnIndex: 0,
          endColumnIndex: safeEndCol,
        },
        rows: [{ values: targetValues }],
        fields: 'userEnteredValue',
      },
    });
  }

  if (requests.length === 0) {
    return { reorderedRowCount: 0 };
  }

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;
  const postRes = await sheetsFetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
  });

  if (!postRes.ok) {
    throw await parseApiError(
      postRes,
      `Failed to chronologically reorder future rows ${startRow1Based}..${endRow1BasedInclusive}`
    );
  }

  return { reorderedRowCount };
}

export interface LookupTableEntry {
  company: string;
  domain: string;
  flag: string;
}

/**
 * Merges new lab entries into the Main Sheet's Favicon & Link Lookup Table (Columns AJ:AL),
 * sorts all entries alphabetically by company name, and writes them back cleanly starting at
 * the existing first data row (e.g. row 281 after row insertions above) without touching rows above.
 */
export async function upsertLookupTableEntriesSorted(
  spreadsheetId: string,
  sheetTitle: string,
  colCompany0Based: number,
  colDomain0Based: number,
  colFlag0Based: number,
  newEntries: LookupTableEntry[],
  accessToken: string
): Promise<{
  totalEntries: number;
  addedCount: number;
  updatedCount: number;
  startRow1Based: number;
  endRow1Based: number;
}> {
  const cleanedNew = newEntries
    .map((e) => {
      const rawFlag = e.flag.trim();
      return {
        company: e.company.trim(),
        domain: e.domain
          .trim()
          .replace(/^https?:\/\//i, '')
          .replace(/^www\./i, '')
          .split('/')[0]
          .trim(),
        flag: rawFlag === '🌐' ? '' : rawFlag,
      };
    })
    .filter((e) => Boolean(e.company));

  if (cleanedNew.length === 0) {
    return { totalEntries: 0, addedCount: 0, updatedCount: 0, startRow1Based: 3, endRow1Based: 3 };
  }

  const minCol = Math.min(colCompany0Based, colDomain0Based, colFlag0Based);
  const maxCol = Math.max(colCompany0Based, colDomain0Based, colFlag0Based);
  const startColA1 = columnIndexToA1(minCol);
  const endColA1 = columnIndexToA1(maxCol);
  const readRange = `${quoteSheetTitle(sheetTitle)}!${startColA1}1:${endColA1}`;

  const readUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(readRange)}?majorDimension=ROWS&valueRenderOption=FORMATTED_VALUE`;

  const readRes = await sheetsFetch(readUrl, {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!readRes.ok) {
    throw await parseApiError(readRes, `Failed to read Lookup Table (${startColA1}:${endColA1})`);
  }

  const readData = await readRes.json();
  const rows: string[][] = Array.isArray(readData.values)
    ? readData.values.map((r: unknown) =>
        Array.isArray(r) ? r.map((c) => (c === null || c === undefined ? '' : String(c))) : []
      )
    : [];

  const offCompany = colCompany0Based - minCol;
  const offDomain = colDomain0Based - minCol;
  const offFlag = colFlag0Based - minCol;

  let headerRowIdx = 1; // default row 2 (0-based 1)
  for (let r = 0; r < Math.min(10, rows.length); r++) {
    const cVal = (rows[r]?.[offCompany] || '').trim().toLowerCase();
    if (cVal === 'company') {
      headerRowIdx = r;
      break;
    }
  }

  let firstDataRowIdx = -1;
  let lastDataRowIdx = -1;
  const mergedMap = new Map<string, LookupTableEntry>();

  for (let r = headerRowIdx + 1; r < rows.length; r++) {
    const company = (rows[r]?.[offCompany] || '').trim();
    const domain = (rows[r]?.[offDomain] || '').trim();
    const flag = (rows[r]?.[offFlag] || '').trim();
    if (!company && !domain && !flag) continue;
    if (company.toLowerCase() === 'company' && domain.toLowerCase() === 'domain') continue;
    if (firstDataRowIdx === -1) firstDataRowIdx = r;
    lastDataRowIdx = r;
    if (company) {
      mergedMap.set(company.toLowerCase(), { company, domain, flag });
    }
  }

  if (firstDataRowIdx === -1) {
    firstDataRowIdx = headerRowIdx + 1;
    lastDataRowIdx = firstDataRowIdx;
  }

  let addedCount = 0;
  let updatedCount = 0;
  for (const entry of cleanedNew) {
    const key = entry.company.toLowerCase();
    const existing = mergedMap.get(key);
    if (!existing) {
      mergedMap.set(key, entry);
      addedCount += 1;
    } else {
      const nextDomain = entry.domain || existing.domain;
      const nextFlag = entry.flag && entry.flag !== '🌐' ? entry.flag : existing.flag || entry.flag;
      if (nextDomain !== existing.domain || nextFlag !== existing.flag) {
        mergedMap.set(key, {
          company: existing.company,
          domain: nextDomain,
          flag: nextFlag,
        });
        updatedCount += 1;
      }
    }
  }

  const sorted = Array.from(mergedMap.values()).sort((a, b) =>
    a.company.localeCompare(b.company, 'en', { sensitivity: 'base' })
  );

  const startRow1Based = firstDataRowIdx + 1;
  const existingSpanCount = Math.max(0, lastDataRowIdx - firstDataRowIdx + 1);
  const totalWriteRows = Math.max(sorted.length, existingSpanCount);
  const endRow1Based = startRow1Based + totalWriteRows - 1;

  const width = maxCol - minCol + 1;
  const outputMatrix: string[][] = [];
  for (let i = 0; i < totalWriteRows; i++) {
    const rowArr = new Array<string>(width).fill('');
    const entry = sorted[i];
    if (entry) {
      rowArr[offCompany] = entry.company;
      rowArr[offDomain] = entry.domain;
      rowArr[offFlag] = entry.flag;
    }
    outputMatrix.push(rowArr);
  }

  const writeRange = `${quoteSheetTitle(sheetTitle)}!${startColA1}${startRow1Based}:${endColA1}${endRow1Based}`;
  const putUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}/values/${encodeURIComponent(writeRange)}?valueInputOption=USER_ENTERED`;

  const putRes = await sheetsFetch(putUrl, {
    method: 'PUT',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      range: writeRange,
      majorDimension: 'ROWS',
      values: outputMatrix,
    }),
  });

  if (!putRes.ok) {
    throw await parseApiError(putRes, `Failed to write sorted Lookup Table (${writeRange})`);
  }

  return {
    totalEntries: sorted.length,
    addedCount,
    updatedCount,
    startRow1Based,
    endRow1Based,
  };
}

export type EcosystemInsertGroup = 'contender' | 'small' | 'tweakers';
export type EcosystemSizeTier =
  | 'micro'
  | 'mini'
  | 'tiny'
  | 'small'
  | 'medium'
  | 'large'
  | 'massive'
  | 'colossal'
  | 'planetary';

export interface EcosystemLabColumnDraft {
  companyName: string;
  country: string;
  group: EcosystemInsertGroup;
  engineName: string;
  isOpenWeights: boolean;
  sizeTier: EcosystemSizeTier;
  modelLabel: string;
  notes?: string;
  basedOn?: string;
}

/**
 * Appends one or more new lab columns into the appropriate horizontal section block
 * (Top Contenders, Model Tweakers, or Small Model Labs) of the Ecosystem Sheet (gid=355721692),
 * applying mint-green (#d9ead3) background formatting to Open Weights model cells.
 */
export async function appendLabColumnsToEcosystemSheet(
  spreadsheetId: string,
  drafts: EcosystemLabColumnDraft[],
  accessToken: string
): Promise<{
  addedCount: number;
  tabTitle: string;
  writtenColumns: Array<{ companyName: string; group: EcosystemInsertGroup; colLetter: string }>;
}> {
  const validDrafts = drafts.filter((d) => d.companyName.trim());
  if (validDrafts.length === 0) {
    return { addedCount: 0, tabTitle: '', writtenColumns: [] };
  }

  const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken);
  const tab =
    meta.sheets.find((s) => s.sheetId === LABS_SHEET_GID) ||
    resolveSheetTab(meta, LABS_SHEET_GID);
  const rows = await fetchSheetValues(spreadsheetId, tab.title, accessToken, 'FORMATTED_VALUE');

  const findRow = (keyword: string): number => {
    const kw = keyword.toLowerCase();
    for (let i = 0; i < rows.length; i++) {
      if (rows[i]?.[0]?.toLowerCase().includes(kw)) return i;
    }
    return -1;
  };

  const findRowInRange = (startRow: number, endRow: number, keywords: string[]): number => {
    for (let i = Math.max(0, startRow); i <= Math.min(endRow, rows.length - 1); i++) {
      const col0 = (rows[i]?.[0] || '').toLowerCase();
      if (keywords.some((kw) => col0.includes(kw))) return i;
    }
    return -1;
  };

  const TIER_ORDER: EcosystemSizeTier[] = [
    'micro',
    'mini',
    'tiny',
    'small',
    'medium',
    'large',
    'massive',
    'colossal',
    'planetary',
  ];

  const resolveTierRows = (
    startRow: number,
    endRow: number,
    defaults: Partial<Record<EcosystemSizeTier, number>>
  ): Partial<Record<EcosystemSizeTier, number>> => {
    const map: Partial<Record<EcosystemSizeTier, number>> = {};
    for (let i = Math.max(0, startRow); i <= Math.min(endRow, rows.length - 1); i++) {
      const col0 = (rows[i]?.[0] || '').toLowerCase().trim();
      if (!col0 || col0.includes('notes') || col0.includes('model lab') || col0.includes('local ai') || col0.includes('based on')) {
        continue;
      }
      for (const tier of TIER_ORDER) {
        if (map[tier] !== undefined) continue;
        if (col0.startsWith(`${tier} <`) || col0.startsWith(tier) || col0.includes(`${tier} `)) {
          map[tier] = i;
          break;
        }
      }
    }
    for (const [k, v] of Object.entries(defaults)) {
      const key = k as EcosystemSizeTier;
      if (map[key] === undefined && v !== undefined) map[key] = v;
    }
    return map;
  };

  const rContenders = findRow('contender') !== -1 ? findRow('contender') : 19;
  const rTweakers = findRow('tweaker') !== -1 ? findRow('tweaker') : 31;
  const rSmall = findRow('small model') !== -1 ? findRow('small model') : 42;
  const rHarness =
    findRow('harness labs') !== -1
      ? findRow('harness labs')
      : findRow('harness only') !== -1
      ? findRow('harness only')
      : 54;

  const contenderEnd = Math.max(rContenders + 10, rTweakers - 1);
  const tweakerEnd = Math.max(rTweakers + 9, rSmall - 1);
  const smallEnd = Math.max(rSmall + 9, rHarness - 1);

  interface SectionGeometry {
    headerRow: number;
    sectionEndRow: number;
    creatorRow: number;
    engineRow: number;
    basedOnRow: number | null;
    notesRow: number | null;
    tierRows: Partial<Record<EcosystemSizeTier, number>>;
    nextFreeCol: number;
    headerCells: string[];
  }

  const findNextFreeCol = (creatorRow: number): number => {
    const rowArr = rows[creatorRow] || [];
    let lastPopulated = 0;
    for (let c = 1; c < rowArr.length; c++) {
      if ((rowArr[c] || '').trim()) {
        lastPopulated = c;
      }
    }
    return lastPopulated + 1;
  };

  const computeSectionEndRow = (
    headerRow: number,
    creatorRow: number,
    engineRow: number,
    basedOnRow: number | null,
    notesRow: number | null,
    tierRows: Partial<Record<EcosystemSizeTier, number>>
  ): number => {
    const candidates = [headerRow, creatorRow, engineRow];
    if (basedOnRow !== null) candidates.push(basedOnRow);
    if (notesRow !== null) candidates.push(notesRow);
    for (const r of Object.values(tierRows)) {
      if (typeof r === 'number') candidates.push(r);
    }
    return Math.max(...candidates);
  };

  const normalizeEcosystemCountry = (raw: string): string => {
    const low = (raw || '').trim().toLowerCase();
    if (!low) return '';
    if (
      low === 'usa' ||
      low === 'us' ||
      low === 'united states' ||
      low === 'united states of america' ||
      low === 'america (us)' ||
      low === 'america'
    ) {
      return 'america (us)';
    }
    if (low === 'uk' || low === 'united kingdom' || low === 'great britain') {
      return 'uk';
    }
    if (low === 'uae' || low === 'united arab emirates') {
      return 'uae';
    }
    if (low === 'south korea' || low === 'korea') {
      return 'south korea';
    }
    return low;
  };

  const findCountryBlockEndCol = (
    headerCells: string[],
    nextFreeCol: number,
    targetCountry: string
  ): number => {
    const target = normalizeEcosystemCountry(targetCountry);
    if (!target || target === 'unknown') return -1;
    let currentCountry = '';
    let lastMatchCol = -1;
    for (let c = 1; c < nextFreeCol; c++) {
      const cell = (headerCells[c] || '').trim();
      if (cell) {
        currentCountry = normalizeEcosystemCountry(cell);
      }
      if (currentCountry === target) {
        lastMatchCol = c;
      }
    }
    return lastMatchCol;
  };

  const sections: Record<EcosystemInsertGroup, SectionGeometry> = {
    contender: (() => {
      const creatorRow =
        findRowInRange(rContenders + 1, contenderEnd, ['creator']) !== -1
          ? findRowInRange(rContenders + 1, contenderEnd, ['creator'])
          : rContenders + 1;
      const engineRow =
        findRowInRange(rContenders + 1, contenderEnd, ['chatbot family', 'engine']) !== -1
          ? findRowInRange(rContenders + 1, contenderEnd, ['chatbot family', 'engine'])
          : rContenders + 2;
      const notesFound = findRowInRange(rContenders + 1, contenderEnd, ['note', 'famous']);
      const notesRow = notesFound !== -1 ? notesFound : rContenders + 10;
      const tierRows = resolveTierRows(rContenders + 1, contenderEnd, {
        tiny: rContenders + 3,
        small: rContenders + 4,
        medium: rContenders + 5,
        large: rContenders + 6,
        massive: rContenders + 7,
        colossal: rContenders + 8,
        planetary: rContenders + 9,
      });
      return {
        headerRow: rContenders,
        sectionEndRow: computeSectionEndRow(
          rContenders,
          creatorRow,
          engineRow,
          null,
          notesRow,
          tierRows
        ),
        creatorRow,
        engineRow,
        basedOnRow: null,
        notesRow,
        tierRows,
        nextFreeCol: findNextFreeCol(creatorRow),
        headerCells: [...(rows[rContenders] || [])],
      };
    })(),
    tweakers: (() => {
      const creatorRow =
        findRowInRange(rTweakers + 1, tweakerEnd, ['players building', 'creator']) !== -1
          ? findRowInRange(rTweakers + 1, tweakerEnd, ['players building', 'creator'])
          : rTweakers + 1;
      const engineRow =
        findRowInRange(rTweakers + 1, tweakerEnd, ['chatbot family', 'engine']) !== -1
          ? findRowInRange(rTweakers + 1, tweakerEnd, ['chatbot family', 'engine'])
          : rTweakers + 2;
      const basedOnFound = findRowInRange(rTweakers + 1, tweakerEnd, ['based on']);
      const basedOnRow = basedOnFound !== -1 ? basedOnFound : rTweakers + 3;
      const tierRows = resolveTierRows(rTweakers + 1, tweakerEnd, {
        small: rTweakers + 4,
        medium: rTweakers + 5,
        large: rTweakers + 6,
        massive: rTweakers + 7,
        colossal: rTweakers + 8,
        planetary: rTweakers + 9,
      });
      return {
        headerRow: rTweakers,
        sectionEndRow: computeSectionEndRow(
          rTweakers,
          creatorRow,
          engineRow,
          basedOnRow,
          null,
          tierRows
        ),
        creatorRow,
        engineRow,
        basedOnRow,
        notesRow: null,
        tierRows,
        nextFreeCol: findNextFreeCol(creatorRow),
        headerCells: [...(rows[rTweakers] || [])],
      };
    })(),
    small: (() => {
      const creatorRow =
        findRowInRange(rSmall + 1, smallEnd, ['creator']) !== -1
          ? findRowInRange(rSmall + 1, smallEnd, ['creator'])
          : rSmall + 1;
      const engineRow =
        findRowInRange(rSmall + 1, smallEnd, ['chatbot family', 'engine']) !== -1
          ? findRowInRange(rSmall + 1, smallEnd, ['chatbot family', 'engine'])
          : rSmall + 2;
      const notesFound = findRowInRange(rSmall + 1, smallEnd, ['note', 'famous']);
      const notesRow = notesFound !== -1 ? notesFound : rSmall + 9;
      const tierRows = resolveTierRows(rSmall + 1, smallEnd, {
        micro: rSmall + 3,
        mini: rSmall + 4,
        tiny: rSmall + 5,
        small: rSmall + 6,
        medium: rSmall + 7,
        large: rSmall + 8,
      });
      return {
        headerRow: rSmall,
        sectionEndRow: computeSectionEndRow(
          rSmall,
          creatorRow,
          engineRow,
          null,
          notesRow,
          tierRows
        ),
        creatorRow,
        engineRow,
        basedOnRow: null,
        notesRow,
        tierRows,
        nextFreeCol: findNextFreeCol(creatorRow),
        headerCells: [...(rows[rSmall] || [])],
      };
    })(),
  };

  const resolveClosestTierRow = (
    tierRows: Partial<Record<EcosystemSizeTier, number>>,
    requested: EcosystemSizeTier
  ): number | null => {
    if (tierRows[requested] !== undefined) return tierRows[requested]!;
    const reqIdx = TIER_ORDER.indexOf(requested);
    let bestRow: number | null = null;
    let bestDist = Infinity;
    for (const [k, rowIdx] of Object.entries(tierRows)) {
      if (rowIdx === undefined) continue;
      const idx = TIER_ORDER.indexOf(k as EcosystemSizeTier);
      const dist = Math.abs(idx - reqIdx);
      if (dist < bestDist) {
        bestDist = dist;
        bestRow = rowIdx;
      }
    }
    return bestRow;
  };

  const quotedTab = quoteSheetTitle(tab.title);
  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;
  const writtenColumns: Array<{
    companyName: string;
    group: EcosystemInsertGroup;
    colLetter: string;
  }> = [];
  let knownColCount = tab.columnCount;

  // Process each draft sequentially so section-scoped cutPaste shifts stay atomic and collision-free
  for (const draft of validDrafts) {
    const geom = sections[draft.group];
    const blockEndCol = findCountryBlockEndCol(geom.headerCells, geom.nextFreeCol, draft.country);

    let insertCol: number;
    let writeCountryHeader: boolean;

    if (blockEndCol !== -1) {
      insertCol = blockEndCol + 1;
      writeCountryHeader = false;
      const neededCols = geom.nextFreeCol + 1;
      if (neededCols > knownColCount) {
        await ensureSheetColumnCount(spreadsheetId, tab.sheetId, neededCols, accessToken);
        knownColCount = neededCols;
      }

      // Shift ONLY this horizontal section's rows [headerRow..sectionEndRow] to the right by 1 column,
      // preserving both values and Open-Weights cell colors without touching vertically stacked sections.
      if (insertCol < geom.nextFreeCol) {
        const shiftRes = await sheetsFetch(batchUrl, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requests: [
              {
                cutPaste: {
                  source: {
                    sheetId: tab.sheetId,
                    startRowIndex: geom.headerRow,
                    endRowIndex: geom.sectionEndRow + 1,
                    startColumnIndex: insertCol,
                    endColumnIndex: geom.nextFreeCol,
                  },
                  destination: {
                    sheetId: tab.sheetId,
                    rowIndex: geom.headerRow,
                    columnIndex: insertCol + 1,
                  },
                  pasteType: 'PASTE_NORMAL',
                },
              },
            ],
          }),
        });
        if (!shiftRes.ok) {
          throw await parseApiError(
            shiftRes,
            `Failed to shift section columns right before inserting ${draft.companyName}`
          );
        }
      }

      while (geom.headerCells.length < insertCol) {
        geom.headerCells.push('');
      }
      geom.headerCells.splice(insertCol, 0, '');
      geom.nextFreeCol += 1;
    } else {
      insertCol = geom.nextFreeCol;
      writeCountryHeader = true;
      const neededCols = insertCol + 1;
      if (neededCols > knownColCount) {
        await ensureSheetColumnCount(spreadsheetId, tab.sheetId, neededCols, accessToken);
        knownColCount = neededCols;
      }
      while (geom.headerCells.length <= insertCol) {
        geom.headerCells.push('');
      }
      geom.headerCells[insertCol] = draft.country || 'Unknown';
      geom.nextFreeCol += 1;
    }

    const templateCol = blockEndCol !== -1 ? blockEndCol : Math.max(1, insertCol - 1);
    const tierRow = resolveClosestTierRow(geom.tierRows, draft.sizeTier);

    // Clone cell formatting (fonts, borders, alignment, text wrap, country-header fill)
    // from the adjacent column in the same horizontal section so newly inserted columns match seamlessly.
    // Note: Google Sheets API v4 PasteType does not support PASTE_COLUMN_WIDTHS.
    if (templateCol >= 1 && templateCol !== insertCol) {
      const formatRequests: Record<string, unknown>[] = [
        {
          copyPaste: {
            source: {
              sheetId: tab.sheetId,
              startRowIndex: geom.headerRow,
              endRowIndex: geom.sectionEndRow + 1,
              startColumnIndex: templateCol,
              endColumnIndex: templateCol + 1,
            },
            destination: {
              sheetId: tab.sheetId,
              startRowIndex: geom.headerRow,
              endRowIndex: geom.sectionEndRow + 1,
              startColumnIndex: insertCol,
              endColumnIndex: insertCol + 1,
            },
            pasteType: 'PASTE_FORMAT',
          },
        },
      ];

      // Clear any Open-Weights mint-green background accidentally inherited from the neighbor column's tier rows
      const tierRowIndices = Object.values(geom.tierRows).filter(
        (r): r is number => typeof r === 'number' && r >= 0
      );
      if (tierRowIndices.length > 0) {
        const minTierRow = Math.min(...tierRowIndices);
        const maxTierRow = Math.max(...tierRowIndices);
        formatRequests.push({
          repeatCell: {
            range: {
              sheetId: tab.sheetId,
              startRowIndex: minTierRow,
              endRowIndex: maxTierRow + 1,
              startColumnIndex: insertCol,
              endColumnIndex: insertCol + 1,
            },
            cell: {
              userEnteredFormat: {
                backgroundColor: { red: 1, green: 1, blue: 1 },
              },
            },
            fields: 'userEnteredFormat.backgroundColor',
          },
        });
      }

      const cloneFmtRes = await sheetsFetch(batchUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ requests: formatRequests }),
      });
      if (!cloneFmtRes.ok) {
        throw await parseApiError(
          cloneFmtRes,
          `Failed to copy Ecosystem cell formatting for ${draft.companyName}`
        );
      }
    }

    const colLetter = columnIndexToA1(insertCol);
    const updates: CellUpdateSpec[] = [];
    const push = (row0: number, val: string) => {
      if (row0 < 0 || !val.trim()) return;
      updates.push({
        range: `${quotedTab}!${colLetter}${row0 + 1}`,
        value: val.trim(),
      });
    };

    if (writeCountryHeader) {
      push(geom.headerRow, draft.country || 'Unknown');
    }
    push(geom.creatorRow, draft.companyName);
    push(geom.engineRow, draft.engineName || draft.companyName);
    if (geom.basedOnRow !== null && draft.basedOn?.trim()) {
      push(geom.basedOnRow, draft.basedOn);
    }
    if (geom.notesRow !== null && draft.notes?.trim()) {
      push(geom.notesRow, draft.notes);
    }

    if (tierRow !== null && draft.modelLabel.trim()) {
      push(tierRow, draft.modelLabel);
    }

    await batchUpdateSheetCells(spreadsheetId, updates, accessToken);

    if (tierRow !== null && draft.modelLabel.trim() && draft.isOpenWeights) {
      const fmtRes = await sheetsFetch(batchUrl, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              repeatCell: {
                range: {
                  sheetId: tab.sheetId,
                  startRowIndex: tierRow,
                  endRowIndex: tierRow + 1,
                  startColumnIndex: insertCol,
                  endColumnIndex: insertCol + 1,
                },
                cell: {
                  userEnteredFormat: {
                    backgroundColor: {
                      red: 217 / 255,
                      green: 234 / 255,
                      blue: 211 / 255,
                    },
                  },
                },
                fields: 'userEnteredFormat.backgroundColor',
              },
            },
          ],
        }),
      });
      if (!fmtRes.ok) {
        throw await parseApiError(
          fmtRes,
          'Lab column(s) written, but applying Open Weights mint-green highlight failed'
        );
      }
    }

    writtenColumns.push({
      companyName: draft.companyName.trim(),
      group: draft.group,
      colLetter,
    });
  }

  return {
    addedCount: writtenColumns.length,
    tabTitle: tab.title,
    writtenColumns,
  };
}

export interface ColumnInsertSpec {
  /** 0-based column index where new column(s) will be inserted (right of insertAtCol0Based - 1). */
  insertAtCol0Based: number;
  count: number;
}

/**
 * Atomically inserts multiple column blocks in a single Google Sheets batchUpdate call.
 * Automatically sorts insertions right-to-left (descending startIndex) so indices never collide.
 */
export async function insertColumnsBatch(
  spreadsheetId: string,
  sheetId: number,
  insertions: ColumnInsertSpec[],
  accessToken: string
): Promise<void> {
  const valid = insertions
    .filter((spec) => spec.count > 0 && spec.insertAtCol0Based >= 0)
    .sort((a, b) => b.insertAtCol0Based - a.insertAtCol0Based);

  if (valid.length === 0) return;

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;

  const requests = valid.map((spec) => ({
    insertDimension: {
      range: {
        sheetId,
        dimension: 'COLUMNS',
        startIndex: spec.insertAtCol0Based,
        endIndex: spec.insertAtCol0Based + spec.count,
      },
      inheritFromBefore: true,
    },
  }));

  const res = await sheetsFetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
  });

  if (!res.ok) {
    throw await parseApiError(res, 'Failed to insert new columns in Google Sheet');
  }
}

/**
 * Expands the sheet grid strictly on the far right (`appendDimension`) when `requiredMinColumnCount`
 * exceeds `currentColumnCount`. Never shifts any existing columns, so even string-based formulas
 * (`QUERY`, `INDIRECT`, `VLOOKUP`) and lookup tables (`BF:BH`) remain 100% untouched.
 */
export async function appendColumnsIfNeeded(
  spreadsheetId: string,
  sheetId: number,
  currentColumnCount: number,
  requiredMinColumnCount: number,
  accessToken: string
): Promise<void> {
  const needed = requiredMinColumnCount - currentColumnCount;
  if (needed <= 0) return;

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;

  const res = await sheetsFetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      requests: [
        {
          appendDimension: {
            sheetId,
            dimension: 'COLUMNS',
            length: needed,
          },
        },
      ],
    }),
  });

  if (!res.ok) {
    throw await parseApiError(res, 'Failed to append columns on the right edge of Google Sheet');
  }
}

export interface GridRangeCellBlock {
  startRow0Based: number;
  startCol0Based: number;
  rows: Array<Array<string | number | null>>;
  /** When explicitly set (`true` or `false`), also applies bold textFormat to every cell in this block. */
  bold?: boolean;
}

/**
 * Atomically writes rectangular blocks of formulas, numbers, and strings via spreadsheets.batchUpdate
 * (`updateCells` with `fields: 'userEnteredValue'` or `'userEnteredValue,userEnteredFormat.textFormat.bold'`).
 * Note: `userEnteredValue.formulaValue` keeps English function names, but argument/decimal separators
 * must match the spreadsheet locale (`,` / `.` for `en_US`, `;` / `,` for `de_DE`). Callers constructing
 * formulas should pass them through `localizeFormulaForLocale` before calling this function.
 */
export async function batchUpdateCellsGrid(
  spreadsheetId: string,
  sheetId: number,
  blocks: GridRangeCellBlock[],
  accessToken: string
): Promise<{ totalUpdatedCells: number }> {
  const validBlocks = blocks.filter((b) => b.rows.length > 0 && b.rows[0].length > 0);
  if (validBlocks.length === 0) return { totalUpdatedCells: 0 };

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;

  let totalUpdatedCells = 0;
  const requests = validBlocks.map((block) => {
    const rowCount = block.rows.length;
    const colCount = Math.max(...block.rows.map((r) => r.length));
    const hasBoldFormat = typeof block.bold === 'boolean';
    const gridRows = block.rows.map((row) => ({
      values: Array.from({ length: colCount }, (_, cIdx) => {
        totalUpdatedCells += 1;
        const val = cIdx < row.length ? row[cIdx] : null;
        const cellObj: Record<string, unknown> = {};
        if (typeof val === 'number' && Number.isFinite(val)) {
          cellObj.userEnteredValue = { numberValue: val };
        } else if (typeof val === 'string') {
          if (val.startsWith('=')) {
            cellObj.userEnteredValue = { formulaValue: val };
          } else if (val.length > 0) {
            cellObj.userEnteredValue = { stringValue: val };
          }
        }
        if (hasBoldFormat) {
          cellObj.userEnteredFormat = { textFormat: { bold: block.bold } };
        }
        return cellObj;
      }),
    }));

    return {
      updateCells: {
        range: {
          sheetId,
          startRowIndex: block.startRow0Based,
          endRowIndex: block.startRow0Based + rowCount,
          startColumnIndex: block.startCol0Based,
          endColumnIndex: block.startCol0Based + colCount,
        },
        rows: gridRows,
        fields: hasBoldFormat
          ? 'userEnteredValue,userEnteredFormat.textFormat.bold'
          : 'userEnteredValue',
      },
    };
  });

  const res = await sheetsFetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
  });

  if (!res.ok) {
    throw await parseApiError(res, 'Failed to write locale-safe formula/value updates to Google Sheet');
  }

  return { totalUpdatedCells };
}

export interface ImputationColumnFormatSpec {
  impCol0Based: number;
  rawCol0Based: number;
  startRow1Based: number;
  endRow1Based: number;
  numberFormatPattern: string;
  headerRows1Based?: number[];
  addBoldConditionalRule?: boolean;
  skipRawFormatting?: boolean;
  skipImpHeaderFormatting?: boolean;
}

export interface SheetConditionalFormatRuleSummary {
  ranges: Array<{
    sheetId: number;
    startRowIndex?: number;
    endRowIndex?: number;
    startColumnIndex?: number;
    endColumnIndex?: number;
  }>;
  conditionType?: string;
  formulaValues: string[];
  bold: boolean;
}

/**
 * Fetches existing conditional formatting rules for a specific sheet tab so callers
 * can avoid adding duplicate bold/highlight rules when promoting formulas to Live columns.
 */
export async function fetchSheetConditionalFormatRules(
  spreadsheetId: string,
  sheetId: number,
  accessToken: string
): Promise<SheetConditionalFormatRuleSummary[]> {
  const url = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}?fields=sheets(properties(sheetId),conditionalFormats)`;

  const res = await sheetsFetch(url, {
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw await parseApiError(res, 'Failed to fetch conditional format rules');
  }

  const data = await res.json();
  const sheets = Array.isArray(data?.sheets) ? data.sheets : [];
  const target = sheets.find((s: any) => Number(s?.properties?.sheetId) === sheetId);
  const rawRules = Array.isArray(target?.conditionalFormats) ? target.conditionalFormats : [];

  return rawRules.map((rule: any) => {
    const ranges = Array.isArray(rule?.ranges)
      ? rule.ranges.map((r: any) => ({
          sheetId: Number(r?.sheetId ?? sheetId),
          startRowIndex: typeof r?.startRowIndex === 'number' ? r.startRowIndex : undefined,
          endRowIndex: typeof r?.endRowIndex === 'number' ? r.endRowIndex : undefined,
          startColumnIndex: typeof r?.startColumnIndex === 'number' ? r.startColumnIndex : undefined,
          endColumnIndex: typeof r?.endColumnIndex === 'number' ? r.endColumnIndex : undefined,
        }))
      : [];
    const cond = rule?.booleanRule?.condition;
    const formulaValues = Array.isArray(cond?.values)
      ? cond.values
          .map((v: any) => String(v?.userEnteredValue ?? ''))
          .filter((s: string) => s.length > 0)
      : [];
    return {
      ranges,
      conditionType: typeof cond?.type === 'string' ? cond.type : undefined,
      formulaValues,
      bold: Boolean(rule?.booleanRule?.format?.textFormat?.bold),
    };
  });
}

/**
 * Applies clean number formatting, bold styling on newly created Raw values & headers,
 * non-bold default on Imp-test columns, and (only if explicitly requested) a bold conditional rule.
 */
export async function applyImputationColumnFormatting(
  spreadsheetId: string,
  sheetId: number,
  specs: ImputationColumnFormatSpec[],
  accessToken: string
): Promise<void> {
  if (specs.length === 0) return;

  const requests: Array<Record<string, unknown>> = [];

  for (const spec of specs) {
    const startRowIdx = Math.max(0, spec.startRow1Based - 1);
    const endRowIdx = Math.max(startRowIdx + 1, spec.endRow1Based);
    const rawColLetter = columnIndexToA1(spec.rawCol0Based);

    // 1. Default non-bold + clean number format on Imp column data rows
    requests.push({
      repeatCell: {
        range: {
          sheetId,
          startRowIndex: startRowIdx,
          endRowIndex: endRowIdx,
          startColumnIndex: spec.impCol0Based,
          endColumnIndex: spec.impCol0Based + 1,
        },
        cell: {
          userEnteredFormat: {
            textFormat: { bold: false },
            numberFormat: {
              type: 'NUMBER',
              pattern: spec.numberFormatPattern,
            },
          },
        },
        fields: 'userEnteredFormat.textFormat.bold,userEnteredFormat.numberFormat',
      },
    });

    // 2. Bold + clean number format on Raw column data rows (only confirmed measured values live here)
    if (!spec.skipRawFormatting) {
      requests.push({
        repeatCell: {
          range: {
            sheetId,
            startRowIndex: startRowIdx,
            endRowIndex: endRowIdx,
            startColumnIndex: spec.rawCol0Based,
            endColumnIndex: spec.rawCol0Based + 1,
          },
          cell: {
            userEnteredFormat: {
              textFormat: { bold: true },
              numberFormat: {
                type: 'NUMBER',
                pattern: spec.numberFormatPattern,
              },
            },
          },
          fields: 'userEnteredFormat.textFormat.bold,userEnteredFormat.numberFormat',
        },
      });
    }

    // 3. Optional conditional formatting on Imp/Live column (disabled by default; live score columns carry conditional bolding)
    // Omit endRowIndex so Google Sheets applies the rule down to the end of the sheet (covering future rows automatically)
    if (spec.addBoldConditionalRule === true) {
      requests.push({
        addConditionalFormatRule: {
          rule: {
            ranges: [
              {
                sheetId,
                startRowIndex: startRowIdx,
                startColumnIndex: spec.impCol0Based,
                endColumnIndex: spec.impCol0Based + 1,
              },
            ],
            booleanRule: {
              condition: {
                type: 'CUSTOM_FORMULA',
                values: [
                  {
                    userEnteredValue: `=ISNUMBER($${rawColLetter}${spec.startRow1Based})`,
                  },
                ],
              },
              format: {
                textFormat: { bold: true },
              },
            },
          },
          index: 0,
        },
      });
    }

    // 4. Bold header rows ONLY for newly created columns (never touch existing column headers)
    const headerCols: number[] = [];
    if (!spec.skipImpHeaderFormatting) headerCols.push(spec.impCol0Based);
    if (!spec.skipRawFormatting) headerCols.push(spec.rawCol0Based);
    if (headerCols.length > 0) {
      for (const hRow of spec.headerRows1Based ?? [2]) {
        if (hRow < 1) continue;
        for (const colIdx of headerCols) {
          requests.push({
            repeatCell: {
              range: {
                sheetId,
                startRowIndex: hRow - 1,
                endRowIndex: hRow,
                startColumnIndex: colIdx,
                endColumnIndex: colIdx + 1,
              },
              cell: {
                userEnteredFormat: {
                  textFormat: { bold: true },
                },
              },
              fields: 'userEnteredFormat.textFormat.bold',
            },
          });
        }
      }
    }
  }

  if (requests.length === 0) return;

  const batchUrl = `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
    spreadsheetId
  )}:batchUpdate`;

  const res = await sheetsFetch(batchUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ requests }),
  });

  if (!res.ok) {
    throw await parseApiError(res, 'Failed to apply formatting & conditional rules in Google Sheet');
  }
}


