import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  ListChecks,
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
import type {
  BasicsAuditRequestRow,
  BasicsAuditResponse,
  BasicsColumnKind,
  MetadataAuditInputRow,
  MetadataAuditItem,
  MetadataAuditResponse,
} from '../../types/metadataAudit';
import { Language } from '../../utils/i18n';
import { requestBasicsAudit } from '../../services/metadataAuditService';
import {
  type AuditBatchProgress,
  PartialAuditError,
} from '../../services/monitorApiClient';
import {
  batchUpdateSheetCells,
  CellUpdateSpec,
  columnIndexToA1,
  formatCellRange,
  GoogleSheetsApiError,
} from '../../services/googleSheetsService';

type BasicKind = BasicsColumnKind;
type KindTab = 'all' | BasicKind;
type StatusTab = 'pending' | 'unverified' | 'all';

const BASIC_KINDS: BasicKind[] = ['release_date', 'model_creator', 'api_link'];

interface BasicsAuditSectionProps {
  lang: Language;
  models: ModelRecord[];
  rawRows?: string[][];
  columnLayout?: SheetColumnLayout;
  activeSpreadsheetId: string;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  apiAvailable?: boolean;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
}

function getColumnIndex(kind: BasicKind, layout?: SheetColumnLayout): number | null {
  if (!layout) return null;
  switch (kind) {
    case 'release_date':
      return typeof layout.colReleaseDate === 'number' && layout.colReleaseDate >= 0
        ? layout.colReleaseDate
        : null;
    case 'model_creator':
      return typeof layout.colModelCreator === 'number' && layout.colModelCreator >= 0
        ? layout.colModelCreator
        : null;
    case 'api_link':
      return typeof layout.colApiLink === 'number' && layout.colApiLink >= 0
        ? layout.colApiLink
        : null;
  }
}

function getKindMeta(kind: BasicKind, isDe: boolean) {
  switch (kind) {
    case 'release_date':
      return {
        shortLabel: isDe ? 'Release' : 'Release',
        pillClass:
          'bg-sky-100 dark:bg-sky-900/45 text-sky-800 dark:text-sky-200',
        emptyLabel: isDe ? 'fehlt' : 'missing',
        placeholder: 'YYYY-MM-DD',
      };
    case 'model_creator':
      return {
        shortLabel: isDe ? 'Hersteller' : 'Creator',
        pillClass:
          'bg-violet-100 dark:bg-violet-900/45 text-violet-800 dark:text-violet-200',
        emptyLabel: isDe ? 'fehlt' : 'missing',
        placeholder: 'Company',
      };
    case 'api_link':
      return {
        shortLabel: 'API-Link',
        pillClass:
          'bg-teal-100 dark:bg-teal-900/45 text-teal-800 dark:text-teal-200',
        emptyLabel: isDe ? 'leer / ungültig' : 'empty / invalid',
        placeholder: 'https://…',
      };
  }
}

function isValueMissing(kind: BasicKind, value: string): boolean {
  const s = (value || '').trim();
  if (!s) return true;
  if (kind === 'api_link') {
    if (s === '-' || s.toLowerCase() === 'n/a') return true;
    return !/^https?:\/\/[^\s]+\.[^\s]+/i.test(s);
  }
  if (kind === 'release_date') {
    return (
      !/^\d{4}-\d{2}-\d{2}/.test(s) &&
      !/^\d{4}-\d{2}$/.test(s) &&
      !/^\d{1,2}\.\d{1,2}\.\d{4}$/.test(s)
    );
  }
  return false;
}

function makeEntryKey(kind: BasicKind, rowNum: number): string {
  return `${kind}:${rowNum}`;
}

interface UnifiedEntry {
  key: string;
  kind: BasicKind;
  colLetter: string;
  item: MetadataAuditItem;
  liveCurrent: string;
  effectiveValue: string;
  isPending: boolean;
}

