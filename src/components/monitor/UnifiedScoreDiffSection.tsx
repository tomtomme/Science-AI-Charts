import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ChevronDown,
  ChevronRight,
  Cpu,
  ExternalLink,
  EyeOff,
  Loader2,
  Pencil,
  Sparkles,
  Trophy,
  X,
} from 'lucide-react';
import {
  AA_METRIC_KEYS,
  AaCheckReport,
  AaDiffItem,
  AaMetricKey,
} from '../../types/aaMonitor';
import { GdpxDiffItem } from '../../types/gdpxMonitor';
import { IntegrityDiffItem } from '../../types/integrityMonitor';
import { SimpleBenchDiffItem } from '../../types/simpleBenchMonitor';
import { ValsDiffItem } from '../../types/valsMonitor';
import { Language } from '../../utils/i18n';
import {
  AA_METRIC_LABELS,
  ResolvedAaTarget,
} from './ArtificialAnalysisDiffSection';
import {
  BenchmarkDiffRowViewModel,
  BenchmarkMappedRowSummary,
  BenchmarkPickerOption,
  BenchmarkReportSummaryMeta,
  ResolvedBenchmarkTarget,
} from './BenchmarkDiffSection';
import {
  BenchmarkDiffStatus,
  formatExactScore,
  formatImputedComparison,
  formatScoreDiff,
} from './monitorTypes';
import { LazyRowAssignSelect } from './LazyRowAssignSelect';
import { CheckerRunButton } from './CheckerRowPrimitives';

export type ScoreSourceKey = 'aa' | 'integrity' | 'gdpx' | 'vals' | 'simpleBench';
export type ScoreSourceFilter = 'all' | ScoreSourceKey;

interface SingleColSourceBundle<TRaw> {
  key: Exclude<ScoreSourceKey, 'aa'>;
  shortLabel: string;
  colHintDe: string;
  colHintEn: string;
  sourceUrl: string;
  sourceDomain: string;
  badgeClass: string;
  checkboxClass: string;
  isChecking: boolean;
  rawReport: BenchmarkReportSummaryMeta | null;
  effectiveReport: BenchmarkReportSummaryMeta | null;
  actionableRows: Array<BenchmarkDiffRowViewModel<TRaw>>;
  ignoredRows: Array<{ id: string; name: string }>;
  mappedRows: BenchmarkMappedRowSummary[];
  selectedIds: Record<string, boolean>;
  manualRowOverrides: Record<string, number>;
  supportsInsertNewRow: boolean;
  showRankInRow: boolean;
  defaultLiveDecimals: number;
  onToggleItem: (id: string) => void;
  onToggleAll: (checked: boolean) => void;
  onAssignManualRow: (id: string, rowValue: string) => void;
  onRestoreModel?: (id: string) => Promise<void>;
  onRemoveManualMapping?: (id: string) => Promise<void>;
  resolveTarget: (row: BenchmarkDiffRowViewModel<TRaw>) => ResolvedBenchmarkTarget;
  getPickerOptionsForRow: (row: BenchmarkDiffRowViewModel<TRaw>) => BenchmarkPickerOption[];
  onResearchNewModel?: (
    row: BenchmarkDiffRowViewModel<TRaw>,
    graduatingFutureRowNumber?: number
  ) => void;
}

export interface UnifiedScoreDiffSectionProps {
  lang: Language;
  isSheetsConnected: boolean;
  minHistoryRow: number;
  researchingRowId: string | null;
  liveVersionsSlot?: React.ReactNode;
  canRunCheck?: boolean;
  onRunCheck?: () => void;
  // AA (6 columns)
  isCheckingAa: boolean;
  aaRawReport: AaCheckReport | null;
  aaEffectiveReport: AaCheckReport | null;
  aaActionableRows: AaDiffItem[];
  aaIgnoredRows: Array<{ id: string; name: string }>;
  aaMappedRows: BenchmarkMappedRowSummary[];
  selectedAaCells: Record<string, boolean>;
  aaManualOverrides: Record<string, number>;
  onToggleAaMetricCell: (aaId: string, metric: AaMetricKey) => void;
  onToggleAaRowAllMetrics: (aaId: string, metrics: AaMetricKey[], checked: boolean) => void;
  onToggleAaSectionAll: (checked: boolean) => void;
  onAssignAaManualRow: (aaId: string, rowValue: string) => void;
  onRestoreAaModel?: (aaId: string) => Promise<void>;
  onRemoveAaManualMapping?: (aaId: string) => Promise<void>;
  onResearchAaNewModel?: (item: AaDiffItem, graduatingFutureRowNumber?: number) => void;
  resolveAaTarget: (item: AaDiffItem) => ResolvedAaTarget;
  getAaPickerOptionsForRow: (item: AaDiffItem) => BenchmarkPickerOption[];
  // 4 single-column score sources
  integritySource: SingleColSourceBundle<IntegrityDiffItem>;
  gdpxSource: SingleColSourceBundle<GdpxDiffItem>;
  valsSource: SingleColSourceBundle<ValsDiffItem>;
  simpleBenchSource: SingleColSourceBundle<SimpleBenchDiffItem>;
}

const SOURCE_BADGE_STYLES: Record<
  ScoreSourceKey,
  {
    pillBg: string;
    pillActiveBg: string;
    badge: string;
  }
> = {
  aa: {
    pillBg:
      'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 hover:border-violet-400',
    pillActiveBg:
      'border-violet-500 dark:border-violet-500 bg-violet-600 text-white',
    badge:
      'bg-violet-100 dark:bg-violet-950/70 text-violet-800 dark:text-violet-300 border border-violet-300/70 dark:border-violet-800',
  },
  integrity: {
    pillBg:
      'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 hover:border-teal-400',
    pillActiveBg:
      'border-teal-600 dark:border-teal-500 bg-teal-600 text-white',
    badge:
      'bg-teal-100 dark:bg-teal-950/70 text-teal-800 dark:text-teal-300 border border-teal-300/70 dark:border-teal-800',
  },
  gdpx: {
    pillBg:
      'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 hover:border-indigo-400',
    pillActiveBg:
      'border-indigo-600 dark:border-indigo-500 bg-indigo-600 text-white',
    badge:
      'bg-indigo-100 dark:bg-indigo-950/70 text-indigo-800 dark:text-indigo-300 border border-indigo-300/70 dark:border-indigo-800',
  },
  vals: {
    pillBg:
      'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 hover:border-cyan-500',
    pillActiveBg:
      'border-cyan-600 dark:border-cyan-500 bg-cyan-600 text-white',
    badge:
      'bg-cyan-100 dark:bg-cyan-950/70 text-cyan-800 dark:text-cyan-300 border border-cyan-300/70 dark:border-cyan-800',
  },
  simpleBench: {
    pillBg:
      'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 hover:border-amber-500',
    pillActiveBg:
      'border-amber-600 dark:border-amber-500 bg-amber-600 text-white',
    badge:
      'bg-amber-100 dark:bg-amber-950/70 text-amber-800 dark:text-amber-300 border border-amber-300/70 dark:border-amber-800',
  },
};

