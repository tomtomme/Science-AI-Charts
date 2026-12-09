import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  History,
  Loader2,
  Pencil,
  Plug,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  FreeApiCheckReport,
  FreeApiDiffItem,
  FreeApiDiffStatus,
} from '../../types/freeApiMonitor';
import {
  NVIDIA_FREE_CATALOG_PAGE_URL,
  OPENROUTER_FREE_CATALOG_PAGE_URL,
} from '../../services/freeApiMonitorService';
import { Language } from '../../utils/i18n';
import {
  BenchmarkMappedRowSummary,
  BenchmarkPickerOption,
} from './BenchmarkDiffSection';
import { IGNORE_OPTION_VALUE, formatMonitorTimestamp } from './monitorTypes';

export interface ResolvedFreeApiTarget {
  sheetRowNumber: number | null;
  matchedDisplayName: string | null;
  currentStoryline: string;
  proposedStoryline: string;
  currentApiLink: string;
  currentApiModelId: string;
  currentApiSource: string;
  currentApiEndpointUrl: string;
}

interface FreeApiDiffSectionProps {
  lang: Language;
  isChecking: boolean;
  isSheetsConnected: boolean;
  rawReport: FreeApiCheckReport | null;
  effectiveReport: FreeApiCheckReport | null;
  actionableRows: FreeApiDiffItem[];
  ignoredRows: Array<{ id: string; name: string }>;
  mappedRows: BenchmarkMappedRowSummary[];
  selectedIds: Record<string, boolean>;
  manualRowOverrides: Record<string, number>;
  showIgnored: boolean;
  minHistoryRow: number;
  researchingRowId?: string | null;
  onToggleShowIgnored: () => void;
  onToggleItem: (entryId: string) => void;
  onToggleAll: (checked: boolean) => void;
  onAssignManualRow: (entryId: string, rowValue: string) => void;
  onRestoreModel?: (entryId: string) => Promise<void>;
  onRemoveManualMapping?: (entryId: string) => Promise<void>;
  onResearchNewModel?: (item: FreeApiDiffItem) => void;
  resolveTarget: (item: FreeApiDiffItem) => ResolvedFreeApiTarget;
  getPickerOptionsForRow: (item: FreeApiDiffItem) => BenchmarkPickerOption[];
}

