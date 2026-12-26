import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Archive,
  Check,
  ChevronDown,
  ChevronRight,
  EyeOff,
  Loader2,
  RotateCcw,
  Trash2,
  X,
} from 'lucide-react';
import { ModelRecord, SheetColumnLayout } from '../../types';
import { AaCheckReport, AaMetricKey } from '../../types/aaMonitor';
import { GdpxCheckReport } from '../../types/gdpxMonitor';
import { IntegrityCheckReport } from '../../types/integrityMonitor';
import { SimpleBenchCheckReport } from '../../types/simpleBenchMonitor';
import { ValsCheckReport } from '../../types/valsMonitor';
import { Language } from '../../utils/i18n';
import { columnIndexToA1, GoogleSheetsApiError } from '../../services/googleSheetsService';
import { parseMonitorCellNumber } from '../../services/monitorApiClient';
import {
  addKeptRemovedKey,
  areBenchmarkVersionsEquivalent,
  BenchmarkMigrationPlan,
  BenchmarkVersionAlert,
  clearRemovedSheetCells,
  detectBenchmarkVersionAlerts,
  executeBenchmarkVersionMigration,
  extractSheetBenchmarkVersions,
  planBenchmarkVersionMigration,
  readKeptRemovedKeys,
  readTrackedBenchmarkVersions,
  removeKeptRemovedKey,
  TrackedBenchmarkVersionMap,
  writeTrackedBenchmarkVersion,
} from '../../services/benchmarkMigrationService';
import { AA_METRIC_LABELS } from './ArtificialAnalysisDiffSection';

interface BenchmarkVersionAndRemovedSectionProps {
  lang: Language;
  models?: ModelRecord[];
  rawRows?: string[][];
  layout?: SheetColumnLayout;
  aaReport: AaCheckReport | null;
  valsReport: ValsCheckReport | null;
  integrityReport?: IntegrityCheckReport | null;
  gdpxReport?: GdpxCheckReport | null;
  simpleBenchReport?: SimpleBenchCheckReport | null;
  minHistoryRow?: number;
  activeSpreadsheetId: string;
  activeSheetId?: number;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
  hideLiveVersionsBar?: boolean;
}

export interface BenchmarkLiveVersionsBarProps {
  lang: Language;
  rawRows?: string[][];
  layout?: SheetColumnLayout;
  aaReport: AaCheckReport | null;
  valsReport: ValsCheckReport | null;
}

export const BenchmarkLiveVersionsBar: React.FC<BenchmarkLiveVersionsBarProps> = React.memo(
  ({ lang, rawRows, layout, aaReport, valsReport }) => {
    const sheetVersions = useMemo(
      () => extractSheetBenchmarkVersions(rawRows, layout),
      [rawRows, layout]
    );

    const liveVersionBadges = useMemo(() => {
      const list: Array<{ label: string; tone: string }> = [];
      if (aaReport?.versionLabels?.iq) {
        const live = aaReport.versionLabels.iq;
        const sheet = sheetVersions.aa_iq;
        const mismatch = Boolean(sheet && !areBenchmarkVersionsEquivalent(sheet, live));
        list.push({
          label: mismatch ? `AA IQ ${live} (Sheet: ${sheet})` : `AA IQ ${live}`,
          tone: mismatch
            ? 'bg-amber-100/90 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-400 dark:border-amber-700'
            : 'bg-violet-100/80 dark:bg-violet-950/60 text-violet-800 dark:text-violet-300 border-violet-200 dark:border-violet-800',
        });
      }
      if (aaReport?.versionLabels?.omniscience) {
        const live = aaReport.versionLabels.omniscience;
        const sheet = sheetVersions.aa_nonHallu || sheetVersions.aa_science;
        const mismatch = Boolean(sheet && !areBenchmarkVersionsEquivalent(sheet, live));
        list.push({
          label: mismatch ? `Omniscience ${live} (Sheet: ${sheet})` : `Omniscience ${live}`,
          tone: mismatch
            ? 'bg-amber-100/90 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-400 dark:border-amber-700'
            : 'bg-violet-100/80 dark:bg-violet-950/60 text-violet-800 dark:text-violet-300 border-violet-200 dark:border-violet-800',
        });
      }
      if (valsReport?.versionLabel) {
        const live = valsReport.versionLabel;
        const sheet = sheetVersions.vals;
        const mismatch = Boolean(sheet && !areBenchmarkVersionsEquivalent(sheet, live));
        list.push({
          label: mismatch ? `Vals ${live} (Sheet: ${sheet})` : `Vals ${live}`,
          tone: mismatch
            ? 'bg-amber-100/90 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-400 dark:border-amber-700'
            : 'bg-cyan-100/80 dark:bg-cyan-950/60 text-cyan-800 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800',
        });
      }
      return list;
    }, [aaReport, valsReport, sheetVersions]);

    const archiveSummaryText = useMemo(() => {
      if (!layout?.archiveColumns) return '';
      const parts: string[] = [];
      const valsArch = layout.archiveColumns.vals;
      if (valsArch && valsArch.length > 0) {
        parts.push(`Vals (${valsArch.map((c) => c.header).join(' → ')})`);
      }
      for (const [k, list] of Object.entries(layout.archiveColumns)) {
        if (k === 'vals' || !list || list.length === 0) continue;
        parts.push(list.map((c) => c.header).join(', '));
      }
      return parts.join(' · ');
    }, [layout]);

    const relevantUnderReview = useMemo(() => {
      const trackedSlugs = new Set([
        'artificial-analysis-intelligence-index',
        'omniscience',
        'mmmu-pro',
        'mlcr-aa',
        'aa-analyst-agent',
      ]);
      return (aaReport?.underReviewBenchmarks ?? []).filter((s) => trackedSlugs.has(s));
    }, [aaReport]);

    if (
      liveVersionBadges.length === 0 &&
      !archiveSummaryText &&
      relevantUnderReview.length === 0
    ) {
      return null;
    }

    return (
      <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2 text-[11px]">
        <div className="flex flex-wrap items-center gap-1.5 min-w-0">
          <span className="font-semibold text-slate-600 dark:text-slate-400">
            {lang === 'de' ? 'Live-Versionen:' : 'Live versions:'}
          </span>
          {liveVersionBadges.map((b) => (
            <span
              key={b.label}
              className={`px-1.5 py-0.5 rounded border font-mono font-semibold ${b.tone}`}
            >
              {b.label}
            </span>
          ))}
          {relevantUnderReview.length > 0 && (
            <span className="px-1.5 py-0.5 rounded border border-amber-300 dark:border-amber-800 bg-amber-100/70 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-mono">
              {lang === 'de' ? 'AA Prüfung:' : 'AA review:'} {relevantUnderReview.join(', ')}
            </span>
          )}
        </div>
        {archiveSummaryText && (
          <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400 font-mono truncate">
            <Archive className="w-3 h-3 shrink-0" />
            <span className="truncate">
              {lang === 'de' ? 'Archiv-Brücken:' : 'Archive bridges:'} {archiveSummaryText}
            </span>
          </div>
        )}
      </div>
    );
  }
);

