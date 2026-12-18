import { BenchmarkArchiveGroupKey, SheetColumnLayout } from '../types';
import { AaCheckReport, AaMetricKey } from '../types/aaMonitor';
import {
  ValsArchiveBackfillResponse,
  ValsArchiveMatchedRow,
  ValsArchiveUnmatchedModel,
  ValsArchiveVersionKey,
  ValsCheckReport,
} from '../types/valsMonitor';
import { detectSheetColumns } from '../utils/csvParser';
import {
  appendColumnsIfNeeded,
  batchUpdateCellsGrid,
  columnIndexToA1,
  fetchSheetValues,
  fetchSpreadsheetMetadata,
  GridRangeCellBlock,
  MAIN_SHEET_GID,
  resolveSheetTab,
} from './googleSheetsService';

export type VersionedBenchmarkKey =
  | 'vals'
  | 'aa_iq'
  | 'aa_nonHallu'
  | 'aa_science'
  | 'aa_mmmuPro'
  | 'aa_mlcr'
  | 'aa_excelAgent';

export interface TrackedBenchmarkVersionRecord {
  version: string;
  updatedAt: string;
}

export type TrackedBenchmarkVersionMap = Partial<
  Record<VersionedBenchmarkKey, TrackedBenchmarkVersionRecord>
>;

const TRACKED_VERSIONS_PREFIX = 'science_ai_benchmark_versions_v1:';
const KEPT_REMOVED_PREFIX = 'science_ai_kept_removed_cells_v1:';

