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
  insertColumnsBatch,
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

export type TrackedVersionSource = 'auto_seed' | 'user_ack' | 'migrated';

export interface TrackedBenchmarkVersionRecord {
  version: string;
  updatedAt: string;
  source?: TrackedVersionSource;
  ackedFromVersion?: string;
}

export type TrackedBenchmarkVersionMap = Partial<
  Record<VersionedBenchmarkKey, TrackedBenchmarkVersionRecord>
>;

const TRACKED_VERSIONS_PREFIX = 'science_ai_benchmark_versions_v1:';
const TRACKED_VERSIONS_LATEST_KEY = 'science_ai_benchmark_versions_latest_v1';
const KEPT_REMOVED_PREFIX = 'science_ai_kept_removed_cells_v1:';

export function readGlobalTrackedBenchmarkFallback(
  key: VersionedBenchmarkKey,
  hardDefault: string
): string {
  if (typeof window === 'undefined') return hardDefault;
  try {
    const raw = window.localStorage.getItem(TRACKED_VERSIONS_LATEST_KEY);
    if (!raw) return hardDefault;
    const parsed = JSON.parse(raw) as TrackedBenchmarkVersionMap;
    const val = parsed?.[key]?.version?.trim();
    return val || hardDefault;
  } catch {
    return hardDefault;
  }
}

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
  version: string,
  options?: { source?: TrackedVersionSource; ackedFromVersion?: string }
): TrackedBenchmarkVersionMap {
  const current = readTrackedBenchmarkVersions(spreadsheetId);
  const record: TrackedBenchmarkVersionRecord = {
    version: version.trim(),
    updatedAt: new Date().toISOString(),
    source: options?.source ?? 'migrated',
    ...(options?.ackedFromVersion ? { ackedFromVersion: options.ackedFromVersion.trim() } : {}),
  };
  const next: TrackedBenchmarkVersionMap = {
    ...current,
    [key]: record,
  };
  if (typeof window !== 'undefined') {
    if (spreadsheetId) {
      try {
        window.localStorage.setItem(
          `${TRACKED_VERSIONS_PREFIX}${spreadsheetId}`,
          JSON.stringify(next)
        );
      } catch {
        // Ignore storage quota errors
      }
    }
    try {
      const latestRaw = window.localStorage.getItem(TRACKED_VERSIONS_LATEST_KEY);
      const parsedLatest = latestRaw ? JSON.parse(latestRaw) : null;
      const latest: TrackedBenchmarkVersionMap =
        parsedLatest && typeof parsedLatest === 'object' ? parsedLatest : {};
      window.localStorage.setItem(
        TRACKED_VERSIONS_LATEST_KEY,
        JSON.stringify({ ...latest, [key]: record })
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

/**
 * Canonicalizes version tags so trailing `.0` segments compare equal
 * (e.g. "v5" === "v5.0" === "5.0.0", while "v5" !== "v5.1" and "v5.0.2" !== "v5.1").
 */
export function canonicalizeBenchmarkVersion(v: string | null | undefined): string {
  const cleaned = normalizeVer(v).replace(/^v/, '');
  const m = cleaned.match(/^(\d+(?:\.\d+)*)$/);
  if (!m) return cleaned;
  const parts = m[1].split('.').map((p) => String(parseInt(p, 10)));
  while (parts.length > 1 && parts[parts.length - 1] === '0') {
    parts.pop();
  }
  return parts.join('.');
}

export function areBenchmarkVersionsEquivalent(
  a: string | null | undefined,
  b: string | null | undefined
): boolean {
  const ca = canonicalizeBenchmarkVersion(a);
  const cb = canonicalizeBenchmarkVersion(b);
  return Boolean(ca && cb && ca === cb);
}

function getSourcesAndNotesRowIndices(rows: string[][] | undefined): number[] {
  if (!Array.isArray(rows) || rows.length === 0) return [];
  const indices: number[] = [];
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    let lead = '';
    for (let c = 0; c < Math.min(6, row.length); c++) {
      lead += ` ${row[c] || ''}`;
    }
    const low = lead.toLowerCase();
    if (
      low.includes('sources & notes') ||
      (low.includes('current') && low.includes('history'))
    ) {
      indices.push(r);
    }
  }
  return indices;
}

function extractVersionTokenFromText(text: string | undefined): string | null {
  if (!text) return null;
  const match = text.match(/\bv(\d+(?:\.\d+)*)\b/i);
  return match ? `v${match[1]}`.toLowerCase() : null;
}

function getPrimaryColForVersionedKey(
  layout: SheetColumnLayout,
  key: VersionedBenchmarkKey
): number | null {
  switch (key) {
    case 'vals':
      return layout.colEconLegal >= 0 ? layout.colEconLegal : null;
    case 'aa_iq':
      return layout.colActCodeReason >= 0 ? layout.colActCodeReason : null;
    case 'aa_nonHallu':
      return layout.colNonHallucination >= 0 ? layout.colNonHallucination : null;
    case 'aa_science':
      return layout.colScienceKnowledge >= 0 ? layout.colScienceKnowledge : null;
    case 'aa_mmmuPro':
      return layout.colMmmuProOld >= 0 ? layout.colMmmuProOld : null;
    case 'aa_mlcr':
      return layout.colMedReasoning >= 0 ? layout.colMedReasoning : null;
    case 'aa_excelAgent':
      return layout.colExcelAgent >= 0 ? layout.colExcelAgent : null;
  }
}

/**
 * Extracts the benchmark versions explicitly recorded inside the Sheet's "Sources & Notes"
 * row(s) — e.g. "AA-Inteligence-Index v5" / "AA-Intelligence-Index v5 (Raw)" -> { aa_iq: "v5" }.
 */
export function extractSheetBenchmarkVersions(
  rawRows: string[][] | undefined,
  layout: SheetColumnLayout | undefined
): Partial<Record<VersionedBenchmarkKey, string>> {
  const result: Partial<Record<VersionedBenchmarkKey, string>> = {};
  if (!rawRows || !layout) return result;
  const rowIndices = getSourcesAndNotesRowIndices(rawRows);
  if (rowIndices.length === 0) return result;

  const keys: VersionedBenchmarkKey[] = [
    'aa_iq',
    'aa_nonHallu',
    'aa_science',
    'vals',
    'aa_mmmuPro',
    'aa_mlcr',
    'aa_excelAgent',
  ];

  for (const key of keys) {
    const rawCol = getRawColForVersionedKey(layout, key);
    const mainCol = getPrimaryColForVersionedKey(layout, key);
    for (const rIdx of rowIndices) {
      const row = rawRows[rIdx];
      if (!row) continue;
      const rawVer = rawCol !== null ? extractVersionTokenFromText(row[rawCol]) : null;
      const mainVer = mainCol !== null ? extractVersionTokenFromText(row[mainCol]) : null;
      const found = rawVer || mainVer;
      if (found) {
        result[key] = found;
        break;
      }
    }
  }
  return result;
}

function formatArchiveHeaderForBenchmark(
  key: VersionedBenchmarkKey,
  oldVersion: string
): string {
  const clean = oldVersion.trim().replace(/^v?/i, 'v');
  // Display bare major version nicely as "v5.0" for archive clarity when paired with e.g. v5.1
  const ver = /^v\d+$/i.test(clean) ? `${clean}.0` : clean;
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
  const m = liveVersion.trim().match(/^v?(\d+)(?:\.(\d+))?(?:\.(\d+))?$/i);
  if (!m) return 'old';
  const maj = Number(m[1]);
  const min = m[2] !== undefined ? Number(m[2]) : 0;
  if (min > 0) return `v${maj}.${min - 1}`;
  if (maj > 1) return `v${maj - 1}`;
  return 'v0';
}

function isTransitionExplicitlyAcknowledged(
  record: TrackedBenchmarkVersionRecord | undefined,
  liveVer: string,
  sheetVer: string | null
): boolean {
  if (!record || !areBenchmarkVersionsEquivalent(record.version, liveVer)) {
    return false;
  }
  if (record.source === 'user_ack') {
    if (!sheetVer) return true;
    return !record.ackedFromVersion || areBenchmarkVersionsEquivalent(record.ackedFromVersion, sheetVer);
  }
  if (record.source === 'migrated') {
    return !sheetVer || areBenchmarkVersionsEquivalent(sheetVer, liveVer);
  }
  // Legacy/poisoned auto_seed entries MUST NOT suppress a real Sheet-vs-Live mismatch
  return !sheetVer;
}

export function detectBenchmarkVersionAlerts(params: {
  spreadsheetId: string;
  rawRows?: string[][];
  layout?: SheetColumnLayout;
  valsReport?: ValsCheckReport | null;
  aaReport?: AaCheckReport | null;
  trackedVersions: TrackedBenchmarkVersionMap;
}): BenchmarkVersionAlert[] {
  const { rawRows, layout, valsReport, aaReport, trackedVersions } = params;
  const alerts: BenchmarkVersionAlert[] = [];
  const sheetVersions = extractSheetBenchmarkVersions(rawRows, layout);

  // 1. Vals Index version bump / mixed leftovers detection
  if (valsReport && valsReport.versionLabel) {
    const liveVer = valsReport.versionLabel.trim();
    const sheetVer = sheetVersions.vals || null;
    const trackedRec = trackedVersions.vals;
    const trackedVer = trackedRec?.version?.trim() || null;
    const valsArchives = layout?.archiveColumns?.vals ?? [];
    const latestArchiveVer = valsArchives[0]?.versionTag || null;
    const removedCount = valsReport.removedRows?.length ?? 0;

    const prevVer = sheetVer || trackedVer || latestArchiveVer || decrementMinorVersionGuess(liveVer);
    const archiveExists = valsArchives.some((c) =>
      areBenchmarkVersionsEquivalent(c.versionTag, prevVer)
    );
    const hasSheetMismatch = Boolean(
      sheetVer && !areBenchmarkVersionsEquivalent(sheetVer, liveVer)
    );
    const hasTrackedMismatch = Boolean(
      !sheetVer && trackedVer && !areBenchmarkVersionsEquivalent(trackedVer, liveVer)
    );
    const hasVersionBump =
      (hasSheetMismatch || hasTrackedMismatch) &&
      !isTransitionExplicitlyAcknowledged(trackedRec, liveVer, sheetVer);
    const hasUnackedMixedLeftovers =
      !sheetVer &&
      !trackedVer &&
      removedCount >= 5 &&
      (!latestArchiveVer || !areBenchmarkVersionsEquivalent(latestArchiveVer, liveVer));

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
  if (aaReport) {
    const matchedByMetric = (metric: AaMetricKey) => {
      let matched = 0;
      let changed = 0;
      for (const d of aaReport.diffs ?? []) {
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
      const sheetVer = sheetVersions[cfg.key] || null;
      const trackedRec = trackedVersions[cfg.key];
      const trackedVer = trackedRec?.version?.trim() || null;
      const existingArchives = layout?.archiveColumns?.[cfg.archiveGroupKey] ?? [];
      const removedForMetric = (aaReport.removedMetrics ?? []).filter(
        (r) => r.metric === cfg.metric
      ).length;

      const explicitlyAcked = liveVer
        ? isTransitionExplicitlyAcknowledged(trackedRec, liveVer, sheetVer)
        : false;
      const hasSheetBump = Boolean(
        liveVer && sheetVer && !areBenchmarkVersionsEquivalent(sheetVer, liveVer) && !explicitlyAcked
      );
      const hasTrackedBump = Boolean(
        liveVer && !sheetVer && trackedVer && !areBenchmarkVersionsEquivalent(trackedVer, liveVer) && !explicitlyAcked
      );
      const hasExplicitBump = hasSheetBump || hasTrackedBump;
      const hasMassDrift =
        stats.matched >= 15 &&
        stats.ratioPct >= 35 &&
        !explicitlyAcked &&
        (!liveVer || !sheetVer || !areBenchmarkVersionsEquivalent(sheetVer, liveVer));

      if (!hasExplicitBump && !hasMassDrift) return;

      const effectiveLiveVer = liveVer || `vNext`;
      const prevVer =
        sheetVer ||
        trackedVer ||
        (liveVer ? decrementMinorVersionGuess(liveVer) : 'prev');
      const suggestedHeader = formatArchiveHeaderForBenchmark(cfg.key, prevVer);
      const archiveExists = existingArchives.some((c) =>
        areBenchmarkVersionsEquivalent(c.versionTag, prevVer)
      );
      const diffPartDe =
        stats.matched > 0 ? `; ${stats.changed}/${stats.matched} = ${stats.ratioPct} % geändert` : '';
      const diffPartEn =
        stats.matched > 0 ? `; ${stats.changed}/${stats.matched} = ${stats.ratioPct}% changed` : '';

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
        changedRatioPct: stats.matched > 0 ? stats.ratioPct : undefined,
        archiveColumnAlreadyExists: archiveExists,
        suggestedArchiveHeader: suggestedHeader,
        summaryDe: hasExplicitBump
          ? `${cfg.labelDe} läuft live auf ${effectiveLiveVer} (Sheet: ${prevVer}${diffPartDe}). Archiviere zuerst die bisherigen Raw-Werte in einer neuen Archiv-Brückenspalte „${suggestedHeader}“, bevor du ${effectiveLiveVer} übernimmst.`
          : `Ungewöhnlich viele Änderungen bei ${cfg.labelDe} (${stats.changed}/${stats.matched} = ${stats.ratioPct} % geändert) — vermutlich ein Benchmark-Update. Empfohlen: Bisherige Raw-Werte zuerst in „${suggestedHeader}“ archivieren.`,
        summaryEn: hasExplicitBump
          ? `${cfg.labelEn} is live on ${effectiveLiveVer} (Sheet: ${prevVer}${diffPartEn}). Archive existing Raw values into a new bridge column "${suggestedHeader}" before applying ${effectiveLiveVer}.`
          : `Unusually high drift on ${cfg.labelEn} (${stats.changed}/${stats.matched} = ${stats.ratioPct}% changed) — likely a benchmark update. Consider archiving existing Raw values into "${suggestedHeader}" first.`,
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

export interface SourcesLabelUpdateItem {
  rowNumber1Based: number;
  colIndex: number;
  colLetter: string;
  before: string;
  after: string;
}

export interface BenchmarkMigrationPlan {
  alert: BenchmarkVersionAlert;
  rawColIndex: number;
  rawColLetter: string;
  archiveHeader: string;
  existingArchiveColIndex: number | null;
  insertAtColIndex: number;
  insertAtColLetter: string;
  writeGroupHeader?: boolean;
  archiveGroupTitle?: string;
  requiresColumnInsert?: boolean;
  archiveRow33Label?: string;
  rowsToCopyToArchive: Array<{ sheetRowNumber: number; value: number }>;
  staleRawRowsToClear: Array<{ sheetRowNumber: number; displayName: string; value: number }>;
  sourcesLabelUpdates: SourcesLabelUpdateItem[];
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

function isBottomFooterOrSummaryRow(
  row: string[] | undefined,
  layout: SheetColumnLayout
): boolean {
  if (!row) return false;
  const label = (row[layout.colNameLabel] || '').trim();
  const modelName = (row[layout.colModelName] || '').trim();
  const aaName =
    layout.colAaModelName !== undefined ? (row[layout.colAaModelName] || '').trim() : '';
  const creatorLow = (row[layout.colCreatorYear] || '').trim().toLowerCase();
  const firstScoreLow = (row[layout.colActCodeReason] || '').trim().toLowerCase();
  const isSourcesFooter =
    creatorLow.includes('sources & notes') ||
    creatorLow === 'how to read this' ||
    firstScoreLow.startsWith('aa-intel');
  const isSummaryStatRow =
    !modelName &&
    !aaName &&
    /^(min|mean|median|max|count|avg|average|sum|std|stdev|sd)$/i.test(label);
  return isSourcesFooter || isSummaryStatRow;
}

function isFutureOrBlankRow(row: string[] | undefined, layout: SheetColumnLayout): boolean {
  if (!row) return true;
  const label = (row[layout.colNameLabel] || '').trim();
  const modelName = (row[layout.colModelName] || '').trim();
  if (!label && !modelName) return true;
  if (label.includes('🔮') || modelName.includes('🔮')) return true;
  const creatorYear = (row[layout.colCreatorYear] || '').trim();
  const storyline = (row[layout.colStoryline] || '').trim();
  if (
    /\b(est\.|forecast|rumor|prognose)\b/i.test(creatorYear) ||
    /^\s*\[(prognose|forecast|rumor)\]/i.test(storyline)
  ) {
    return true;
  }
  if (isBottomFooterOrSummaryRow(row, layout)) return true;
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

export interface ArchiveInsertTarget {
  colIndex: number;
  writeGroupHeader: boolean;
  groupTitle: string;
  requiresColumnInsert: boolean;
  mirrorRow33FromCol?: number;
}

function isHeaderColBlank(rawRows: string[][], colIdx: number): boolean {
  if (colIdx < 0) return false;
  const rowsToCheck = [0, 1, 2, 3, 4, 5, 32];
  for (const r of rowsToCheck) {
    if ((rawRows[r]?.[colIdx] || '').trim() !== '') return false;
  }
  return true;
}

function findLookupTableStartCol(rawRows: string[][], layout: SheetColumnLayout): number {
  const c = layout.colCompany;
  if (typeof c === 'number' && c >= 0) {
    const r0 = (rawRows[0]?.[c] || '').trim().toLowerCase();
    const r1 = (rawRows[1]?.[c] || '').trim().toLowerCase();
    if (r0.includes('favicon') || r0.includes('lookup') || r1 === 'company') {
      return c;
    }
  }
  const row0 = rawRows[0] || [];
  for (let i = 0; i < row0.length; i++) {
    const h = (row0[i] || '').trim().toLowerCase();
    if (h.includes('favicon') && h.includes('lookup')) return i;
  }
  return -1;
}

/**
 * Resolves the exact column where a new archive column should be inserted so it lands directly
 * next to its matching archive group (e.g. IQ v5.1 right after IQ v5.0, Vals v2.3 right after v2.2,
 * or a new benchmark group right at the end of "Benchmark-Archiv").
 */
export function findArchiveInsertColIndex(
  rawRows: string[][],
  layout: SheetColumnLayout,
  archiveGroupKey: BenchmarkArchiveGroupKey
): ArchiveInsertTarget {
  const groupTitle = archiveGroupKey === 'vals' ? 'Vals Index (Archiv)' : 'Benchmark-Archiv';
  const maxPopulated = findRightmostFreeColIndex(rawRows, layout) - 1;
  const lookupStart = findLookupTableStartCol(rawRows, layout);
  const beforeLookupSpacer =
    lookupStart > 0 && isHeaderColBlank(rawRows, lookupStart - 1) ? lookupStart - 1 : lookupStart;

  // 1. Same archive group already exists -> insert immediately after its rightmost column
  const sameGroupCols = layout.archiveColumns?.[archiveGroupKey] ?? [];
  if (sameGroupCols.length > 0) {
    const rightmost = Math.max(...sameGroupCols.map((c) => c.colIndex));
    const colIndex = rightmost + 1;
    return {
      colIndex,
      writeGroupHeader: false,
      groupTitle,
      requiresColumnInsert: colIndex <= maxPopulated,
      mirrorRow33FromCol: rightmost,
    };
  }

  // 2. New Vals archive group -> keep immediately before Lookup Table (preserving empty spacer)
  if (archiveGroupKey === 'vals') {
    if (beforeLookupSpacer >= 0) {
      return {
        colIndex: beforeLookupSpacer,
        writeGroupHeader: true,
        groupTitle,
        requiresColumnInsert: beforeLookupSpacer <= maxPopulated,
      };
    }
    return {
      colIndex: findRightmostFreeColIndex(rawRows, layout),
      writeGroupHeader: true,
      groupTitle,
      requiresColumnInsert: false,
    };
  }

  // 3. New non-Vals benchmark archive group -> append at the end of the existing "Benchmark-Archiv" block
  const otherArchiveCols: number[] = [];
  if (layout.archiveColumns) {
    for (const [k, list] of Object.entries(layout.archiveColumns)) {
      if (k === 'vals' || !list) continue;
      for (const col of list) otherArchiveCols.push(col.colIndex);
    }
  }
  if (otherArchiveCols.length > 0) {
    const rightmost = Math.max(...otherArchiveCols);
    const colIndex = rightmost + 1;
    return {
      colIndex,
      writeGroupHeader: false,
      groupTitle,
      requiresColumnInsert: colIndex <= maxPopulated,
      mirrorRow33FromCol: rightmost,
    };
  }

  const row0 = rawRows[0] || [];
  const benchArchStart = row0.findIndex((cell) =>
    (cell || '').trim().toLowerCase().includes('benchmark-archiv')
  );
  if (benchArchStart >= 0) {
    let endCol = benchArchStart;
    for (let c = benchArchStart + 1; c < row0.length; c++) {
      if ((row0[c] || '').trim() !== '') break;
      if ((rawRows[1]?.[c] || '').trim() === '') break;
      endCol = c;
    }
    const colIndex = endCol + 1;
    return {
      colIndex,
      writeGroupHeader: false,
      groupTitle,
      requiresColumnInsert: colIndex <= maxPopulated,
      mirrorRow33FromCol: endCol,
    };
  }

  const valsGroupCols = layout.archiveColumns?.vals ?? [];
  if (valsGroupCols.length > 0) {
    const leftmostVals = Math.min(...valsGroupCols.map((c) => c.colIndex));
    return {
      colIndex: leftmostVals,
      writeGroupHeader: true,
      groupTitle,
      requiresColumnInsert: true,
    };
  }

  if (beforeLookupSpacer >= 0) {
    return {
      colIndex: beforeLookupSpacer,
      writeGroupHeader: true,
      groupTitle,
      requiresColumnInsert: beforeLookupSpacer <= maxPopulated,
    };
  }

  return {
    colIndex: findRightmostFreeColIndex(rawRows, layout),
    writeGroupHeader: true,
    groupTitle,
    requiresColumnInsert: false,
  };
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
        areBenchmarkVersionsEquivalent(c.versionTag, alert.previousVersion))
  );

  // Reuse existing archive column if present; otherwise insert directly next to its matching
  // archive group (shifting downstream columns and standard Sheets formulas in lockstep).
  const insertTarget: ArchiveInsertTarget | null = existingArchive
    ? null
    : findArchiveInsertColIndex(rawRows, layout, alert.archiveGroupKey);
  const insertAtColIndex = existingArchive
    ? existingArchive.colIndex
    : insertTarget!.colIndex;

  let archiveRow33Label: string | undefined;
  if (
    insertTarget &&
    insertTarget.mirrorRow33FromCol !== undefined &&
    (rawRows[32]?.[insertTarget.mirrorRow33FromCol] || '').trim() !== ''
  ) {
    const mainCol = getPrimaryColForVersionedKey(layout, alert.key);
    const mainR33 = mainCol !== null ? (rawRows[32]?.[mainCol] || '').trim() : '';
    const rawR33 = (rawRows[32]?.[rawColIndex] || '').trim();
    const preferred = mainR33 && !mainR33.startsWith('=') ? mainR33 : rawR33;
    const cleaned = preferred.replace(/\s*\(raw\)\s*$/i, '').trim();
    if (cleaned && !cleaned.startsWith('=')) {
      archiveRow33Label = cleaned;
    }
  }

  // Collect released rows with numeric Raw values to copy into archive column
  // (if archive column already exists, only fill empty cells — never overwrite already-archived values!)
  const rowsToCopyToArchive: Array<{ sheetRowNumber: number; value: number }> = [];
  const minRow = Math.max(3, layout.historyStartRow);
  let seenFirstReleased = false;
  for (let r = minRow - 1; r < rawRows.length; r++) {
    const row = rawRows[r];
    if (seenFirstReleased && isBottomFooterOrSummaryRow(row, layout)) break;
    if (isFutureOrBlankRow(row, layout)) continue;
    seenFirstReleased = true;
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

  // Collect "Sources & Notes" header label updates (e.g. v5 -> v5.1) — skip formula cells
  const sourcesLabelUpdates: SourcesLabelUpdateItem[] = [];
  if (alert.reasonType === 'version_bump' && /^v\d+(?:\.\d+)*$/i.test(alert.liveVersion)) {
    const targetVer = alert.liveVersion.trim().toLowerCase();
    const mainCol = getPrimaryColForVersionedKey(layout, alert.key);
    const colsToCheck = [
      ...(mainCol !== null && mainCol >= 0 ? [mainCol] : []),
      ...(rawColIndex !== mainCol ? [rawColIndex] : []),
    ];
    for (const rIdx of getSourcesAndNotesRowIndices(rawRows)) {
      const row = rawRows[rIdx];
      if (!row) continue;
      for (const cIdx of colsToCheck) {
        const before = (row[cIdx] || '').trim();
        if (!before || before.startsWith('=')) continue;
        const found = extractVersionTokenFromText(before);
        if (!found || areBenchmarkVersionsEquivalent(found, targetVer)) continue;
        const after = before.replace(/\bv\d+(?:\.\d+)*\b/i, targetVer);
        if (after !== before) {
          sourcesLabelUpdates.push({
            rowNumber1Based: rIdx + 1,
            colIndex: cIdx,
            colLetter: columnIndexToA1(cIdx),
            before,
            after,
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
    writeGroupHeader: insertTarget ? insertTarget.writeGroupHeader : false,
    archiveGroupTitle:
      insertTarget?.groupTitle ??
      (alert.key === 'vals' ? 'Vals Index (Archiv)' : 'Benchmark-Archiv'),
    requiresColumnInsert: insertTarget ? insertTarget.requiresColumnInsert : false,
    ...(archiveRow33Label ? { archiveRow33Label } : {}),
    rowsToCopyToArchive,
    staleRawRowsToClear,
    sourcesLabelUpdates,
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
  updateSourcesLabels?: boolean;
}): Promise<{
  archivedCount: number;
  clearedCount: number;
  updatedLabelCount: number;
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
    updateSourcesLabels = true,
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

  // Fetch FORMULA render option strictly when updating Sources & Notes so we never overwrite a formula
  let safeLabelUpdates: SourcesLabelUpdateItem[] = [];
  if (updateSourcesLabels && plan.sourcesLabelUpdates.length > 0) {
    try {
      const formulaRows = await fetchSheetValues(
        spreadsheetId,
        tab.title,
        accessToken,
        'FORMULA'
      );
      safeLabelUpdates = plan.sourcesLabelUpdates.filter((u) => {
        const rawFormula = String(formulaRows[u.rowNumber1Based - 1]?.[u.colIndex] ?? '').trim();
        return rawFormula !== '' && !rawFormula.startsWith('=');
      });
    } catch {
      // Only update the top divider row safely if FORMULA lookup fails
      safeLabelUpdates = plan.sourcesLabelUpdates.slice(0, 2);
    }
  }

  let targetArchiveCol = plan.existingArchiveColIndex;
  let effectiveRawCol = plan.rawColIndex;
  let shiftedLabelUpdates = safeLabelUpdates;

  if (archiveOldValues && targetArchiveCol === null) {
    if (plan.requiresColumnInsert) {
      await insertColumnsBatch(
        spreadsheetId,
        tab.sheetId,
        [{ insertAtCol0Based: plan.insertAtColIndex, count: 1 }],
        accessToken
      );
      if (plan.insertAtColIndex <= effectiveRawCol) {
        effectiveRawCol += 1;
      }
      shiftedLabelUpdates = safeLabelUpdates.map((u) =>
        u.colIndex >= plan.insertAtColIndex
          ? { ...u, colIndex: u.colIndex + 1, colLetter: columnIndexToA1(u.colIndex + 1) }
          : u
      );
    } else {
      await appendColumnsIfNeeded(
        spreadsheetId,
        tab.sheetId,
        tab.columnCount,
        plan.insertAtColIndex + 1,
        accessToken
      );
    }
    targetArchiveCol = plan.insertAtColIndex;
  }

  const blocks: GridRangeCellBlock[] = [];

  if (archiveOldValues && targetArchiveCol !== null) {
    if (plan.existingArchiveColIndex === null) {
      const groupTitle =
        plan.archiveGroupTitle ??
        (alert.key === 'vals' ? 'Vals Index (Archiv)' : 'Benchmark-Archiv');
      if (plan.writeGroupHeader !== false) {
        blocks.push({
          startRow0Based: 0, // Row 1 group label + Row 2 header
          startCol0Based: targetArchiveCol,
          rows: [[groupTitle], [plan.archiveHeader]],
          bold: true,
        });
      } else {
        blocks.push({
          startRow0Based: 1, // Row 2 header only (stays neatly inside existing group block)
          startCol0Based: targetArchiveCol,
          rows: [[plan.archiveHeader]],
          bold: true,
        });
      }
      if (plan.archiveRow33Label) {
        blocks.push({
          startRow0Based: 32, // Row 33 source note matching adjacent archive columns
          startCol0Based: targetArchiveCol,
          rows: [[plan.archiveRow33Label]],
        });
      }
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

  for (const labelUpd of shiftedLabelUpdates) {
    blocks.push({
      startRow0Based: labelUpd.rowNumber1Based - 1,
      startCol0Based: labelUpd.colIndex,
      rows: [[labelUpd.after]],
    });
  }

  if (blocks.length > 0) {
    await batchUpdateCellsGrid(spreadsheetId, tab.sheetId, blocks, accessToken);
  }

  writeTrackedBenchmarkVersion(spreadsheetId, alert.key, alert.liveVersion, {
    source: 'migrated',
  });

  return {
    archivedCount: archiveOldValues ? plan.rowsToCopyToArchive.length : 0,
    clearedCount: clearStaleRows ? plan.staleRawRowsToClear.length : 0,
    updatedLabelCount: shiftedLabelUpdates.length,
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
  requiresColumnInsert?: boolean;
  writeGroupHeader?: boolean;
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
 * Builds a complete preview plan for cleaning up Vals archive columns
 * by replacing all non-bold hand estimates with official bold vals.ai scores and optionally
 * placing any missing archive version column neatly inside "Vals Index (Archiv)" (before the Lookup Table).
 */
export function planValsArchiveCleanup(params: {
  backfill: ValsArchiveBackfillResponse;
  rawRows: string[][];
  layout: SheetColumnLayout;
  includeV1: boolean;
}): ValsArchiveCleanupPlan {
  const { backfill, rawRows, layout, includeV1 } = params;
  const existingArchives = layout.archiveColumns?.vals ?? [];
  const baseInsertTarget = findArchiveInsertColIndex(rawRows, layout, 'vals');
  let newColOffset = 0;

  const columns: ValsArchiveColumnCleanupPlan[] = [];
  const minRow = Math.max(3, layout.historyStartRow);

  for (const verPlan of backfill.versions) {
    if (verPlan.version === 'v1' && !includeV1) continue;

    const existing = existingArchives.find(
      (c) => normalizeVer(c.versionTag) === normalizeVer(verPlan.version)
    );
    const isNewColumn = !existing;
    const targetColIndex = existing
      ? existing.colIndex
      : baseInsertTarget.colIndex + newColOffset++;
    const targetColLetter = columnIndexToA1(targetColIndex);
    const requiresColumnInsert = isNewColumn ? baseInsertTarget.requiresColumnInsert : false;
    const writeGroupHeader =
      isNewColumn && newColOffset === 1 ? baseInsertTarget.writeGroupHeader : false;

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
      requiresColumnInsert,
      writeGroupHeader,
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

  const newInsertCols = plan.columns.filter((c) => c.isNewColumn && c.requiresColumnInsert);
  if (newInsertCols.length > 0) {
    const firstInsertCol = Math.min(...newInsertCols.map((c) => c.targetColIndex));
    await insertColumnsBatch(
      spreadsheetId,
      tab.sheetId,
      [{ insertAtCol0Based: firstInsertCol, count: newInsertCols.length }],
      accessToken
    );
  } else {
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
  }

  const blocks: GridRangeCellBlock[] = [];
  const createdColumns: Array<{ version: string; colLetter: string }> = [];

  for (const colPlan of plan.columns) {
    if (colPlan.isNewColumn) {
      createdColumns.push({ version: colPlan.version, colLetter: colPlan.targetColLetter });
      if (colPlan.writeGroupHeader) {
        blocks.push({
          startRow0Based: 0, // Row 1 group label + Row 2 version header
          startCol0Based: colPlan.targetColIndex,
          rows: [['Vals Index (Archiv)'], [colPlan.version]],
          bold: true,
        });
      } else {
        blocks.push({
          startRow0Based: 1, // Row 2 version header (group label already spans from leftmost Vals archive col)
          startCol0Based: colPlan.targetColIndex,
          rows: [[colPlan.version]],
          bold: true,
        });
      }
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

