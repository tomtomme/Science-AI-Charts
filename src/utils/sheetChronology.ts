export interface SheetRowDateEntry {
  sheetRowNumber: number;
  releaseDate?: string | null;
  hasConcreteReleaseDate?: boolean;
}

const MONTH_NAME_MAP: Record<string, string> = {
  jan: '01',
  januar: '01',
  january: '01',
  feb: '02',
  februar: '02',
  february: '02',
  mar: '03',
  mär: '03',
  märz: '03',
  march: '03',
  apr: '04',
  april: '04',
  mai: '05',
  may: '05',
  jun: '06',
  juni: '06',
  june: '06',
  jul: '07',
  juli: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  okt: '10',
  oct: '10',
  oktober: '10',
  october: '10',
  nov: '11',
  november: '11',
  dez: '12',
  dec: '12',
  dezember: '12',
  december: '12',
};

/**
 * Normalizes ISO dates (`YYYY-MM-DD`), slash/dot dates, partial `YYYY-MM`, quarter windows (`Q1 2027`),
 * or month+year strings (`Nov 26`, `Dez 2026`) into a lexicographically sortable `YYYY-MM-DD` string.
 */
export function normalizeChronologicalDate(raw?: string | null): string | null {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return null;

  const isoFull = trimmed.match(/\b(\d{4})[-/](\d{1,2})[-/](\d{1,2})\b/);
  if (isoFull) {
    const y = isoFull[1];
    const m = isoFull[2].padStart(2, '0');
    const d = isoFull[3].padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  const deDot = trimmed.match(/\b(\d{1,2})\.(\d{1,2})\.(\d{4})\b/);
  if (deDot) {
    const d = deDot[1].padStart(2, '0');
    const m = deDot[2].padStart(2, '0');
    const y = deDot[3];
    return `${y}-${m}-${d}`;
  }

  const ym = trimmed.match(/\b(\d{4})[-/](\d{1,2})\b/);
  if (ym) {
    return `${ym[1]}-${ym[2].padStart(2, '0')}-15`;
  }

  const qMatch = trimmed.match(/\bQ([1-4])\s*['’]?(20\d{2}|\d{2})\b/i);
  if (qMatch) {
    const q = parseInt(qMatch[1], 10);
    const yr = qMatch[2].length === 2 ? `20${qMatch[2]}` : qMatch[2];
    const qMonth = q === 1 ? '02' : q === 2 ? '05' : q === 3 ? '08' : '11';
    return `${yr}-${qMonth}-15`;
  }

  const hMatch = trimmed.match(/\bH([12])\s*['’]?(20\d{2}|\d{2})\b/i);
  if (hMatch) {
    const half = parseInt(hMatch[1], 10);
    const yr = hMatch[2].length === 2 ? `20${hMatch[2]}` : hMatch[2];
    return `${yr}-${half === 1 ? '03' : '09'}-15`;
  }

  const monYr = trimmed.match(
    /\b(januar|january|jan|februar|february|feb|märz|mär|march|mar|april|apr|mai|may|juni|june|jun|juli|july|jul|august|aug|september|sept|sep|oktober|october|okt|oct|november|nov|dezember|december|dez|dec)\.?\s*['’]?(20\d{2}|\d{2})\b/i
  );
  if (monYr) {
    const mon = MONTH_NAME_MAP[monYr[1].toLowerCase()];
    const yr = monYr[2].length === 2 ? `20${monYr[2]}` : monYr[2];
    if (mon) return `${yr}-${mon}-15`;
  }

  const yrOnly = trimmed.match(/\b(19\d{2}|20\d{2})\b/);
  if (yrOnly) {
    return `${yrOnly[1]}-06-15`;
  }

  return null;
}

export interface ReleasedInsertPlacement {
  insertAtRow1Based: number;
  templateAnchorRow1Based: number;
  lastReleasedRow1Based: number;
  isAppendingAtBottom: boolean;
}

/**
 * Finds the split index `k` (0..datedEntries.length) in a descending-by-date array
 * that minimizes chronological inversions (older rows above `k` + newer rows at/below `k`).
 * Robust against isolated out-of-order rows (e.g. a single 2024 row sitting among 2026 rows).
 * On ties (e.g. identical dates), picks the topmost slot so newly inserted rows sit at the top of their date.
 */
function findBestDescendingSplitIndex(
  normalizedDates: Array<string | null>,
  targetIso: string,
  options?: { treatNullAsInfiniteFuture?: boolean }
): number {
  const n = normalizedDates.length;
  const effectiveDates = normalizedDates.map((d) =>
    d ?? (options?.treatNullAsInfiniteFuture ? '9999-99-99' : null)
  );

  // Suffix count of rows strictly newer than targetIso (rowIso > targetIso) at indices >= k
  const newerAtOrBelow = new Array<number>(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    const d = effectiveDates[i];
    newerAtOrBelow[i] = newerAtOrBelow[i + 1] + (d !== null && d > targetIso ? 1 : 0);
  }

  let bestK = 0;
  let bestCost = Number.POSITIVE_INFINITY;
  let olderAbove = 0;

  for (let k = 0; k <= n; k++) {
    const cost = olderAbove + newerAtOrBelow[k];
    if (cost < bestCost) {
      bestCost = cost;
      bestK = k;
    }
    if (k < n) {
      const d = effectiveDates[k];
      if (d !== null && d < targetIso) {
        olderAbove += 1;
      }
    }
  }

  return bestK;
}

/**
 * Finds the exact 1-based row index inside the released history block (`firstReleasedHistoryRow .. lastReleasedRow + 1`)
 * where a new released model should be inserted so the Sheet stays chronologically descending (newer always higher up).
 */
export function findChronologicalReleasedInsertRow(params: {
  targetReleaseDate?: string | null;
  releasedRows: SheetRowDateEntry[];
  firstReleasedHistoryRow: number;
}): ReleasedInsertPlacement {
  const { targetReleaseDate, releasedRows, firstReleasedHistoryRow } = params;
  const sorted = releasedRows
    .filter((r) => typeof r.sheetRowNumber === 'number' && r.sheetRowNumber >= firstReleasedHistoryRow)
    .sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);

  const lastReleasedRow1Based =
    sorted.length > 0 ? sorted[sorted.length - 1].sheetRowNumber : firstReleasedHistoryRow;

  const targetIso = normalizeChronologicalDate(targetReleaseDate);
  if (!targetIso || sorted.length === 0) {
    return {
      insertAtRow1Based: firstReleasedHistoryRow,
      templateAnchorRow1Based: firstReleasedHistoryRow,
      lastReleasedRow1Based,
      isAppendingAtBottom: false,
    };
  }

  const normalizedDates = sorted.map((r) => normalizeChronologicalDate(r.releaseDate));
  const splitIdx = findBestDescendingSplitIndex(normalizedDates, targetIso);

  if (splitIdx < sorted.length) {
    const targetRow = sorted[splitIdx].sheetRowNumber;
    return {
      insertAtRow1Based: targetRow,
      templateAnchorRow1Based: targetRow,
      lastReleasedRow1Based,
      isAppendingAtBottom: false,
    };
  }

  // Older than every existing dated released row -> append right after the last released row
  // (strictly above Sources & Notes / min-max footer!) and clone formulas from lastReleasedRow1Based.
  return {
    insertAtRow1Based: lastReleasedRow1Based + 1,
    templateAnchorRow1Based: lastReleasedRow1Based,
    lastReleasedRow1Based,
    isAppendingAtBottom: true,
  };
}

export interface FutureInsertPlacement {
  insertAtRow1Based: number;
  becomesLastFutureRow: boolean;
  previousLastFutureRow1Based?: number;
}

/**
 * Finds the exact 1-based row index inside the Future block (`minFutureStartRow .. firstReleasedHistoryRow`)
 * where a new future model should be inserted in strictly descending chronological order (farther future / newer always higher up).
 * Undated TBA future forecasts sit at the very top of the Future block.
 */
export function findChronologicalFutureInsertRow(params: {
  targetReleaseDate?: string | null;
  existingFutureRows: SheetRowDateEntry[];
  minFutureStartRow: number;
  firstReleasedHistoryRow: number;
}): FutureInsertPlacement {
  const { targetReleaseDate, existingFutureRows, minFutureStartRow, firstReleasedHistoryRow } = params;
  const safeMin = Math.max(36, minFutureStartRow);
  const sorted = existingFutureRows
    .filter(
      (r) =>
        typeof r.sheetRowNumber === 'number' &&
        r.sheetRowNumber >= safeMin &&
        r.sheetRowNumber < firstReleasedHistoryRow
    )
    .sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);

  if (sorted.length === 0) {
    return {
      insertAtRow1Based: Math.max(safeMin, firstReleasedHistoryRow),
      becomesLastFutureRow: true,
      previousLastFutureRow1Based: undefined,
    };
  }

  const firstFutureRow = sorted[0].sheetRowNumber;
  const lastFutureRow = sorted[sorted.length - 1].sheetRowNumber;
  const targetIso = normalizeChronologicalDate(targetReleaseDate);

  // Undated TBA future model -> top of the future block (farthest horizon)
  if (!targetIso) {
    return {
      insertAtRow1Based: firstFutureRow,
      becomesLastFutureRow: false,
      previousLastFutureRow1Based: lastFutureRow,
    };
  }

  const normalizedDates = sorted.map((r) => normalizeChronologicalDate(r.releaseDate));
  const splitIdx = findBestDescendingSplitIndex(normalizedDates, targetIso, {
    treatNullAsInfiniteFuture: true,
  });

  if (splitIdx < sorted.length) {
    return {
      insertAtRow1Based: sorted[splitIdx].sheetRowNumber,
      becomesLastFutureRow: false,
      previousLastFutureRow1Based: lastFutureRow,
    };
  }

  // Target is sooner/earlier than every existing future row -> insert at the bottom of the future block
  // (closest to today, directly above the first released model) and move the bottom separator border there.
  return {
    insertAtRow1Based: lastFutureRow + 1,
    becomesLastFutureRow: true,
    previousLastFutureRow1Based: lastFutureRow,
  };
}
