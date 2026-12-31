import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  Cpu,
  Loader2,
  RefreshCw,
  Save,
} from 'lucide-react';
import {
  CHECKER_SECONDARY_BTN_CLASS,
  CheckerProgressBar,
  CheckerRunButton,
  CheckerSourcesBar,
  getCheckerSourceBadgeMeta,
} from './CheckerRowPrimitives';
import { ModelRecord, SheetColumnLayout } from '../../types';
import {
  ARCHITECTURE_ATTENTION_OPTIONS,
  ARCHITECTURE_DECODING_OPTIONS,
  ARCHITECTURE_DEPTH_OPTIONS,
  ARCHITECTURE_ROUTING_OPTIONS,
  ArchitectureAttention,
  ArchitectureAuditInputRow,
  ArchitectureAuditResponse,
  ArchitectureDecoding,
  ArchitectureDepth,
  ArchitectureRouting,
} from '../../types/architectureAudit';
import { Language } from '../../utils/i18n';
import {
  normalizeArchitectureAttention,
  normalizeArchitectureDecoding,
  normalizeArchitectureDepth,
  resolveTargetArchitectureColumns,
  splitLegacyArchitectureCell,
} from '../../utils/csvParser';
import { detectArchitectureAnomalies } from '../../utils/architectureAuditUtils';
import { requestArchitectureAudit } from '../../services/architectureAuditService';
import type { AuditBatchProgress } from '../../services/monitorApiClient';
import {
  batchUpdateSheetCells,
  CellUpdateSpec,
  columnIndexToA1,
  fetchSpreadsheetMetadata,
  formatCellRange,
  GoogleSheetsApiError,
  insertColumnsBatch,
} from '../../services/googleSheetsService';

interface ArchitectureAuditSectionProps {
  lang: Language;
  models: ModelRecord[];
  rawRows?: string[][];
  columnLayout?: SheetColumnLayout;
  activeSpreadsheetId: string;
  activeSheetId?: number;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  apiAvailable?: boolean;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
}

type FilterTab =
  | 'pending'
  | 'flagged'
  | 'all'
  | 'moe'
  | 'dense'
  | 'estimated'
  | 'looped'
  | 'diffusion'
  | 'hybrid_mla'
  | 'unknown';

interface RowEditState {
  routing: '' | ArchitectureRouting;
  depth: '' | ArchitectureDepth;
  decoding: '' | ArchitectureDecoding;
  attention: '' | ArchitectureAttention;
}

function getValueBadgeClass(val: string, kind: 'routing' | 'depth' | 'decoding' | 'attention'): string {
  if (!val) {
    return 'bg-slate-100 dark:bg-slate-800/80 text-slate-400 border-slate-200 dark:border-slate-700';
  }
  const isEst = val.endsWith('?');
  if (isEst) {
    return 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-200 border-dashed border-amber-400/80 dark:border-amber-700';
  }
  if (kind === 'routing') {
    return val === 'MoE'
      ? 'bg-indigo-100 dark:bg-indigo-900/45 text-indigo-800 dark:text-indigo-200 border-indigo-200 dark:border-indigo-800'
      : 'bg-sky-100 dark:bg-sky-900/45 text-sky-800 dark:text-sky-200 border-sky-200 dark:border-sky-800';
  }
  if (kind === 'depth') {
    return val === 'Looped'
      ? 'bg-fuchsia-100 dark:bg-fuchsia-900/45 text-fuchsia-800 dark:text-fuchsia-200 border-fuchsia-200 dark:border-fuchsia-800'
      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
  }
  if (kind === 'decoding') {
    return val === 'Diffusion'
      ? 'bg-rose-100 dark:bg-rose-900/45 text-rose-800 dark:text-rose-200 border-rose-200 dark:border-rose-800'
      : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
  }
  if (val === 'MLA') {
    return 'bg-emerald-100 dark:bg-emerald-900/45 text-emerald-800 dark:text-emerald-200 border-emerald-200 dark:border-emerald-800';
  }
  if (val === 'Linear/Hybrid') {
    return 'bg-teal-100 dark:bg-teal-900/45 text-teal-800 dark:text-teal-200 border-teal-200 dark:border-teal-800';
  }
  if (val === 'Sparse') {
    return 'bg-cyan-100 dark:bg-cyan-900/45 text-cyan-800 dark:text-cyan-200 border-cyan-200 dark:border-cyan-800';
  }
  return 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700';
}