interface UnifiedRemovedEntry {
  key: string;
  source: 'vals' | 'aa' | 'integrity' | 'gdpx' | 'simpleBench';
  sourceBadge: string;
  sheetRowNumber: number;
  colIndex: number;
  colLetter: string;
  displayName: string;
  currentScore: number;
  reason: string;
}

function getRawColForAaMetric(layout: SheetColumnLayout, metric: AaMetricKey): number | null {
  switch (metric) {
    case 'iq':
      return layout.colActCodeReasonRaw ?? layout.colActCodeReason ?? null;
    case 'nonHallucination':
      return layout.colNonHallucinationRaw ?? layout.colNonHallucination ?? null;
    case 'accuracy':
      return layout.colScienceKnowledgeRaw ?? layout.colScienceKnowledge ?? null;
    case 'mmmuPro':
      return layout.colMmmuProOldRaw ?? layout.colMmmuProOld ?? null;
    case 'mlcr':
      return layout.colMedReasoningRaw ?? layout.colMedReasoning ?? null;
    case 'excelAgent':
      return layout.colExcelAgentRaw ?? layout.colExcelAgent ?? null;
  }
}

export const BenchmarkVersionAndRemovedSection: React.FC<BenchmarkVersionAndRemovedSectionProps> =
  React.memo(
    ({
      lang,
      models,
      rawRows,
      layout,
      aaReport,
      valsReport,
      integrityReport,
      gdpxReport,
      simpleBenchReport,
      minHistoryRow,
      activeSpreadsheetId,
      activeSheetId,
      activeSheetTitle,
      accessToken,
      isSheetsConnected,
      onRefreshFromSheets,
      onSheetsAuthExpired,
      onWriteSuccess,
      onWriteError,
      hideLiveVersionsBar = false,
    }) => {
      const [trackedVersions, setTrackedVersions] = useState<TrackedBenchmarkVersionMap>(() =>
        readTrackedBenchmarkVersions(activeSpreadsheetId)
      );
      const [keptKeys, setKeptKeys] = useState<string[]>(() =>
        readKeptRemovedKeys(activeSpreadsheetId)
      );
      const [showRemovedDrawer, setShowRemovedDrawer] = useState(false);
      const [showKeptItems, setShowKeptItems] = useState(false);
      const [confirmBatchClear, setConfirmBatchClear] = useState(false);
      const [busyKey, setBusyKey] = useState<string | null>(null);

      // Migration preview modal state
      const [activeMigrationAlert, setActiveMigrationAlert] =
        useState<BenchmarkVersionAlert | null>(null);
      const [migrationArchiveOld, setMigrationArchiveOld] = useState(true);
      const [migrationClearStale, setMigrationClearStale] = useState(true);
      const [migrationUpdateSources, setMigrationUpdateSources] = useState(true);
      const [isMigrating, setIsMigrating] = useState(false);

      useEffect(() => {
        setTrackedVersions(readTrackedBenchmarkVersions(activeSpreadsheetId));
        setKeptKeys(readKeptRemovedKeys(activeSpreadsheetId));
      }, [activeSpreadsheetId]);

      const sheetVersions = useMemo(
        () => extractSheetBenchmarkVersions(rawRows, layout),
        [rawRows, layout]
      );

      // NOTE: Do NOT silently auto-seed localStorage with live versions (that poisoned
      // v5.0 -> v5.1 detection on fresh browsers/devices). The Sheet's "Sources & Notes"
      // row is the authoritative baseline across devices; localStorage is only updated
      // after an explicit user acknowledgement or completed migration.
      const versionAlerts = useMemo(
        () =>
          detectBenchmarkVersionAlerts({
            spreadsheetId: activeSpreadsheetId,
            rawRows,
            layout,
            valsReport,
            aaReport,
            trackedVersions,
          }),
        [activeSpreadsheetId, rawRows, layout, valsReport, aaReport, trackedVersions]
      );

      const allRemovedEntries = useMemo<UnifiedRemovedEntry[]>(() => {
        if (!layout) return [];
        const items: UnifiedRemovedEntry[] = [];

        const valsCol = layout.colEconLegalRaw ?? layout.colEconLegal;
        if (valsReport?.removedRows && valsCol >= 0) {
          const valsLetter = columnIndexToA1(valsCol);
          const valsVer = valsReport.versionLabel ? `Vals ${valsReport.versionLabel}` : 'Vals';
          for (const rem of valsReport.removedRows) {
            items.push({
              key: `vals:${rem.sheetRowNumber}`,
              source: 'vals',
              sourceBadge: valsVer,
              sheetRowNumber: rem.sheetRowNumber,
              colIndex: valsCol,
              colLetter: valsLetter,
              displayName: rem.displayName,
              currentScore: rem.currentScore,
              reason: rem.reason,
            });
          }
        }

        if (aaReport?.removedMetrics) {
          for (const rem of aaReport.removedMetrics) {
            const colIdx = getRawColForAaMetric(layout, rem.metric);
            if (colIdx === null || colIdx < 0) continue;
            items.push({
              key: `aa:${rem.sheetRowNumber}:${rem.metric}`,
              source: 'aa',
              sourceBadge: `AA · ${AA_METRIC_LABELS[rem.metric].short}`,
              sheetRowNumber: rem.sheetRowNumber,
              colIndex: colIdx,
              colLetter: columnIndexToA1(colIdx),
              displayName: rem.displayName,
              currentScore: rem.currentScore,
              reason: rem.reason,
            });
          }
        }

        const normalizeOrphanBaseName = (raw: string): string => {
          return (raw || '')
            .toLowerCase()
            .replace(/[\u{1F1E6}-\u{1F1FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ')
            .replace(/\([^)]*\)/g, ' ')
            .replace(/\bchatgpt[-\s]*/g, 'gpt ')
            .replace(/\bdeepseek\s+v(?=\d)/g, 'deepseek ')
            .replace(/\bqwen(?=\d)/g, 'qwen ')
            .replace(/\bminimax[-\s]*/g, 'minimax ')
            .replace(/\bpreview\b/g, 'prev')
            .replace(/\b(\d+)\.0\b/g, '$1')
            .replace(/[^a-z0-9]/g, '');
        };

        const effectiveMinHistoryRow = minHistoryRow ?? layout.historyStartRow ?? 36;
        const appendOrphanRawChecks = (params: {
          source: 'integrity' | 'gdpx' | 'simpleBench';
          badge: string;
          colRaw?: number;
          colPrimary?: number;
          report?: {
            models?: Array<{ id?: string; name?: string; score?: number }>;
            diffs?: Array<{
              sheetRowNumber: number | null;
              matchedModelId: string | null;
              status?: string;
            }>;
            manualMappings?: Record<string, { sheetRowNumber: number; matchedModelId?: string }>;
          } | null;
          getDiffName?: (d: Record<string, unknown>) => string;
        }) => {
          const { source, badge, colRaw, colPrimary, report, getDiffName } = params;
          if (
            !models ||
            !rawRows ||
            !report ||
            !report.models?.length ||
            !report.diffs?.length ||
            typeof colRaw !== 'number' ||
            colRaw < 0 ||
            colRaw === colPrimary
          ) {
            return;
          }
          const matchedRows = new Set<number>();
          const matchedIds = new Set<string>();
          const unassignedLiveBaseNames = new Set<string>();
          for (const d of report.diffs) {
            if (typeof d.sheetRowNumber === 'number') {
              matchedRows.add(d.sheetRowNumber);
            } else if (getDiffName) {
              const base = normalizeOrphanBaseName(getDiffName(d as unknown as Record<string, unknown>));
              if (base.length >= 3) unassignedLiveBaseNames.add(base);
            }
            if (d.matchedModelId) matchedIds.add(d.matchedModelId);
          }
          for (const mm of Object.values(report.manualMappings ?? {})) {
            if (typeof mm.sheetRowNumber === 'number') matchedRows.add(mm.sheetRowNumber);
            if (mm.matchedModelId) matchedIds.add(mm.matchedModelId);
          }
          const colLetter = columnIndexToA1(colRaw);
          for (const m of models) {
            if (m.isFuture) continue;
            const rowNum = m.sheetRowNumber;
            if (typeof rowNum !== 'number' || rowNum < effectiveMinHistoryRow) continue;
            if (matchedRows.has(rowNum) || matchedIds.has(m.id)) continue;
            // If an ignored or still-unmatched live leaderboard entry shares the exact normalized base name
            // (e.g. "o4-mini (high)" ignored on SimpleBench vs Sheet row "o4-mini"), the model IS still
            // present in the live source and must not be flagged as removed.
            const dispBase = normalizeOrphanBaseName(m.displayName || '');
            const nameBase = normalizeOrphanBaseName(m.name || '');
            if (
              (dispBase.length >= 3 && unassignedLiveBaseNames.has(dispBase)) ||
              (nameBase.length >= 3 && unassignedLiveBaseNames.has(nameBase))
            ) {
              continue;
            }
            const num = parseMonitorCellNumber(rawRows[rowNum - 1]?.[colRaw]);
            if (num === null || !Number.isFinite(num)) continue;
            items.push({
              key: `${source}:${rowNum}`,
              source,
              sourceBadge: badge,
              sheetRowNumber: rowNum,
              colIndex: colRaw,
              colLetter,
              displayName: m.displayName || m.name,
              currentScore: num,
              reason:
                lang === 'de'
                  ? `Kein Treffer mehr in Live-${badge}-Liste (verwaist oder umgehängt)`
                  : `No longer matched in live ${badge} leaderboard (orphaned or reassigned)`,
            });
          }
        };

        appendOrphanRawChecks({
          source: 'integrity',
          badge: 'Integrity',
          colRaw: layout.colIntegrityRaw,
          colPrimary: layout.colIntegrity,
          report: integrityReport,
          getDiffName: (d) => String(d.integrityName || ''),
        });
        appendOrphanRawChecks({
          source: 'gdpx',
          badge: 'GDPx',
          colRaw: layout.colTrickQuestionsRaw,
          colPrimary: layout.colTrickQuestions,
          report: gdpxReport,
          getDiffName: (d) => String(d.gdpxName || ''),
        });
        appendOrphanRawChecks({
          source: 'simpleBench',
          badge: 'SimpleBench',
          colRaw: layout.colTrickOldRaw,
          colPrimary: layout.colTrickOld,
          report: simpleBenchReport,
          getDiffName: (d) => String(d.simpleBenchName || ''),
        });

        return items;
      }, [
        layout,
        valsReport,
        aaReport,
        integrityReport,
        gdpxReport,
        simpleBenchReport,
        models,
        rawRows,
        minHistoryRow,
        lang,
      ]);

      const keptSet = useMemo(() => new Set(keptKeys), [keptKeys]);
      const visibleRemoved = useMemo(
        () => allRemovedEntries.filter((item) => !keptSet.has(item.key)),
        [allRemovedEntries, keptSet]
      );
      const keptRemoved = useMemo(
        () => allRemovedEntries.filter((item) => keptSet.has(item.key)),
        [allRemovedEntries, keptSet]
      );

      const migrationPlan = useMemo<BenchmarkMigrationPlan | null>(() => {
        if (!activeMigrationAlert || !rawRows || !layout) return null;
        try {
          return planBenchmarkVersionMigration({
            alert: activeMigrationAlert,
            rawRows,
            layout,
            valsReport,
            aaReport,
            clearStaleRows: migrationClearStale,
          });
        } catch {
          return null;
        }
      }, [activeMigrationAlert, rawRows, layout, valsReport, aaReport, migrationClearStale]);

      const liveVersionBadges = useMemo(() => {
        const list: Array<{ label: string; tone: string }> = [];
        if (aaReport?.versionLabels?.iq) {
          const live = aaReport.versionLabels.iq;
          const sheet = sheetVersions.aa_iq;
          const mismatch = Boolean(sheet && !areBenchmarkVersionsEquivalent(sheet, live));
          list.push({
            label: mismatch ? `AA IQ ${live} (Sheet: ${sheet})` : `AA IQ ${live}`,
            tone: mismatch
              ? 'bg-amber-100/90 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-400 dark:border-amber-700'
              : 'bg-violet-100/80 dark:bg-violet-950/60 text-violet-800 dark:text-violet-300 border-violet-200 dark:border-violet-800',
          });
        }
        if (aaReport?.versionLabels?.omniscience) {
          const live = aaReport.versionLabels.omniscience;
          const sheet = sheetVersions.aa_nonHallu || sheetVersions.aa_science;
          const mismatch = Boolean(sheet && !areBenchmarkVersionsEquivalent(sheet, live));
          list.push({
            label: mismatch ? `Omniscience ${live} (Sheet: ${sheet})` : `Omniscience ${live}`,
            tone: mismatch
              ? 'bg-amber-100/90 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-400 dark:border-amber-700'
              : 'bg-violet-100/80 dark:bg-violet-950/60 text-violet-800 dark:text-violet-300 border-violet-200 dark:border-violet-800',
          });
        }
        if (valsReport?.versionLabel) {
          const live = valsReport.versionLabel;
          const sheet = sheetVersions.vals;
          const mismatch = Boolean(sheet && !areBenchmarkVersionsEquivalent(sheet, live));
          list.push({
            label: mismatch ? `Vals ${live} (Sheet: ${sheet})` : `Vals ${live}`,
            tone: mismatch
              ? 'bg-amber-100/90 dark:bg-amber-950/60 text-amber-900 dark:text-amber-200 border-amber-400 dark:border-amber-700'
              : 'bg-cyan-100/80 dark:bg-cyan-950/60 text-cyan-800 dark:text-cyan-300 border-cyan-200 dark:border-cyan-800',
          });
        }
        return list;
      }, [aaReport, valsReport, sheetVersions]);

      const archiveSummaryText = useMemo(() => {
        if (!layout?.archiveColumns) return '';
        const parts: string[] = [];
        const valsArch = layout.archiveColumns.vals;
        if (valsArch && valsArch.length > 0) {
          parts.push(`Vals (${valsArch.map((c) => c.header).join(' → ')})`);
        }
        for (const [k, list] of Object.entries(layout.archiveColumns)) {
          if (k === 'vals' || !list || list.length === 0) continue;
          parts.push(list.map((c) => c.header).join(', '));
        }
        return parts.join(' · ');
      }, [layout]);

      const relevantUnderReview = useMemo(() => {
        const trackedSlugs = new Set([
          'artificial-analysis-intelligence-index',
          'omniscience',
          'mmmu-pro',
          'mlcr-aa',
          'aa-analyst-agent',
        ]);
        return (aaReport?.underReviewBenchmarks ?? []).filter((s) => trackedSlugs.has(s));
      }, [aaReport]);

      const handleAcknowledgeVersion = async (alert: BenchmarkVersionAlert) => {
        const next = writeTrackedBenchmarkVersion(
          activeSpreadsheetId,
          alert.key,
          alert.liveVersion,
          {
            source: 'user_ack',
            ackedFromVersion: alert.previousVersion ?? undefined,
          }
        );
        setTrackedVersions(next);

        if (
          alert.reasonType === 'version_bump' &&
          isSheetsConnected &&
          accessToken &&
          activeSpreadsheetId &&
          rawRows &&
          layout
        ) {
          let hasLabelUpdates = false;
          try {
            const plan = planBenchmarkVersionMigration({
              alert,
              rawRows,
              layout,
              valsReport,
              aaReport,
              clearStaleRows: false,
            });
            hasLabelUpdates = plan.sourcesLabelUpdates.length > 0;
          } catch {
            hasLabelUpdates = false;
          }
          if (!hasLabelUpdates) return;

          setBusyKey(`ack:${alert.id}`);
          try {
            const result = await executeBenchmarkVersionMigration({
              spreadsheetId: activeSpreadsheetId,
              sheetId: activeSheetId,
              sheetTitle: activeSheetTitle,
              accessToken,
              alert,
              valsReport,
              aaReport,
              archiveOldValues: false,
              clearStaleRows: false,
              updateSourcesLabels: true,
            });
            setTrackedVersions(readTrackedBenchmarkVersions(activeSpreadsheetId));
            await onRefreshFromSheets(activeSpreadsheetId);
            if (result.updatedLabelCount > 0) {
              onWriteSuccess(
                lang === 'de'
                  ? `${alert.labelDe} auf ${alert.liveVersion} bestätigt (Sheet-Label aktualisiert).`
                  : `${alert.labelEn} confirmed as ${alert.liveVersion} (Sheet label updated).`
              );
            }
          } catch (err) {
            if (err instanceof GoogleSheetsApiError && err.status === 401) {
              onSheetsAuthExpired?.();
            }
            onWriteError(
              err instanceof Error ? err.message : 'Failed to update version label in Sheet.'
            );
          } finally {
            setBusyKey(null);
          }
        }
      };

      const handleOpenMigrationDialog = (alert: BenchmarkVersionAlert) => {
        setActiveMigrationAlert(alert);
        setMigrationArchiveOld(!alert.archiveColumnAlreadyExists);
        setMigrationClearStale(alert.staleRowCount > 0);
        setMigrationUpdateSources(alert.reasonType === 'version_bump');
      };

      const handleExecuteMigration = async () => {
        if (!activeMigrationAlert || !accessToken || !activeSpreadsheetId) return;
        setIsMigrating(true);
        try {
          const result = await executeBenchmarkVersionMigration({
            spreadsheetId: activeSpreadsheetId,
            sheetId: activeSheetId,
            sheetTitle: activeSheetTitle,
            accessToken,
            alert: activeMigrationAlert,
            valsReport,
            aaReport,
            archiveOldValues: migrationArchiveOld,
            clearStaleRows: migrationClearStale,
            updateSourcesLabels: migrationUpdateSources,
          });
          setTrackedVersions(readTrackedBenchmarkVersions(activeSpreadsheetId));
          setActiveMigrationAlert(null);
          await onRefreshFromSheets(activeSpreadsheetId);
          const summaryParts: string[] = [];
          if (result.archivedCount > 0) {
            summaryParts.push(
              lang === 'de'
                ? `${result.archivedCount} Werte in „${result.archiveHeader}“ archiviert`
                : `archived ${result.archivedCount} values into "${result.archiveHeader}"`
            );
          }
          if (result.clearedCount > 0) {
            summaryParts.push(
              lang === 'de'
                ? `${result.clearedCount} Alt-Werte in Raw geleert`
                : `cleared ${result.clearedCount} stale Raw cells`
            );
          }
          if (result.updatedLabelCount > 0) {
            summaryParts.push(
              lang === 'de'
                ? `${result.updatedLabelCount} Label auf ${activeMigrationAlert.liveVersion}`
                : `${result.updatedLabelCount} label(s) to ${activeMigrationAlert.liveVersion}`
            );
          }
          onWriteSuccess(
            lang === 'de'
              ? `${activeMigrationAlert.labelDe} auf ${activeMigrationAlert.liveVersion} umgestellt${
                  summaryParts.length > 0 ? `: ${summaryParts.join(', ')}` : ''
                }.`
              : `${activeMigrationAlert.labelEn} migrated to ${activeMigrationAlert.liveVersion}${
                  summaryParts.length > 0 ? `: ${summaryParts.join(', ')}` : ''
                }.`
          );
        } catch (err) {
          if (err instanceof GoogleSheetsApiError && err.status === 401) {
            onSheetsAuthExpired?.();
          }
          onWriteError(
            err instanceof Error ? err.message : 'Benchmark migration failed.'
          );
        } finally {
          setIsMigrating(false);
        }
      };

      const handleClearSingleRemoved = async (item: UnifiedRemovedEntry) => {
        if (!accessToken || !activeSpreadsheetId) return;
        setBusyKey(item.key);
        try {
          await clearRemovedSheetCells({
            spreadsheetId: activeSpreadsheetId,
            sheetId: activeSheetId,
            sheetTitle: activeSheetTitle,
            accessToken,
            cells: [{ sheetRowNumber: item.sheetRowNumber, colIndex: item.colIndex }],
          });
          await onRefreshFromSheets(activeSpreadsheetId);
          onWriteSuccess(
            lang === 'de'
              ? `Zeile #${item.sheetRowNumber} (${item.displayName}) geleert.`
              : `Cleared row #${item.sheetRowNumber} (${item.displayName}).`
          );
        } catch (err) {
          if (err instanceof GoogleSheetsApiError && err.status === 401) {
            onSheetsAuthExpired?.();
          }
          onWriteError(err instanceof Error ? err.message : 'Failed to clear cell.');
        } finally {
          setBusyKey(null);
        }
      };

      const handleClearAllVisibleRemoved = async () => {
        if (!accessToken || !activeSpreadsheetId || visibleRemoved.length === 0) return;
        setBusyKey('__batch__');
        try {
          const { clearedCount } = await clearRemovedSheetCells({
            spreadsheetId: activeSpreadsheetId,
            sheetId: activeSheetId,
            sheetTitle: activeSheetTitle,
            accessToken,
            cells: visibleRemoved.map((item) => ({
              sheetRowNumber: item.sheetRowNumber,
              colIndex: item.colIndex,
            })),
          });
          setConfirmBatchClear(false);
          await onRefreshFromSheets(activeSpreadsheetId);
          onWriteSuccess(
            lang === 'de'
              ? `${clearedCount} nicht mehr gelistete Raw-Werte geleert.`
              : `Cleared ${clearedCount} removed Raw values.`
          );
        } catch (err) {
          if (err instanceof GoogleSheetsApiError && err.status === 401) {
            onSheetsAuthExpired?.();
          }
          onWriteError(err instanceof Error ? err.message : 'Failed to clear cells.');
        } finally {
          setBusyKey(null);
        }
      };

      const handleKeepItem = (itemKey: string) => {
        setKeptKeys(addKeptRemovedKey(activeSpreadsheetId, itemKey));
      };

      const handleRestoreKept = (itemKey: string) => {
        setKeptKeys(removeKeptRemovedKey(activeSpreadsheetId, itemKey));
      };

      const hasInlineBar =
        !hideLiveVersionsBar &&
        (liveVersionBadges.length > 0 || relevantUnderReview.length > 0);
      if (!hasInlineBar && versionAlerts.length === 0 && allRemovedEntries.length === 0) {
        return null;
      }

      return (
        <div className="space-y-1.5">
          {/* Compact Live Versions & Archive Bridges Bar */}
          {!hideLiveVersionsBar && (liveVersionBadges.length > 0 || archiveSummaryText || relevantUnderReview.length > 0) && (
            <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60 flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span className="font-semibold text-slate-600 dark:text-slate-400">
                  {lang === 'de' ? 'Live-Versionen:' : 'Live versions:'}
                </span>
                {liveVersionBadges.map((b) => (
                  <span
                    key={b.label}
                    className={`px-1.5 py-0.5 rounded border font-mono font-semibold ${b.tone}`}
                  >
                    {b.label}
                  </span>
                ))}
                {relevantUnderReview.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded border border-amber-300 dark:border-amber-800 bg-amber-100/70 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 font-mono">
                    {lang === 'de' ? 'AA Prüfung:' : 'AA review:'} {relevantUnderReview.join(', ')}
                  </span>
                )}
              </div>
              {archiveSummaryText && (
                <div className="flex items-center gap-1 text-slate-500 dark:text-slate-400 font-mono truncate">
                  <Archive className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {lang === 'de' ? 'Archiv-Brücken:' : 'Archive bridges:'} {archiveSummaryText}
                  </span>
                </div>
              )}
            </div>
          )}

          {/* Version Jump / Mixed Leftovers Migration Banners */}
          {versionAlerts.map((alert) => (
            <div
              key={alert.id}
              className="px-3 py-2 rounded-lg border border-amber-400/90 dark:border-amber-700 bg-amber-50/90 dark:bg-amber-950/40 flex flex-wrap items-center justify-between gap-2 text-xs"
            >
              <div className="flex items-start gap-2 min-w-0 flex-1">
                <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="font-bold text-amber-900 dark:text-amber-200 flex flex-wrap items-center gap-1.5">
                    <span>
                      {alert.labelDe}: {alert.previousVersion ? `${alert.previousVersion} → ` : ''}
                      {alert.liveVersion}
                    </span>
                    <span className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-amber-200/80 dark:bg-amber-900/70 text-amber-900 dark:text-amber-200">
                      {alert.reasonType === 'version_bump'
                        ? lang === 'de'
                          ? 'Versionssprung'
                          : 'Version bump'
                        : alert.reasonType === 'mass_drift'
                        ? lang === 'de'
                          ? 'Großes Update erkannt'
                          : 'Major update detected'
                        : lang === 'de'
                        ? 'Alt-Reste in Raw'
                        : 'Mixed leftovers in Raw'}
                    </span>
                  </div>
                  <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5">
                    {lang === 'de' ? alert.summaryDe : alert.summaryEn}
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                {isSheetsConnected && accessToken && (
                  <button
                    type="button"
                    onClick={() => handleOpenMigrationDialog(alert)}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                  >
                    <Archive className="w-3.5 h-3.5" />
                    <span>
                      {alert.archiveColumnAlreadyExists
                        ? lang === 'de'
                          ? `Auf ${alert.liveVersion} bereinigen`
                          : `Clean up for ${alert.liveVersion}`
                        : lang === 'de'
                        ? `Archivieren & auf ${alert.liveVersion} umstellen`
                        : `Archive & switch to ${alert.liveVersion}`}
                    </span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyKey === `ack:${alert.id}`}
                  onClick={() => void handleAcknowledgeVersion(alert)}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md border border-amber-400/80 dark:border-amber-700 bg-white/80 dark:bg-slate-900/60 hover:bg-amber-100/70 dark:hover:bg-amber-900/40 text-amber-900 dark:text-amber-200 text-xs font-medium cursor-pointer disabled:opacity-60"
                >
                  {busyKey === `ack:${alert.id}` ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>{lang === 'de' ? 'Als aktuell bestätigen' : 'Mark current'}</span>
                </button>
              </div>
            </div>
          ))}

          {/* Collapsible "In Live-Quelle nicht mehr vorhanden" (Removed Values) Audit Drawer */}
          {(visibleRemoved.length > 0 || keptRemoved.length > 0) && (
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-hidden">
              <div className="px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80 dark:bg-slate-900/90">
                <button
                  type="button"
                  onClick={() => setShowRemovedDrawer((v) => !v)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-800 dark:text-slate-200 cursor-pointer"
                >
                  {showRemovedDrawer ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
                  )}
                  <span>
                    {lang === 'de'
                      ? 'In Live-Quelle nicht mehr vorhanden (Prüf-Liste)'
                      : 'No longer in live source (Audit list)'}
                  </span>
                  {visibleRemoved.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 font-mono text-[11px] font-bold">
                      {visibleRemoved.length}
                    </span>
                  )}
                  {keptRemoved.length > 0 && (
                    <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-400 font-mono text-[11px]">
                      {keptRemoved.length} {lang === 'de' ? 'behalten' : 'kept'}
                    </span>
                  )}
                </button>

                {showRemovedDrawer && visibleRemoved.length > 1 && isSheetsConnected && accessToken && (
                  <div className="flex items-center gap-1.5">
                    {!confirmBatchClear ? (
                      <button
                        type="button"
                        onClick={() => setConfirmBatchClear(true)}
                        disabled={busyKey !== null}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>
                          {lang === 'de'
                            ? `Alle ${visibleRemoved.length} Raw-Zellen leeren`
                            : `Clear all ${visibleRemoved.length} Raw cells`}
                        </span>
                      </button>
                    ) : (
                      <div className="inline-flex items-center gap-1.5 text-[11px]">
                        <span className="font-semibold text-rose-700 dark:text-rose-300">
                          {lang === 'de' ? 'Wirklich alle leeren?' : 'Really clear all?'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handleClearAllVisibleRemoved()}
                          disabled={busyKey !== null}
                          className="px-2 py-0.5 rounded bg-rose-600 hover:bg-rose-700 text-white font-bold cursor-pointer disabled:opacity-50"
                        >
                          {busyKey === '__batch__' ? '…' : lang === 'de' ? 'Ja, leeren' : 'Yes, clear'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmBatchClear(false)}
                          className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                        >
                          {lang === 'de' ? 'Abbruch' : 'Cancel'}
                        </button>
                      </div>
                    )}
                  </div>
                )}
              </div>

              {showRemovedDrawer && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80 max-h-[45dvh] sm:max-h-64 overflow-y-auto overscroll-contain">
                  {visibleRemoved.map((item) => (
                    <div
                      key={item.key}
                      className="px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-xs hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
                    >
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${
                            item.source === 'vals'
                              ? 'bg-cyan-100 dark:bg-cyan-950/70 text-cyan-800 dark:text-cyan-300'
                              : item.source === 'integrity'
                              ? 'bg-teal-100 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300'
                              : item.source === 'gdpx'
                              ? 'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300'
                              : item.source === 'simpleBench'
                              ? 'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300'
                              : 'bg-violet-100 dark:bg-violet-950/70 text-violet-800 dark:text-violet-300'
                          }`}
                        >
                          {item.sourceBadge}
                        </span>
                        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                          #{item.sheetRowNumber}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white truncate">
                          {item.displayName}
                        </span>
                        <span className="font-mono text-rose-700 dark:text-rose-400 font-bold shrink-0">
                          {item.currentScore}
                        </span>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        {isSheetsConnected && accessToken && (
                          <button
                            type="button"
                            onClick={() => void handleClearSingleRemoved(item)}
                            disabled={busyKey !== null}
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-900/50 text-rose-700 dark:text-rose-300 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {busyKey === item.key ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                            <span>{lang === 'de' ? 'Wert leeren' : 'Clear'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleKeepItem(item.key)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 text-[11px] cursor-pointer"
                        >
                          <EyeOff className="w-3 h-3" />
                          <span>{lang === 'de' ? 'Behalten' : 'Keep'}</span>
                        </button>
                      </div>
                    </div>
                  ))}

                  {keptRemoved.length > 0 && (
                    <div className="px-2.5 py-1.5 bg-slate-50/60 dark:bg-slate-900/50">
                      <button
                        type="button"
                        onClick={() => setShowKeptItems((v) => !v)}
                        className="text-[11px] text-slate-500 dark:text-slate-400 hover:underline cursor-pointer"
                      >
                        {showKeptItems
                          ? lang === 'de'
                            ? 'Behaltene Einträge ausblenden'
                            : 'Hide kept items'
                          : lang === 'de'
                          ? `${keptRemoved.length} behaltene Einträge anzeigen`
                          : `Show ${keptRemoved.length} kept items`}
                      </button>
                      {showKeptItems && (
                        <div className="mt-1.5 space-y-1">
                          {keptRemoved.map((item) => (
                            <div
                              key={item.key}
                              className="flex items-center justify-between gap-2 text-[11px] text-slate-500 dark:text-slate-400"
                            >
                              <span className="truncate">
                                [{item.sourceBadge}] #{item.sheetRowNumber} · {item.displayName} ({item.currentScore})
                              </span>
                              <button
                                type="button"
                                onClick={() => handleRestoreKept(item.key)}
                                className="inline-flex items-center gap-1 text-blue-600 dark:text-blue-400 hover:underline shrink-0 cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                                <span>{lang === 'de' ? 'Wieder prüfen' : 'Re-check'}</span>
                              </button>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* 1-Click Version Archive & Migration Preview Dialog */}
          {activeMigrationAlert && migrationPlan && (() => {
            const dialogNode = (
              <div
                className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/75 p-0 sm:p-4"
                onClick={(e) => {
                  if (e.target === e.currentTarget && !isMigrating) {
                    setActiveMigrationAlert(null);
                  }
                }}
              >
                <div
                  role="dialog"
                  aria-modal="true"
                  className="w-full max-w-xl max-h-[94dvh] flex flex-col rounded-t-2xl sm:rounded-xl border-t sm:border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-2xl overflow-hidden"
                >
                  <div className="px-3 sm:px-4 py-2 sm:py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <Archive className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                      <h3 className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug truncate">
                        {lang === 'de'
                          ? `${activeMigrationAlert.labelDe} auf ${activeMigrationAlert.liveVersion} umstellen`
                          : `Migrate ${activeMigrationAlert.labelEn} to ${activeMigrationAlert.liveVersion}`}
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveMigrationAlert(null)}
                      disabled={isMigrating}
                      className="p-1.5 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500 cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain p-2.5 sm:p-4 space-y-2.5 sm:space-y-3 text-xs text-slate-700 dark:text-slate-300">
                    <p>{lang === 'de' ? activeMigrationAlert.summaryDe : activeMigrationAlert.summaryEn}</p>

                    <div className="space-y-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50 p-3">
                      <label className="flex items-start gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={migrationArchiveOld}
                          onChange={(e) => setMigrationArchiveOld(e.target.checked)}
                          className="mt-0.5 rounded border-slate-300 text-amber-600 cursor-pointer shrink-0"
                        />
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 dark:text-white">
                            {migrationPlan.existingArchiveColIndex !== null
                              ? lang === 'de'
                                ? `Archiv „${migrationPlan.archiveHeader}“ ergänzen (${migrationPlan.rowsToCopyToArchive.length})`
                                : `Fill archive "${migrationPlan.archiveHeader}" (${migrationPlan.rowsToCopyToArchive.length})`
                              : lang === 'de'
                              ? `Archivspalte „${migrationPlan.archiveHeader}“ anlegen (${migrationPlan.rowsToCopyToArchive.length} Werte)`
                              : `Create archive "${migrationPlan.archiveHeader}" (${migrationPlan.rowsToCopyToArchive.length} values)`}
                          </div>
                        </div>
                      </label>

                      {activeMigrationAlert.staleRowCount > 0 && (
                        <label className="flex items-start gap-2 cursor-pointer pt-2 border-t border-slate-200 dark:border-slate-800">
                          <input
                            type="checkbox"
                            checked={migrationClearStale}
                            onChange={(e) => setMigrationClearStale(e.target.checked)}
                            className="mt-0.5 rounded border-slate-300 text-rose-600 cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {lang === 'de'
                                ? `${migrationPlan.staleRawRowsToClear.length} Alt-Werte in Raw leeren`
                                : `Clear ${migrationPlan.staleRawRowsToClear.length} stale Raw values`}
                            </div>
                          </div>
                        </label>
                      )}

                      {migrationPlan.sourcesLabelUpdates.length > 0 && (
                        <label className="flex items-start gap-2 cursor-pointer pt-2 border-t border-slate-200 dark:border-slate-800">
                          <input
                            type="checkbox"
                            checked={migrationUpdateSources}
                            onChange={(e) => setMigrationUpdateSources(e.target.checked)}
                            className="mt-0.5 rounded border-slate-300 text-violet-600 cursor-pointer shrink-0"
                          />
                          <div className="min-w-0">
                            <div className="font-semibold text-slate-900 dark:text-white">
                              {lang === 'de'
                                ? `Versionslabel auf ${activeMigrationAlert.liveVersion} (${migrationPlan.sourcesLabelUpdates.length})`
                                : `Version label to ${activeMigrationAlert.liveVersion} (${migrationPlan.sourcesLabelUpdates.length})`}
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono break-all">
                              {migrationPlan.sourcesLabelUpdates
                                .slice(0, 2)
                                .map((u) => `„${u.before}“ → „${u.after}“`)
                                .join(' · ')}
                              {migrationPlan.sourcesLabelUpdates.length > 2
                                ? ` (+${migrationPlan.sourcesLabelUpdates.length - 2})`
                                : ''}
                            </div>
                          </div>
                        </label>
                      )}
                    </div>

                    {migrationClearStale && migrationPlan.staleRawRowsToClear.length > 0 && (
                      <div className="max-h-40 overflow-y-auto overscroll-contain rounded border border-slate-200 dark:border-slate-800 divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
                        {migrationPlan.staleRawRowsToClear.map((row) => (
                          <div
                            key={row.sheetRowNumber}
                            className="px-2.5 py-1 flex items-center justify-between gap-2"
                          >
                            <span className="truncate min-w-0">
                              #{row.sheetRowNumber} · {row.displayName}
                            </span>
                            <span className="font-mono text-rose-600 dark:text-rose-400 shrink-0">
                              {row.value} → ∅
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="px-3 sm:px-4 py-2 sm:py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/90 flex flex-row items-center justify-end gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => setActiveMigrationAlert(null)}
                      disabled={isMigrating}
                      className="px-3 py-2 sm:py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer shrink-0"
                    >
                      {lang === 'de' ? 'Abbrechen' : 'Cancel'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleExecuteMigration()}
                      disabled={isMigrating}
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
                    >
                      {isMigrating && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                      <span>
                        {lang === 'de' ? 'Im Sheet ausführen' : 'Apply to Sheet'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            );
            return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode;
          })()}

        </div>
      );
    }
  );