export const UnifiedScoreDiffSection: React.FC<UnifiedScoreDiffSectionProps> = React.memo(
  ({
    lang,
    isSheetsConnected,
    minHistoryRow,
    researchingRowId,
    liveVersionsSlot,
    canRunCheck = false,
    onRunCheck,
    isCheckingAa,
    aaRawReport,
    aaEffectiveReport,
    aaActionableRows,
    aaIgnoredRows,
    aaMappedRows,
    selectedAaCells,
    aaManualOverrides,
    onToggleAaMetricCell,
    onToggleAaRowAllMetrics,
    onToggleAaSectionAll,
    onAssignAaManualRow,
    onRestoreAaModel,
    onRemoveAaManualMapping,
    onResearchAaNewModel,
    resolveAaTarget,
    getAaPickerOptionsForRow,
    integritySource,
    gdpxSource,
    valsSource,
    simpleBenchSource,
  }) => {
    const [isExpanded, setIsExpanded] = useState(false);
    const [sourceFilter, setSourceFilter] = useState<ScoreSourceFilter>('all');
    const [showMapped, setShowMapped] = useState(false);
    const [showIgnored, setShowIgnored] = useState(false);
    const [editingRowKey, setEditingRowKey] = useState<string | null>(null);

    const singleSources = useMemo<ReadonlyArray<SingleColSourceBundle<any>>>(
      () => [integritySource, gdpxSource, valsSource, simpleBenchSource],
      [integritySource, gdpxSource, valsSource, simpleBenchSource]
    );

    const aaMappedIdSet = useMemo(
      () => new Set(aaMappedRows.map((m) => m.id)),
      [aaMappedRows]
    );

    const isAnyScoreChecking =
      isCheckingAa ||
      integritySource.isChecking ||
      gdpxSource.isChecking ||
      valsSource.isChecking ||
      simpleBenchSource.isChecking;

    const hasAnyEffectiveReport = Boolean(
      aaEffectiveReport ||
        integritySource.effectiveReport ||
        gdpxSource.effectiveReport ||
        valsSource.effectiveReport ||
        simpleBenchSource.effectiveReport
    );

    // Per-source counts
    const sourceMetaList = useMemo(
      () => [
        {
          key: 'aa' as const,
          label: 'AA (6)',
          colHint: lang === 'de' ? 'AA-Leaderboards' : 'AA leaderboards',
          url: 'https://artificialanalysis.ai/leaderboards/models',
          domain: 'artificialanalysis.ai',
          isChecking: isCheckingAa,
          actionableCount: aaActionableRows.length,
          hasReport: Boolean(aaEffectiveReport || aaRawReport),
          unmatchedCount: aaEffectiveReport?.unmatchedCount ?? 0,
          missingCount: aaEffectiveReport?.missingCount ?? 0,
          estimateCount: aaEffectiveReport?.overwriteEstimateCount ?? 0,
          changedCount: aaEffectiveReport?.changedCount ?? 0,
          unchangedCount: aaEffectiveReport?.unchangedCount ?? 0,
        },
        ...singleSources.map((s) => ({
          key: s.key,
          label: s.shortLabel,
          colHint: lang === 'de' ? s.colHintDe : s.colHintEn,
          url: s.sourceUrl,
          domain: s.sourceDomain,
          isChecking: s.isChecking,
          actionableCount: s.actionableRows.length,
          hasReport: Boolean(s.effectiveReport || s.rawReport),
          unmatchedCount: s.effectiveReport?.unmatchedCount ?? 0,
          missingCount: s.effectiveReport?.missingCount ?? 0,
          estimateCount: s.effectiveReport?.overwriteEstimateCount ?? 0,
          changedCount: s.effectiveReport?.changedCount ?? 0,
          unchangedCount: s.effectiveReport?.unchangedCount ?? 0,
        })),
      ],
      [
        lang,
        isCheckingAa,
        aaActionableRows.length,
        aaEffectiveReport,
        aaRawReport,
        singleSources,
      ]
    );

    const totalActionableRows = useMemo(
      () => sourceMetaList.reduce((sum, s) => sum + s.actionableCount, 0),
      [sourceMetaList]
    );

    const filteredStats = useMemo(() => {
      const activeSources =
        sourceFilter === 'all'
          ? sourceMetaList
          : sourceMetaList.filter((s) => s.key === sourceFilter);
      return {
        actionable: activeSources.reduce((acc, s) => acc + s.actionableCount, 0),
        unmatched: activeSources.reduce((acc, s) => acc + s.unmatchedCount, 0),
        missing: activeSources.reduce((acc, s) => acc + s.missingCount, 0),
        estimate: activeSources.reduce((acc, s) => acc + s.estimateCount, 0),
        changed: activeSources.reduce((acc, s) => acc + s.changedCount, 0),
        unchanged: activeSources.reduce((acc, s) => acc + s.unchangedCount, 0),
      };
    }, [sourceFilter, sourceMetaList]);

    // Combined Mapped & Ignored entries (tagged with their source key so they never collide)
    const combinedMappedRows = useMemo(() => {
      const items: Array<{
        sourceKey: ScoreSourceKey;
        sourceLabel: string;
        id: string;
        sourceName: string;
        matchedDisplayName?: string;
        onRemove?: (id: string) => Promise<void>;
      }> = [];
      if (sourceFilter === 'all' || sourceFilter === 'aa') {
        for (const m of aaMappedRows) {
          items.push({
            sourceKey: 'aa',
            sourceLabel: 'AA',
            id: m.id,
            sourceName: m.sourceName,
            matchedDisplayName: m.matchedDisplayName,
            onRemove: onRemoveAaManualMapping,
          });
        }
      }
      for (const s of singleSources) {
        if (sourceFilter === 'all' || sourceFilter === s.key) {
          for (const m of s.mappedRows) {
            items.push({
              sourceKey: s.key,
              sourceLabel: s.shortLabel,
              id: m.id,
              sourceName: m.sourceName,
              matchedDisplayName: m.matchedDisplayName,
              onRemove: s.onRemoveManualMapping,
            });
          }
        }
      }
      return items;
    }, [sourceFilter, aaMappedRows, onRemoveAaManualMapping, singleSources]);

    const combinedIgnoredRows = useMemo(() => {
      const items: Array<{
        sourceKey: ScoreSourceKey;
        sourceLabel: string;
        id: string;
        name: string;
        onRestore?: (id: string) => Promise<void>;
      }> = [];
      if (sourceFilter === 'all' || sourceFilter === 'aa') {
        for (const d of aaIgnoredRows) {
          items.push({
            sourceKey: 'aa',
            sourceLabel: 'AA',
            id: d.id,
            name: d.name,
            onRestore: onRestoreAaModel,
          });
        }
      }
      for (const s of singleSources) {
        if (sourceFilter === 'all' || sourceFilter === s.key) {
          for (const d of s.ignoredRows) {
            items.push({
              sourceKey: s.key,
              sourceLabel: s.shortLabel,
              id: d.id,
              name: d.name,
              onRestore: s.onRestoreModel,
            });
          }
        }
      }
      return items;
    }, [sourceFilter, aaIgnoredRows, onRestoreAaModel, singleSources]);

    const handleToggleVisibleAll = (checked: boolean) => {
      if (sourceFilter === 'all' || sourceFilter === 'aa') {
        onToggleAaSectionAll(checked);
      }
      for (const s of singleSources) {
        if (sourceFilter === 'all' || sourceFilter === s.key) {
          s.onToggleAll(checked);
        }
      }
    };

    const renderStatusBadge = (
      status: BenchmarkDiffStatus,
      unmatchedLabel?: string
    ) => {
      switch (status) {
        case 'new_unmatched':
          return (
            <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-300 shrink-0">
              {unmatchedLabel || (lang === 'de' ? 'Neu' : 'New')}
            </span>
          );
        case 'missing':
          return (
            <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300 shrink-0">
              {lang === 'de' ? 'Fehlt' : 'Missing'}
            </span>
          );
        case 'overwrite_estimate':
          return (
            <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 shrink-0">
              {lang === 'de' ? 'Schätzwert' : 'Estimate'}
            </span>
          );
        case 'changed':
          return (
            <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 shrink-0">
              {lang === 'de' ? 'Geändert' : 'Changed'}
            </span>
          );
        default:
          return null;
      }
    };

    const showAaRows = sourceFilter === 'all' || sourceFilter === 'aa';
    const visibleSingleSources = singleSources.filter(
      (s) => sourceFilter === 'all' || sourceFilter === s.key
    );

    return (
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 overflow-hidden w-full min-w-0 max-w-full">
        {/* Uniform Collapsible Score Checker Header */}
        <div
          className={`px-2.5 py-2 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 min-w-0 max-w-full ${
            hasAnyEffectiveReport
              ? totalActionableRows > 0
                ? 'bg-amber-50/80 dark:bg-amber-950/30'
                : 'bg-emerald-50/70 dark:bg-emerald-950/25'
              : 'bg-slate-50/90 dark:bg-slate-900/90'
          }`}
        >
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            aria-expanded={isExpanded}
            className="flex items-center gap-1.5 text-left min-w-0 flex-1 cursor-pointer"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
            )}
            <Trophy
              className={`w-3.5 h-3.5 shrink-0 ${
                hasAnyEffectiveReport
                  ? totalActionableRows > 0
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-emerald-600 dark:text-emerald-400'
                  : 'text-blue-600 dark:text-blue-400'
              }`}
            />
            <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug truncate">
              {lang === 'de' ? 'Scores (5 Quellen)' : 'Scores (5 sources)'}
            </span>
          </button>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] min-w-0 max-w-full shrink-0">
            {hasAnyEffectiveReport && (
              <>
                {filteredStats.unmatched > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-300 font-bold whitespace-nowrap">
                    {filteredStats.unmatched} {lang === 'de' ? 'Neu/Offen' : 'New'}
                  </span>
                )}
                {filteredStats.missing > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300 font-bold whitespace-nowrap">
                    {filteredStats.missing} {lang === 'de' ? 'Fehlt' : 'Missing'}
                  </span>
                )}
                {filteredStats.estimate > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 font-bold whitespace-nowrap">
                    {filteredStats.estimate} {lang === 'de' ? 'Schätz.' : 'Est.'}
                  </span>
                )}
                {filteredStats.changed > 0 && (
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 font-bold whitespace-nowrap">
                    {filteredStats.changed} {lang === 'de' ? 'Geänd.' : 'Chg.'}
                  </span>
                )}
                {combinedMappedRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsExpanded(true);
                      setShowMapped((prev) => !prev);
                    }}
                    className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold hover:bg-slate-300/80 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                    title={
                      lang === 'de'
                        ? 'Gespeicherte Zuordnungen anzeigen / verwalten (getrennt pro Quelle)'
                        : 'Show / manage saved mappings (stored per source)'
                    }
                  >
                    {combinedMappedRows.length} {lang === 'de' ? 'zugeo.' : 'mapped'}
                  </button>
                )}
                {combinedIgnoredRows.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setIsExpanded(true);
                      setShowIgnored((prev) => !prev);
                    }}
                    className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-800 dark:text-slate-200 font-semibold hover:bg-slate-300/80 dark:hover:bg-slate-700 cursor-pointer whitespace-nowrap"
                    title={
                      lang === 'de'
                        ? 'Ignorierte Modelle anzeigen / wiederherstellen (getrennt pro Quelle)'
                        : 'Show / restore ignored models (stored per source)'
                    }
                  >
                    {combinedIgnoredRows.length} ign.
                  </button>
                )}
                <span className="hidden sm:inline px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-bold whitespace-nowrap">
                  {filteredStats.unchanged} OK
                </span>
              </>
            )}
            {onRunCheck && (
              <CheckerRunButton
                lang={lang}
                isRunning={isAnyScoreChecking}
                disabled={!canRunCheck}
                title={
                  !canRunCheck
                    ? lang === 'de'
                      ? 'Bitte zuerst mit Google anmelden'
                      : 'Sign in with Google first'
                    : lang === 'de'
                    ? 'Alle 5 Live-Leaderboards (AA, Integrity, GDPx, Vals, SimpleBench) prüfen'
                    : 'Check all 5 live leaderboards (AA, Integrity, GDPx, Vals, SimpleBench)'
                }
                onClick={() => {
                  setIsExpanded(true);
                  onRunCheck();
                }}
              />
            )}
          </div>
        </div>

        {isExpanded && (
          <div className="border-t border-slate-200 dark:border-slate-800 p-2.5 space-y-2 bg-white dark:bg-slate-900/70 w-full min-w-0 max-w-full overflow-hidden">
            {liveVersionsSlot}

            {/* Compact Source Filter Pills & Select All / None */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-nowrap sm:flex-wrap items-center gap-1 sm:gap-1.5 overflow-x-auto sm:overflow-visible -mx-0.5 px-0.5 pb-0.5 sm:pb-0 min-w-0">
                <button
                  type="button"
                  onClick={() => setSourceFilter('all')}
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-mono font-semibold cursor-pointer shrink-0 ${
                    sourceFilter === 'all'
                      ? 'border-slate-900 dark:border-slate-200 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900'
                      : 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 hover:border-slate-400'
                  }`}
                >
                  <span className="sm:hidden">{lang === 'de' ? 'Alle' : 'All'}</span>
                  <span className="hidden sm:inline">{lang === 'de' ? 'Alle Quellen' : 'All Sources'}</span>
                  <span
                    className={`px-1 py-0.1 rounded text-[10px] font-bold ${
                      sourceFilter === 'all'
                        ? 'bg-white/20 dark:bg-slate-900/15 text-white dark:text-slate-900'
                        : totalActionableRows > 0
                        ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300'
                        : 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    {totalActionableRows}
                  </span>
                </button>

                {sourceMetaList.map((s) => {
                  const isActive = sourceFilter === s.key;
                  const style = SOURCE_BADGE_STYLES[s.key];
                  return (
                    <div
                      key={s.key}
                      className={`inline-flex items-center rounded-md border text-[11px] font-mono shrink-0 ${
                        isActive ? style.pillActiveBg : style.pillBg
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          setSourceFilter((prev) => (prev === s.key ? 'all' : s.key))
                        }
                        className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-0.5 font-semibold cursor-pointer"
                        title={`${s.label} · ${s.colHint}`}
                      >
                        {s.isChecking && (
                          <Loader2 className="w-2.5 h-2.5 animate-spin shrink-0" />
                        )}
                        <span>{s.label}</span>
                        {s.hasReport && (
                          <span
                            className={`px-1 py-0.1 rounded text-[10px] font-bold ${
                              isActive
                                ? 'bg-white/20 text-white'
                                : s.actionableCount > 0
                                ? 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300'
                                : 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                            }`}
                          >
                            {s.actionableCount > 0 ? s.actionableCount : '✓'}
                          </span>
                        )}
                      </button>
                      <a
                        href={s.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`hidden sm:inline-flex pr-1.5 pl-0.5 py-0.5 items-center opacity-75 hover:opacity-100 ${
                          isActive ? 'text-white' : 'text-slate-500 dark:text-slate-400'
                        }`}
                        title={`${s.domain} (${s.colHint})`}
                      >
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    </div>
                  );
                })}
              </div>

              {filteredStats.actionable > 1 && (
                <span className="inline-flex items-center gap-1 font-mono text-[11px] shrink-0">
                  <button
                    type="button"
                    onClick={() => handleToggleVisibleAll(true)}
                    className="text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
                  >
                    {lang === 'de' ? 'Alle' : 'All'}
                  </button>
                  <span className="text-slate-400 dark:text-slate-600">·</span>
                  <button
                    type="button"
                    onClick={() => handleToggleVisibleAll(false)}
                    className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                  >
                    {lang === 'de' ? 'Keine' : 'None'}
                  </button>
                </span>
              )}
            </div>

        {/* Source-badged Saved Mappings Drawer */}
        {hasAnyEffectiveReport && showMapped && combinedMappedRows.length > 0 && (
          <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-slate-600 dark:text-slate-400 mr-0.5">
              {lang === 'de' ? 'Zugeordnet:' : 'Mapped:'}
            </span>
            {combinedMappedRows.map((m) => (
              <button
                key={`${m.sourceKey}:${m.id}`}
                type="button"
                onClick={() => void m.onRemove?.(m.id)}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:border-rose-400 hover:text-rose-600 dark:hover:text-rose-400 cursor-pointer"
                title={lang === 'de' ? 'Zuordnung aufheben' : 'Remove manual mapping'}
              >
                <span
                  className={`px-1 py-0.1 rounded text-[10px] font-mono font-bold ${SOURCE_BADGE_STYLES[m.sourceKey].badge}`}
                >
                  {m.sourceLabel}
                </span>
                <span>
                  {m.sourceName} → {m.matchedDisplayName || m.id}
                </span>
                <X className="w-2.5 h-2.5 shrink-0" />
              </button>
            ))}
          </div>
        )}

        {/* Source-badged Ignored Models Drawer */}
        {hasAnyEffectiveReport && showIgnored && combinedIgnoredRows.length > 0 && (
          <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-slate-600 dark:text-slate-400 mr-0.5">
              {lang === 'de' ? 'Ignoriert:' : 'Ignored:'}
            </span>
            {combinedIgnoredRows.map((d) => (
              <button
                key={`${d.sourceKey}:${d.id}`}
                type="button"
                onClick={() => void d.onRestore?.(d.id)}
                className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-200 hover:border-blue-400 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer"
                title={lang === 'de' ? 'Wieder aktivieren' : 'Restore'}
              >
                <span
                  className={`px-1 py-0.1 rounded text-[10px] font-mono font-bold ${SOURCE_BADGE_STYLES[d.sourceKey].badge}`}
                >
                  {d.sourceLabel}
                </span>
                <span>{d.name}</span>
                <X className="w-2.5 h-2.5 shrink-0" />
              </button>
            ))}
          </div>
        )}

        {/* Unified Actionable Diffs: Zero-horizontal-scroll Mobile Cards (< md) + Desktop Table (md+) */}
        {hasAnyEffectiveReport && filteredStats.actionable > 0 && (
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
            {/* Mobile Portrait Card View (< md) */}
            <div className="md:hidden divide-y divide-slate-200/80 dark:divide-slate-800/80">
              {showAaRows &&
                aaActionableRows.map((item) => {
                  const rowKey = `aa:${item.aaId}`;
                  const target = resolveAaTarget(item);
                  const hasValidRow =
                    typeof target.sheetRowNumber === 'number' &&
                    target.sheetRowNumber >= minHistoryRow;
                  const actionableMetrics = target.metricDiffs.filter(
                    (m) =>
                      m.liveScore !== null &&
                      (m.status === 'missing' ||
                        m.status === 'overwrite_estimate' ||
                        m.status === 'changed')
                  );
                  const actionableKeys = actionableMetrics.map((m) => m.metric);
                  const allRowChecked =
                    hasValidRow &&
                    actionableKeys.length > 0 &&
                    actionableKeys.every((k) => Boolean(selectedAaCells[`${item.aaId}:${k}`]));
                  const someRowChecked =
                    hasValidRow &&
                    actionableKeys.some((k) => Boolean(selectedAaCells[`${item.aaId}:${k}`]));
                  const isManuallyMapped =
                    item.status !== 'new_unmatched' && aaMappedIdSet.has(item.aaId);
                  const isResearching = researchingRowId === rowKey;

                  return (
                    <div
                      key={`m-${rowKey}`}
                      className={`p-2 space-y-1.5 text-xs ${
                        item.status === 'new_unmatched'
                          ? 'bg-purple-50/35 dark:bg-purple-950/15'
                          : 'bg-amber-50/30 dark:bg-amber-950/15'
                      }`}
                    >
                      {/* Top line: checkbox + source + model name + status */}
                      <div className="flex items-start gap-1.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={allRowChecked}
                          ref={(el) => {
                            if (el) el.indeterminate = !allRowChecked && someRowChecked;
                          }}
                          disabled={!hasValidRow || actionableKeys.length === 0}
                          onChange={() =>
                            onToggleAaRowAllMetrics(item.aaId, actionableKeys, !allRowChecked)
                          }
                          className="mt-0.5 rounded border-slate-300 text-violet-600 cursor-pointer disabled:opacity-40 shrink-0"
                        />
                        <span
                          className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${SOURCE_BADGE_STYLES.aa.badge}`}
                        >
                          AA
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white leading-snug min-w-0 break-words flex-1">
                          {item.aaName}
                        </span>
                        <span className="shrink-0">{renderStatusBadge(item.status)}</span>
                      </div>

                      {/* Target row + Migrate / Edit actions */}
                      <div className="pl-5 flex flex-wrap items-center gap-1.5">
                        {item.status === 'new_unmatched' || editingRowKey === rowKey ? (
                          <div className="flex items-center gap-1 w-full">
                            <LazyRowAssignSelect
                              value={
                                aaManualOverrides[item.aaId] ??
                                (editingRowKey === rowKey && target.sheetRowNumber
                                  ? target.sheetRowNumber
                                  : '')
                              }
                              selectedRowLabel={target.matchedDisplayName}
                              lang={lang}
                              ignoreLabelDe="Ignorieren"
                              getOptions={() => getAaPickerOptionsForRow(item)}
                              onChange={(val) => {
                                onAssignAaManualRow(item.aaId, val);
                                if (editingRowKey === rowKey) setEditingRowKey(null);
                              }}
                              className="flex-1 min-w-0 px-1.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                            />
                            {onResearchAaNewModel && (
                              <button
                                type="button"
                                disabled={Boolean(researchingRowId)}
                                onClick={() => onResearchAaNewModel(item)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-violet-600 hover:bg-violet-700 disabled:bg-violet-400 text-white text-xs font-semibold cursor-pointer shrink-0"
                              >
                                {isResearching ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>{lang === 'de' ? 'Zeile' : 'Row'}</span>
                              </button>
                            )}
                            {editingRowKey === rowKey && (
                              <button
                                type="button"
                                onClick={() => setEditingRowKey(null)}
                                className="p-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-500 cursor-pointer shrink-0"
                                aria-label={lang === 'de' ? 'Abbrechen' : 'Cancel'}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <>
                            <span className="text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-full">
                              → <span className="font-medium text-slate-800 dark:text-slate-100">{target.matchedDisplayName}</span>
                            </span>
                            {target.isFutureRow && onResearchAaNewModel && target.sheetRowNumber && (
                              <button
                                type="button"
                                disabled={Boolean(researchingRowId)}
                                onClick={() => onResearchAaNewModel(item, target.sheetRowNumber!)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-600 hover:bg-violet-700 disabled:bg-violet-400 text-white text-[11px] font-semibold cursor-pointer shrink-0"
                              >
                                {isResearching ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>{lang === 'de' ? 'Migrieren' : 'Migrate'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setEditingRowKey(rowKey)}
                              className="p-1 rounded text-slate-400 hover:text-violet-600 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer shrink-0"
                              aria-label={lang === 'de' ? 'Zuordnung ändern' : 'Change mapping'}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            {isManuallyMapped && onRemoveAaManualMapping && (
                              <button
                                type="button"
                                onClick={() => void onRemoveAaManualMapping(item.aaId)}
                                className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer shrink-0"
                                aria-label={lang === 'de' ? 'Zuordnung aufheben' : 'Unlink'}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      {/* Metric Chips */}
                      <div className="pl-5">
                        {hasValidRow ? (
                          <div className="flex flex-wrap gap-1">
                            {actionableMetrics.map((md) => {
                              const cellKey = `${item.aaId}:${md.metric}`;
                              const checked = Boolean(selectedAaCells[cellKey]);
                              const label = AA_METRIC_LABELS[md.metric];
                              const diffInfo =
                                md.currentScore !== null && md.liveScore !== null
                                  ? formatScoreDiff(md.currentScore, md.liveScore, lang)
                                  : null;
                              const imputedInfo =
                                md.currentScore === null &&
                                md.liveScore !== null &&
                                typeof md.imputedScore === 'number' &&
                                Number.isFinite(md.imputedScore)
                                  ? formatImputedComparison(md.imputedScore, md.liveScore, lang, {
                                      decimals: 1,
                                    })
                                  : null;
                              const isTextOnlyZero = md.metric === 'mmmuPro' && md.liveScore === 0;
                              return (
                                <label
                                  key={md.metric}
                                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md border text-[11px] font-mono tabular-nums cursor-pointer select-none ${
                                    checked
                                      ? 'border-violet-400 dark:border-violet-600 bg-white dark:bg-slate-900'
                                      : 'border-slate-200 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-900/40 opacity-65'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => onToggleAaMetricCell(item.aaId, md.metric)}
                                    className="rounded border-slate-300 text-violet-600 cursor-pointer w-3 h-3"
                                  />
                                  <span className="font-bold text-slate-700 dark:text-slate-300">
                                    {label.short}
                                  </span>
                                  {md.currentScore !== null ? (
                                    <span
                                      className={
                                        md.currentIsBold === false
                                          ? 'text-slate-600 dark:text-slate-400'
                                          : 'font-bold text-slate-600 dark:text-slate-300 line-through'
                                      }
                                    >
                                      {formatExactScore(md.currentScore, lang)}
                                    </span>
                                  ) : imputedInfo ? (
                                    <span className="text-indigo-600 dark:text-indigo-300">
                                      <span className="text-[9px] opacity-80 mr-0.5">Imp</span>
                                      {formatExactScore(
                                        imputedInfo.imputedScore,
                                        lang,
                                        imputedInfo.displayDecimals
                                      )}
                                    </span>
                                  ) : (
                                    <span className="text-slate-400">—</span>
                                  )}
                                  <ArrowRight className="w-2.5 h-2.5 text-slate-400 shrink-0" />
                                  <span
                                    className={`font-bold ${
                                      isTextOnlyZero
                                        ? 'text-rose-700 dark:text-rose-300'
                                        : 'text-emerald-700 dark:text-emerald-300'
                                    }`}
                                  >
                                    {formatExactScore(md.liveScore, lang, isTextOnlyZero ? 0 : 1)}
                                  </span>
                                  {imputedInfo && !isTextOnlyZero && (
                                    <span
                                      className={
                                        imputedInfo.isLargeDiff
                                          ? 'font-bold text-rose-600 dark:text-rose-400'
                                          : imputedInfo.pointDiff > 0
                                          ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                                          : imputedInfo.pointDiff < 0
                                          ? 'font-semibold text-amber-700 dark:text-amber-300'
                                          : 'text-slate-500 dark:text-slate-400'
                                      }
                                    >
                                      ({imputedInfo.pointFormatted})
                                    </span>
                                  )}
                                  {diffInfo && md.status === 'changed' && (
                                    <span
                                      className={
                                        diffInfo.isLargeDiff
                                          ? 'font-bold text-rose-600 dark:text-rose-400'
                                          : 'text-slate-500 dark:text-slate-400'
                                      }
                                    >
                                      ({diffInfo.pctFormatted})
                                    </span>
                                  )}
                                </label>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="flex flex-wrap gap-1 font-mono tabular-nums text-[11px]">
                            {AA_METRIC_KEYS.map((key) => {
                              const val = item.liveScores[key];
                              if (val === null) return null;
                              return (
                                <span
                                  key={key}
                                  className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200"
                                >
                                  <span className="text-slate-500 dark:text-slate-400 mr-0.5">
                                    {AA_METRIC_LABELS[key].short}
                                  </span>
                                  <strong>
                                    {formatExactScore(val, lang, key === 'mmmuPro' && val === 0 ? 0 : 1)}
                                  </strong>
                                </span>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    </div>
                  );
                })}

              {visibleSingleSources.map((src) => {
                const mappedSet = new Set(src.mappedRows.map((m) => m.id));
                return src.actionableRows.map((item) => {
                  const rowKey = `${src.key}:${item.id}`;
                  const archiveOnlyVer = (
                    item.raw as { archiveOnlyVersion?: string | null } | undefined
                  )?.archiveOnlyVersion;
                  const target = src.resolveTarget(item);
                  const canSelect = Boolean(
                    target.isNewRowInsert ||
                      (target.sheetRowNumber && target.sheetRowNumber >= minHistoryRow)
                  );
                  const isManuallyMapped = item.status !== 'new_unmatched' && mappedSet.has(item.id);
                  const isResearching = researchingRowId === rowKey;
                  const liveDecimals = item.scoreDecimals ?? src.defaultLiveDecimals;
                  const imputedInfo =
                    target.currentScore === null &&
                    typeof target.imputedScore === 'number' &&
                    Number.isFinite(target.imputedScore)
                      ? formatImputedComparison(target.imputedScore, item.liveScore, lang, {
                          rescaleLiveIntegrityRaw: target.isIntegrityRawScale,
                          decimals: target.isIntegrityRawScale ? 1 : Math.max(1, liveDecimals),
                        })
                      : null;
                  const directDiff =
                    target.currentScore !== null &&
                    typeof target.currentScore === 'number' &&
                    Number.isFinite(target.currentScore)
                      ? formatScoreDiff(target.currentScore, item.liveScore, lang)
                      : null;

                  return (
                    <div
                      key={`m-${rowKey}`}
                      className={`p-2 space-y-1.5 text-xs ${
                        item.status === 'new_unmatched'
                          ? 'bg-purple-50/35 dark:bg-purple-950/15'
                          : 'bg-amber-50/35 dark:bg-amber-950/15'
                      }`}
                    >
                      {/* Top line: checkbox + source + model name + status */}
                      <div className="flex items-start gap-1.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={Boolean(src.selectedIds[item.id])}
                          disabled={!canSelect}
                          onChange={() => src.onToggleItem(item.id)}
                          className={`mt-0.5 rounded border-slate-300 ${src.checkboxClass} cursor-pointer disabled:opacity-40 shrink-0`}
                        />
                        <span
                          className={`inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${SOURCE_BADGE_STYLES[src.key].badge}`}
                        >
                          {archiveOnlyVer ? `Vals ${archiveOnlyVer}` : src.shortLabel}
                        </span>
                        <span className="font-semibold text-slate-900 dark:text-white leading-snug min-w-0 break-words flex-1">
                          {item.name}
                        </span>
                        <span className="shrink-0">
                          {renderStatusBadge(
                            item.status,
                            src.supportsInsertNewRow
                              ? lang === 'de'
                                ? 'Neu'
                                : 'New'
                              : undefined
                          )}
                        </span>
                      </div>

                      {/* Target row + Migrate / Edit */}
                      <div className="pl-5 flex flex-wrap items-center gap-1.5">
                        {item.status === 'new_unmatched' || editingRowKey === rowKey ? (
                          <div className="flex items-center gap-1 w-full">
                            <LazyRowAssignSelect
                              value={
                                src.manualRowOverrides[item.id] ??
                                (editingRowKey === rowKey && target.sheetRowNumber
                                  ? target.sheetRowNumber
                                  : '')
                              }
                              selectedRowLabel={target.matchedDisplayName}
                              lang={lang}
                              supportsInsertNewRow={src.supportsInsertNewRow}
                              getOptions={() => src.getPickerOptionsForRow(item)}
                              onChange={(val) => {
                                src.onAssignManualRow(item.id, val);
                                if (editingRowKey === rowKey) setEditingRowKey(null);
                              }}
                              className="flex-1 min-w-0 px-1.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                            />
                            {src.onResearchNewModel && (
                              <button
                                type="button"
                                disabled={Boolean(researchingRowId)}
                                onClick={() => src.onResearchNewModel?.(item)}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-violet-600 hover:bg-violet-700 disabled:bg-violet-400 text-white text-xs font-semibold cursor-pointer shrink-0"
                              >
                                {isResearching ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>{lang === 'de' ? 'Zeile' : 'Row'}</span>
                              </button>
                            )}
                            {editingRowKey === rowKey && (
                              <button
                                type="button"
                                onClick={() => setEditingRowKey(null)}
                                className="p-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-500 cursor-pointer shrink-0"
                                aria-label={lang === 'de' ? 'Abbrechen' : 'Cancel'}
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        ) : (
                          <>
                            <span className="text-[11px] text-slate-600 dark:text-slate-300 truncate max-w-full">
                              → <span className="font-medium text-slate-800 dark:text-slate-100">{target.matchedDisplayName}</span>
                            </span>
                            {target.isFutureRow && src.onResearchNewModel && target.sheetRowNumber && (
                              <button
                                type="button"
                                disabled={Boolean(researchingRowId)}
                                onClick={() => src.onResearchNewModel?.(item, target.sheetRowNumber!)}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-violet-600 hover:bg-violet-700 disabled:bg-violet-400 text-white text-[11px] font-semibold cursor-pointer shrink-0"
                              >
                                {isResearching ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Sparkles className="w-3 h-3" />
                                )}
                                <span>{lang === 'de' ? 'Migrieren' : 'Migrate'}</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => setEditingRowKey(rowKey)}
                              className="p-1 rounded text-slate-400 hover:text-blue-600 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer shrink-0"
                              aria-label={lang === 'de' ? 'Zuordnung ändern' : 'Change mapping'}
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            {isManuallyMapped && src.onRemoveManualMapping && (
                              <button
                                type="button"
                                onClick={() => void src.onRemoveManualMapping?.(item.id)}
                                className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer shrink-0"
                                aria-label={lang === 'de' ? 'Zuordnung aufheben' : 'Unlink'}
                              >
                                <X className="w-3 h-3" />
                              </button>
                            )}
                          </>
                        )}
                      </div>

                      {/* Score Comparison */}
                      <div className="pl-5 flex flex-wrap items-center gap-1.5 font-mono tabular-nums text-xs">
                        {target.currentScore !== null ? (
                          <span
                            className={
                              target.currentIsBold
                                ? 'font-bold text-slate-700 dark:text-slate-200 line-through'
                                : 'text-slate-700 dark:text-slate-300'
                            }
                          >
                            {formatExactScore(target.currentScore, lang)}
                          </span>
                        ) : imputedInfo && !imputedInfo.isIntegrityRescaled ? (
                          <span className="text-indigo-600 dark:text-indigo-300">
                            <span className="text-[10px] opacity-80 mr-0.5">Imp</span>
                            {formatExactScore(
                              imputedInfo.imputedScore,
                              lang,
                              imputedInfo.displayDecimals
                            )}
                          </span>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                        <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                        <span className="font-bold text-emerald-700 dark:text-emerald-300">
                          {formatExactScore(item.liveScore, lang, liveDecimals)}
                        </span>

                        {imputedInfo && !imputedInfo.isIntegrityRescaled && (
                          <span className="inline-flex items-center gap-1">
                            <span
                              className={
                                imputedInfo.isLargeDiff
                                  ? 'font-bold text-rose-700 dark:text-rose-300'
                                  : imputedInfo.pointDiff > 0
                                  ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                                  : imputedInfo.pointDiff < 0
                                  ? 'font-semibold text-amber-700 dark:text-amber-300'
                                  : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              ({imputedInfo.pointFormatted})
                            </span>
                            {imputedInfo.isLargeDiff && (
                              <span className="px-1 rounded text-[10px] font-bold bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300">
                                !
                              </span>
                            )}
                          </span>
                        )}

                        {imputedInfo && imputedInfo.isIntegrityRescaled && (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50/90 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/70 text-[11px]">
                            <span className="text-indigo-600 dark:text-indigo-300">
                              Imp{' '}
                              {formatExactScore(
                                imputedInfo.imputedScore,
                                lang,
                                imputedInfo.displayDecimals
                              )}
                            </span>
                            <ArrowRight className="w-2.5 h-2.5 text-slate-400" />
                            <span className="font-semibold text-slate-700 dark:text-slate-200">
                              {formatExactScore(
                                imputedInfo.comparableLiveScore,
                                lang,
                                imputedInfo.displayDecimals
                              )}
                            </span>
                            <span
                              className={
                                imputedInfo.isLargeDiff
                                  ? 'font-bold text-rose-700 dark:text-rose-300'
                                  : imputedInfo.pointDiff > 0
                                  ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                                  : imputedInfo.pointDiff < 0
                                  ? 'font-semibold text-amber-700 dark:text-amber-300'
                                  : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              ({imputedInfo.pointFormatted})
                            </span>
                            {imputedInfo.isLargeDiff && (
                              <span className="px-1 rounded text-[10px] font-bold bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300">
                                !
                              </span>
                            )}
                          </span>
                        )}

                        {directDiff && (
                          <span className="inline-flex items-center gap-1">
                            <span
                              className={
                                directDiff.isLargeDiff
                                  ? 'font-bold text-rose-700 dark:text-rose-300'
                                  : directDiff.pointDiff > 0
                                  ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                                  : directDiff.pointDiff < 0
                                  ? 'font-semibold text-amber-700 dark:text-amber-300'
                                  : 'text-slate-500 dark:text-slate-400'
                              }
                            >
                              ({directDiff.pctFormatted})
                            </span>
                            {directDiff.isLargeDiff && (
                              <span className="px-1 rounded text-[10px] font-bold bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300">
                                !
                              </span>
                            )}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                });
              })}
            </div>

            {/* Desktop Table View (md+) */}
            <div className="hidden md:block overflow-x-auto max-h-[540px] overflow-y-auto overscroll-contain">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 z-10">
                  <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                    <th className="py-1 px-2 w-7"></th>
                    <th className="py-1 px-2 w-24">
                      {lang === 'de' ? 'Quelle' : 'Source'}
                    </th>
                    <th className="py-1 px-2">
                      {lang === 'de' ? 'Quell-Modell' : 'Source Model'}
                    </th>
                    <th className="py-1 px-2">
                      {lang === 'de' ? 'Zielmodell / Aktion' : 'Target Model / Action'}
                    </th>
                    <th className="py-1 px-2">
                      {lang === 'de' ? 'Score-Vergleich & Abw.' : 'Score Comparison & Diff'}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                  {/* 1. Artificial Analysis (6 columns) rows */}
                  {showAaRows &&
                    aaActionableRows.map((item) => {
                      const rowKey =`aa:${item.aaId}`;
                      const target = resolveAaTarget(item);
                      const hasValidRow =
                        typeof target.sheetRowNumber === 'number' &&
                        target.sheetRowNumber >= minHistoryRow;
                      const actionableMetrics = target.metricDiffs.filter(
                        (m) =>
                          m.liveScore !== null &&
                          (m.status === 'missing' ||
                            m.status === 'overwrite_estimate' ||
                            m.status === 'changed')
                      );
                      const actionableKeys = actionableMetrics.map((m) => m.metric);
                      const allRowChecked =
                        hasValidRow &&
                        actionableKeys.length > 0 &&
                        actionableKeys.every((k) =>
                          Boolean(selectedAaCells[`${item.aaId}:${k}`])
                        );
                      const someRowChecked =
                        hasValidRow &&
                        actionableKeys.some((k) =>
                          Boolean(selectedAaCells[`${item.aaId}:${k}`])
                        );
                      const isManuallyMapped =
                        item.status !== 'new_unmatched' && aaMappedIdSet.has(item.aaId);
                      const isResearching = researchingRowId === rowKey;

                      return (
                        <tr
                          key={rowKey}
                          className={
                            item.status === 'new_unmatched'
                              ? 'bg-purple-50/35 dark:bg-purple-950/15'
                              : 'bg-amber-50/30 dark:bg-amber-950/15'
                          }
                        >
                          <td className="py-1.5 px-2 align-top">
                            <input
                              type="checkbox"
                              checked={allRowChecked}
                              ref={(el) => {
                                if (el) el.indeterminate = !allRowChecked && someRowChecked;
                              }}
                              disabled={!hasValidRow || actionableKeys.length === 0}
                              onChange={() =>
                                onToggleAaRowAllMetrics(
                                  item.aaId,
                                  actionableKeys,
                                  !allRowChecked
                                )
                              }
                              className="mt-0.5 rounded border-slate-300 text-violet-600 cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
                            />
                          </td>

                          <td className="py-1.5 px-2 align-top whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${SOURCE_BADGE_STYLES.aa.badge}`}
                              title="Artificial Analysis (IQ, Non-Hallu, Accuracy, MMMU-Pro, MLCR, Excel)"
                            >
                              <Cpu className="w-2.5 h-2.5 shrink-0" />
                              <span>AA (6)</span>
                            </span>
                          </td>

                          <td className="py-1.5 px-2 align-top whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              <span
                                className="font-semibold text-slate-900 dark:text-white"
                                title={item.creator || undefined}
                              >
                                {item.aaName}
                              </span>
                              {item.isOpenWeights && (
                                <span className="px-1 py-0.2 rounded text-[10px] font-mono font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                                  OW
                                </span>
                              )}
                              {item.hasImageInput === false && (
                                <span
                                  className="inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[10px] font-mono font-semibold bg-slate-200/80 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                                  title={
                                    lang === 'de'
                                      ? 'Kein Bild-Input laut AA (Text-only → MMMU-Pro = 0)'
                                      : 'No image input on AA (text-only → MMMU-Pro = 0)'
                                  }
                                >
                                  <EyeOff className="w-2.5 h-2.5" />
                                </span>
                              )}
                              {renderStatusBadge(item.status)}
                            </div>
                            {item.creator && (
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 font-mono leading-tight">
                                {item.creator}
                              </div>
                            )}
                          </td>

                          <td className="py-1.5 px-2 align-top whitespace-nowrap">
                            {item.status === 'new_unmatched' || editingRowKey === rowKey ? (
                              <div className="flex items-center gap-1">
                                <LazyRowAssignSelect
                                  value={
                                    aaManualOverrides[item.aaId] ??
                                    (editingRowKey === rowKey && target.sheetRowNumber
                                      ? target.sheetRowNumber
                                      : '')
                                  }
                                  selectedRowLabel={target.matchedDisplayName}
                                  lang={lang}
                                  ignoreLabelDe="Ignorieren (nicht mehr fragen)"
                                  getOptions={() => getAaPickerOptionsForRow(item)}
                                  onChange={(val) => {
                                    onAssignAaManualRow(item.aaId, val);
                                    if (editingRowKey === rowKey) {
                                      setEditingRowKey(null);
                                    }
                                  }}
                                  className="w-[215px] px-1.5 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                                />

                                {onResearchAaNewModel && (
                                  <button
                                    type="button"
                                    disabled={Boolean(researchingRowId)}
                                    onClick={() => onResearchAaNewModel(item)}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-violet-600 hover:bg-violet-700 disabled:bg-violet-400 text-white text-xs font-semibold cursor-pointer disabled:cursor-wait shrink-0"
                                    title={
                                      lang === 'de'
                                        ? 'Komplette Zeile (alle Benchmarks, Storyline, Links, Preise) automatisch recherchieren & anlegen'
                                        : 'Research & populate complete Sheet row (all benchmarks, storyline, links, prices)'
                                    }
                                  >
                                    {isResearching ? (
                                      <Loader2 className="w-3 h-3" />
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

                                {editingRowKey === rowKey && (
                                  <button
                                    type="button"
                                    onClick={() => setEditingRowKey(null)}
                                    className="inline-flex items-center justify-center p-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                                    title={lang === 'de' ? 'Abbrechen' : 'Cancel'}
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200">
                                <span>{target.matchedDisplayName}</span>
                                {item.matchSource === 'col_ah' && !isManuallyMapped && (
                                  <span
                                    className="px-1 py-0.2 rounded text-[10px] font-mono font-bold bg-sky-100 dark:bg-sky-950/60 text-sky-700 dark:text-sky-300"
                                    title={
                                      lang === 'de'
                                        ? 'Exakt über AA-Namen zugeordnet'
                                        : 'Matched via exact AA name'
                                    }
                                  >
                                    AA
                                  </span>
                                )}
                                {isManuallyMapped && (
                                  <span
                                    className="px-1 py-0.2 rounded text-[10px] font-mono font-bold bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300"
                                    title={
                                      lang === 'de'
                                        ? 'Manuelle Zuordnung gespeichert'
                                        : 'Saved manual override'
                                    }
                                  >
                                    {lang === 'de' ? 'Manuell' : 'Override'}
                                  </span>
                                )}
                                {target.isFutureRow && onResearchAaNewModel && target.sheetRowNumber && (
                                  <button
                                    type="button"
                                    disabled={Boolean(researchingRowId)}
                                    onClick={() => onResearchAaNewModel(item, target.sheetRowNumber!)}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-violet-600 hover:bg-violet-700 disabled:bg-violet-400 text-white text-[11px] font-semibold cursor-pointer disabled:cursor-wait shrink-0"
                                    title={
                                      lang === 'de'
                                        ? 'Zukunftsmodell als Release prüfen & migrieren (Name, alle Scores, Links, Preise, Storyline & API-Infos auf den Prüfstand)'
                                        : 'Review & migrate Future model to Released (name, all scores, links, prices, storyline & API info)'
                                    }
                                  >
                                    {isResearching ? (
                                      <Loader2 className="w-3 h-3" />
                                    ) : (
                                      <Sparkles className="w-3 h-3" />
                                    )}
                                    <span>
                                      {isResearching
                                        ? lang === 'de'
                                          ? 'Lädt…'
                                          : 'Loading…'
                                        : lang === 'de'
                                        ? 'Migrieren'
                                        : 'Migrate'}
                                    </span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => setEditingRowKey(rowKey)}
                                  className="inline-flex items-center justify-center p-0.5 rounded text-slate-400 hover:text-violet-600 dark:text-slate-500 dark:hover:text-violet-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer"
                                  title={
                                    lang === 'de'
                                      ? 'Zielmodell überschreiben / manuell zuordnen oder ignorieren'
                                      : 'Override target model / reassign or ignore'
                                  }
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                {isManuallyMapped && onRemoveAaManualMapping && (
                                  <button
                                    type="button"
                                    onClick={() => void onRemoveAaManualMapping(item.aaId)}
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

                          <td className="py-1.5 px-2.5 align-top">
                            {hasValidRow ? (
                              <div className="flex flex-wrap gap-1.5">
                                {actionableMetrics.map((md) => {
                                  const cellKey =`${item.aaId}:${md.metric}`;
                                  const checked = Boolean(selectedAaCells[cellKey]);
                                  const label = AA_METRIC_LABELS[md.metric];
                                  const diffInfo =
                                    md.currentScore !== null && md.liveScore !== null
                                      ? formatScoreDiff(md.currentScore, md.liveScore, lang)
                                      : null;
                                  const imputedInfo =
                                    md.currentScore === null &&
                                    md.liveScore !== null &&
                                    typeof md.imputedScore === 'number' &&
                                    Number.isFinite(md.imputedScore)
                                      ? formatImputedComparison(md.imputedScore, md.liveScore, lang, {
                                          decimals: 1,
                                        })
                                      : null;
                                  const isTextOnlyZero =
                                    md.metric === 'mmmuPro' && md.liveScore === 0;
                                  const tooltipText =
                                    md.status === 'overwrite_estimate'
                                      ? lang === 'de'
                                        ? `${label.de}: Schätzwert durch offiziellen AA-Wert ersetzen`
                                        : `${label.en}: Replace estimate with official AA score`
                                      : md.status === 'missing'
                                      ? imputedInfo
                                        ? lang === 'de'
                                          ? `${label.de}: ${
                                              target.isFutureRow
                                                ? 'Bisher imputiert (Prognose)'
                                                : 'Bisher imputiert'
                                            } ${formatExactScore(
                                              imputedInfo.imputedScore,
                                              lang,
                                              imputedInfo.displayDecimals
                                            )} → neuer Raw-Wert ${formatExactScore(
                                              md.liveScore,
                                              lang,
                                              isTextOnlyZero ? 0 : 1
                                            )} (Abweichung: ${imputedInfo.pointFormatted} Pkt. / ${
                                              imputedInfo.pctFormatted
                                            })`
                                          : `${label.en}: ${
                                              target.isFutureRow
                                                ? 'Previously imputed (Forecast)'
                                                : 'Previously imputed'
                                            } ${formatExactScore(
                                              imputedInfo.imputedScore,
                                              lang,
                                              imputedInfo.displayDecimals
                                            )} → new Raw value ${formatExactScore(
                                              md.liveScore,
                                              lang,
                                              isTextOnlyZero ? 0 : 1
                                            )} (diff: ${imputedInfo.pointFormatted} pts / ${
                                              imputedInfo.pctFormatted
                                            })`
                                        : lang === 'de'
                                        ? `${label.de}: Fehlenden AA-Wert eintragen`
                                        : `${label.en}: Fill missing AA score`
                                      : `${lang === 'de' ? label.de : label.en}: ${
                                          diffInfo?.pctFormatted || ''
                                        }`;
                                  return (
                                    <label
                                      key={md.metric}
                                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg border text-[11px] font-mono tabular-nums cursor-pointer select-none ${
                                        checked
                                          ? 'border-violet-400 dark:border-violet-600 bg-white dark:bg-slate-900'
                                          : 'border-slate-200 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-900/40 opacity-65'
                                      }`}
                                      title={tooltipText}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() =>
                                          onToggleAaMetricCell(item.aaId, md.metric)
                                        }
                                        className="rounded border-slate-300 text-violet-600 cursor-pointer w-3 h-3"
                                      />
                                      <span className="font-bold text-slate-700 dark:text-slate-300">
                                        {label.short}
                                      </span>
                                      {md.currentScore !== null ? (
                                        <span
                                          className={
                                            md.currentIsBold === false
                                              ? 'font-normal text-slate-600 dark:text-slate-400'
                                              : 'font-bold text-slate-600 dark:text-slate-300 line-through'
                                          }
                                        >
                                          {formatExactScore(md.currentScore, lang)}
                                        </span>
                                      ) : imputedInfo ? (
                                        <span className="font-normal text-indigo-600 dark:text-indigo-300">
                                          <span className="text-[10px] opacity-80 mr-0.5">Imp</span>
                                          {formatExactScore(
                                            imputedInfo.imputedScore,
                                            lang,
                                            imputedInfo.displayDecimals
                                          )}
                                        </span>
                                      ) : (
                                        <span className="text-slate-400">—</span>
                                      )}
                                      <ArrowRight className="w-2.5 h-2.5 text-slate-400" />
                                      <span
                                        className={`font-bold ${
                                          isTextOnlyZero
                                            ? 'text-rose-700 dark:text-rose-300'
                                            : 'text-emerald-700 dark:text-emerald-300'
                                        }`}
                                      >
                                        {formatExactScore(
                                          md.liveScore,
                                          lang,
                                          isTextOnlyZero ? 0 : 1
                                        )}
                                      </span>
                                      {isTextOnlyZero && (
                                        <span className="inline-flex items-center gap-0.5 text-[10px] text-rose-700 dark:text-rose-300">
                                          <EyeOff className="w-2.5 h-2.5" />
                                          <span>Text-only</span>
                                        </span>
                                      )}
                                      {md.status === 'overwrite_estimate' && !isTextOnlyZero && (
                                        <span className="text-[10px] text-amber-700 dark:text-amber-300">
                                          {lang === 'de' ? 'Schätz.' : 'Est.'}
                                        </span>
                                      )}
                                      {imputedInfo && !isTextOnlyZero && (
                                        <span
                                          className={
                                            imputedInfo.isLargeDiff
                                              ? 'font-bold text-rose-600 dark:text-rose-400'
                                              : imputedInfo.pointDiff > 0
                                              ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                                              : imputedInfo.pointDiff < 0
                                              ? 'font-semibold text-amber-700 dark:text-amber-300'
                                              : 'text-slate-500 dark:text-slate-400'
                                          }
                                        >
                                          ({imputedInfo.pointFormatted})
                                        </span>
                                      )}
                                      {diffInfo && md.status === 'changed' && (
                                        <span
                                          className={
                                            diffInfo.isLargeDiff
                                              ? 'font-bold text-rose-600 dark:text-rose-400'
                                              : 'text-slate-500 dark:text-slate-400'
                                          }
                                        >
                                          ({diffInfo.pctFormatted})
                                        </span>
                                      )}
                                    </label>
                                  );
                                })}
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-1.5 font-mono tabular-nums text-[11px]">
                                {AA_METRIC_KEYS.map((key) => {
                                  const val = item.liveScores[key];
                                  if (val === null) return null;
                                  return (
                                    <span
                                      key={key}
                                      className="px-1.5 py-0.5 rounded bg-white/80 dark:bg-slate-900/70 border border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-200"
                                    >
                                      <span className="text-slate-500 dark:text-slate-400 mr-1">
                                        {AA_METRIC_LABELS[key].short}
                                      </span>
                                      <strong>
                                        {formatExactScore(
                                          val,
                                          lang,
                                          key === 'mmmuPro' && val === 0 ? 0 : 1
                                        )}
                                      </strong>
                                    </span>
                                  );
                                })}
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}

                  {/* 2–5. Single-column benchmark sources (Integrity, GDPx, Vals, SimpleBench) */}
                  {visibleSingleSources.map((src) => {
                    const mappedSet = new Set(src.mappedRows.map((m) => m.id));
                    return src.actionableRows.map((item) => {
                      const rowKey =`${src.key}:${item.id}`;
                      const archiveOnlyVer = (
                        item.raw as { archiveOnlyVersion?: string | null } | undefined
                      )?.archiveOnlyVersion;
                      const archiveScoresMap = (
                        item.raw as
                          | { archiveScores?: Record<string, number | undefined> }
                          | undefined
                      )?.archiveScores;
                      const target = src.resolveTarget(item);
                      const canSelect = Boolean(
                        target.isNewRowInsert ||
                          (target.sheetRowNumber && target.sheetRowNumber >= minHistoryRow)
                      );
                      const isManuallyMapped =
                        item.status !== 'new_unmatched' && mappedSet.has(item.id);
                      const isResearching = researchingRowId === rowKey;

                      return (
                        <tr
                          key={rowKey}
                          className={
                            item.status === 'new_unmatched'
                              ? 'bg-purple-50/35 dark:bg-purple-950/15'
                              : 'bg-amber-50/35 dark:bg-amber-950/15'
                          }
                        >
                          <td className="py-1.5 px-2 align-middle">
                            <input
                              type="checkbox"
                              checked={Boolean(src.selectedIds[item.id])}
                              disabled={!canSelect}
                              onChange={() => src.onToggleItem(item.id)}
                              className={`rounded border-slate-300 ${src.checkboxClass} cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed`}
                            />
                          </td>

                          <td className="py-1.5 px-2 align-middle whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${SOURCE_BADGE_STYLES[src.key].badge}`}
                              title={
                                archiveOnlyVer
                                  ? lang === 'de'
                                    ? `Historisches Vals-Archiv (${archiveOnlyVer}) — schreibt nur in Archivspalten, nicht in Vals Raw`
                                    : `Historical Vals archive (${archiveOnlyVer}) — writes only to archive columns, never to live Vals Raw`
                                  : `${src.shortLabel} (${
                                      lang === 'de' ? src.colHintDe : src.colHintEn
                                    })`
                              }
                            >
                              <span>
                                {archiveOnlyVer
                                  ? `Vals ${archiveOnlyVer}`
                                  : src.shortLabel}
                              </span>
                            </span>
                          </td>

                          <td className="py-1.5 px-2 align-middle whitespace-nowrap">
                            <div className="flex items-center gap-1.5">
                              {src.showRankInRow && !archiveOnlyVer && (
                                <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  #{item.rank}
                                </span>
                              )}
                              <span className="font-semibold text-slate-900 dark:text-white">
                                {item.name}
                              </span>
                              {archiveOnlyVer && (
                                <span
                                  className="px-1 py-0.2 rounded text-[10px] font-mono font-bold bg-cyan-100 dark:bg-cyan-950/70 text-cyan-800 dark:text-cyan-300 shrink-0"
                                  title={
                                    archiveScoresMap
                                      ? Object.entries(archiveScoresMap)
                                          .filter(([, s]) => typeof s === 'number')
                                          .map(([v, s]) => `${v}: ${s}`)
                                          .join(' · ')
                                      : undefined
                                  }
                                >
                                  {lang === 'de' ? 'Archiv' : 'Archive'}
                                </span>
                              )}
                              {item.isSiteNew && (
                                <span className="px-1 py-0.2 rounded text-[10px] font-mono font-bold bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-300 shrink-0">
                                  {lang === 'de' ? 'NEU' : 'NEW'}
                                </span>
                              )}
                              {renderStatusBadge(
                                item.status,
                                src.supportsInsertNewRow
                                  ? lang === 'de'
                                    ? 'Neu / Ergänzen'
                                    : 'New / Insert'
                                  : undefined
                              )}
                            </div>
                          </td>

                          <td className="py-1.5 px-2 align-middle whitespace-nowrap">
                            {item.status === 'new_unmatched' || editingRowKey === rowKey ? (
                              <div className="flex items-center gap-1">
                                <LazyRowAssignSelect
                                  value={
                                    src.manualRowOverrides[item.id] ??
                                    (editingRowKey === rowKey && target.sheetRowNumber
                                      ? target.sheetRowNumber
                                      : '')
                                  }
                                  selectedRowLabel={target.matchedDisplayName}
                                  lang={lang}
                                  supportsInsertNewRow={src.supportsInsertNewRow}
                                  getOptions={() => src.getPickerOptionsForRow(item)}
                                  onChange={(val) => {
                                    src.onAssignManualRow(item.id, val);
                                    if (editingRowKey === rowKey) {
                                      setEditingRowKey(null);
                                    }
                                  }}
                                  className="w-[215px] px-1.5 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-slate-100"
                                />

                                {src.onResearchNewModel && (
                                  <button
                                    type="button"
                                    disabled={Boolean(researchingRowId)}
                                    onClick={() => src.onResearchNewModel?.(item)}
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-violet-600 hover:bg-violet-700 disabled:bg-violet-400 text-white text-xs font-semibold cursor-pointer disabled:cursor-wait shrink-0"
                                    title={
                                      lang === 'de'
                                        ? 'Komplette Zeile (alle Benchmarks, Storyline, Links, Preise) automatisch recherchieren & anlegen'
                                        : 'Research & create complete Sheet row (all benchmarks, storyline, links, prices)'
                                    }
                                  >
                                    {isResearching ? (
                                      <Loader2 className="w-3 h-3" />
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

                                {editingRowKey === rowKey && (
                                  <button
                                    type="button"
                                    onClick={() => setEditingRowKey(null)}
                                    className="inline-flex items-center justify-center p-1 rounded-md border border-slate-300 dark:border-slate-700 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                                    title={lang === 'de' ? 'Abbrechen' : 'Cancel'}
                                  >
                                    <X className="w-3 h-3" />
                                  </button>
                                )}
                              </div>
                            ) : (
                              <span className="inline-flex items-center gap-1.5 text-xs text-slate-800 dark:text-slate-200">
                                <span>{target.matchedDisplayName}</span>
                                {target.isFutureRow &&
                                  src.onResearchNewModel &&
                                  target.sheetRowNumber && (
                                    <button
                                      type="button"
                                      disabled={Boolean(researchingRowId)}
                                      onClick={() =>
                                        src.onResearchNewModel?.(item, target.sheetRowNumber!)
                                      }
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md bg-violet-600 hover:bg-violet-700 disabled:bg-violet-400 text-white text-[11px] font-semibold cursor-pointer disabled:cursor-wait shrink-0"
                                      title={
                                        lang === 'de'
                                          ? 'Zukunftsmodell als Release prüfen & migrieren (Name, alle Scores, Links, Preise, Storyline & API-Infos auf den Prüfstand)'
                                          : 'Review & migrate Future model to Released (name, all scores, links, prices, storyline & API info)'
                                      }
                                    >
                                      {isResearching ? (
                                        <Loader2 className="w-3 h-3" />
                                      ) : (
                                        <Sparkles className="w-3 h-3" />
                                      )}
                                      <span>
                                        {isResearching
                                          ? lang === 'de'
                                            ? 'Lädt…'
                                            : 'Loading…'
                                          : lang === 'de'
                                          ? 'Migrieren'
                                          : 'Migrate'}
                                      </span>
                                    </button>
                                  )}
                                <button
                                  type="button"
                                  onClick={() => setEditingRowKey(rowKey)}
                                  className="inline-flex items-center justify-center p-0.5 rounded text-slate-400 hover:text-blue-600 dark:text-slate-500 dark:hover:text-blue-400 hover:bg-slate-200/70 dark:hover:bg-slate-700/70 cursor-pointer"
                                  title={
                                    lang === 'de'
                                      ? 'Zielmodell überschreiben / manuell zuordnen oder ignorieren'
                                      : 'Override target model / reassign or ignore'
                                  }
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                {isManuallyMapped && src.onRemoveManualMapping && (
                                  <button
                                    type="button"
                                    onClick={() => void src.onRemoveManualMapping?.(item.id)}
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

                          <td className="py-1.5 px-2.5 align-middle font-mono tabular-nums whitespace-nowrap">
                            {(() => {
                              const liveDecimals = item.scoreDecimals ?? src.defaultLiveDecimals;
                              const imputedInfo =
                                target.currentScore === null &&
                                typeof target.imputedScore === 'number' &&
                                Number.isFinite(target.imputedScore)
                                  ? formatImputedComparison(
                                      target.imputedScore,
                                      item.liveScore,
                                      lang,
                                      {
                                        rescaleLiveIntegrityRaw: target.isIntegrityRawScale,
                                        decimals: target.isIntegrityRawScale
                                          ? 1
                                          : Math.max(1, liveDecimals),
                                      }
                                    )
                                  : null;

                              const impPrefixDe = target.isFutureRow
                                ? 'Bisher imputiert (Prognose)'
                                : 'Bisher imputiert';
                              const impPrefixEn = target.isFutureRow
                                ? 'Previously imputed (Forecast)'
                                : 'Previously imputed';

                              const imputedTooltip = imputedInfo
                                ? imputedInfo.isIntegrityRescaled
                                  ? lang === 'de'
                                    ? `${impPrefixDe} (0–100): ${formatExactScore(
                                        imputedInfo.imputedScore,
                                        lang,
                                        imputedInfo.displayDecimals
                                      )} · Neuer Raw-Wert (-300..+100): ${formatExactScore(
                                        item.liveScore,
                                        lang,
                                        liveDecimals
                                      )} → umgerechnet ${formatExactScore(
                                        imputedInfo.comparableLiveScore,
                                        lang,
                                        imputedInfo.displayDecimals
                                      )} · Abweichung: ${imputedInfo.pointFormatted} Pkt. (${
                                        imputedInfo.pctFormatted
                                      })`
                                    : `${impPrefixEn} (0–100): ${formatExactScore(
                                        imputedInfo.imputedScore,
                                        lang,
                                        imputedInfo.displayDecimals
                                      )} · New Raw value (-300..+100): ${formatExactScore(
                                        item.liveScore,
                                        lang,
                                        liveDecimals
                                      )} → rescaled ${formatExactScore(
                                        imputedInfo.comparableLiveScore,
                                        lang,
                                        imputedInfo.displayDecimals
                                      )} · Diff: ${imputedInfo.pointFormatted} pts (${
                                        imputedInfo.pctFormatted
                                      })`
                                  : lang === 'de'
                                  ? `${impPrefixDe}: ${formatExactScore(
                                      imputedInfo.imputedScore,
                                      lang,
                                      imputedInfo.displayDecimals
                                    )} · Neuer Raw-Wert: ${formatExactScore(
                                      item.liveScore,
                                      lang,
                                      liveDecimals
                                    )} · Abweichung: ${imputedInfo.pointFormatted} Pkt. (${
                                      imputedInfo.pctFormatted
                                    })`
                                  : `${impPrefixEn}: ${formatExactScore(
                                      imputedInfo.imputedScore,
                                      lang,
                                      imputedInfo.displayDecimals
                                    )} · New Raw value: ${formatExactScore(
                                      item.liveScore,
                                      lang,
                                      liveDecimals
                                    )} · Diff: ${imputedInfo.pointFormatted} pts (${
                                      imputedInfo.pctFormatted
                                    })`
                                : undefined;

                              return (
                                <div className="inline-flex items-center flex-wrap gap-2">
                                  <div className="inline-flex items-center gap-1.5">
                                    {target.currentScore !== null ? (
                                      <span
                                        className={
                                          target.currentIsBold
                                            ? 'font-bold text-slate-800 dark:text-slate-200 line-through'
                                            : 'font-normal text-slate-700 dark:text-slate-300'
                                        }
                                        title={
                                          target.currentIsBold === false
                                            ? lang === 'de'
                                              ? 'Bestehender Schätzwert'
                                              : 'Existing estimate'
                                            : lang === 'de'
                                            ? 'Offizieller Wert'
                                            : 'Official value'
                                        }
                                      >
                                        {formatExactScore(target.currentScore, lang)}
                                      </span>
                                    ) : imputedInfo && !imputedInfo.isIntegrityRescaled ? (
                                      <span
                                        className="font-normal text-indigo-600 dark:text-indigo-300"
                                        title={imputedTooltip}
                                      >
                                        <span className="text-[10px] opacity-80 mr-0.5">Imp</span>
                                        {formatExactScore(
                                          imputedInfo.imputedScore,
                                          lang,
                                          imputedInfo.displayDecimals
                                        )}
                                      </span>
                                    ) : (
                                      <span className="text-slate-500 dark:text-slate-400">—</span>
                                    )}
                                    <ArrowRight className="w-3 h-3 text-slate-500 dark:text-slate-400" />
                                    <span className="font-bold text-emerald-700 dark:text-emerald-300">
                                      {formatExactScore(item.liveScore, lang, liveDecimals)}
                                    </span>
                                  </div>

                                  {imputedInfo && !imputedInfo.isIntegrityRescaled && (
                                    <span
                                      className="inline-flex items-center gap-1"
                                      title={imputedTooltip}
                                    >
                                      <span
                                        className={
                                          imputedInfo.isLargeDiff
                                            ? 'font-bold text-rose-700 dark:text-rose-300'
                                            : imputedInfo.pointDiff > 0
                                            ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                                            : imputedInfo.pointDiff < 0
                                            ? 'font-semibold text-amber-700 dark:text-amber-300'
                                            : 'text-slate-500 dark:text-slate-400'
                                        }
                                      >
                                        ({imputedInfo.pointFormatted})
                                      </span>
                                      {imputedInfo.isLargeDiff && (
                                        <span
                                          className="px-1 py-0.2 rounded text-[10px] font-mono font-bold bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300 shrink-0"
                                          aria-label={imputedTooltip}
                                        >
                                          !
                                        </span>
                                      )}
                                    </span>
                                  )}

                                  {imputedInfo && imputedInfo.isIntegrityRescaled && (
                                    <span
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-indigo-50/90 dark:bg-indigo-950/40 border border-indigo-200/80 dark:border-indigo-800/70 text-[11px]"
                                      title={imputedTooltip}
                                    >
                                      <span className="text-indigo-600 dark:text-indigo-300">
                                        <span className="text-[10px] opacity-80 mr-0.5">Imp</span>
                                        {formatExactScore(
                                          imputedInfo.imputedScore,
                                          lang,
                                          imputedInfo.displayDecimals
                                        )}
                                      </span>
                                      <ArrowRight className="w-2.5 h-2.5 text-slate-400" />
                                      <span className="font-semibold text-slate-700 dark:text-slate-200">
                                        {formatExactScore(
                                          imputedInfo.comparableLiveScore,
                                          lang,
                                          imputedInfo.displayDecimals
                                        )}
                                      </span>
                                      <span
                                        className={
                                          imputedInfo.isLargeDiff
                                            ? 'font-bold text-rose-700 dark:text-rose-300'
                                            : imputedInfo.pointDiff > 0
                                            ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                                            : imputedInfo.pointDiff < 0
                                            ? 'font-semibold text-amber-700 dark:text-amber-300'
                                            : 'text-slate-500 dark:text-slate-400'
                                        }
                                      >
                                        ({imputedInfo.pointFormatted})
                                      </span>
                                      {imputedInfo.isLargeDiff && (
                                        <span
                                          className="px-1 py-0.2 rounded text-[10px] font-mono font-bold bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300 shrink-0"
                                          aria-label={imputedTooltip}
                                        >
                                          !
                                        </span>
                                      )}
                                    </span>
                                  )}

                                  {target.currentScore !== null &&
                                    typeof target.currentScore === 'number' &&
                                    Number.isFinite(target.currentScore) &&
                                    (() => {
                                      const {
                                        pointDiff,
                                        pointFormatted,
                                        pctFormatted,
                                        isLargeDiff,
                                      } = formatScoreDiff(target.currentScore, item.liveScore, lang);
                                      const largeDiffLabel =
                                        lang === 'de'
                                          ? `Abweichung größer als 5% (${pctFormatted}, ${pointFormatted} Pkt.)`
                                          : `Difference greater than 5% (${pctFormatted}, ${pointFormatted} pts)`;
                                      const normalTooltip =
                                        lang === 'de'
                                          ? `${pctFormatted} (${pointFormatted} Pkt.)`
                                          : `${pctFormatted} (${pointFormatted} pts)`;
                                      return (
                                        <span
                                          className="inline-flex items-center gap-1"
                                          title={isLargeDiff ? largeDiffLabel : normalTooltip}
                                        >
                                          <span
                                            className={
                                              isLargeDiff
                                                ? 'font-bold text-rose-700 dark:text-rose-300'
                                                : pointDiff > 0
                                                ? 'font-semibold text-emerald-700 dark:text-emerald-300'
                                                : pointDiff < 0
                                                ? 'font-semibold text-amber-700 dark:text-amber-300'
                                                : 'text-slate-500 dark:text-slate-400'
                                            }
                                          >
                                            ({pctFormatted})
                                          </span>
                                          {isLargeDiff && (
                                            <span
                                              className="px-1 py-0.2 rounded text-[10px] font-mono font-bold bg-rose-100 dark:bg-rose-900/60 text-rose-700 dark:text-rose-300 shrink-0"
                                              aria-label={largeDiffLabel}
                                            >
                                              !
                                            </span>
                                          )}
                                        </span>
                                      );
                                    })()}
                                </div>
                              );
                            })()}
                          </td>
                        </tr>
                      );
                    });
                  })}
                </tbody>
              </table>
            </div>
          </div>
        )}
          </div>
        )}
      </div>
    );
  }
);