function safeExternalHref(raw: string): string | null {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

export const FreeApiDiffSection: React.FC<FreeApiDiffSectionProps> = React.memo(
  ({
    lang,
    isChecking,
    isSheetsConnected,
    rawReport,
    effectiveReport,
    actionableRows,
    ignoredRows,
    mappedRows,
    selectedIds,
    manualRowOverrides,
    showIgnored,
    minHistoryRow,
    researchingRowId,
    onToggleShowIgnored,
    onToggleItem,
    onToggleAll,
    onAssignManualRow,
    onRestoreModel,
    onRemoveManualMapping,
    onResearchNewModel,
    resolveTarget,
    getPickerOptionsForRow,
  }) => {
    const [showMapped, setShowMapped] = useState(false);
    const [showRemoved, setShowRemoved] = useState(false);
    const [editingRowId, setEditingRowId] = useState<string | null>(null);

    const mappedIdSet = useMemo(() => new Set(mappedRows.map((m) => m.id)), [mappedRows]);
    const recentlyRemoved = rawReport?.recentlyRemoved ?? [];

    const renderStatusBadge = (status: FreeApiDiffStatus) => {
      switch (status) {
        case 'deprecated_in_sheet':
          return (
            <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 shrink-0">
              {lang === 'de' ? 'Entfernt' : 'Deprecated'}
            </span>
          );
        case 'upgrade_to_primary':
          return (
            <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-200 shrink-0">
              {lang === 'de' ? 'NVIDIA-Upgrade' : 'NVIDIA Upgrade'}
            </span>
          );
        case 'new_free_for_model':
          return (
            <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 shrink-0">
              {lang === 'de' ? 'Free verfügbar' : 'Free Available'}
            </span>
          );
        case 'new_unmatched':
          return (
            <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-200 shrink-0">
              {lang === 'de' ? 'Neues Free-LLM' : 'New Free LLM'}
            </span>
          );
        default:
          return null;
      }
    };

    const renderProviderBadge = (provider: FreeApiDiffItem['provider']) =>
      provider === 'nvidia_nim' ? (
        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-lime-100 dark:bg-lime-900/50 text-lime-800 dark:text-lime-300 shrink-0">
          NVIDIA
        </span>
      ) : (
        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300 shrink-0">
          OpenRouter
        </span>
      );

    return (
      <div className="space-y-1.5">
        <div
          className={`px-2.5 py-1.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
            effectiveReport
              ? effectiveReport.deprecatedInSheetCount > 0
                ? 'border-rose-300 dark:border-rose-800 bg-rose-50/80 dark:bg-rose-950/30'
                : effectiveReport.actionableCount > 0
                ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30'
                : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/25'
              : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60'
          }`}
          title={
            effectiveReport
              ? `Free API: ${lang === 'de' ? effectiveReport.summaryDe : effectiveReport.summaryEn}`
              : undefined
          }
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
            {isChecking && !effectiveReport ? (
              <RefreshCw className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 animate-spin shrink-0" />
            ) : effectiveReport ? (
              effectiveReport.deprecatedInSheetCount > 0 ? (
                <AlertTriangle className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
              ) : effectiveReport.actionableCount > 0 ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              )
            ) : (
              <Plug className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )}
            <h3 className="text-xs font-bold text-slate-900 dark:text-white whitespace-nowrap">
              {lang === 'de'
                ? 'Free API Endpoints (Täglich / 24 Std.)'
                : 'Free API Endpoints (Daily / 24h)'}
            </h3>
            <a
              href={NVIDIA_FREE_CATALOG_PAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-[11px] font-mono text-lime-700 dark:text-lime-400 hover:underline whitespace-nowrap shrink-0"
              title={
                lang === 'de'
                  ? 'Primär: NVIDIA NIM Free Preview Endpoints'
                  : 'Primary: NVIDIA NIM Free Preview Endpoints'
              }
            >
              <span>1. build.nvidia.com</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
            <span className="text-slate-400 dark:text-slate-600 text-[11px]">·</span>
            <a
              href={OPENROUTER_FREE_CATALOG_PAGE_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-[11px] font-mono text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap shrink-0"
              title={
                lang === 'de'
                  ? 'Sekundär: OpenRouter kostenlose Modelle (:free)'
                  : 'Secondary: OpenRouter free models (:free)'
              }
            >
              <span>2. openrouter.ai</span>
              <ExternalLink className="w-2.5 h-2.5" />
            </a>
            {rawReport && (
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400 whitespace-nowrap hidden sm:inline">
                · NVIDIA: {rawReport.nvidiaChatCount} Chat · OR: {rawReport.openRouterFreeChatCount}
              </span>
            )}
            {isChecking && !effectiveReport && (
              <span className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                ·{' '}
                {lang === 'de'
                  ? 'Prüfe NVIDIA NIM & OpenRouter Free…'
                  : 'Checking NVIDIA NIM & OpenRouter Free…'}
              </span>
            )}
            {!isSheetsConnected && rawReport && !effectiveReport && (
              <span className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
                · {lang === 'de' ? rawReport.summaryDe : rawReport.summaryEn}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 font-mono tabular-nums text-[11px] shrink-0 flex-wrap">
            {actionableRows.length > 1 && (
              <span className="inline-flex items-center gap-1 mr-1">
                <button
                  type="button"
                  onClick={() => onToggleAll(true)}
                  className="text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                >
                  {lang === 'de' ? 'Alle' : 'All'}
                </button>
                <span className="text-slate-400 dark:text-slate-600">·</span>
                <button
                  type="button"
                  onClick={() => onToggleAll(false)}
                  className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                >
                  {lang === 'de' ? 'Keine' : 'None'}
                </button>
              </span>
            )}
            {effectiveReport && (
              <>
                {effectiveReport.deprecatedInSheetCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-200 font-bold">
                    {effectiveReport.deprecatedInSheetCount}{' '}
                    {lang === 'de' ? 'Entf.' : 'Depr.'}
                  </span>
                )}
                {effectiveReport.upgradeToPrimaryCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-lime-100 dark:bg-lime-900/60 text-lime-800 dark:text-lime-200 font-bold">
                    {effectiveReport.upgradeToPrimaryCount} NVIDIA
                  </span>
                )}
                {effectiveReport.newFreeForModelCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-200 font-bold">
                    {effectiveReport.newFreeForModelCount} Free
                  </span>
                )}
                {effectiveReport.newUnmatchedCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-200 font-bold">
                    {effectiveReport.newUnmatchedCount} {lang === 'de' ? 'Neu' : 'New'}
                  </span>
                )}
                {recentlyRemoved.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowRemoved((prev) => !prev)}
                    className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-rose-100/80 dark:bg-rose-950/60 text-rose-800 dark:text-rose-300 font-semibold hover:bg-rose-200/80 dark:hover:bg-rose-900/70 cursor-pointer"
                    title={
                      lang === 'de'
                        ? 'Kürzlich weggefallene Free-Endpoints anzeigen'
                        : 'Show recently removed free endpoints'
                    }
                  >
                    <History className="w-2.5 h-2.5" />
                    <span>
                      {recentlyRemoved.length} {lang === 'de' ? 'weggef.' : 'gone'}
                    </span>
                  </button>
                )}
                {mappedRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowMapped((prev) => !prev)}
                    className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold hover:bg-slate-300/80 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    {mappedRows.length} {lang === 'de' ? 'zugeo.' : 'mapped'}
                  </button>
                )}
                {ignoredRows.length > 0 && (
                  <button
                    type="button"
                    onClick={onToggleShowIgnored}
                    className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold hover:bg-slate-300/80 dark:hover:bg-slate-700 cursor-pointer"
                  >
                    {ignoredRows.length} ign.
                  </button>
                )}
                <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-bold">
                  {effectiveReport.unchangedCount} OK
                </span>
              </>
            )}
          </div>
        </div>

        {showRemoved && recentlyRemoved.length > 0 && (
          <div className="px-2.5 py-2 rounded-lg border border-rose-200 dark:border-rose-900 bg-rose-50/50 dark:bg-rose-950/25 text-xs space-y-1">
            <div className="font-semibold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
              <History className="w-3.5 h-3.5" />
              <span>
                {lang === 'de'
                  ? 'Kürzlich weggefallene Gratis-API-Angebote (seit letztem Stand):'
                  : 'Recently removed free API offers (since previous snapshot):'}
              </span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {recentlyRemoved.map((rem) => (
                <span
                  key={rem.id}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-rose-200 dark:border-rose-800 bg-white dark:bg-slate-900 text-slate-800 dark:text-slate-200 font-mono text-[11px]"
                >
                  {renderProviderBadge(rem.provider)}
                  <span className="line-through text-rose-700 dark:text-rose-300">
                    {rem.displayName}
                  </span>
                  <span className="text-slate-500">
                    ({formatMonitorTimestamp(rem.removedDetectedAt, lang)})
                  </span>
                  {rem.affectedSheetModelName && (
                    <span className="text-amber-700 dark:text-amber-300 font-semibold">
                      · Sheet: {rem.affectedSheetModelName}
                    </span>
                  )}
                </span>
              ))}
            </div>
          </div>
        )}

        {effectiveReport && (
          <>
            {showMapped && mappedRows.length > 0 && (
              <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-600 dark:text-slate-400 mr-0.5">
                  {lang === 'de' ? 'Zugeordnet:' : 'Mapped:'}
                </span>
                {mappedRows.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => void onRemoveManualMapping?.(m.id)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
                    title={lang === 'de' ? 'Zuordnung aufheben' : 'Remove manual mapping'}
                  >
                    <span>
                      {m.sourceName} → {m.matchedDisplayName || m.id}
                    </span>
                    <X className="w-2.5 h-2.5 shrink-0" />
                  </button>
                ))}
              </div>
            )}

            {showIgnored && ignoredRows.length > 0 && (
              <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center gap-1.5 text-xs">
                <span className="text-slate-600 dark:text-slate-400 mr-0.5">
                  {lang === 'de' ? 'Ignoriert:' : 'Ignored:'}
                </span>
                {ignoredRows.map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => void onRestoreModel?.(d.id)}
                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:border-emerald-500 hover:text-emerald-700 dark:hover:text-emerald-300 cursor-pointer"
                    title={lang === 'de' ? 'Wieder aktivieren' : 'Restore'}
                  >
                    <span>{d.name}</span>
                    <X className="w-2.5 h-2.5" />
                  </button>
                ))}
              </div>
            )}

            {actionableRows.length > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead className="sticky top-0 z-10">
                      <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                        <th className="py-1 px-2 w-7"></th>
                        <th className="py-1 px-2">
                          {lang === 'de' ? 'Free-Endpoint (Neueste zuerst)' : 'Free Endpoint (Newest first)'}
                        </th>
                        <th className="py-1 px-2">
                          {lang === 'de' ? 'Zielmodell (Sheet)' : 'Target Sheet Model'}
                        </th>
                        <th className="py-1 px-2">
                          {lang === 'de'
                            ? 'Aktuell → Vorschlag (O / Q / AO–AQ)'
                            : 'Current → Proposed (O / Q / AO–AQ)'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                      {actionableRows.map((item) => {
                        const target = resolveTarget(item);
                        const canSelect = Boolean(
                          target.sheetRowNumber && target.sheetRowNumber >= minHistoryRow
                        );
                        const isManuallyMapped =
                          item.status !== 'new_unmatched' && mappedIdSet.has(item.entryId);
                        const safeHref = safeExternalHref(item.pageUrl);
                        const isResearching = researchingRowId === `freeApi:${item.entryId}`;

                        return (
                          <tr
                            key={item.entryId}
                            className={
                              item.status === 'deprecated_in_sheet'
                                ? 'bg-rose-50/45 dark:bg-rose-950/20'
                                : item.status === 'new_unmatched'
                                ? 'bg-purple-50/35 dark:bg-purple-950/15'
                                : 'bg-emerald-50/30 dark:bg-emerald-950/15'
                            }
                          >
                            <td className="py-1.5 px-2 align-middle">
                              <input
                                type="checkbox"
                                checked={Boolean(selectedIds[item.entryId])}
                                disabled={!canSelect}
                                onChange={() => onToggleItem(item.entryId)}
                                className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                              />
                            </td>
                            <td className="py-1.5 px-2 align-middle whitespace-nowrap">
                              <div className="flex items-center gap-1.5">
                                {renderProviderBadge(item.provider)}
                                {safeHref ? (
                                  <a
                                    href={safeHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="font-semibold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 hover:underline inline-flex items-center gap-1"
                                    title={item.reason}
                                  >
                                    <span>{item.displayName}</span>
                                    <ExternalLink className="w-2.5 h-2.5 text-slate-400" />
                                  </a>
                                ) : (
                                  <span className="font-semibold text-slate-900 dark:text-white">
                                    {item.displayName}
                                  </span>
                                )}
                                {item.isNewlyAdded && (
                                  <span className="px-1 py-0.2 rounded text-[10px] font-mono font-bold bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-300 shrink-0">
                                    {lang === 'de' ? 'NEU' : 'NEW'}
                                  </span>
                                )}
                                {item.createdAt && (
                                  <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                                    {item.createdAt}
                                  </span>
                                )}
                                {renderStatusBadge(item.status)}
                              </div>
                            </td>
                            <td className="py-1.5 px-2 align-middle whitespace-nowrap">
                              {item.status === 'new_unmatched' || editingRowId === item.entryId ? (
                                <div className="flex items-center gap-1">
                                  <select
                                    value={
                                      manualRowOverrides[item.entryId] ??
                                      (editingRowId === item.entryId && target.sheetRowNumber
                                        ? target.sheetRowNumber
                                        : '')
                                    }
                                    onChange={(e) => {
                                      onAssignManualRow(item.entryId, e.target.value);
                                      if (editingRowId === item.entryId) {
                                        setEditingRowId(null);
                                      }
                                    }}
                                    className="w-full max-w-[220px] px-1.5 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                                  >
                                    <option value="">
                                      {lang === 'de' ? '— Zuordnen —' : '— Assign —'}
                                    </option>
                                    <option value={IGNORE_OPTION_VALUE}>
                                      {lang === 'de'
                                        ? '🚫 Ignorieren (nicht mehr nachfragen)'
                                        : "🚫 Ignore (don't ask again)"}
                                    </option>
                                    {getPickerOptionsForRow(item).map((opt) => (
                                      <option key={opt.id} value={opt.sheetRowNumber}>
                                        {opt.displayName} ({opt.labelSuffix})
                                      </option>
                                    ))}
                                  </select>
                                  {onResearchNewModel && item.status === 'new_unmatched' && (
                                    <button
                                      type="button"
                                      disabled={Boolean(researchingRowId)}
                                      onClick={() => onResearchNewModel(item)}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-violet-600 hover:bg-violet-700 disabled:bg-violet-400 text-white text-xs font-semibold shadow-2xs transition-colors cursor-pointer disabled:cursor-wait shrink-0"
                                      title={
                                        lang === 'de'
                                          ? 'Komplette Zeile (inkl. Free-API-Endpoint) automatisch recherchieren & anlegen'
                                          : 'Research & create complete Sheet row (including this free API endpoint)'
                                      }
                                    >
                                      {isResearching ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Sparkles className="w-3 h-3" />
                                      )}
                                      <span>
                                        {isResearching
                                          ? lang === 'de'
                                            ? 'Lädt…'
                                            : 'Loading…'
                                          : lang === 'de'
                                          ? 'Zeile'
                                          : 'Row'}
                                      </span>
                                    </button>
                                  )}
                                  {editingRowId === item.entryId && (
                                    <button
                                      type="button"
                                      onClick={() => setEditingRowId(null)}
                                      className="inline-flex items-center justify-center p-1 rounded-lg border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                                      title={lang === 'de' ? 'Abbrechen' : 'Cancel'}
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </div>
                              ) : (
                                <span className="inline-flex items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200">
                                  <span>{target.matchedDisplayName}</span>
                                  <button
                                    type="button"
                                    onClick={() => setEditingRowId(item.entryId)}
                                    className="inline-flex items-center justify-center p-0.5 rounded text-slate-400 hover:text-blue-600 dark:text-slate-500 dark:hover:text-blue-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer"
                                    title={
                                      lang === 'de'
                                        ? 'Zielmodell ändern oder ignorieren'
                                        : 'Change target model or ignore'
                                    }
                                    aria-label={
                                      lang === 'de'
                                        ? 'Zielmodell ändern'
                                        : 'Change target model'
                                    }
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                  {isManuallyMapped && onRemoveManualMapping && (
                                    <button
                                      type="button"
                                      onClick={() => void onRemoveManualMapping(item.entryId)}
                                      className="inline-flex items-center justify-center p-0.5 rounded text-slate-500 hover:text-rose-600 dark:text-slate-400 dark:hover:text-rose-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer"
                                      title={
                                        lang === 'de'
                                          ? 'Manuelle Zuordnung aufheben'
                                          : 'Unlink manual mapping'
                                      }
                                    >
                                      <X className="w-3 h-3" />
                                    </button>
                                  )}
                                </span>
                              )}
                            </td>
                            <td className="py-1.5 px-2 align-middle font-mono text-[11px]">
                              <div className="space-y-0.5">
                                <div
                                  className="flex items-center gap-1.5 flex-wrap"
                                  title={`${item.reason}\nLink: ${item.proposedApiLink}\nEndpoint: ${item.proposedApiEndpointUrl}`}
                                >
                                  <span
                                    className={
                                      item.status === 'deprecated_in_sheet'
                                        ? 'text-rose-700 dark:text-rose-300 line-through'
                                        : 'text-slate-600 dark:text-slate-400'
                                    }
                                  >
                                    {target.currentApiModelId || target.currentApiSource ? (
                                      <>
                                        {target.currentApiSource || '—'}
                                        {target.currentApiModelId ? ` · ${target.currentApiModelId}` : ''}
                                      </>
                                    ) : (
                                      '—'
                                    )}
                                  </span>
                                  <ArrowRight className="w-3 h-3 text-slate-500 shrink-0" />
                                  <span className="font-bold text-emerald-700 dark:text-emerald-300">
                                    {item.proposedApiSource}
                                    {item.proposedApiModelId ? ` · ${item.proposedApiModelId}` : ''}
                                  </span>
                                </div>
                                {target.sheetRowNumber !== null &&
                                  target.proposedStoryline !== target.currentStoryline && (
                                    <div
                                      className="text-[10px] flex items-center gap-1"
                                      title={`Col O: "${target.currentStoryline || '(empty)'}" → "${
                                        target.proposedStoryline || '(empty)'
                                      }"`}
                                    >
                                      {target.proposedStoryline.length >
                                      target.currentStoryline.length ? (
                                        <span className="text-emerald-700 dark:text-emerald-400">
                                          Col O: +free JASP API use
                                        </span>
                                      ) : (
                                        <span className="text-rose-700 dark:text-rose-400">
                                          Col O: −free JASP API use
                                        </span>
                                      )}
                                    </div>
                                  )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </>
        )}
      </div>
    );
  }
);
