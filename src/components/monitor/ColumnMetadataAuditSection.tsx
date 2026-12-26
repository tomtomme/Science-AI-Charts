import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Factory,
  Fingerprint,
  Loader2,
  RefreshCw,
  Save,
  Webhook,
} from 'lucide-react';
import {
  CHECKER_SECONDARY_BTN_CLASS,
  CheckerRunButton,
  CheckerSourceEntry,
  CheckerSourcesBar,
} from './CheckerRowPrimitives';
import { ModelRecord, SheetColumnLayout } from '../../types';
import type {
  MetadataAuditInputRow,
  MetadataAuditKind,
  MetadataAuditResponse,
  MetadataAuditSource,
} from '../../types/metadataAudit';
import { Language } from '../../utils/i18n';
import { requestMetadataAudit } from '../../services/metadataAuditService';
import {
  batchUpdateSheetCells,
  CellUpdateSpec,
  columnIndexToA1,
  GoogleSheetsApiError,
  quoteSheetTitle,
} from '../../services/googleSheetsService';

interface ColumnMetadataAuditSectionProps {
  kind: MetadataAuditKind;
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

type FilterTab = 'pending' | 'all' | 'unverified';

function formatCellRange(sheetTitle: string | undefined, cellA1: string): string {
  const trimmed = (sheetTitle || '').trim();
  if (!trimmed) return cellA1;
  return `${quoteSheetTitle(trimmed)}!${cellA1}`;
}

function getTargetColumnIndex(
  kind: MetadataAuditKind,
  layout?: SheetColumnLayout
): number | null {
  if (!layout) return null;
  switch (kind) {
    case 'release_date':
      return typeof layout.colReleaseDate === 'number' && layout.colReleaseDate >= 0
        ? layout.colReleaseDate
        : null;
    case 'aa_model_name':
      return typeof layout.colAaModelName === 'number' && layout.colAaModelName >= 0
        ? layout.colAaModelName
        : null;
    case 'api_link':
      return typeof layout.colApiLink === 'number' && layout.colApiLink >= 0
        ? layout.colApiLink
        : null;
    case 'model_creator':
      return typeof layout.colModelCreator === 'number' && layout.colModelCreator >= 0
        ? layout.colModelCreator
        : null;
  }
}

function getKindMeta(kind: MetadataAuditKind, isDe: boolean): {
  title: string;
  icon: React.FC<{ className?: string }>;
  sources: CheckerSourceEntry[];
  emptyValueLabel: string;
  writeLabel: (n: number) => string;
  placeholderDe: string;
  placeholderEn: string;
} {
  switch (kind) {
    case 'api_link':
      return {
        title: isDe ? 'API-Links (Konsole / Repo)' : 'API Links (Console / Repo)',
        icon: Webhook,
        sources: [
          { label: isDe ? 'Anbieter-Regeln' : 'Provider rules' },
          { label: 'OpenRouter API', url: 'https://openrouter.ai/api/v1/models' },
          { label: 'Hugging Face' , url: 'https://huggingface.co/models' },
          { label: 'models.dev', url: 'https://models.dev/' },
          { label: isDe ? 'KI-Check (Fallback)' : 'AI check (fallback)' },
        ],
        emptyValueLabel: isDe ? 'leer / ungültig' : 'empty / invalid',
        writeLabel: (n) => (isDe ? `${n} API-Link(s) schreiben` : `Write ${n} API link(s)`),
        placeholderDe: 'https://…',
        placeholderEn: 'https://…',
      };
    case 'release_date':
      return {
        title: isDe ? 'Release-Daten' : 'Release Dates',
        icon: Calendar,
        sources: [
          { label: 'models.dev', url: 'https://models.dev/' },
          { label: 'OpenRouter API', url: 'https://openrouter.ai/api/v1/models' },
          { label: 'Artificial Analysis', url: 'https://artificialanalysis.ai/leaderboards/models' },
          { label: isDe ? 'KI-Check (Fallback)' : 'AI check (fallback)' },
        ],
        emptyValueLabel: isDe ? 'fehlt / ungültig' : 'missing / invalid',
        writeLabel: (n) => (isDe ? `${n} Datum/Daten schreiben` : `Write ${n} date(s)`),
        placeholderDe: 'YYYY-MM-DD',
        placeholderEn: 'YYYY-MM-DD',
      };
    case 'model_creator':
      return {
        title: isDe ? 'Hersteller (Model Creator)' : 'Model Creator',
        icon: Factory,
        sources: [
          { label: isDe ? 'Sheet Lookup (Company)' : 'Sheet Lookup (Company)' },
          { label: 'OpenRouter API', url: 'https://openrouter.ai/api/v1/models' },
          { label: 'models.dev', url: 'https://models.dev/' },
          { label: isDe ? 'KI-Check (Fallback)' : 'AI check (fallback)' },
        ],
        emptyValueLabel: isDe ? 'fehlt' : 'missing',
        writeLabel: (n) => (isDe ? `${n} Hersteller schreiben` : `Write ${n} creator(s)`),
        placeholderDe: 'Company',
        placeholderEn: 'Company',
      };
    case 'aa_model_name':
      return {
        title: isDe ? 'AA-Modellnamen (Matching)' : 'AA Model Names (Matching)',
        icon: Fingerprint,
        sources: [
          { label: 'Artificial Analysis', url: 'https://artificialanalysis.ai/leaderboards/models' },
          { label: 'models.dev', url: 'https://models.dev/' },
          { label: 'OpenRouter API', url: 'https://openrouter.ai/api/v1/models' },
        ],
        emptyValueLabel: isDe ? 'fehlt' : 'missing',
        writeLabel: (n) => (isDe ? `${n} AA-Name(n) schreiben` : `Write ${n} AA name(s)`),
        placeholderDe: 'AA Model Name',
        placeholderEn: 'AA Model Name',
      };
  }
}

function getSourceBadgeMeta(
  source: MetadataAuditSource,
  isDe: boolean
): { label: string; className: string } {
  switch (source) {
    case 'aa_leaderboard':
      return {
        label: 'AA',
        className: 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-300',
      };
    case 'models_dev':
      return {
        label: 'models.dev',
        className: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300',
      };
    case 'openrouter':
      return {
        label: 'OpenRouter',
        className: 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300',
      };
    case 'huggingface':
      return {
        label: 'HF',
        className: 'bg-orange-100 dark:bg-orange-900/50 text-orange-800 dark:text-orange-300',
      };
    case 'sheet_lookup':
      return {
        label: 'Lookup',
        className: 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300',
      };
    case 'provider_rule':
      return {
        label: isDe ? 'Regel' : 'Rule',
        className: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
      };
    case 'gemini_llm':
      return {
        label: isDe ? 'KI-Check' : 'AI check',
        className: 'bg-violet-100 dark:bg-violet-900/50 text-violet-800 dark:text-violet-300',
      };
  }
}

function isValueMissingForKind(kind: MetadataAuditKind, value: string): boolean {
  const s = (value || '').trim();
  if (!s) return true;
  if (kind === 'api_link') {
    if (s === '-' || s.toLowerCase() === 'n/a') return true;
    return !/^https?:\/\/[^\s]+\.[^\s]+/i.test(s);
  }
  if (kind === 'release_date') {
    return !/^\d{4}-\d{2}-\d{2}/.test(s) && !/^\d{4}-\d{2}$/.test(s) && !/^\d{1,2}\.\d{1,2}\.\d{4}$/.test(s);
  }
  return false;
}

export const ColumnMetadataAuditSection: React.FC<ColumnMetadataAuditSectionProps> = React.memo(
  ({
    kind,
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
    const meta = useMemo(() => getKindMeta(kind, isDe), [kind, isDe]);
    const targetColIndex = getTargetColumnIndex(kind, columnLayout);
    const targetColLetter = targetColIndex !== null ? columnIndexToA1(targetColIndex) : null;

    const lookupCompanies = useMemo(() => {
      if (kind !== 'model_creator' || !rawRows || typeof columnLayout?.colCompany !== 'number') {
        return [] as string[];
      }
      const set = new Set<string>();
      for (let i = 2; i < rawRows.length; i++) {
        const val = (rawRows[i]?.[columnLayout.colCompany] || '').trim();
        if (val) set.add(val);
      }
      return Array.from(set).sort();
    }, [kind, rawRows, columnLayout]);

    const { allRows, missingRows } = useMemo(() => {
      const list: MetadataAuditInputRow[] = [];
      const missing: MetadataAuditInputRow[] = [];
      if (targetColIndex === null) return { allRows: list, missingRows: missing };
      const seen = new Set<number>();

      for (const m of models) {
        if (m.isFuture) continue;
        const rowNum = m.sheetRowNumber;
        if (typeof rowNum !== 'number' || rowNum < 3 || seen.has(rowNum)) continue;
        const displayName = (m.displayName || m.name || '').trim();
        if (!displayName) continue;
        seen.add(rowNum);

        const rawRow = rawRows?.[rowNum - 1];
        const currentValue = (rawRow?.[targetColIndex] || '').trim();
        const aaModelName =
          typeof columnLayout?.colAaModelName === 'number' && columnLayout.colAaModelName >= 0
            ? (rawRow?.[columnLayout.colAaModelName] || '').trim()
            : '';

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
        list.push(entry);
        if (isValueMissingForKind(kind, currentValue)) {
          missing.push(entry);
        }
      }

      list.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
      missing.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
      return { allRows: list, missingRows: missing };
    }, [kind, models, rawRows, columnLayout, targetColIndex]);

    const [isExpanded, setIsExpanded] = useState(false);
    const [isAuditing, setIsAuditing] = useState(false);
    const [auditError, setAuditError] = useState<string | null>(null);
    const [auditReport, setAuditReport] = useState<MetadataAuditResponse | null>(null);
    const [selectedRows, setSelectedRows] = useState<Record<number, boolean>>({});
    const [editedValues, setEditedValues] = useState<Record<number, string>>({});
    const [filterTab, setFilterTab] = useState<FilterTab>('pending');
    const [isWriting, setIsWriting] = useState(false);

    const filledCount = allRows.length - missingRows.length;
    const allFilled = allRows.length > 0 && missingRows.length === 0;

    const liveCurrentByRow = useMemo(() => {
      const map = new Map<number, string>();
      for (const r of allRows) {
        map.set(r.sheetRowNumber, r.currentValue || '');
      }
      return map;
    }, [allRows]);

    const itemsWithLiveState = useMemo(() => {
      if (!auditReport) return [];
      return auditReport.items
        .filter((item) => liveCurrentByRow.has(item.sheetRowNumber))
        .map((item) => {
          const liveCurrent = liveCurrentByRow.get(item.sheetRowNumber) || '';
          const effectiveValue = (
            editedValues[item.sheetRowNumber] !== undefined
              ? editedValues[item.sheetRowNumber]
              : item.proposedValue
          ).trim();
          const hasProposal = effectiveValue.length > 0;
          const isEditableDiff = hasProposal && effectiveValue !== liveCurrent;
          return {
            item,
            liveCurrent,
            effectiveValue,
            isChangedOrMissing: isEditableDiff || (item.status === 'changed' && item.proposedValue !== liveCurrent),
            isPending:
              isEditableDiff ||
              (item.status === 'changed' &&
                item.proposedValue === liveCurrent &&
                kind === 'aa_model_name'),
          };
        });
    }, [auditReport, liveCurrentByRow, editedValues, kind]);

    const filteredEntries = useMemo(() => {
      switch (filterTab) {
        case 'pending':
          return itemsWithLiveState.filter((e) => e.isPending);
        case 'unverified':
          return itemsWithLiveState.filter((e) => e.item.status === 'unverified');
        case 'all':
        default:
          return itemsWithLiveState;
      }
    }, [itemsWithLiveState, filterTab]);

    const pendingTotal = useMemo(
      () => itemsWithLiveState.filter((e) => e.isPending).length,
      [itemsWithLiveState]
    );
    const unverifiedTotal = useMemo(
      () => itemsWithLiveState.filter((e) => e.item.status === 'unverified').length,
      [itemsWithLiveState]
    );

    const selectedUpdates = useMemo(
      () =>
        itemsWithLiveState.filter(
          (e) =>
            Boolean(selectedRows[e.item.sheetRowNumber]) &&
            e.effectiveValue.length > 0 &&
            e.effectiveValue !== e.liveCurrent
        ),
      [itemsWithLiveState, selectedRows]
    );

    const handleRunAudit = async (mode: 'missing' | 'all') => {
      const targetRows = mode === 'missing' && missingRows.length > 0 ? missingRows : allRows;
      if (targetRows.length === 0 || isAuditing || targetColIndex === null) return;

      setIsExpanded(true);
      setIsAuditing(true);
      setAuditError(null);
      try {
        const result = await requestMetadataAudit(kind, targetRows, lookupCompanies);
        setAuditReport(result);

        const nextSelected: Record<number, boolean> = {};
        const nextValues: Record<number, string> = {};
        for (const item of result.items) {
          nextValues[item.sheetRowNumber] = item.proposedValue || '';
          const liveCurr = liveCurrentByRow.get(item.sheetRowNumber) || '';
          if (
            item.proposedValue &&
            item.proposedValue !== liveCurr &&
            (item.status === 'missing' || item.status === 'changed') &&
            item.confidence !== 'low'
          ) {
            nextSelected[item.sheetRowNumber] = true;
          }
        }
        setEditedValues(nextValues);
        setSelectedRows(nextSelected);
        const hasPending = result.missingCount + result.changedCount > 0;
        setFilterTab(hasPending ? 'pending' : result.unverifiedCount > 0 ? 'unverified' : 'all');
      } catch (err) {
        setAuditError(
          err instanceof Error
            ? err.message
            : isDe
            ? 'Prüfung fehlgeschlagen.'
            : 'Audit failed.'
        );
      } finally {
        setIsAuditing(false);
      }
    };

    const handleWriteSelected = async () => {
      if (!accessToken || !activeSpreadsheetId || !targetColLetter || selectedUpdates.length === 0) {
        return;
      }
      setIsWriting(true);
      setAuditError(null);
      try {
        const updates: CellUpdateSpec[] = selectedUpdates.map((entry) => ({
          range: formatCellRange(
            activeSheetTitle,
            `${targetColLetter}${entry.item.sheetRowNumber}`
          ),
          value: entry.effectiveValue,
        }));
        await batchUpdateSheetCells(activeSpreadsheetId, updates, accessToken, 'USER_ENTERED');
        const writtenRows = new Set(selectedUpdates.map((e) => e.item.sheetRowNumber));
        setSelectedRows((prev) => {
          const next = { ...prev };
          for (const r of writtenRows) next[r] = false;
          return next;
        });
        onWriteSuccess(
          isDe
            ? `${selectedUpdates.length} Zellen in Spalte ${targetColLetter} (${meta.title}) geschrieben.`
            : `Wrote ${selectedUpdates.length} cell(s) to column ${targetColLetter} (${meta.title}).`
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
      setSelectedRows((prev) => {
        const next = { ...prev };
        for (const entry of filteredEntries) {
          if (!entry.effectiveValue || entry.effectiveValue === entry.liveCurrent) continue;
          next[entry.item.sheetRowNumber] = checked;
        }
        return next;
      });
    };

    const IconComponent = meta.icon;

    if (targetColIndex === null) return null;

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
            <IconComponent
              className={`w-3.5 h-3.5 shrink-0 ${
                allFilled
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-indigo-600 dark:text-indigo-400'
              }`}
            />
            <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug truncate">
              {meta.title}
            </span>
          </button>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] min-w-0 max-w-full shrink-0">
            {allFilled ? (
              <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-bold whitespace-nowrap">
                {filledCount}/{allRows.length} OK
              </span>
            ) : (
              <>
                <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 font-bold whitespace-nowrap">
                  {missingRows.length} {isDe ? 'offen' : 'open'}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-bold whitespace-nowrap">
                  {filledCount}/{allRows.length} OK
                </span>
              </>
            )}
            {apiAvailable && missingRows.length > 0 && filledCount > 0 && (
              <button
                type="button"
                disabled={isAuditing || !accessToken || allRows.length === 0}
                onClick={() => handleRunAudit('all')}
                title={
                  !accessToken
                    ? isDe
                      ? 'Bitte zuerst mit Google anmelden'
                      : 'Sign in with Google first'
                    : isDe
                    ? `Alle ${allRows.length} Zeilen neu prüfen`
                    : `Check all ${allRows.length} rows`
                }
                className={CHECKER_SECONDARY_BTN_CLASS}
              >
                <RefreshCw className={`w-3 h-3 shrink-0 ${isAuditing ? 'animate-spin' : ''}`} />
                <span>{isDe ? 'Alle' : 'All'}</span>
              </button>
            )}
            {apiAvailable && (
              <CheckerRunButton
                lang={lang}
                isRunning={isAuditing}
                disabled={!accessToken || allRows.length === 0}
                title={
                  !accessToken
                    ? isDe
                      ? 'Bitte zuerst mit Google anmelden'
                      : 'Sign in with Google first'
                    : missingRows.length > 0
                    ? isDe
                      ? `Prüft ${missingRows.length} offene Zeilen`
                      : `Checks ${missingRows.length} open rows`
                    : isDe
                    ? `Prüft alle ${allRows.length} Zeilen`
                    : `Checks all ${allRows.length} rows`
                }
                onClick={() =>
                  handleRunAudit(missingRows.length > 0 ? 'missing' : 'all')
                }
              />
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="border-t border-slate-200 dark:border-slate-800 min-w-0 max-w-full">
            <CheckerSourcesBar lang={lang} sources={meta.sources} />

            {auditReport && (
              <div className="px-2.5 py-2 border-b border-slate-200/80 dark:border-slate-800/80 flex flex-wrap items-center gap-1 bg-white dark:bg-slate-900/40 font-mono text-[10px]">
                {(
                  [
                    ['pending', isDe ? `Offen (${pendingTotal})` : `Pending (${pendingTotal})`],
                    [
                      'unverified',
                      isDe ? `Unklar (${unverifiedTotal})` : `Unverified (${unverifiedTotal})`,
                    ],
                    ['all', isDe ? `Alle (${itemsWithLiveState.length})` : `All (${itemsWithLiveState.length})`],
                  ] as Array<[FilterTab, string]>
                ).map(([tab, label]) => (
                  <button
                    key={tab}
                    type="button"
                    onClick={() => setFilterTab(tab)}
                    className={`px-2 py-0.5 rounded cursor-pointer whitespace-nowrap ${
                      filterTab === tab
                        ? 'bg-indigo-600 text-white font-bold'
                        : 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}

            {auditError && (
              <div className="m-2.5 flex items-start gap-2 px-2.5 py-2 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 text-xs">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{auditError}</span>
              </div>
            )}

            {isAuditing && !auditReport && (
              <div className="px-3 py-4 flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>
                  {isDe
                    ? `Prüfe ${meta.title} anhand der Live-Quellen…`
                    : `Checking ${meta.title} against live sources…`}
                </span>
              </div>
            )}

            {auditReport && (
              <>
                {filteredEntries.length === 0 ? (
                  <div className="px-3 py-3 text-[11px] text-slate-500 dark:text-slate-400">
                    {isDe ? 'Keine Einträge in diesem Filter.' : 'No entries in this filter.'}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80 max-h-80 overflow-y-auto overflow-x-hidden">
                    {filteredEntries.map(({ item, liveCurrent, effectiveValue }) => {
                      const badge = getSourceBadgeMeta(item.source, isDe);
                      const checked = Boolean(selectedRows[item.sheetRowNumber]);
                      const canSelect = effectiveValue.length > 0 && effectiveValue !== liveCurrent;
                      return (
                        <div
                          key={item.sheetRowNumber}
                          className="px-2.5 py-2 flex flex-col gap-1.5 text-[11px] min-w-0 max-w-full hover:bg-slate-50/60 dark:hover:bg-slate-800/30"
                        >
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <input
                              type="checkbox"
                              checked={checked && canSelect}
                              disabled={!canSelect || !isSheetsConnected}
                              onChange={(e) =>
                                setSelectedRows((prev) => ({
                                  ...prev,
                                  [item.sheetRowNumber]: e.target.checked,
                                }))
                              }
                              className="rounded border-slate-300 dark:border-slate-600 text-indigo-600 shrink-0 cursor-pointer disabled:cursor-not-allowed"
                            />
                            <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                              Z{item.sheetRowNumber}
                            </span>
                            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate max-w-[16rem]">
                              {item.displayName}
                            </span>
                            <span
                              className={`px-1.5 py-0.5 rounded font-mono text-[9px] font-semibold whitespace-nowrap ${badge.className}`}
                            >
                              {badge.label}
                            </span>
                            {item.evidenceUrl && (
                              <a
                                href={item.evidenceUrl}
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
                              {liveCurrent || `(${meta.emptyValueLabel})`}
                            </span>
                            <span className="hidden sm:inline text-slate-400 text-[10px]">→</span>
                            <input
                              type="text"
                              value={
                                editedValues[item.sheetRowNumber] !== undefined
                                  ? editedValues[item.sheetRowNumber]
                                  : item.proposedValue
                              }
                              placeholder={isDe ? meta.placeholderDe : meta.placeholderEn}
                              onChange={(e) => {
                                const val = e.target.value;
                                setEditedValues((prev) => ({
                                  ...prev,
                                  [item.sheetRowNumber]: val,
                                }));
                                const trimmed = val.trim();
                                setSelectedRows((prev) => ({
                                  ...prev,
                                  [item.sheetRowNumber]:
                                    trimmed.length > 0 && trimmed !== liveCurrent,
                                }));
                              }}
                              className="flex-1 min-w-0 px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 font-mono text-[10px] text-slate-900 dark:text-slate-100"
                            />
                          </div>

                          <div className="pl-5 text-[10px] text-slate-500 dark:text-slate-400 leading-snug">
                            {isDe ? item.reasonDe : item.reasonEn}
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
                      <span>{meta.writeLabel(selectedUpdates.length)}</span>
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