export const ArchitectureAuditSection: React.FC<ArchitectureAuditSectionProps> = React.memo(
  ({
    lang,
    models,
    rawRows,
    columnLayout,
    activeSpreadsheetId,
    activeSheetId,
    activeSheetTitle,
    accessToken,
    isSheetsConnected,
    apiAvailable = true,
    onRefreshFromSheets,
    onSheetsAuthExpired,
    onWriteSuccess,
    onWriteError,
  }) => {
    const isDe = lang === 'de';

    const targetCols = useMemo(
      () => resolveTargetArchitectureColumns(rawRows || [], columnLayout),
      [rawRows, columnLayout]
    );

    const { allRows, missingRows, anomaliesByRow, needsReviewRows, flaggedCount } = useMemo(() => {
      const list: ArchitectureAuditInputRow[] = [];
      const missingSet = new Set<number>();
      const seen = new Set<number>();

      for (const m of models) {
        if (m.isFuture) continue;
        const rowNum = m.sheetRowNumber;
        if (typeof rowNum !== 'number' || rowNum < 3 || seen.has(rowNum)) continue;
        const displayName = (m.displayName || m.name || '').trim();
        if (!displayName) continue;
        seen.add(rowNum);

        const rawRoutingCell = targetCols.routing.alreadyHasHeader
          ? (rawRows?.[rowNum - 1]?.[targetCols.routing.colIndex] || '').trim()
          : '';
        const rawDepthCell = targetCols.depth.alreadyHasHeader
          ? (rawRows?.[rowNum - 1]?.[targetCols.depth.colIndex] || '').trim()
          : '';
        const rawDecodingCell = targetCols.decoding.alreadyHasHeader
          ? (rawRows?.[rowNum - 1]?.[targetCols.decoding.colIndex] || '').trim()
          : '';
        const rawAttentionCell = targetCols.attention.alreadyHasHeader
          ? (rawRows?.[rowNum - 1]?.[targetCols.attention.colIndex] || '').trim()
          : '';

        const legacy = splitLegacyArchitectureCell(rawRoutingCell);
        const currentDepth = normalizeArchitectureDepth(rawDepthCell) || m.architectureDepth || legacy.impliedDepth || '';
        const currentDecoding = normalizeArchitectureDecoding(rawDecodingCell) || m.architectureDecoding || '';
        const currentAttention = normalizeArchitectureAttention(rawAttentionCell) || m.architectureAttention || '';

        const aaModelName =
          typeof columnLayout?.colAaModelName === 'number' && columnLayout.colAaModelName >= 0
            ? (rawRows?.[rowNum - 1]?.[columnLayout.colAaModelName] || '').trim()
            : '';

        const row: ArchitectureAuditInputRow = {
          sheetRowNumber: rowNum,
          displayName,
          companyName: m.companyName || '',
          releaseDate: m.releaseDate || '',
          aaModelName,
          apiModelName: m.apiModelName || '',
          chatLink: m.chatLink || '',
          apiLink: m.apiLink || '',
          storyline: m.storyline || '',
          openWeights: m.openWeights,
          currentValue: rawRoutingCell || m.architecture || '',
          currentDepth,
          currentDecoding,
          currentAttention,
        };
        list.push(row);
        if (
          !legacy.routing ||
          !currentDepth ||
          !currentDecoding ||
          !currentAttention ||
          legacy.impliedDepth === 'Looped'
        ) {
          missingSet.add(rowNum);
        }
      }

      list.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
      const anomalies = detectArchitectureAnomalies(list);
      const missing = list.filter((r) => missingSet.has(r.sheetRowNumber));
      const needsReview = list.filter(
        (r) => missingSet.has(r.sheetRowNumber) || anomalies.has(r.sheetRowNumber)
      );
      return {
        allRows: list,
        missingRows: missing,
        anomaliesByRow: anomalies,
        needsReviewRows: needsReview,
        flaggedCount: anomalies.size,
      };
    }, [models, rawRows, targetCols, columnLayout]);

    const filledCount = allRows.length - missingRows.length;

    const [isExpanded, setIsExpanded] = useState(false);
    const [isAuditing, setIsAuditing] = useState(false);
    const [auditButton, setAuditButton] = useState<'primary' | 'all' | null>(null);
    const [auditProgress, setAuditProgress] = useState<AuditBatchProgress | null>(null);
    const [auditError, setAuditError] = useState<string | null>(null);
    const [auditReport, setAuditReport] = useState<ArchitectureAuditResponse | null>(null);
    const [selectedRows, setSelectedRows] = useState<Record<number, boolean>>({});
    const [editedRows, setEditedRows] = useState<Record<number, RowEditState>>({});
    const [filterTab, setFilterTab] = useState<FilterTab>('pending');
    const [isWriting, setIsWriting] = useState(false);
    const abortControllerRef = useRef<AbortController | null>(null);
    const [enabledCols, setEnabledCols] = useState<{
      routing: boolean;
      depth: boolean;
      decoding: boolean;
      attention: boolean;
    }>({ routing: true, depth: true, decoding: true, attention: true });

    const liveByRow = useMemo(() => {
      const map = new Map<number, ArchitectureAuditInputRow>();
      for (const r of allRows) map.set(r.sheetRowNumber, r);
      return map;
    }, [allRows]);

    const itemsWithLiveState = useMemo(() => {
      if (!auditReport) return [];
      return auditReport.items
        .filter((item) => liveByRow.has(item.sheetRowNumber))
        .map((item) => {
          const live = liveByRow.get(item.sheetRowNumber)!;
          const edited = editedRows[item.sheetRowNumber];
          const routing: '' | ArchitectureRouting = edited ? edited.routing : item.proposedValue;
          const depth: '' | ArchitectureDepth = edited ? edited.depth : item.proposedDepth;
          const decoding: '' | ArchitectureDecoding = edited ? edited.decoding : item.proposedDecoding;
          const attention: '' | ArchitectureAttention = edited ? edited.attention : item.proposedAttention;

          const liveRouting = (live.currentValue || '').trim();
          const liveDepth = (live.currentDepth || '').trim();
          const liveDecoding = (live.currentDecoding || '').trim();
          const liveAttention = (live.currentAttention || '').trim();

          const changedRouting = liveRouting.toLowerCase() !== routing.toLowerCase();
          const changedDepth = liveDepth.toLowerCase() !== depth.toLowerCase();
          const changedDecoding = liveDecoding.toLowerCase() !== decoding.toLowerCase();
          const changedAttention = liveAttention.toLowerCase() !== attention.toLowerCase();
          const isChanged =
            (enabledCols.routing && changedRouting) ||
            (enabledCols.depth && changedDepth) ||
            (enabledCols.decoding && changedDecoding) ||
            (enabledCols.attention && changedAttention);

          return {
            item,
            anomalies: anomaliesByRow.get(item.sheetRowNumber) || [],
            liveRouting,
            liveDepth,
            liveDecoding,
            liveAttention,
            effective: { routing, depth, decoding, attention },
            changedRouting,
            changedDepth,
            changedDecoding,
            changedAttention,
            isChanged,
          };
        });
    }, [auditReport, liveByRow, editedRows, anomaliesByRow, enabledCols]);

    const filteredEntries = useMemo(() => {
      switch (filterTab) {
        case 'pending':
          return itemsWithLiveState.filter((e) => e.isChanged);
        case 'flagged':
          return itemsWithLiveState.filter((e) => e.anomalies.length > 0);
        case 'moe':
          return itemsWithLiveState.filter(
            (e) => e.effective.routing === 'MoE' || e.effective.routing === 'MoE?'
          );
        case 'dense':
          return itemsWithLiveState.filter(
            (e) => e.effective.routing === 'Dense' || e.effective.routing === 'Dense?'
          );
        case 'estimated':
          return itemsWithLiveState.filter(
            (e) =>
              e.effective.routing.endsWith('?') ||
              e.effective.depth.endsWith('?') ||
              e.effective.decoding.endsWith('?') ||
              e.effective.attention.endsWith('?')
          );
        case 'looped':
          return itemsWithLiveState.filter(
            (e) => e.effective.depth === 'Looped' || e.effective.depth === 'Looped?'
          );
        case 'diffusion':
          return itemsWithLiveState.filter(
            (e) =>
              e.effective.decoding === 'Diffusion' ||
              e.effective.decoding === 'Diffusion?' ||
              e.effective.decoding === 'Hybrid' ||
              e.effective.decoding === 'Hybrid?'
          );
        case 'hybrid_mla':
          return itemsWithLiveState.filter((e) =>
            /^(MLA|Linear\/Hybrid|Sparse)\??$/.test(e.effective.attention)
          );
        case 'unknown':
          return itemsWithLiveState.filter((e) => !e.effective.routing);
        case 'all':
        default:
          return itemsWithLiveState;
      }
    }, [itemsWithLiveState, filterTab]);

    const counts = useMemo(() => {
      let pending = 0;
      let flagged = 0;
      let moe = 0;
      let dense = 0;
      let estimated = 0;
      let looped = 0;
      let diffusion = 0;
      let hybridMla = 0;
      let unknown = 0;
      for (const e of itemsWithLiveState) {
        if (e.isChanged) pending++;
        if (e.anomalies.length > 0) flagged++;
        if (e.effective.routing === 'MoE' || e.effective.routing === 'MoE?') moe++;
        else if (e.effective.routing === 'Dense' || e.effective.routing === 'Dense?') dense++;
        else unknown++;
        if (
          e.effective.routing.endsWith('?') ||
          e.effective.depth.endsWith('?') ||
          e.effective.decoding.endsWith('?') ||
          e.effective.attention.endsWith('?')
        ) {
          estimated++;
        }
        if (e.effective.depth === 'Looped' || e.effective.depth === 'Looped?') looped++;
        if (
          e.effective.decoding === 'Diffusion' ||
          e.effective.decoding === 'Diffusion?' ||
          e.effective.decoding === 'Hybrid' ||
          e.effective.decoding === 'Hybrid?'
        ) {
          diffusion++;
        }
        if (/^(MLA|Linear\/Hybrid|Sparse)\??$/.test(e.effective.attention)) hybridMla++;
      }
      return { pending, flagged, moe, dense, estimated, looped, diffusion, hybridMla, unknown };
    }, [itemsWithLiveState]);

    const selectedUpdates = useMemo(
      () => itemsWithLiveState.filter((e) => Boolean(selectedRows[e.item.sheetRowNumber]) && e.isChanged),
      [itemsWithLiveState, selectedRows]
    );

    const handleRunAudit = async (mode: 'review' | 'all', trigger: 'primary' | 'all') => {
      const targetRows = mode === 'review' && needsReviewRows.length > 0 ? needsReviewRows : allRows;
      if (targetRows.length === 0 || isAuditing) return;

      const applyReport = (result: ArchitectureAuditResponse) => {
        setAuditReport(result);
        const nextSelected: Record<number, boolean> = {};
        const nextEdits: Record<number, RowEditState> = {};
        for (const item of result.items) {
          nextEdits[item.sheetRowNumber] = {
            routing: item.proposedValue,
            depth: item.proposedDepth,
            decoding: item.proposedDecoding,
            attention: item.proposedAttention,
          };
          const live = liveByRow.get(item.sheetRowNumber);
          const changed =
            (live?.currentValue || '').trim().toLowerCase() !== item.proposedValue.toLowerCase() ||
            (live?.currentDepth || '').trim().toLowerCase() !== item.proposedDepth.toLowerCase() ||
            (live?.currentDecoding || '').trim().toLowerCase() !== item.proposedDecoding.toLowerCase() ||
            (live?.currentAttention || '').trim().toLowerCase() !== item.proposedAttention.toLowerCase();
          if (changed) nextSelected[item.sheetRowNumber] = true;
        }
        setEditedRows(nextEdits);
        setSelectedRows(nextSelected);
      };

      const controller = new AbortController();
      abortControllerRef.current = controller;

      setIsExpanded(true);
      setIsAuditing(true);
      setAuditButton(trigger);
      setAuditProgress({
        completedRows: 0,
        totalRows: targetRows.length,
        completedBatches: 0,
        totalBatches: Math.ceil(targetRows.length / 18),
      });
      setAuditError(null);
      try {
        const result = await requestArchitectureAudit(targetRows, {
          signal: controller.signal,
          onBatch: (progress, merged) => {
            setAuditProgress(progress);
            applyReport(merged);
          },
        });
        applyReport(result);
        setFilterTab(result.changedOrMissingCount > 0 ? 'pending' : 'all');
      } catch (err) {
        setAuditError(
          err instanceof Error
            ? err.message
            : isDe
            ? 'Architektur-Prüfung fehlgeschlagen.'
            : 'Architecture audit failed.'
        );
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setIsAuditing(false);
        setAuditButton(null);
        setAuditProgress(null);
      }
    };

    const handleToggleRow = (rowNum: number) => {
      setSelectedRows((prev) => ({ ...prev, [rowNum]: !prev[rowNum] }));
    };

    const handleFieldChange = (
      rowNum: number,
      field: keyof RowEditState,
      value: string
    ) => {
      const currentItem = auditReport?.items.find((i) => i.sheetRowNumber === rowNum);
      setEditedRows((prev) => {
        const base: RowEditState = prev[rowNum] ?? {
          routing: currentItem?.proposedValue || '',
          depth: currentItem?.proposedDepth || '',
          decoding: currentItem?.proposedDecoding || '',
          attention: currentItem?.proposedAttention || '',
        };
        const updated: RowEditState = {
          ...base,
          [field]: value,
        } as RowEditState;
        const live = liveByRow.get(rowNum);
        const isChanged =
          (live?.currentValue || '').trim().toLowerCase() !== updated.routing.toLowerCase() ||
          (live?.currentDepth || '').trim().toLowerCase() !== updated.depth.toLowerCase() ||
          (live?.currentDecoding || '').trim().toLowerCase() !== updated.decoding.toLowerCase() ||
          (live?.currentAttention || '').trim().toLowerCase() !== updated.attention.toLowerCase();
        setSelectedRows((selPrev) => ({ ...selPrev, [rowNum]: isChanged }));
        return { ...prev, [rowNum]: updated };
      });
    };

    const handleSelectVisible = (checked: boolean) => {
      setSelectedRows((prev) => {
        const next = { ...prev };
        for (const entry of filteredEntries) {
          if (!entry.isChanged) continue;
          next[entry.item.sheetRowNumber] = checked;
        }
        return next;
      });
    };

    const handleWriteSelected = async () => {
      if (!accessToken || !activeSpreadsheetId) return;

      const allColEntries = [
        { key: 'routing' as const, spec: targetCols.routing },
        { key: 'depth' as const, spec: targetCols.depth },
        { key: 'decoding' as const, spec: targetCols.decoding },
        { key: 'attention' as const, spec: targetCols.attention },
      ];
      const enabledColEntries = allColEntries.filter(({ key }) => enabledCols[key]);
      const missingEnabledEntries = enabledColEntries.filter(({ spec }) => !spec.alreadyHasHeader);
      const insertEnabledCount = missingEnabledEntries.filter(({ spec }) => spec.needsInsert).length;
      const effectiveColIndex: Record<'routing' | 'depth' | 'decoding' | 'attention', number> = {
        routing: targetCols.routing.colIndex,
        depth: targetCols.depth.colIndex,
        decoding: targetCols.decoding.colIndex,
        attention: targetCols.attention.colIndex,
      };
      if (missingEnabledEntries.length > 0) {
        const baseAnchor =
          targetCols.insertAtColIndex ??
          Math.min(...missingEnabledEntries.map(({ spec }) => spec.colIndex));
        missingEnabledEntries.forEach(({ key }, idx) => {
          effectiveColIndex[key] = baseAnchor + idx;
        });
      }

      const needsAnyCol = missingEnabledEntries.length > 0;
      if (selectedUpdates.length === 0 && !needsAnyCol) return;

      setIsWriting(true);
      setAuditError(null);
      try {
        // Atomically insert only enabled missing architecture columns in one batch
        if (insertEnabledCount > 0 && targetCols.insertAtColIndex !== null) {
          let resolvedSheetId = activeSheetId;
          if (typeof resolvedSheetId !== 'number') {
            const meta = await fetchSpreadsheetMetadata(activeSpreadsheetId, accessToken);
            const matched =
              meta.sheets.find((s) => s.title === activeSheetTitle) || meta.sheets[0];
            if (!matched) {
              throw new Error(
                isDe
                  ? 'Aktives Tabellenblatt konnte nicht ermittelt werden.'
                  : 'Could not resolve active sheet tab ID.'
              );
            }
            resolvedSheetId = matched.sheetId;
          }

          await insertColumnsBatch(
            activeSpreadsheetId,
            resolvedSheetId,
            [{ insertAtCol0Based: targetCols.insertAtColIndex, count: insertEnabledCount }],
            accessToken
          );
        }

        const updates: CellUpdateSpec[] = [];
        const histHeaderRow1Based = Math.max(0, (columnLayout?.historyStartRow ?? 36) - 1);

        for (const { key, spec } of missingEnabledEntries) {
          const colA1 = columnIndexToA1(effectiveColIndex[key]);
          updates.push({
            range: formatCellRange(activeSheetTitle, `${colA1}2`),
            value: spec.header,
          });
          if (histHeaderRow1Based > 2) {
            updates.push({
              range: formatCellRange(activeSheetTitle, `${colA1}${histHeaderRow1Based}`),
              value: spec.header,
            });
          }
        }

        const routingA1 = columnIndexToA1(effectiveColIndex.routing);
        const depthA1 = columnIndexToA1(effectiveColIndex.depth);
        const decodingA1 = columnIndexToA1(effectiveColIndex.decoding);
        const attentionA1 = columnIndexToA1(effectiveColIndex.attention);

        for (const entry of selectedUpdates) {
          const r = entry.item.sheetRowNumber;
          if (enabledCols.routing && entry.changedRouting) {
            updates.push({
              range: formatCellRange(activeSheetTitle, `${routingA1}${r}`),
              value: entry.effective.routing,
            });
          }
          if (
            enabledCols.depth &&
            (entry.changedDepth || !targetCols.depth.alreadyHasHeader)
          ) {
            if (entry.effective.depth || entry.changedDepth) {
              updates.push({
                range: formatCellRange(activeSheetTitle, `${depthA1}${r}`),
                value: entry.effective.depth,
              });
            }
          }
          if (
            enabledCols.decoding &&
            (entry.changedDecoding || !targetCols.decoding.alreadyHasHeader)
          ) {
            if (entry.effective.decoding || entry.changedDecoding) {
              updates.push({
                range: formatCellRange(activeSheetTitle, `${decodingA1}${r}`),
                value: entry.effective.decoding,
              });
            }
          }
          if (
            enabledCols.attention &&
            (entry.changedAttention || !targetCols.attention.alreadyHasHeader)
          ) {
            if (entry.effective.attention || entry.changedAttention) {
              updates.push({
                range: formatCellRange(activeSheetTitle, `${attentionA1}${r}`),
                value: entry.effective.attention,
              });
            }
          }
        }

        if (updates.length === 0) return;

        await batchUpdateSheetCells(activeSpreadsheetId, updates, accessToken, 'USER_ENTERED');

        const writtenRows = new Set(selectedUpdates.map((e) => e.item.sheetRowNumber));
        setSelectedRows((prev) => {
          const next = { ...prev };
          for (const rowNum of writtenRows) next[rowNum] = false;
          return next;
        });

        const addedHeaders = missingEnabledEntries.map(({ spec }) => spec.header);
        const headerSuffix =
          addedHeaders.length > 0
            ? isDe
              ? ` (+ neue Spalte${addedHeaders.length > 1 ? 'n' : ''}: ${addedHeaders.join(', ')})`
              : ` (+ new column${addedHeaders.length > 1 ? 's' : ''}: ${addedHeaders.join(', ')})`
            : '';

        onWriteSuccess(
          isDe
            ? `${selectedUpdates.length} Architektur-Zeile(n) aktualisiert${headerSuffix}.`
            : `Updated ${selectedUpdates.length} architecture row(s)${headerSuffix}.`
        );
        await onRefreshFromSheets(activeSpreadsheetId);
      } catch (err) {
        if (err instanceof GoogleSheetsApiError && err.isAuthError) {
          onSheetsAuthExpired?.();
        }
        onWriteError(
          err instanceof Error
            ? err.message
            : isDe
            ? 'Fehler beim Schreiben der Architektur-Spalten.'
            : 'Failed to write architecture columns.'
        );
      } finally {
        setIsWriting(false);
      }
    };

    const missingColHeaders = [
      targetCols.routing,
      targetCols.depth,
      targetCols.decoding,
      targetCols.attention,
    ]
      .filter((s) => !s.alreadyHasHeader)
      .map((s) => s.header);
    const missingEnabledColHeaders = [
      ...(enabledCols.routing ? [targetCols.routing] : []),
      ...(enabledCols.depth ? [targetCols.depth] : []),
      ...(enabledCols.decoding ? [targetCols.decoding] : []),
      ...(enabledCols.attention ? [targetCols.attention] : []),
    ]
      .filter((s) => !s.alreadyHasHeader)
      .map((s) => s.header);
    const hasAllColumns = missingColHeaders.length === 0;
    const hasAllEnabledColumns = missingEnabledColHeaders.length === 0;
    const allFilled = hasAllColumns && missingRows.length === 0;

    return (
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden w-full min-w-0 max-w-full">
        <div className="px-2.5 py-2 bg-slate-50/90 dark:bg-slate-900/90 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 sm:gap-2 min-w-0 max-w-full">
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
            <Cpu
              className={`w-3.5 h-3.5 shrink-0 ${
                allFilled && flaggedCount === 0
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : flaggedCount > 0
                  ? 'text-amber-600 dark:text-amber-400'
                  : 'text-indigo-600 dark:text-indigo-400'
              }`}
            />
            <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug truncate">
              {isDe ? 'Architektur (4 Achsen)' : 'Architecture (4 axes)'}
            </span>
          </button>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] min-w-0 max-w-full shrink-0">
            {hasAllColumns ? (
              <>
                {missingRows.length > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap">
                    {isDe ? `${missingRows.length} offen` : `${missingRows.length} open`}
                  </span>
                )}
                <span
                  className={`px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${
                    allFilled && flaggedCount === 0
                      ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                      : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  {filledCount}/{allRows.length} OK
                </span>
              </>
            ) : (
              <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold max-w-full truncate">
                +{missingColHeaders.length} {missingColHeaders.join(', ')}
              </span>
            )}

            {flaggedCount > 0 && (
              <span
                className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 font-bold whitespace-nowrap"
                title={
                  isDe
                    ? 'Widersprüche, unbestätigte Closed-Einträge, Nicht-LLMs oder Ära-Cutoffs'
                    : 'Contradictions, unverified closed entries, non-LLMs, or era cutoffs'
                }
              >
                {flaggedCount} {isDe ? 'auffällig' : 'flagged'}
              </span>
            )}

            {apiAvailable && needsReviewRows.length > 0 && filledCount > 0 && (
              <button
                type="button"
                disabled={isAuditing || !accessToken || isWriting || allRows.length === 0}
                onClick={() => void handleRunAudit('all', 'all')}
                title={
                  !accessToken
                    ? isDe
                      ? 'Bitte zuerst mit Google anmelden'
                      : 'Sign in with Google first'
                    : isDe
                    ? `Alle ${allRows.length} Modelle neu prüfen`
                    : `Audit all ${allRows.length} models`
                }
                className={CHECKER_SECONDARY_BTN_CLASS}
              >
                <RefreshCw
                  className={`w-3 h-3 shrink-0 ${
                    isAuditing && auditButton === 'all' ? 'animate-spin' : ''
                  }`}
                />
                <span>{isDe ? 'Alle' : 'All'}</span>
              </button>
            )}

            <CheckerRunButton
              lang={lang}
              isRunning={isAuditing && auditButton === 'primary'}
              disabled={isAuditing || !apiAvailable || !accessToken || isWriting || allRows.length === 0}
              title={
                !accessToken
                  ? isDe
                    ? 'Bitte zuerst mit Google anmelden'
                    : 'Sign in with Google first'
                  : needsReviewRows.length > 0 && filledCount > 0
                  ? isDe
                    ? `Prüft ${needsReviewRows.length} offene/auffällige Modelle`
                    : `Checks ${needsReviewRows.length} open/flagged models`
                  : isDe
                  ? `Prüft alle ${allRows.length} Modelle`
                  : `Checks all ${allRows.length} models`
              }
              onClick={() =>
                void handleRunAudit(
                  needsReviewRows.length > 0 && filledCount > 0 ? 'review' : 'all',
                  'primary'
                )
              }
            />
          </div>
        </div>

        {isExpanded && (
          <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 text-xs w-full min-w-0 max-w-full overflow-hidden">
            <CheckerSourcesBar
              lang={lang}
              sources={[
                { label: isDe ? 'OpenRouter API & Beschreibungen' : 'OpenRouter API & descriptions', url: 'https://openrouter.ai/models' },
                { label: 'models.dev', url: 'https://models.dev/' },
                { label: isDe ? 'HF Hub, config.json & Model Card' : 'HF Hub, config.json & Model Card', url: 'https://huggingface.co/models' },
                { label: isDe ? 'Familien-Regeln & Ära-Cutoffs' : 'Family rules & era cutoffs' },
                { label: 'Gemini (Helium / Hydrogen · Medium)' },
              ]}
            />
            <div className="p-2.5 space-y-2.5 w-full min-w-0 max-w-full overflow-hidden">
            {!hasAllColumns && (
              <p className="text-[11px] text-indigo-700 dark:text-indigo-300 font-medium break-words">
                {isDe
                  ? `Neue Spalte(n) beim Schreiben: ${missingColHeaders.join(', ')}.`
                  : `New column(s) on write: ${missingColHeaders.join(', ')}.`}
              </p>
            )}

            {auditError && (
              <div className="p-2 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-200 text-[11px] flex items-center gap-1.5 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="break-words min-w-0">{auditError}</span>
              </div>
            )}

            {!isAuditing && (auditReport?.failedGeminiCount ?? 0) > 0 && (
              <div className="p-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-[11px] flex items-center gap-1.5 min-w-0">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span className="break-words min-w-0">
                  {isDe
                    ? `${auditReport!.failedGeminiCount} Zeile(n) konnten per Helium/Hydrogen nicht abgeschlossen werden (Timeout / Rate-Limit) und wurden bewusst nicht geschätzt.`
                    : `${auditReport!.failedGeminiCount} row(s) could not complete via Helium/Hydrogen (timeout / rate limit) and were intentionally left blank instead of guessed.`}
                </span>
              </div>
            )}

            {isAuditing && (
              <CheckerProgressBar
                lang={lang}
                tone="indigo"
                centered
                progress={auditProgress}
                onCancel={() => abortControllerRef.current?.abort()}
                label={
                  isDe
                    ? 'Prüfe Varianten-Familien, HF config/README & KI (max. 18/Paket)…'
                    : 'Checking family variants, HF config/README & AI (max 18/batch)…'
                }
              />
            )}

            {!isAuditing && auditReport && (
              <>
                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-2 min-w-0 max-w-full">
                  <div className="flex flex-wrap items-center gap-1 text-[11px] min-w-0 max-w-full">
                    {(
                      [
                        { id: 'pending', label: isDe ? `Änderungen (${counts.pending})` : `Changes (${counts.pending})` },
                        ...(counts.flagged > 0
                          ? [{ id: 'flagged' as const, label: isDe ? `Prüffälle (${counts.flagged})` : `Flagged (${counts.flagged})` }]
                          : []),
                        { id: 'all', label: isDe ? `Alle (${itemsWithLiveState.length})` : `All (${itemsWithLiveState.length})` },
                        { id: 'moe', label: `MoE (${counts.moe})` },
                        { id: 'dense', label: `Dense (${counts.dense})` },
                        { id: 'estimated', label: isDe ? `Vermutung ? (${counts.estimated})` : `Est. ? (${counts.estimated})` },
                        { id: 'looped', label: `Looped (${counts.looped})` },
                        { id: 'diffusion', label: `Diff./Hybrid (${counts.diffusion})` },
                        { id: 'hybrid_mla', label: `MLA/Hybrid/Sparse (${counts.hybridMla})` },
                        { id: 'unknown', label: isDe ? `Offen (${counts.unknown})` : `Open (${counts.unknown})` },
                      ] as Array<{ id: FilterTab; label: string }>
                    ).map((tab) => (
                      <button
                        key={tab.id}
                        type="button"
                        onClick={() => setFilterTab(tab.id)}
                        className={`px-2 py-0.5 rounded-md border font-medium cursor-pointer transition-colors whitespace-nowrap ${
                          filterTab === tab.id
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-slate-50 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                        }`}
                      >
                        {tab.label}
                      </button>
                    ))}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 min-w-0 max-w-full">
                    <div className="flex flex-wrap items-center gap-1.5 mr-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/60 text-[10px] font-mono text-slate-700 dark:text-slate-300">
                      <span className="font-sans font-semibold text-slate-500 dark:text-slate-400">
                        {isDe ? 'Spalten:' : 'Cols:'}
                      </span>
                      {(
                        [
                          { key: 'routing', label: 'Routing' },
                          { key: 'depth', label: isDe ? 'Tiefe' : 'Depth' },
                          { key: 'decoding', label: 'Decoding' },
                          { key: 'attention', label: 'Attention' },
                        ] as const
                      ).map(({ key, label }) => (
                        <label key={key} className="inline-flex items-center gap-0.5 cursor-pointer select-none whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={enabledCols[key]}
                            onChange={(e) =>
                              setEnabledCols((prev) => ({ ...prev, [key]: e.target.checked }))
                            }
                            className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 cursor-pointer"
                          />
                          <span>{label}</span>
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleSelectVisible(true)}
                      className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                    >
                      {isDe ? 'Alle an' : 'Select visible'}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSelectVisible(false)}
                      className="px-2 py-0.5 rounded border border-slate-300 dark:border-slate-700 text-[11px] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer whitespace-nowrap"
                    >
                      {isDe ? 'Abwählen' : 'Clear'}
                    </button>
                    {isSheetsConnected && accessToken && (
                      <button
                        type="button"
                        disabled={isWriting || (selectedUpdates.length === 0 && hasAllEnabledColumns)}
                        onClick={() => void handleWriteSelected()}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-50 whitespace-nowrap"
                      >
                        {isWriting ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Save className="w-3 h-3" />
                        )}
                        <span>
                          {!hasAllEnabledColumns
                            ? isDe
                              ? `+${missingEnabledColHeaders.length} Sp. & ${selectedUpdates.length} speichern`
                              : `+${missingEnabledColHeaders.length} cols & save ${selectedUpdates.length}`
                            : isDe
                            ? `${selectedUpdates.length} schreiben`
                            : `Write ${selectedUpdates.length}`}
                        </span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Mobile portrait stacked cards */}
                <div className="md:hidden w-full max-w-full max-h-96 overflow-y-auto overflow-x-hidden border border-slate-200 dark:border-slate-800 rounded-lg divide-y divide-slate-200/80 dark:divide-slate-800">
                  {filteredEntries.length === 0 ? (
                    <div className="py-4 px-3 text-center text-[11px] text-slate-500 dark:text-slate-400">
                      {isDe ? 'Keine Einträge in diesem Filter.' : 'No entries in this filter.'}
                    </div>
                  ) : (
                    filteredEntries.map((entry) => {
                      const { item, effective, isChanged } = entry;
                      const badge = getCheckerSourceBadgeMeta(item.source, isDe);
                      const isChecked = Boolean(selectedRows[item.sheetRowNumber]) && isChanged;
                      const diffs: string[] = [];
                      if (entry.changedRouting && entry.liveRouting) {
                        diffs.push(`${entry.liveRouting}→${effective.routing || '∅'}`);
                      }
                      if (entry.changedDepth && entry.liveDepth) {
                        diffs.push(`${entry.liveDepth}→${effective.depth || '∅'}`);
                      }
                      if (entry.changedDecoding && entry.liveDecoding) {
                        diffs.push(`${entry.liveDecoding}→${effective.decoding || '∅'}`);
                      }
                      if (entry.changedAttention && entry.liveAttention) {
                        diffs.push(`${entry.liveAttention}→${effective.attention || '∅'}`);
                      }
                      return (
                        <div
                          key={item.sheetRowNumber}
                          className={`p-2 space-y-1.5 min-w-0 max-w-full ${
                            isChanged
                              ? 'bg-indigo-50/35 dark:bg-indigo-950/15'
                              : 'bg-white dark:bg-slate-900/40'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5 min-w-0">
                            <div className="flex items-center gap-1.5 min-w-0 flex-1">
                              <input
                                type="checkbox"
                                disabled={!isChanged}
                                checked={isChecked}
                                onChange={() => handleToggleRow(item.sheetRowNumber)}
                                className="rounded border-slate-300 text-indigo-600 cursor-pointer disabled:opacity-30 shrink-0"
                              />
                              <span className="font-mono text-[10px] text-slate-400 shrink-0">
                                #{item.sheetRowNumber}
                              </span>
                              <span className="font-semibold text-[11px] text-slate-900 dark:text-slate-100 truncate">
                                {item.displayName}
                              </span>
                              {entry.anomalies.length > 0 && (
                                <span
                                  className="inline-flex shrink-0 text-amber-600 dark:text-amber-400"
                                  title={entry.anomalies
                                    .map((a) => (isDe ? a.labelDe : a.labelEn))
                                    .join(' · ')}
                                >
                                  <AlertTriangle className="w-3 h-3" />
                                </span>
                              )}
                            </div>
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold shrink-0 whitespace-nowrap ${badge.className}`}
                              title={isDe ? item.reasonDe : item.reasonEn}
                            >
                              {badge.label}
                            </span>
                          </div>

                          {diffs.length > 0 && (
                            <div className="text-[10px] font-mono text-slate-400 break-words pl-5">
                              {diffs.join(' · ')}
                            </div>
                          )}

                          <div className="grid grid-cols-2 gap-1.5 pl-5">
                            <label className="flex flex-col gap-0.5 min-w-0">
                              <span className="text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                Routing
                              </span>
                              <select
                                value={effective.routing}
                                onChange={(e) =>
                                  handleFieldChange(item.sheetRowNumber, 'routing', e.target.value)
                                }
                                className={`w-full min-w-0 px-1 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer outline-none ${getValueBadgeClass(
                                  effective.routing,
                                  'routing'
                                )}`}
                              >
                                <option value="">—</option>
                                {ARCHITECTURE_ROUTING_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="flex flex-col gap-0.5 min-w-0">
                              <span className="text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                {isDe ? 'Tiefe' : 'Depth'}
                              </span>
                              <select
                                value={effective.depth}
                                onChange={(e) =>
                                  handleFieldChange(item.sheetRowNumber, 'depth', e.target.value)
                                }
                                className={`w-full min-w-0 px-1 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer outline-none ${getValueBadgeClass(
                                  effective.depth,
                                  'depth'
                                )}`}
                              >
                                <option value="">—</option>
                                {ARCHITECTURE_DEPTH_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="flex flex-col gap-0.5 min-w-0">
                              <span className="text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                Decoding
                              </span>
                              <select
                                value={effective.decoding}
                                onChange={(e) =>
                                  handleFieldChange(item.sheetRowNumber, 'decoding', e.target.value)
                                }
                                className={`w-full min-w-0 px-1 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer outline-none ${getValueBadgeClass(
                                  effective.decoding,
                                  'decoding'
                                )}`}
                              >
                                <option value="">—</option>
                                {ARCHITECTURE_DECODING_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </label>
                            <label className="flex flex-col gap-0.5 min-w-0">
                              <span className="text-[9px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                                Attention
                              </span>
                              <select
                                value={effective.attention}
                                onChange={(e) =>
                                  handleFieldChange(item.sheetRowNumber, 'attention', e.target.value)
                                }
                                className={`w-full min-w-0 px-1 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer outline-none ${getValueBadgeClass(
                                  effective.attention,
                                  'attention'
                                )}`}
                              >
                                <option value="">—</option>
                                {ARCHITECTURE_ATTENTION_OPTIONS.map((opt) => (
                                  <option key={opt} value={opt}>
                                    {opt}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>

                {/* Desktop table */}
                <div className="hidden md:block w-full max-w-full max-h-96 overflow-auto border border-slate-200 dark:border-slate-800 rounded-lg">
                  <table className="w-full text-left border-collapse text-[11px]">
                    <thead className="sticky top-0 bg-slate-100 dark:bg-slate-800/95 text-slate-600 dark:text-slate-300 z-10">
                      <tr>
                        <th className="py-1.5 px-2 w-7"></th>
                        <th className="py-1.5 px-2">{isDe ? 'Modell' : 'Model'}</th>
                        <th className="py-1.5 px-1.5">Routing</th>
                        <th className="py-1.5 px-1.5">{isDe ? 'Tiefe' : 'Depth'}</th>
                        <th className="py-1.5 px-1.5">Decoding</th>
                        <th className="py-1.5 px-1.5">Attention</th>
                        <th className="py-1.5 px-2">{isDe ? 'Quelle' : 'Source'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800">
                      {filteredEntries.length === 0 ? (
                        <tr>
                          <td
                            colSpan={7}
                            className="py-4 px-3 text-center text-slate-500 dark:text-slate-400"
                          >
                            {isDe
                              ? 'Keine Einträge in diesem Filter.'
                              : 'No entries in this filter.'}
                          </td>
                        </tr>
                      ) : (
                        filteredEntries.map((entry) => {
                          const { item, effective, isChanged } = entry;
                          const badge = getCheckerSourceBadgeMeta(item.source, isDe);
                          const isChecked = Boolean(selectedRows[item.sheetRowNumber]) && isChanged;
                          return (
                            <tr
                              key={item.sheetRowNumber}
                              className={
                                isChanged
                                  ? 'bg-indigo-50/35 dark:bg-indigo-950/15'
                                  : 'bg-white dark:bg-slate-900/40'
                              }
                            >
                              <td className="py-1 px-2 align-middle">
                                <input
                                  type="checkbox"
                                  disabled={!isChanged}
                                  checked={isChecked}
                                  onChange={() => handleToggleRow(item.sheetRowNumber)}
                                  className="rounded border-slate-300 text-indigo-600 cursor-pointer disabled:opacity-30"
                                />
                              </td>
                              <td className="py-1 px-2 align-middle">
                                <div className="flex items-center gap-1 min-w-[140px]">
                                  <span className="font-mono text-[10px] text-slate-400">
                                    #{item.sheetRowNumber}
                                  </span>
                                  <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                    {item.displayName}
                                  </span>
                                  {entry.anomalies.length > 0 && (
                                    <span
                                      className="inline-flex shrink-0 text-amber-600 dark:text-amber-400"
                                      title={entry.anomalies
                                        .map((a) => (isDe ? a.labelDe : a.labelEn))
                                        .join(' · ')}
                                    >
                                      <AlertTriangle className="w-3 h-3" />
                                    </span>
                                  )}
                                </div>
                                {(() => {
                                  const diffs: string[] = [];
                                  if (entry.changedRouting && entry.liveRouting) {
                                    diffs.push(`${entry.liveRouting}→${effective.routing || '∅'}`);
                                  }
                                  if (entry.changedDepth && entry.liveDepth) {
                                    diffs.push(`${entry.liveDepth}→${effective.depth || '∅'}`);
                                  }
                                  if (entry.changedDecoding && entry.liveDecoding) {
                                    diffs.push(`${entry.liveDecoding}→${effective.decoding || '∅'}`);
                                  }
                                  if (entry.changedAttention && entry.liveAttention) {
                                    diffs.push(`${entry.liveAttention}→${effective.attention || '∅'}`);
                                  }
                                  return diffs.length > 0 ? (
                                    <div className="text-[10px] font-mono text-slate-400 truncate">
                                      {diffs.join(' · ')}
                                    </div>
                                  ) : null;
                                })()}
                              </td>
                              <td className="py-1 px-1.5 align-middle">
                                <select
                                  value={effective.routing}
                                  onChange={(e) =>
                                    handleFieldChange(item.sheetRowNumber, 'routing', e.target.value)
                                  }
                                  className={`px-1 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer outline-none ${getValueBadgeClass(
                                    effective.routing,
                                    'routing'
                                  )}`}
                                >
                                  <option value="">—</option>
                                  {ARCHITECTURE_ROUTING_OPTIONS.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1 px-1.5 align-middle">
                                <select
                                  value={effective.depth}
                                  onChange={(e) =>
                                    handleFieldChange(item.sheetRowNumber, 'depth', e.target.value)
                                  }
                                  className={`px-1 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer outline-none ${getValueBadgeClass(
                                    effective.depth,
                                    'depth'
                                  )}`}
                                >
                                  <option value="">—</option>
                                  {ARCHITECTURE_DEPTH_OPTIONS.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1 px-1.5 align-middle">
                                <select
                                  value={effective.decoding}
                                  onChange={(e) =>
                                    handleFieldChange(item.sheetRowNumber, 'decoding', e.target.value)
                                  }
                                  className={`px-1 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer outline-none ${getValueBadgeClass(
                                    effective.decoding,
                                    'decoding'
                                  )}`}
                                >
                                  <option value="">—</option>
                                  {ARCHITECTURE_DECODING_OPTIONS.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1 px-1.5 align-middle">
                                <select
                                  value={effective.attention}
                                  onChange={(e) =>
                                    handleFieldChange(item.sheetRowNumber, 'attention', e.target.value)
                                  }
                                  className={`px-1 py-0.5 rounded border text-[10px] font-mono font-semibold cursor-pointer outline-none ${getValueBadgeClass(
                                    effective.attention,
                                    'attention'
                                  )}`}
                                >
                                  <option value="">—</option>
                                  {ARCHITECTURE_ATTENTION_OPTIONS.map((opt) => (
                                    <option key={opt} value={opt}>
                                      {opt}
                                    </option>
                                  ))}
                                </select>
                              </td>
                              <td className="py-1 px-2 align-middle">
                                <div className="flex items-center gap-1 flex-wrap">
                                  <span
                                    className={`px-1.5 py-0.5 rounded font-mono text-[10px] font-semibold ${badge.className}`}
                                    title={isDe ? item.reasonDe : item.reasonEn}
                                  >
                                    {badge.label}
                                  </span>
                                </div>
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            </div>
          </div>
        )}
      </div>
    );
  }
);

ArchitectureAuditSection.displayName = 'ArchitectureAuditSection';