export function readTrackedBenchmarkVersions(
  spreadsheetId: string
): TrackedBenchmarkVersionMap {
  if (!spreadsheetId || typeof window === 'undefined') return {};
  try {
    const raw = window.localStorage.getItem(`${TRACKED_VERSIONS_PREFIX}${spreadsheetId}`);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as TrackedBenchmarkVersionMap;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function writeTrackedBenchmarkVersion(
  spreadsheetId: string,
  key: VersionedBenchmarkKey,
  version: string
): TrackedBenchmarkVersionMap {
  const current = readTrackedBenchmarkVersions(spreadsheetId);
  const next: TrackedBenchmarkVersionMap = {
    ...current,
    [key]: {
      version: version.trim(),
      updatedAt: new Date().toISOString(),
    },
  };
  if (spreadsheetId && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(
        `${TRACKED_VERSIONS_PREFIX}${spreadsheetId}`,
        JSON.stringify(next)
      );
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function readKeptRemovedKeys(spreadsheetId: string): string[] {
  if (!spreadsheetId || typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(`${KEPT_REMOVED_PREFIX}${spreadsheetId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

export function addKeptRemovedKey(spreadsheetId: string, itemKey: string): string[] {
  const prev = new Set(readKeptRemovedKeys(spreadsheetId));
  prev.add(itemKey);
  const next = Array.from(prev).slice(0, 500);
  if (spreadsheetId && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${KEPT_REMOVED_PREFIX}${spreadsheetId}`, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export function removeKeptRemovedKey(spreadsheetId: string, itemKey: string): string[] {
  const next = readKeptRemovedKeys(spreadsheetId).filter((k) => k !== itemKey);
  if (spreadsheetId && typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(`${KEPT_REMOVED_PREFIX}${spreadsheetId}`, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  }
  return next;
}

export interface BenchmarkVersionAlert {
  id: string;
  key: VersionedBenchmarkKey;
  archiveGroupKey: BenchmarkArchiveGroupKey;
  labelDe: string;
  labelEn: string;
  previousVersion: string | null;
  liveVersion: string;
  reasonType: 'version_bump' | 'mixed_leftovers' | 'mass_drift';
  staleRowCount: number;
  changedRatioPct?: number;
  archiveColumnAlreadyExists: boolean;
  suggestedArchiveHeader: string;
  summaryDe: string;
  summaryEn: string;
}

function normalizeVer(v: string | null | undefined): string {
  return (v || '').trim().toLowerCase();
}

function formatArchiveHeaderForBenchmark(
  key: VersionedBenchmarkKey,
  oldVersion: string
): string {
  const ver = oldVersion.trim().replace(/^v?/i, 'v');
  switch (key) {
    case 'vals':
      return ver;
    case 'aa_iq':
      return `IQ ${ver}`;
    case 'aa_nonHallu':
      return `Non-Hallu ${ver}`;
    case 'aa_science':
      return `Science ${ver}`;
    case 'aa_mmmuPro':
      return `MMMU-Pro ${ver}`;
    case 'aa_mlcr':
      return `MLCR ${ver}`;
    case 'aa_excelAgent':
      return `Data Analysis ${ver}`;
  }
}

function decrementMinorVersionGuess(liveVersion: string): string {
  const m = liveVersion.trim().match(/^v?(\d+)(?:\.(\d+))?$/i);
  if (!m) return 'old';
  const maj = Number(m[1]);
  const min = m[2] !== undefined ? Number(m[2]) : 0;
  if (min > 0) return `v${maj}.${min - 1}`;
  if (maj > 1) return `v${maj - 1}`;
  return 'v0';
}

export function detectBenchmarkVersionAlerts(params: {
  spreadsheetId: string;
  layout?: SheetColumnLayout;
  valsReport?: ValsCheckReport | null;
  aaReport?: AaCheckReport | null;
  trackedVersions: TrackedBenchmarkVersionMap;
}): BenchmarkVersionAlert[] {
  const { layout, valsReport, aaReport, trackedVersions } = params;
  const alerts: BenchmarkVersionAlert[] = [];

  // 1. Vals Index version bump / mixed leftovers detection
  if (valsReport && valsReport.versionLabel) {
    const liveVer = valsReport.versionLabel.trim();
    const trackedVer = trackedVersions.vals?.version?.trim() || null;
    const valsArchives = layout?.archiveColumns?.vals ?? [];
    const latestArchiveVer = valsArchives[0]?.versionTag || null;
    const removedCount = valsReport.removedRows?.length ?? 0;

    const prevVer = trackedVer || latestArchiveVer || decrementMinorVersionGuess(liveVer);
    const archiveExists = valsArchives.some(
      (c) => normalizeVer(c.versionTag) === normalizeVer(prevVer)
    );
    const hasVersionBump =
      Boolean(trackedVer && normalizeVer(trackedVer) !== normalizeVer(liveVer));
    const hasUnackedMixedLeftovers =
      !trackedVer &&
      removedCount >= 5 &&
      (!latestArchiveVer || normalizeVer(latestArchiveVer) !== normalizeVer(liveVer));

    if (hasVersionBump) {
      alerts.push({
        id: `vals:${liveVer}`,
        key: 'vals',
        archiveGroupKey: 'vals',
        labelDe: 'Vals Index',
        labelEn: 'Vals Index',
        previousVersion: prevVer,
        liveVersion: liveVer,
        reasonType: 'version_bump',
        staleRowCount: removedCount,
        archiveColumnAlreadyExists: archiveExists,
        suggestedArchiveHeader: formatArchiveHeaderForBenchmark('vals', prevVer),
        summaryDe: archiveExists
          ? `Vals ist auf ${liveVer} gewechselt (Archivspalte ${prevVer} existiert bereits). ${removedCount} Alt-Zeilen in Vals Raw fehlen in ${liveVer} — bitte bereinigen, bevor neue Werte gemischt werden.`
          : `Vals ist von ${prevVer} auf ${liveVer} gewechselt (${removedCount} bisherige Modelle fehlen in ${liveVer}). Empfohlen: Erst ${prevVer} als Archivspalte einfrieren und Vals Raw für ${liveVer} freiräumen.`,
        summaryEn: archiveExists
          ? `Vals upgraded to ${liveVer} (archive column ${prevVer} already exists). ${removedCount} rows in Vals Raw are not in ${liveVer} — clean up before mixing versions.`
          : `Vals upgraded from ${prevVer} to ${liveVer} (${removedCount} previous models are not in ${liveVer}). Recommended: archive ${prevVer} first and clear stale Vals Raw rows.`,
      });
    } else if (hasUnackedMixedLeftovers) {
      alerts.push({
        id: `vals:${liveVer}`,
        key: 'vals',
        archiveGroupKey: 'vals',
        labelDe: 'Vals Index',
        labelEn: 'Vals Index',
        previousVersion: prevVer,
        liveVersion: liveVer,
        reasonType: 'mixed_leftovers',
        staleRowCount: removedCount,
        archiveColumnAlreadyExists: archiveExists,
        suggestedArchiveHeader: formatArchiveHeaderForBenchmark('vals', prevVer),
        summaryDe: archiveExists
          ? `Vals läuft live auf ${liveVer}, aber in Vals Raw stehen noch ${removedCount} Alt-Werte aus ${prevVer} (Archivspalte ${prevVer} existiert bereits). Bereinige die ${removedCount} Alt-Reste, damit die Imputation sauber auf ${liveVer} fittet.`
          : `Vals läuft live auf ${liveVer}, aber in Vals Raw stehen noch ${removedCount} Modelle außerhalb von ${liveVer}. Archiviere zuerst ${prevVer} und bereinige Vals Raw.`,
        summaryEn: archiveExists
          ? `Vals is live on ${liveVer}, but Vals Raw still holds ${removedCount} leftover values from ${prevVer} (archive column ${prevVer} already exists). Clean them so imputation fits cleanly on ${liveVer}.`
          : `Vals is live on ${liveVer}, but Vals Raw holds ${removedCount} models not in ${liveVer}. Archive ${prevVer} first and clean stale Vals Raw rows.`,
      });
    }
  }

  // 2. AA version bump & mass-drift detection (Intelligence Index, Omniscience, individual AA benchmarks)
  if (aaReport && aaReport.diffs.length > 0) {
    const matchedByMetric = (metric: AaMetricKey) => {
      let matched = 0;
      let changed = 0;
      for (const d of aaReport.diffs) {
        if (!d.sheetRowNumber) continue;
        const md = d.metricDiffs.find((m) => m.metric === metric);
        if (!md) continue;
        if (md.currentScore !== null && md.liveScore !== null && md.currentIsBold !== false) {
          matched += 1;
          if (md.status === 'changed') changed += 1;
        }
      }
      return { matched, changed, ratioPct: matched > 0 ? Math.round((changed / matched) * 100) : 0 };
    };

    const checkAaVersioned = (cfg: {
      key: VersionedBenchmarkKey;
      archiveGroupKey: BenchmarkArchiveGroupKey;
      metric: AaMetricKey;
      labelDe: string;
      labelEn: string;
      liveVersion?: string;
    }) => {
      const stats = matchedByMetric(cfg.metric);
      const liveVer = (cfg.liveVersion || '').trim();
      const trackedVer = trackedVersions[cfg.key]?.version?.trim() || null;
      const existingArchives = layout?.archiveColumns?.[cfg.archiveGroupKey] ?? [];
      const removedForMetric = (aaReport.removedMetrics ?? []).filter(
        (r) => r.metric === cfg.metric
      ).length;

      const hasExplicitBump = Boolean(
        liveVer && trackedVer && normalizeVer(trackedVer) !== normalizeVer(liveVer)
      );
      const hasMassDrift =
        stats.matched >= 15 &&
        stats.ratioPct >= 35 &&
        (!liveVer || !trackedVer || normalizeVer(trackedVer) !== normalizeVer(liveVer));

      if (!hasExplicitBump && !hasMassDrift) return;

      const effectiveLiveVer = liveVer || `vNext`;
      const prevVer =
        trackedVer ||
        (liveVer ? decrementMinorVersionGuess(liveVer) : 'prev');
      const suggestedHeader = formatArchiveHeaderForBenchmark(cfg.key, prevVer);
      const archiveExists = existingArchives.some(
        (c) => normalizeVer(c.versionTag) === normalizeVer(prevVer)
      );

      alerts.push({
        id: `${cfg.key}:${effectiveLiveVer}`,
        key: cfg.key,
        archiveGroupKey: cfg.archiveGroupKey,
        labelDe: cfg.labelDe,
        labelEn: cfg.labelEn,
        previousVersion: prevVer,
        liveVersion: effectiveLiveVer,
        reasonType: hasExplicitBump ? 'version_bump' : 'mass_drift',
        staleRowCount: removedForMetric,
        changedRatioPct: stats.ratioPct,
        archiveColumnAlreadyExists: archiveExists,
        suggestedArchiveHeader: suggestedHeader,
        summaryDe: hasExplicitBump
          ? `${cfg.labelDe} wurde auf ${effectiveLiveVer} aktualisiert (zuvor ${prevVer}; ${stats.changed}/${stats.matched} Werte geändert). Archiviere die bisherigen Raw-Werte in „${suggestedHeader}“, bevor du ${effectiveLiveVer} übernimmst.`
          : `Ungewöhnlich viele Änderungen bei ${cfg.labelDe} (${stats.changed}/${stats.matched} = ${stats.ratioPct} % geändert) — vermutlich ein Benchmark-Update. Empfohlen: Bisherige Raw-Werte zuerst archivieren.`,
        summaryEn: hasExplicitBump
          ? `${cfg.labelEn} updated to ${effectiveLiveVer} (previously ${prevVer}; ${stats.changed}/${stats.matched} values changed). Archive existing Raw values into "${suggestedHeader}" before applying ${effectiveLiveVer}.`
          : `Unusually high drift on ${cfg.labelEn} (${stats.changed}/${stats.matched} = ${stats.ratioPct}% changed) — likely a benchmark update. Consider archiving existing Raw values first.`,
      });
    };

    checkAaVersioned({
      key: 'aa_iq',
      archiveGroupKey: 'iq',
      metric: 'iq',
      labelDe: 'AA Intelligence Index (IQ)',
      labelEn: 'AA Intelligence Index (IQ)',
      liveVersion: aaReport.versionLabels?.iq,
    });
    checkAaVersioned({
      key: 'aa_nonHallu',
      archiveGroupKey: 'nonHallu',
      metric: 'nonHallucination',
      labelDe: 'AA Omniscience (Non-Hallu)',
      labelEn: 'AA Omniscience (Non-Hallu)',
      liveVersion: aaReport.versionLabels?.omniscience,
    });
    checkAaVersioned({
      key: 'aa_science',
      archiveGroupKey: 'science',
      metric: 'accuracy',
      labelDe: 'AA Omniscience (Science)',
      labelEn: 'AA Omniscience (Science)',
      liveVersion: aaReport.versionLabels?.omniscience,
    });
    checkAaVersioned({
      key: 'aa_mmmuPro',
      archiveGroupKey: 'plotReadingOld',
      metric: 'mmmuPro',
      labelDe: 'AA MMMU-Pro',
      labelEn: 'AA MMMU-Pro',
    });
    checkAaVersioned({
      key: 'aa_mlcr',
      archiveGroupKey: 'diagnostics',
      metric: 'mlcr',
      labelDe: 'AA MLCR-AA (Diagnostics)',
      labelEn: 'AA MLCR-AA (Diagnostics)',
    });
    checkAaVersioned({
      key: 'aa_excelAgent',
      archiveGroupKey: 'dataAnalysis',
      metric: 'excelAgent',
      labelDe: 'AA Data Analysis (Excel)',
      labelEn: 'AA Data Analysis (Excel)',
    });
  }

  return alerts;
}

export interface BenchmarkMigrationPlan {
  alert: BenchmarkVersionAlert;
  rawColIndex: number;
  rawColLetter: string;
  archiveHeader: string;
  existingArchiveColIndex: number | null;
  insertAtColIndex: number;
  insertAtColLetter: string;
  rowsToCopyToArchive: Array<{ sheetRowNumber: number; value: number }>;
  staleRawRowsToClear: Array<{ sheetRowNumber: number; displayName: string; value: number }>;
}

function getRawColForVersionedKey(
  layout: SheetColumnLayout,
  key: VersionedBenchmarkKey
): number | null {
  switch (key) {
    case 'vals':
      return layout.colEconLegalRaw ?? layout.colEconLegal ?? null;
    case 'aa_iq':
      return layout.colActCodeReasonRaw ?? layout.colActCodeReason ?? null;
    case 'aa_nonHallu':
      return layout.colNonHallucinationRaw ?? layout.colNonHallucination ?? null;
    case 'aa_science':
      return layout.colScienceKnowledgeRaw ?? layout.colScienceKnowledge ?? null;
    case 'aa_mmmuPro':
      return layout.colMmmuProOldRaw ?? layout.colMmmuProOld ?? null;
    case 'aa_mlcr':
      return layout.colMedReasoningRaw ?? layout.colMedReasoning ?? null;
    case 'aa_excelAgent':
      return layout.colExcelAgentRaw ?? layout.colExcelAgent ?? null;
  }
}

function parseNumericCell(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(',', '.').replace(/%$/, '');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function isFutureOrBlankRow(row: string[] | undefined, layout: SheetColumnLayout): boolean {
  if (!row) return true;
  const label = (row[layout.colNameLabel] || '').trim();
  const modelName = (row[layout.colModelName] || '').trim();
  if (!label && !modelName) return true;
  if (label.includes('🔮') || modelName.includes('🔮')) return true;
  return false;
}

/**
 * Returns the first completely unused column index strictly to the right of all populated columns
 * (including Lookup Tables like BF:BH), so appending a new archive column NEVER shifts any
 * existing columns (`A..BH`) and cannot break `QUERY`, `INDIRECT`, `VLOOKUP`, or Top-30 formulas.
 */
export function findRightmostFreeColIndex(
  rawRows: string[][],
  layout: SheetColumnLayout
): number {
  let maxUsedCol = Math.max(
    layout.colFlag ?? -1,
    layout.colDomain ?? -1,
    layout.colCompany ?? -1,
    layout.colValsV22 ?? -1,
    layout.colValsV21 ?? -1,
    layout.colValsV2 ?? -1
  );
  if (layout.archiveColumns) {
    for (const list of Object.values(layout.archiveColumns)) {
      for (const col of list ?? []) {
        if (col.colIndex > maxUsedCol) maxUsedCol = col.colIndex;
      }
    }
  }
  const headerScanLimit = Math.min(rawRows.length, 6);
  for (let r = 0; r < headerScanLimit; r++) {
    const row = rawRows[r] || [];
    for (let c = row.length - 1; c > maxUsedCol; c--) {
      if ((row[c] || '').trim() !== '') {
        maxUsedCol = c;
        break;
      }
    }
  }
  return maxUsedCol + 1;
}

export function planBenchmarkVersionMigration(params: {
  alert: BenchmarkVersionAlert;
  rawRows: string[][];
  layout: SheetColumnLayout;
  valsReport?: ValsCheckReport | null;
  aaReport?: AaCheckReport | null;
  clearStaleRows: boolean;
}): BenchmarkMigrationPlan {
  const { alert, rawRows, layout, valsReport, aaReport, clearStaleRows } = params;
  const rawColIndex = getRawColForVersionedKey(layout, alert.key);
  if (rawColIndex === null || rawColIndex < 0) {
    throw new Error(`Could not locate Raw column for ${alert.labelEn}.`);
  }

  const archives = layout.archiveColumns?.[alert.archiveGroupKey] ?? [];
  const existingArchive = archives.find(
    (c) =>
      c.header.toLowerCase() === alert.suggestedArchiveHeader.toLowerCase() ||
      (alert.previousVersion &&
        normalizeVer(c.versionTag) === normalizeVer(alert.previousVersion))
  );

  // Reuse existing archive column if present; otherwise append strictly at the far right edge
  // (after BF:BH) so ZERO existing columns shift and no Google Sheets formulas can break.
  const insertAtColIndex = existingArchive
    ? existingArchive.colIndex
    : findRightmostFreeColIndex(rawRows, layout);

  // Collect released rows with numeric Raw values to copy into archive column
  // (if archive column already exists, only fill empty cells — never overwrite already-archived values!)
  const rowsToCopyToArchive: Array<{ sheetRowNumber: number; value: number }> = [];
  const minRow = Math.max(3, layout.historyStartRow);
  for (let r = minRow - 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (isFutureOrBlankRow(row, layout)) continue;
    const val = parseNumericCell(row[rawColIndex]);
    if (val === null) continue;
    if (existingArchive) {
      const existingVal = parseNumericCell(row[existingArchive.colIndex]);
      if (existingVal !== null) continue;
    }
    rowsToCopyToArchive.push({ sheetRowNumber: r + 1, value: val });
  }

  // Collect stale rows to clear from active Raw column (strictly released rows no longer in new live version)
  const staleRawRowsToClear: Array<{
    sheetRowNumber: number;
    displayName: string;
    value: number;
  }> = [];
  if (clearStaleRows) {
    if (alert.key === 'vals' && valsReport?.removedRows) {
      for (const rem of valsReport.removedRows) {
        const row = rawRows[rem.sheetRowNumber - 1];
        if (isFutureOrBlankRow(row, layout)) continue;
        const cur = parseNumericCell(row?.[rawColIndex]);
        if (cur !== null) {
          staleRawRowsToClear.push({
            sheetRowNumber: rem.sheetRowNumber,
            displayName: rem.displayName,
            value: cur,
          });
        }
      }
    } else if (alert.key.startsWith('aa_') && aaReport?.removedMetrics) {
      const metricMap: Record<string, AaMetricKey> = {
        aa_iq: 'iq',
        aa_nonHallu: 'nonHallucination',
        aa_science: 'accuracy',
        aa_mmmuPro: 'mmmuPro',
        aa_mlcr: 'mlcr',
        aa_excelAgent: 'excelAgent',
      };
      const targetMetric = metricMap[alert.key];
      for (const rem of aaReport.removedMetrics) {
        if (rem.metric !== targetMetric) continue;
        const row = rawRows[rem.sheetRowNumber - 1];
        if (isFutureOrBlankRow(row, layout)) continue;
        const cur = parseNumericCell(row?.[rawColIndex]);
        if (cur !== null) {
          staleRawRowsToClear.push({
            sheetRowNumber: rem.sheetRowNumber,
            displayName: rem.displayName,
            value: cur,
          });
        }
      }
    }
  }

  return {
    alert,
    rawColIndex,
    rawColLetter: columnIndexToA1(rawColIndex),
    archiveHeader: existingArchive ? existingArchive.header : alert.suggestedArchiveHeader,
    existingArchiveColIndex: existingArchive ? existingArchive.colIndex : null,
    insertAtColIndex,
    insertAtColLetter: columnIndexToA1(insertAtColIndex),
    rowsToCopyToArchive,
    staleRawRowsToClear,
  };
}

export async function executeBenchmarkVersionMigration(params: {
  spreadsheetId: string;
  sheetId?: number;
  sheetTitle?: string;
  accessToken: string;
  alert: BenchmarkVersionAlert;
  valsReport?: ValsCheckReport | null;
  aaReport?: AaCheckReport | null;
  archiveOldValues: boolean;
  clearStaleRows: boolean;
}): Promise<{
  archivedCount: number;
  clearedCount: number;
  archiveHeader: string;
  archiveColLetter: string;
}> {
  const {
    spreadsheetId,
    accessToken,
    alert,
    valsReport,
    aaReport,
    archiveOldValues,
    clearStaleRows,
  } = params;

  const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken);
  const tab = resolveSheetTab(meta, params.sheetId ?? MAIN_SHEET_GID);
  const liveRows = await fetchSheetValues(spreadsheetId, tab.title, accessToken);
  const liveLayout = detectSheetColumns(liveRows);

  const plan = planBenchmarkVersionMigration({
    alert,
    rawRows: liveRows,
    layout: liveLayout,
    valsReport,
    aaReport,
    clearStaleRows,
  });

  let targetArchiveCol = plan.existingArchiveColIndex;
  const effectiveRawCol = plan.rawColIndex;

  if (archiveOldValues && targetArchiveCol === null) {
    await appendColumnsIfNeeded(
      spreadsheetId,
      tab.sheetId,
      tab.columnCount,
      plan.insertAtColIndex + 1,
      accessToken
    );
    targetArchiveCol = plan.insertAtColIndex;
  }

  const blocks: GridRangeCellBlock[] = [];

  if (archiveOldValues && targetArchiveCol !== null) {
    if (plan.existingArchiveColIndex === null) {
      const groupTitle = alert.key === 'vals' ? 'Vals Index (Archiv)' : 'Benchmark-Archiv';
      blocks.push({
        startRow0Based: 0, // Row 1 group label + Row 2 header
        startCol0Based: targetArchiveCol,
        rows: [[groupTitle], [plan.archiveHeader]],
        bold: true,
      });
    }
    for (const item of plan.rowsToCopyToArchive) {
      blocks.push({
        startRow0Based: item.sheetRowNumber - 1,
        startCol0Based: targetArchiveCol,
        rows: [[item.value]],
        bold: true,
      });
    }
  }

  if (clearStaleRows && plan.staleRawRowsToClear.length > 0) {
    for (const stale of plan.staleRawRowsToClear) {
      blocks.push({
        startRow0Based: stale.sheetRowNumber - 1,
        startCol0Based: effectiveRawCol,
        rows: [[null]],
      });
    }
  }

  if (blocks.length > 0) {
    await batchUpdateCellsGrid(spreadsheetId, tab.sheetId, blocks, accessToken);
  }

  writeTrackedBenchmarkVersion(spreadsheetId, alert.key, alert.liveVersion);

  return {
    archivedCount: archiveOldValues ? plan.rowsToCopyToArchive.length : 0,
    clearedCount: clearStaleRows ? plan.staleRawRowsToClear.length : 0,
    archiveHeader: plan.archiveHeader,
    archiveColLetter: columnIndexToA1(targetArchiveCol ?? plan.insertAtColIndex),
  };
}

export async function clearRemovedSheetCells(params: {
  spreadsheetId: string;
  sheetId?: number;
  sheetTitle?: string;
  accessToken: string;
  cells: Array<{ sheetRowNumber: number; colIndex: number }>;
}): Promise<{ clearedCount: number }> {
  const { spreadsheetId, accessToken, cells } = params;
  if (cells.length === 0) return { clearedCount: 0 };

  const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken);
  const tab = resolveSheetTab(meta, params.sheetId ?? MAIN_SHEET_GID);

  const blocks: GridRangeCellBlock[] = cells.map((c) => ({
    startRow0Based: c.sheetRowNumber - 1,
    startCol0Based: c.colIndex,
    rows: [[null]],
  }));

  await batchUpdateCellsGrid(spreadsheetId, tab.sheetId, blocks, accessToken);
  return { clearedCount: cells.length };
}

export interface ValsArchiveColumnCleanupPlan {
  version: ValsArchiveVersionKey;
  updatedAt: string | null;
  totalSourceModels: number;
  existingColIndex: number | null;
  targetColIndex: number;
  targetColLetter: string;
  isNewColumn: boolean;
  officialCellsToWrite: Array<
    ValsArchiveMatchedRow & {
      currentValue: number | null;
      isChangedOrNew: boolean;
    }
  >;
  changedOrNewCount: number;
  estimateCellsToClear: Array<{
    sheetRowNumber: number;
    displayName: string;
    currentValue: number;
  }>;
  unmatchedModels: ValsArchiveUnmatchedModel[];
}

export interface ValsArchiveCleanupPlan {
  columns: ValsArchiveColumnCleanupPlan[];
  totalOfficialWrites: number;
  totalChangedOrNew: number;
  totalEstimatesToClear: number;
  newColumnsCount: number;
}

/**
 * Builds a complete preview plan for cleaning up Vals archive columns (BB=v2, BC=v2.1, BD=v2.2)
 * by replacing all non-bold hand estimates with official bold vals.ai scores and optionally
 * appending a shift-free `v1` archive column at the far right edge (`BI`, after `BH`).
 */
export function planValsArchiveCleanup(params: {
  backfill: ValsArchiveBackfillResponse;
  rawRows: string[][];
  layout: SheetColumnLayout;
  includeV1: boolean;
}): ValsArchiveCleanupPlan {
  const { backfill, rawRows, layout, includeV1 } = params;
  const existingArchives = layout.archiveColumns?.vals ?? [];
  let nextAppendCol = findRightmostFreeColIndex(rawRows, layout);

  const columns: ValsArchiveColumnCleanupPlan[] = [];
  const minRow = Math.max(3, layout.historyStartRow);

  for (const verPlan of backfill.versions) {
    if (verPlan.version === 'v1' && !includeV1) continue;

    const existing = existingArchives.find(
      (c) => normalizeVer(c.versionTag) === normalizeVer(verPlan.version)
    );
    const isNewColumn = !existing;
    const targetColIndex = existing ? existing.colIndex : nextAppendCol++;
    const targetColLetter = columnIndexToA1(targetColIndex);

    const matchedRowSet = new Set<number>();
    const officialCellsToWrite: ValsArchiveColumnCleanupPlan['officialCellsToWrite'] = [];
    let changedOrNewCount = 0;

    for (const m of verPlan.matchedRows) {
      const row = rawRows[m.sheetRowNumber - 1];
      if (isFutureOrBlankRow(row, layout)) continue;
      matchedRowSet.add(m.sheetRowNumber);
      const currentValue = existing ? parseNumericCell(row?.[existing.colIndex]) : null;
      const isChangedOrNew =
        currentValue === null || Math.abs(currentValue - m.score) >= 0.01;
      if (isChangedOrNew) changedOrNewCount += 1;
      officialCellsToWrite.push({
        ...m,
        currentValue,
        isChangedOrNew,
      });
    }

    const estimateCellsToClear: ValsArchiveColumnCleanupPlan['estimateCellsToClear'] = [];
    if (existing) {
      for (let r = minRow - 1; r < rawRows.length; r++) {
        const sheetRowNumber = r + 1;
        if (matchedRowSet.has(sheetRowNumber)) continue;
        const row = rawRows[r];
        if (isFutureOrBlankRow(row, layout)) continue;
        const val = parseNumericCell(row[existing.colIndex]);
        if (val === null) continue;
        const displayName =
          (row[layout.colModelName] || row[layout.colNameLabel] || `Zeile ${sheetRowNumber}`).trim();
        estimateCellsToClear.push({
          sheetRowNumber,
          displayName,
          currentValue: val,
        });
      }
    }

    columns.push({
      version: verPlan.version,
      updatedAt: verPlan.updatedAt,
      totalSourceModels: verPlan.totalSourceModels,
      existingColIndex: existing ? existing.colIndex : null,
      targetColIndex,
      targetColLetter,
      isNewColumn,
      officialCellsToWrite,
      changedOrNewCount,
      estimateCellsToClear,
      unmatchedModels: verPlan.unmatchedModels,
    });
  }

  return {
    columns,
    totalOfficialWrites: columns.reduce((s, c) => s + c.officialCellsToWrite.length, 0),
    totalChangedOrNew: columns.reduce((s, c) => s + c.changedOrNewCount, 0),
    totalEstimatesToClear: columns.reduce((s, c) => s + c.estimateCellsToClear.length, 0),
    newColumnsCount: columns.filter((c) => c.isNewColumn).length,
  };
}

export async function executeValsArchiveCleanup(params: {
  spreadsheetId: string;
  sheetId?: number;
  accessToken: string;
  backfill: ValsArchiveBackfillResponse;
  includeV1: boolean;
}): Promise<{
  writtenCells: number;
  clearedCells: number;
  createdColumns: Array<{ version: string; colLetter: string }>;
}> {
  const { spreadsheetId, accessToken, backfill, includeV1 } = params;
  const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken);
  const tab = resolveSheetTab(meta, params.sheetId ?? MAIN_SHEET_GID);
  const liveRows = await fetchSheetValues(spreadsheetId, tab.title, accessToken);
  const liveLayout = detectSheetColumns(liveRows);

  const plan = planValsArchiveCleanup({
    backfill,
    rawRows: liveRows,
    layout: liveLayout,
    includeV1,
  });

  const maxTargetCol = plan.columns.reduce((m, c) => Math.max(m, c.targetColIndex), -1);
  if (maxTargetCol >= tab.columnCount) {
    await appendColumnsIfNeeded(
      spreadsheetId,
      tab.sheetId,
      tab.columnCount,
      maxTargetCol + 1,
      accessToken
    );
  }

  const blocks: GridRangeCellBlock[] = [];
  const createdColumns: Array<{ version: string; colLetter: string }> = [];

  for (const colPlan of plan.columns) {
    if (colPlan.isNewColumn) {
      createdColumns.push({ version: colPlan.version, colLetter: colPlan.targetColLetter });
      blocks.push({
        startRow0Based: 0, // Row 1 group label + Row 2 version header
        startCol0Based: colPlan.targetColIndex,
        rows: [['Vals Index (Archiv)'], [colPlan.version]],
        bold: true,
      });
    }

    for (const cell of colPlan.officialCellsToWrite) {
      blocks.push({
        startRow0Based: cell.sheetRowNumber - 1,
        startCol0Based: colPlan.targetColIndex,
        rows: [[cell.score]],
        bold: true,
      });
    }

    for (const stale of colPlan.estimateCellsToClear) {
      blocks.push({
        startRow0Based: stale.sheetRowNumber - 1,
        startCol0Based: colPlan.targetColIndex,
        rows: [[null]],
        bold: false,
      });
    }
  }

  if (blocks.length > 0) {
    await batchUpdateCellsGrid(spreadsheetId, tab.sheetId, blocks, accessToken);
  }

  return {
    writtenCells: plan.totalOfficialWrites,
    clearedCells: plan.totalEstimatesToClear,
    createdColumns,
  };
}