export const BasicsAuditSection: React.FC<BasicsAuditSectionProps> = React.memo(
  ({
    lang,
    models,
    rawRows,
    columnLayout,
    activeSpreadsheetId,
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

    const colInfoByKind = useMemo(() => {
      const map: Record<BasicKind, { index: number | null; letter: string | null }> = {
        release_date: { index: null, letter: null },
        model_creator: { index: null, letter: null },
        api_link: { index: null, letter: null },
      };
      for (const k of BASIC_KINDS) {
        const idx = getColumnIndex(k, columnLayout);
        map[k] = { index: idx, letter: idx !== null ? columnIndexToA1(idx) : null };
      }
      return map;
    }, [columnLayout]);

    const availableKinds = useMemo(
      () => BASIC_KINDS.filter((k) => colInfoByKind[k].index !== null),
      [colInfoByKind]
    );

    const lookupCompanies = useMemo(() => {
      if (!rawRows || typeof columnLayout?.colCompany !== 'number') return [] as string[];
      const set = new Set<string>();
      for (let i = 2; i < rawRows.length; i++) {
        const val = (rawRows[i]?.[columnLayout.colCompany] || '').trim();
        if (val) set.add(val);
      }
      return Array.from(set).sort();
    }, [rawRows, columnLayout]);

    const rowsByKind = useMemo(() => {
      const result: Record<
        BasicKind,
        { allRows: MetadataAuditInputRow[]; missingRows: MetadataAuditInputRow[]; liveByRow: Map<number, string> }
      > = {
        release_date: { allRows: [], missingRows: [], liveByRow: new Map() },
        model_creator: { allRows: [], missingRows: [], liveByRow: new Map() },
        api_link: { allRows: [], missingRows: [], liveByRow: new Map() },
      };

      const seen = new Set<number>();
      for (const m of models) {
        if (m.isFuture) continue;
        const rowNum = m.sheetRowNumber;
        if (typeof rowNum !== 'number' || rowNum < 3 || seen.has(rowNum)) continue;
        const displayName = (m.displayName || m.name || '').trim();
        if (!displayName) continue;
        seen.add(rowNum);

        const rawRow = rawRows?.[rowNum - 1];
        const aaModelName =
          typeof columnLayout?.colAaModelName === 'number' && columnLayout.colAaModelName >= 0
            ? (rawRow?.[columnLayout.colAaModelName] || '').trim()
            : '';

        for (const k of availableKinds) {
          const colIdx = colInfoByKind[k].index!;
          const currentValue = (rawRow?.[colIdx] || '').trim();
          const entry: MetadataAuditInputRow = {
            sheetRowNumber: rowNum,
            displayName,
            companyName: m.companyName || '',
            releaseDate: m.releaseDate || '',
            aaModelName,
            apiModelName: m.apiModelName || '',
            apiLink: m.apiLink || '',
            chatLink: m.chatLink || '',
            openWeights:
              typeof m.openWeights === 'boolean' ? (m.openWeights ? 'Open' : 'Closed') : '',
            currentValue,
          };
          result[k].allRows.push(entry);
          result[k].liveByRow.set(rowNum, currentValue);
          if (isValueMissing(k, currentValue)) {
            result[k].missingRows.push(entry);
          }
        }
      }

      for (const k of availableKinds) {
        result[k].allRows.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
        result[k].missingRows.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
      }

      return result;
    }, [models, rawRows, columnLayout, availableKinds, colInfoByKind]);

    const totalMissingCells = useMemo(
      () => availableKinds.reduce((sum, k) => sum + rowsByKind[k].missingRows.length, 0),
      [availableKinds, rowsByKind]
    );
    const totalCells = useMemo(
      () => availableKinds.reduce((sum, k) => sum + rowsByKind[k].allRows.length, 0),
      [availableKinds, rowsByKind]
    );
    const totalFilledCells = totalCells - totalMissingCells;
    const allFilled = totalCells > 0 && totalMissingCells === 0;

    const [isExpanded, setIsExpanded] = useState(false);
    const [isAuditing, setIsAuditing] = useState(false);
    const [auditButton, setAuditButton] = useState<'primary' | 'all' | null>(null);
    const [auditProgress, setAuditProgress] = useState<AuditBatchProgress | null>(null);
    const [auditError, setAuditError] = useState<string | null>(null);
    const [reports, setReports] = useState<Partial<Record<BasicKind, MetadataAuditResponse>>>({});
    const [selectedKeys, setSelectedKeys] = useState<Record<string, boolean>>({});
    const [editedValues, setEditedValues] = useState<Record<string, string>>({});
    const [kindTab, setKindTab] = useState<KindTab>('all');
    const [statusTab, setStatusTab] = useState<StatusTab>('pending');
    const [isWriting, setIsWriting] = useState(false);
    const abortControllerRef = useRef<AbortController | null>(null);

    const hasAnyReport = availableKinds.some((k) => Boolean(reports[k]));

    const allEntries = useMemo<UnifiedEntry[]>(() => {
      const list: UnifiedEntry[] = [];
      for (const k of availableKinds) {
        const rep = reports[k];
        const colLetter = colInfoByKind[k].letter;
        if (!rep || !colLetter) continue;
        const liveMap = rowsByKind[k].liveByRow;
        for (const item of rep.items) {
          if (!liveMap.has(item.sheetRowNumber)) continue;
          const key = makeEntryKey(k, item.sheetRowNumber);
          const liveCurrent = liveMap.get(item.sheetRowNumber) || '';
          const effectiveValue = (
            editedValues[key] !== undefined ? editedValues[key] : item.proposedValue
          ).trim();
          const isPending = effectiveValue.length > 0 && effectiveValue !== liveCurrent;
          list.push({
            key,
            kind: k,
            colLetter,
            item,
            liveCurrent,
            effectiveValue,
            isPending,
          });
        }
      }
      list.sort(
        (a, b) =>
          a.item.sheetRowNumber - b.item.sheetRowNumber ||
          BASIC_KINDS.indexOf(a.kind) - BASIC_KINDS.indexOf(b.kind)
      );
      return list;
    }, [availableKinds, reports, colInfoByKind, rowsByKind, editedValues]);

    const entriesForKindTab = useMemo(
      () => (kindTab === 'all' ? allEntries : allEntries.filter((e) => e.kind === kindTab)),
      [allEntries, kindTab]
    );

    const pendingTotalForKindTab = useMemo(
      () => entriesForKindTab.filter((e) => e.isPending).length,
      [entriesForKindTab]
    );
    const unverifiedTotalForKindTab = useMemo(
      () => entriesForKindTab.filter((e) => e.item.status === 'unverified').length,
      [entriesForKindTab]
    );

    const filteredEntries = useMemo(() => {
      switch (statusTab) {
        case 'pending':
          return entriesForKindTab.filter((e) => e.isPending);
        case 'unverified':
          return entriesForKindTab.filter((e) => e.item.status === 'unverified');
        case 'all':
        default:
          return entriesForKindTab;
      }
    }, [entriesForKindTab, statusTab]);

    const pendingCountByKind = useMemo(() => {
      const counts: Record<BasicKind, number> = {
        release_date: 0,
        model_creator: 0,
        api_link: 0,
      };
      for (const e of allEntries) {
        if (e.isPending) counts[e.kind] += 1;
      }
      return counts;
    }, [allEntries]);

    const selectedUpdates = useMemo(
      () =>
        allEntries.filter(
          (e) =>
            Boolean(selectedKeys[e.key]) &&
            e.effectiveValue.length > 0 &&
            e.effectiveValue !== e.liveCurrent
        ),
      [allEntries, selectedKeys]
    );

    const handleRunAudit = async (mode: 'missing' | 'all', trigger: 'primary' | 'all') => {
      if (isAuditing || availableKinds.length === 0) return;

      const byRowNum = new Map<number, BasicsAuditRequestRow>();
      let needsCreatorLookup = false;

      for (const k of availableKinds) {
        const target =
          mode === 'missing' && totalMissingCells > 0
            ? rowsByKind[k].missingRows
            : rowsByKind[k].allRows;
        if (target.length === 0) continue;
        if (k === 'model_creator') needsCreatorLookup = true;

        for (const r of target) {
          let existing = byRowNum.get(r.sheetRowNumber);
          if (!existing) {
            existing = {
              sheetRowNumber: r.sheetRowNumber,
              displayName: r.displayName,
              companyName: r.companyName,
              releaseDate: r.releaseDate,
              aaModelName: r.aaModelName,
              apiModelName: r.apiModelName,
              apiLink: r.apiLink,
              chatLink: r.chatLink,
              openWeights: r.openWeights,
              requestedKinds: [],
            };
            byRowNum.set(r.sheetRowNumber, existing);
          }
          if (!existing.requestedKinds.includes(k)) {
            existing.requestedKinds.push(k);
          }
          if (k === 'release_date') existing.currentReleaseDate = r.currentValue;
          else if (k === 'model_creator') existing.currentModelCreator = r.currentValue;
          else if (k === 'api_link') existing.currentApiLink = r.currentValue;
        }
      }

      const combinedRows = Array.from(byRowNum.values()).sort(
        (a, b) => a.sheetRowNumber - b.sheetRowNumber
      );
      if (combinedRows.length === 0) return;

      const applyKindReport = (kind: BasicKind, result: MetadataAuditResponse) => {
        setReports((prev) => ({ ...prev, [kind]: result }));
        const liveMap = rowsByKind[kind].liveByRow;
        setEditedValues((prev) => {
          const next = { ...prev };
          for (const item of result.items) {
            next[makeEntryKey(kind, item.sheetRowNumber)] = item.proposedValue || '';
          }
          return next;
        });
        setSelectedKeys((prev) => {
          const next = { ...prev };
          for (const item of result.items) {
            const key = makeEntryKey(kind, item.sheetRowNumber);
            const liveCurr = liveMap.get(item.sheetRowNumber) || '';
            next[key] = Boolean(
              item.proposedValue &&
                item.proposedValue !== liveCurr &&
                (item.status === 'missing' || item.status === 'changed') &&
                item.confidence !== 'low'
            );
          }
          return next;
        });
      };

      const applyBasicsResponse = (merged: BasicsAuditResponse) => {
        for (const k of BASIC_KINDS) {
          const rep = merged.resultsByKind?.[k];
          if (rep) applyKindReport(k, rep);
        }
      };

      const controller = new AbortController();
      abortControllerRef.current = controller;

      setIsExpanded(true);
      setIsAuditing(true);
      setAuditButton(trigger);
      setAuditError(null);
      setAuditProgress(null);

      let wasAborted = false;
      let anyPending = false;
      let anyUnverified = false;

      const scanOutcome = (merged: BasicsAuditResponse) => {
        for (const k of BASIC_KINDS) {
          const rep = merged.resultsByKind?.[k];
          if (!rep) continue;
          const liveMap = rowsByKind[k].liveByRow;
          if (
            rep.items.some((item) => {
              if (!liveMap.has(item.sheetRowNumber)) return false;
              const liveCurr = liveMap.get(item.sheetRowNumber) || '';
              const proposed = (item.proposedValue || '').trim();
              return Boolean(proposed && proposed !== liveCurr);
            })
          ) {
            anyPending = true;
          }
          if (rep.unverifiedCount > 0) {
            anyUnverified = true;
          }
        }
      };

      let latestMerged: BasicsAuditResponse | null = null;
      try {
        const result = await requestBasicsAudit(
          combinedRows,
          needsCreatorLookup ? lookupCompanies : undefined,
          {
            signal: controller.signal,
            onBatch: (progress, merged) => {
              latestMerged = merged;
              setAuditProgress(progress);
              applyBasicsResponse(merged);
            },
          }
        );
        applyBasicsResponse(result);
        scanOutcome(result);
        setKindTab('all');
        setStatusTab(anyPending ? 'pending' : anyUnverified ? 'unverified' : 'all');
      } catch (err) {
        if (latestMerged) {
          scanOutcome(latestMerged);
        }
        if (err instanceof PartialAuditError) {
          if (err.aborted) {
            wasAborted = true;
            setAuditError(
              isDe
                ? 'Prüfung abgebrochen — bereits abgerufene Pakete bleiben erhalten.'
                : 'Audit cancelled — already fetched batches were kept.'
            );
          } else {
            setAuditError(err.message);
          }
        } else {
          setAuditError(
            err instanceof Error
              ? err.message
              : isDe
              ? 'Prüfung fehlgeschlagen.'
              : 'Audit failed.'
          );
        }
        setKindTab('all');
        setStatusTab(anyPending || wasAborted ? 'pending' : anyUnverified ? 'unverified' : 'all');
      } finally {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        setIsAuditing(false);
        setAuditButton(null);
        setAuditProgress(null);
      }
    };

    const handleWriteSelected = async () => {
      if (!accessToken || !activeSpreadsheetId || selectedUpdates.length === 0) return;
      setIsWriting(true);
      setAuditError(null);
      try {
        const updates: CellUpdateSpec[] = selectedUpdates.map((entry) => ({
          range: formatCellRange(
            activeSheetTitle,
            `${entry.colLetter}${entry.item.sheetRowNumber}`
          ),
          value: entry.effectiveValue,
        }));
        await batchUpdateSheetCells(activeSpreadsheetId, updates, accessToken, 'RAW');

        const counts: Record<BasicKind, number> = {
          release_date: 0,
          model_creator: 0,
          api_link: 0,
        };
        setSelectedKeys((prev) => {
          const next = { ...prev };
          for (const e of selectedUpdates) {
            next[e.key] = false;
            counts[e.kind] += 1;
          }
          return next;
        });

        const parts = BASIC_KINDS.filter((k) => counts[k] > 0).map(
          (k) => `${counts[k]} ${getKindMeta(k, isDe).shortLabel}`
        );
        onWriteSuccess(
          isDe
            ? `Basics geschrieben: ${parts.join(' · ')}.`
            : `Basics updated: ${parts.join(' · ')}.`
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
            ? 'Fehler beim Schreiben ins Google Sheet.'
            : 'Failed to write to Google Sheet.'
        );
      } finally {
        setIsWriting(false);
      }
    };

    const handleSelectVisible = (checked: boolean) => {
      setSelectedKeys((prev) => {
        const next = { ...prev };
        for (const entry of filteredEntries) {
          if (!entry.effectiveValue || entry.effectiveValue === entry.liveCurrent) continue;
          next[entry.key] = checked;
        }
        return next;
      });
    };

    if (availableKinds.length === 0) return null;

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
            <ListChecks
              className={`w-3.5 h-3.5 shrink-0 ${
                allFilled
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-indigo-600 dark:text-indigo-400'
              }`}
            />
            <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug truncate">
              Basics
            </span>
            <span className="text-[10px] text-slate-500 dark:text-slate-400 truncate hidden sm:inline">
              {isDe ? '(Release · Hersteller · API-Link)' : '(Release · Creator · API link)'}
            </span>
          </button>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] min-w-0 max-w-full shrink-0">
            {allFilled ? (
              <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-bold whitespace-nowrap">
                {totalFilledCells}/{totalCells} OK
              </span>
            ) : (
              <>
                <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 font-bold whitespace-nowrap">
                  {totalMissingCells} {isDe ? 'offen' : 'open'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-bold whitespace-nowrap">
                  {totalFilledCells}/{totalCells} OK
                </span>
              </>
            )}
            {apiAvailable && totalMissingCells > 0 && totalFilledCells > 0 && (
              <button
                type="button"
                disabled={isAuditing || !accessToken || totalCells === 0}
                onClick={() => handleRunAudit('all', 'all')}
                title={
                  !accessToken
                    ? isDe
                      ? 'Bitte zuerst mit Google anmelden'
                      : 'Sign in with Google first'
                    : isDe
                    ? `Alle Zellen (${availableKinds.map((k) => getKindMeta(k, isDe).shortLabel).join(', ')}) neu prüfen`
                    : `Check all cells (${availableKinds.map((k) => getKindMeta(k, isDe).shortLabel).join(', ')})`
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
            {apiAvailable && (
              <CheckerRunButton
                lang={lang}
                isRunning={isAuditing && auditButton === 'primary'}
                disabled={isAuditing || !accessToken || totalCells === 0}
                title={
                  !accessToken
                    ? isDe
                      ? 'Bitte zuerst mit Google anmelden'
                      : 'Sign in with Google first'
                    : totalMissingCells > 0
                    ? isDe
                      ? `Prüft ${totalMissingCells} offene Zellen (Release, Hersteller, API-Link)`
                      : `Checks ${totalMissingCells} open cells (Release, Creator, API link)`
                    : isDe
                    ? `Prüft alle ${totalCells} Zellen`
                    : `Checks all ${totalCells} cells`
                }
                onClick={() =>
                  handleRunAudit(totalMissingCells > 0 ? 'missing' : 'all', 'primary')
                }
              />
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="border-t border-slate-200 dark:border-slate-800 min-w-0 max-w-full">
            <CheckerSourcesBar
              lang={lang}
              sources={[
                { label: 'Artificial Analysis', url: 'https://artificialanalysis.ai/leaderboards/models' },
                { label: 'models.dev', url: 'https://models.dev/' },
                { label: 'OpenRouter API', url: 'https://openrouter.ai/api/v1/models' },
                { label: 'Hugging Face', url: 'https://huggingface.co/models' },
                { label: isDe ? 'Anbieter-Regeln & Lookup' : 'Provider rules & Lookup' },
              ]}
            />

            {/* Column summary chips before first run */}
            {!isAuditing && !hasAnyReport && (
              <div className="px-2.5 py-2 flex flex-wrap items-center gap-1.5 text-[10px] font-mono bg-white dark:bg-slate-900/40">
                {availableKinds.map((k) => {
                  const meta = getKindMeta(k, isDe);
                  const missingCount = rowsByKind[k].missingRows.length;
                  const total = rowsByKind[k].allRows.length;
                  const colLetter = colInfoByKind[k].letter;
                  return (
                    <span
                      key={k}
                      className={`px-2 py-0.5 rounded font-semibold ${
                        missingCount === 0
                          ? 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {colLetter ? `${colLetter} · ` : ''}
                      {meta.shortLabel}: {missingCount === 0 ? `${total}/${total} OK` : `${missingCount} ${isDe ? 'offen' : 'open'}`}
                    </span>
                  );
                })}
              </div>
            )}

            {!isAuditing && hasAnyReport && (
              <div className="px-2.5 py-2 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-slate-900/40 font-mono text-[10px]">
                {/* Column filter tabs */}
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setKindTab('all')}
                    className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                      kindTab === 'all'
                        ? 'bg-indigo-600 text-white font-bold'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {isDe ? 'Alle Spalten' : 'All columns'} (
                    {BASIC_KINDS.reduce((s, k) => s + pendingCountByKind[k], 0)})
                  </button>
                  {availableKinds.map((k) => {
                    const meta = getKindMeta(k, isDe);
                    const count = pendingCountByKind[k];
                    const colLetter = colInfoByKind[k].letter;
                    return (
                      <button
                        key={k}
                        type="button"
                        onClick={() => setKindTab(k)}
                        className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                          kindTab === k
                            ? 'bg-indigo-600 text-white font-bold'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                        }`}
                      >
                        {colLetter ? `${colLetter} ` : ''}
                        {meta.shortLabel} ({count})
                      </button>
                    );
                  })}
                </div>

                {/* Status filter tabs */}
                <div className="flex flex-wrap items-center gap-1">
                  {(
                    [
                      ['pending', isDe ? `Offen (${pendingTotalForKindTab})` : `Pending (${pendingTotalForKindTab})`],
                      ['unverified', isDe ? `Unklar (${unverifiedTotalForKindTab})` : `Unverified (${unverifiedTotalForKindTab})`],
                      ['all', isDe ? `Alle (${entriesForKindTab.length})` : `All (${entriesForKindTab.length})`],
                    ] as Array<[StatusTab, string]>
                  ).map(([tab, label]) => (
                    <button
                      key={tab}
                      type="button"
                      onClick={() => setStatusTab(tab)}
                      className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                        statusTab === tab
                          ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 font-bold'
                          : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {auditError && (
              <div className="m-2.5 flex items-start gap-2 px-2.5 py-2 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 text-xs">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{auditError}</span>
              </div>
            )}

            {isAuditing && (
              <CheckerProgressBar
                lang={lang}
                tone="indigo"
                progress={auditProgress}
                onCancel={() => abortControllerRef.current?.abort()}
                label={
                  isDe
                    ? 'Prüfe Basics (Release, Hersteller, API-Link) ohne KI…'
                    : 'Checking Basics (Release, Creator, API link) without AI…'
                }
              />
            )}

            {!isAuditing && hasAnyReport && (
              <>
                {filteredEntries.length === 0 ? (
                  <div className="px-3 py-3 text-[11px] text-slate-500 dark:text-slate-400">
                    {isDe ? 'Keine Einträge in diesem Filter.' : 'No entries in this filter.'}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80 max-h-80 overflow-y-auto overflow-x-hidden">
                    {filteredEntries.map((entry) => {
                      const meta = getKindMeta(entry.kind, isDe);
                      const badge = getCheckerSourceBadgeMeta(entry.item.source, isDe);
                      const checked = Boolean(selectedKeys[entry.key]);
                      const canSelect =
                        entry.effectiveValue.length > 0 &&
                        entry.effectiveValue !== entry.liveCurrent;
                      return (
                        <div
                          key={entry.key}
                          className="px-2.5 py-2 flex flex-col gap-1.5 text-[11px] min-w-0 max-w-full hover:bg-slate-50/60 dark:hover:bg-slate-800/30"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked && canSelect}
                              disabled={!canSelect || !isSheetsConnected}
                              onChange={(e) =>
                                setSelectedKeys((prev) => ({
                                  ...prev,
                                  [entry.key]: e.target.checked,
                                }))
                              }
                              className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 shrink-0 cursor-pointer disabled:cursor-not-allowed"
                            />
                            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                              Z{entry.item.sheetRowNumber}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-bold whitespace-nowrap ${meta.pillClass}`}
                            >
                              {entry.colLetter} · {meta.shortLabel}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[16rem]">
                              {entry.item.displayName}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-semibold whitespace-nowrap ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            {entry.item.evidenceUrl && (
                              <a
                                href={entry.item.evidenceUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-0.5 text-[10px] text-indigo-600 dark:text-indigo-400 hover:underline ml-auto shrink-0"
                              >
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                          </div>

                          <div className="flex flex-col sm:flex-row sm:items-center gap-1.5 min-w-0 pl-5">
                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-full sm:max-w-[35%]">
                              {entry.liveCurrent || `(${meta.emptyLabel})`}
                            </span>
                            <span className="hidden sm:inline text-slate-400 text-[10px]">→</span>
                            <input
                              type="text"
                              value={
                                editedValues[entry.key] !== undefined
                                  ? editedValues[entry.key]
                                  : entry.item.proposedValue
                              }
                              placeholder={meta.placeholder}
                              onChange={(e) => {
                                const val = e.target.value;
                                setEditedValues((prev) => ({
                                  ...prev,
                                  [entry.key]: val,
                                }));
                                const trimmed = val.trim();
                                setSelectedKeys((prev) => ({
                                  ...prev,
                                  [entry.key]: trimmed.length > 0 && trimmed !== entry.liveCurrent,
                                }));
                              }}
                              className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[10px] text-slate-900 dark:text-slate-100"
                            />
                          </div>

                          <div className="pl-5 text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                            {isDe ? entry.item.reasonDe : entry.item.reasonEn}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {isSheetsConnected && accessToken && filteredEntries.length > 0 && (
                  <div className="px-2.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => handleSelectVisible(true)}
                        className={CHECKER_SECONDARY_BTN_CLASS}
                      >
                        {isDe ? 'Alle wählen' : 'Select all'}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleSelectVisible(false)}
                        className={CHECKER_SECONDARY_BTN_CLASS}
                      >
                        {isDe ? 'Keine' : 'None'}
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={selectedUpdates.length === 0 || isWriting}
                      onClick={handleWriteSelected}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-400 text-white text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed whitespace-nowrap"
                    >
                      {isWriting ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Save className="w-3 h-3" />
                      )}
                      <span>
                        {isDe
                          ? `${selectedUpdates.length} Zelle(n) schreiben`
                          : `Write ${selectedUpdates.length} cell(s)`}
                      </span>
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    );
  }
);

BasicsAuditSection.displayName = 'BasicsAuditSection';
