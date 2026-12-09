import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  KeyRound,
  RefreshCw,
} from 'lucide-react';
import { AaLeaderboardModel } from '../../types/aaMonitor';
import { ApiTokenPriceItem, ApiTokenTier } from '../../types/pricingMonitor';
import {
  DEFAULT_API_TOKEN_PRICES,
  DEFAULT_API_TOKEN_SNAPSHOT_DATE,
} from '../../data/pricingPlansFallback';
import { fetchLiveApiTokenPricesFromOpenRouter } from '../../utils/openRouterTokenPricing';
import {
  computeParetoFrontierIds,
  enrichApiPricesWithEmpiricalTaskCost,
} from '../../utils/apiTaskCostEnrichment';
import { Language } from '../../utils/i18n';
import { toSafeHttpUrl } from '../../utils/urlSafety';

interface ApiTokenPricingSectionProps {
  lang: Language;
  serverItems?: ApiTokenPriceItem[];
  serverCheckedAt?: string;
  aaModels?: AaLeaderboardModel[];
  defaultExpanded?: boolean;
}

type GroupFilter = 'all' | 'core6' | 'extended' | 'pareto';
type SortKey = 'default' | 'costPerTaskUsd' | 'aaIntelligenceIndex' | 'blendedPer1M';

const SESSION_CACHE_KEY = 'science_iq_live_api_token_prices_v2';
const SESSION_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

function formatCleanUsd(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value >= 10) return `$${value.toFixed(2)}`;
  if (value >= 1) return `$${value.toFixed(2)}`;
  const three = value.toFixed(3);
  return three.endsWith('0') ? `$${value.toFixed(2)}` : `$${three}`;
}

function formatCompactRate(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value >= 10) return `$${Math.round(value * 10) / 10}`;
  if (value >= 1) return `$${Number(value.toFixed(2))}`;
  return `$${Number(value.toFixed(3))}`;
}

function formatShortDate(iso: string | undefined, lang: Language): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-US', {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
  });
}

function formatTierLabel(tier: ApiTokenTier, lang: Language): string {
  if (tier === 'flagship') return lang === 'de' ? 'Flaggschiff' : 'Flagship';
  if (tier === 'balanced') return lang === 'de' ? 'Mittelklasse' : 'Balanced';
  return lang === 'de' ? 'Schnell' : 'Fast';
}

function readSessionTokenCache(): { items: ApiTokenPriceItem[]; checkedAt: string } | null {
  try {
    const raw = sessionStorage.getItem(SESSION_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { items?: ApiTokenPriceItem[]; checkedAt?: string };
    if (!Array.isArray(parsed.items) || parsed.items.length === 0 || !parsed.checkedAt) {
      return null;
    }
    const ageMs = Date.now() - new Date(parsed.checkedAt).getTime();
    if (!Number.isFinite(ageMs) || ageMs > SESSION_CACHE_TTL_MS) {
      return null;
    }
    return { items: parsed.items, checkedAt: parsed.checkedAt };
  } catch {
    return null;
  }
}

function writeSessionTokenCache(items: ApiTokenPriceItem[], checkedAt: string): void {
  try {
    sessionStorage.setItem(SESSION_CACHE_KEY, JSON.stringify({ items, checkedAt }));
  } catch {
    // Ignore storage quota errors
  }
}

export const ApiTokenPricingSection: React.FC<ApiTokenPricingSectionProps> = React.memo(
  ({ lang, serverItems, serverCheckedAt, aaModels, defaultExpanded = false }) => {
    const isDe = lang === 'de';
    const [isExpanded, setIsExpanded] = useState(Boolean(defaultExpanded));
    const [groupFilter, setGroupFilter] = useState<GroupFilter>('all');
    const [sortKey, setSortKey] = useState<SortKey>('default');
    const [sortAsc, setSortAsc] = useState<boolean>(true);
    const [liveOverride, setLiveOverride] = useState<{
      items: ApiTokenPriceItem[];
      checkedAt: string;
    } | null>(() => readSessionTokenCache());
    const [isRefreshing, setIsRefreshing] = useState(false);
    const [refreshError, setRefreshError] = useState<string | null>(null);

    useEffect(() => {
      if (defaultExpanded) {
        setIsExpanded(true);
      }
    }, [defaultExpanded]);

    // Prefer the freshest available dataset, enriched with live Artificial Analysis empirical Cost-per-Task
    const { activeItems, activeCheckedAt } = useMemo(() => {
      const candidates: Array<{ items: ApiTokenPriceItem[]; checkedAt: string; ts: number }> = [
        {
          items: DEFAULT_API_TOKEN_PRICES,
          checkedAt: DEFAULT_API_TOKEN_SNAPSHOT_DATE,
          ts: new Date(DEFAULT_API_TOKEN_SNAPSHOT_DATE).getTime() || 0,
        },
      ];
      if (Array.isArray(serverItems) && serverItems.length > 0) {
        const ts = serverCheckedAt ? new Date(serverCheckedAt).getTime() : Date.now();
        candidates.push({
          items: serverItems,
          checkedAt: serverCheckedAt || DEFAULT_API_TOKEN_SNAPSHOT_DATE,
          ts: Number.isFinite(ts) ? ts : 0,
        });
      }
      if (liveOverride && liveOverride.items.length > 0) {
        const ts = new Date(liveOverride.checkedAt).getTime();
        candidates.push({
          items: liveOverride.items,
          checkedAt: liveOverride.checkedAt,
          ts: Number.isFinite(ts) ? ts : Date.now(),
        });
      }
      candidates.sort((a, b) => b.ts - a.ts);
      const enriched = enrichApiPricesWithEmpiricalTaskCost(
        candidates[0].items,
        aaModels,
        DEFAULT_API_TOKEN_PRICES
      );
      return {
        activeItems: enriched,
        activeCheckedAt: candidates[0].checkedAt,
      };
    }, [serverItems, serverCheckedAt, liveOverride, aaModels]);

    const paretoIds = useMemo(() => computeParetoFrontierIds(activeItems), [activeItems]);

    const labCount = useMemo(() => {
      return new Set(activeItems.map((i) => i.lab)).size;
    }, [activeItems]);

    const core6LabCount = useMemo(() => {
      return new Set(activeItems.filter((i) => i.group === 'core6').map((i) => i.lab)).size;
    }, [activeItems]);

    const extendedLabCount = useMemo(() => {
      return new Set(activeItems.filter((i) => i.group === 'extended').map((i) => i.lab)).size;
    }, [activeItems]);

    const visibleItems = useMemo(() => {
      const filtered =
        groupFilter === 'all'
          ? activeItems
          : groupFilter === 'pareto'
          ? activeItems.filter((item) => paretoIds.has(item.id))
          : activeItems.filter((item) => item.group === groupFilter);

      if (sortKey === 'default') {
        if (groupFilter === 'pareto') {
          return [...filtered].sort(
            (a, b) => (b.aaIntelligenceIndex ?? -1) - (a.aaIntelligenceIndex ?? -1)
          );
        }
        return filtered;
      }

      return [...filtered].sort((a, b) => {
        const valA = a[sortKey];
        const valB = b[sortKey];
        const hasA = typeof valA === 'number' && Number.isFinite(valA);
        const hasB = typeof valB === 'number' && Number.isFinite(valB);
        if (!hasA && !hasB) return 0;
        if (!hasA) return 1;
        if (!hasB) return -1;
        const diff = (valA as number) - (valB as number);
        return sortAsc ? diff : -diff;
      });
    }, [activeItems, groupFilter, paretoIds, sortKey, sortAsc]);

    const handleSortClick = (key: Exclude<SortKey, 'default'>) => {
      if (sortKey === key) {
        if (sortAsc) {
          setSortAsc(false);
        } else {
          setSortKey('default');
          setSortAsc(true);
        }
      } else {
        setSortKey(key);
        // Default IQ descending, costs ascending
        setSortAsc(key !== 'aaIntelligenceIndex');
      }
    };

    const handleRefreshLive = async (e: React.MouseEvent) => {
      e.stopPropagation();
      setIsExpanded(true);
      setIsRefreshing(true);
      setRefreshError(null);
      try {
        const fresh = await fetchLiveApiTokenPricesFromOpenRouter(9000);
        setLiveOverride(fresh);
        writeSessionTokenCache(fresh.items, fresh.checkedAt);
      } catch (err) {
        const msg = err instanceof Error ? err.message : '';
        setRefreshError(
          isDe
            ? `Aktualisierung fehlgeschlagen (${msg || 'Netzwerkfehler'}). Es werden die zuletzt gespeicherten Preise angezeigt.`
            : `Live refresh failed (${msg || 'network error'}). Showing cached snapshot prices.`
        );
      } finally {
        setIsRefreshing(false);
      }
    };

    return (
      <div className="space-y-2">
        {/* Header Bar */}
        <div className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 flex flex-wrap items-center justify-between gap-2 text-xs">
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="flex-1 min-w-0 flex items-center justify-between gap-2 text-left cursor-pointer group"
          >
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
              )}
              <KeyRound className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
              <span className="truncate">
                {isDe
                  ? `API-Kosten pro Aufgabe (Top ${labCount} Labore · Täglich / 24 Std. + Live-Abruf)`
                  : `API Cost per Task (Top ${labCount} Labs · Daily / 24h + Live Refresh)`}
              </span>
            </span>
            <span className="font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 shrink-0 hidden sm:inline">
              {labCount} {isDe ? 'Labore' : 'Labs'} · {activeItems.length}{' '}
              {isDe ? 'Modelle' : 'Models'} · {isDe ? 'Stand' : 'Updated'}{' '}
              {formatShortDate(activeCheckedAt, lang)}
            </span>
          </button>

          <button
            type="button"
            onClick={(e) => void handleRefreshLive(e)}
            disabled={isRefreshing}
            title={
              isDe
                ? 'Aktuelle API-Tarife direkt von OpenRouter abrufen'
                : 'Fetch current API rates live from OpenRouter'
            }
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-55 shrink-0"
          >
            <RefreshCw className={`w-3 h-3 ${isRefreshing ? 'animate-spin' : ''}`} />
            <span>
              {isRefreshing
                ? isDe
                  ? 'Lade…'
                  : 'Loading…'
                : isDe
                ? 'Jetzt aktualisieren'
                : 'Refresh live'}
            </span>
          </button>
        </div>

        {isExpanded && (
          <div className="space-y-2">
            {refreshError && (
              <div className="flex items-start gap-2 px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/35 text-amber-800 dark:text-amber-200 text-[11px]">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                <span>{refreshError}</span>
              </div>
            )}

            {/* Filter & Meta Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <div className="inline-flex items-center rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100/70 dark:bg-slate-900 p-0.5">
                {(
                  [
                    {
                      id: 'all' as const,
                      labelDe: `Alle (${labCount})`,
                      labelEn: `All (${labCount})`,
                    },
                    {
                      id: 'pareto' as const,
                      labelDe: `Pareto-Front (${paretoIds.size})`,
                      labelEn: `Pareto Frontier (${paretoIds.size})`,
                    },
                    {
                      id: 'core6' as const,
                      labelDe: `${core6LabCount} Abo-Labore`,
                      labelEn: `${core6LabCount} Plan Labs`,
                    },
                    {
                      id: 'extended' as const,
                      labelDe: `Weitere Top-${extendedLabCount}`,
                      labelEn: `Other Top ${extendedLabCount}`,
                    },
                  ] as const
                ).map((tab) => {
                  const active = groupFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      onClick={() => setGroupFilter(tab.id)}
                      className={`px-2 py-0.5 rounded-md font-medium transition-colors cursor-pointer ${
                        active
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-2xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      {isDe ? tab.labelDe : tab.labelEn}
                    </button>
                  );
                })}
              </div>

              <span className="text-slate-500 dark:text-slate-400 font-mono text-[10px]">
                {isDe
                  ? 'Empirisch: AA Intelligence Index v5 (inkl. echter Denk-Token) · ★ = Pareto-optimal'
                  : 'Empirical: AA Intelligence Index v5 (incl. real thinking tokens) · ★ = Pareto-optimal'}
              </span>
            </div>

            {/* Clean Tabular Cost-per-Task Grid */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="overflow-x-auto max-h-[380px] overflow-y-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="sticky top-0 z-10 bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                    <tr className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      <th className="py-1.5 px-2.5 whitespace-nowrap">
                        {isDe ? 'Labor' : 'Lab'}
                      </th>
                      <th className="py-1.5 px-2.5 whitespace-nowrap">
                        {isDe ? 'Modell · Klasse' : 'Model · Tier'}
                      </th>
                      <th className="py-1.5 px-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSortClick('costPerTaskUsd')}
                          className={`inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white ${
                            sortKey === 'costPerTaskUsd'
                              ? 'text-blue-600 dark:text-blue-400'
                              : 'text-slate-900 dark:text-slate-100'
                          }`}
                          title={
                            isDe
                              ? 'Empirische USD-Kosten pro anspruchsvoller Benchmark-Aufgabe (Artificial Analysis Intelligence Index v5) inkl. verdeckter Denk-Token'
                              : 'Empirical USD cost per complex benchmark task (Artificial Analysis Intelligence Index v5), including hidden thinking tokens'
                          }
                        >
                          <span>{isDe ? 'Kosten / Aufgabe' : 'Cost / Task'}</span>
                          <ArrowUpDown className="w-3 h-3 opacity-70" />
                        </button>
                      </th>
                      <th className="py-1.5 px-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSortClick('aaIntelligenceIndex')}
                          className={`inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white ${
                            sortKey === 'aaIntelligenceIndex'
                              ? 'text-blue-600 dark:text-blue-400'
                              : ''
                          }`}
                          title={
                            isDe
                              ? 'Artificial Analysis Intelligence Index v5 (0–100) für dieselbe gemessene Denk-Stufe; ★ markiert Pareto-optimale Modelle (kein anderes Modell ist gleichzeitig klüger und günstiger)'
                              : 'Artificial Analysis Intelligence Index v5 (0–100) for the exact same measured effort tier; ★ marks Pareto-optimal models (no other model is both smarter and cheaper)'
                          }
                        >
                          <span>AA-IQ</span>
                          <ArrowUpDown className="w-3 h-3 opacity-70" />
                        </button>
                      </th>
                      <th className="py-1.5 px-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSortClick('blendedPer1M')}
                          className={`inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white ${
                            sortKey === 'blendedPer1M'
                              ? 'text-blue-600 dark:text-blue-400'
                              : ''
                          }`}
                          title={
                            isDe
                              ? 'Zum Vergleich: Roh-Tokenpreis (Eingabe / Ausgabe pro 1 Mio. Token) — täuscht bei Denkmodellen oft!'
                              : 'For reference: raw token rate (Input / Output per 1M tokens) — often misleading for reasoning models!'
                          }
                        >
                          <span>{isDe ? 'Token (In/Out 1M)' : 'Tokens (In/Out 1M)'}</span>
                          <ArrowUpDown className="w-3 h-3 opacity-70" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/75 dark:divide-slate-800/75">
                    {visibleItems.map((item, idx) => {
                      const prevItem = idx > 0 ? visibleItems[idx - 1] : null;
                      const isFirstInLabGroup =
                        sortKey !== 'default' ||
                        groupFilter === 'pareto' ||
                        !prevItem ||
                        prevItem.lab !== item.lab;
                      const safeConsoleUrl = toSafeHttpUrl(item.consoleUrl);
                      const isGroupBoundary =
                        sortKey === 'default' &&
                        groupFilter === 'all' &&
                        prevItem !== null &&
                        prevItem.group === 'core6' &&
                        item.group === 'extended';
                      const isPareto = paretoIds.has(item.id);
                      const hasTaskCost =
                        typeof item.costPerTaskUsd === 'number' &&
                        Number.isFinite(item.costPerTaskUsd) &&
                        item.costPerTaskUsd > 0;
                      const rangeTitle = item.costPerTaskRangeUsd
                        ? isDe
                          ? `Spanne über Denk-Stufen: ${formatCleanUsd(item.costPerTaskRangeUsd[0])} – ${formatCleanUsd(item.costPerTaskRangeUsd[1])} pro Aufgabe`
                          : `Range across reasoning efforts: ${formatCleanUsd(item.costPerTaskRangeUsd[0])} – ${formatCleanUsd(item.costPerTaskRangeUsd[1])} per task`
                        : undefined;

                      return (
                        <tr
                          key={item.id}
                          className={`hover:bg-slate-50/85 dark:hover:bg-slate-800/45 transition-colors ${
                            isGroupBoundary
                              ? 'border-t-2 border-slate-300 dark:border-slate-700'
                              : ''
                          }`}
                        >
                          <td className="py-1.5 px-2.5 align-middle whitespace-nowrap">
                            {isFirstInLabGroup ? (
                              safeConsoleUrl ? (
                                <a
                                  href={safeConsoleUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
                                  title={safeConsoleUrl}
                                >
                                  <span>{item.labDisplay}</span>
                                  <ExternalLink className="w-2.5 h-2.5 opacity-55 shrink-0" />
                                </a>
                              ) : (
                                <span className="font-semibold text-slate-900 dark:text-slate-100">
                                  {item.labDisplay}
                                </span>
                              )
                            ) : (
                              <span className="text-slate-300 dark:text-slate-700 select-none">
                                —
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 align-middle whitespace-nowrap">
                            <span className="font-medium text-slate-800 dark:text-slate-200">
                              {item.modelName}
                            </span>
                            <span className="ml-1.5 text-[11px] text-slate-500 dark:text-slate-400">
                              · {formatTierLabel(item.tier, lang)}
                              {item.costPerTaskEffort ? ` (${item.costPerTaskEffort})` : ''}
                            </span>
                            {isPareto && (
                              <span
                                className="ml-1.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-400"
                                title={
                                  isDe
                                    ? 'Pareto-Front: Kein anderes Modell in dieser Liste ist gleichzeitig klüger (AA-IQ) und günstiger pro Aufgabe.'
                                    : 'Pareto Frontier: No other model in this table is simultaneously smarter (AA-IQ) and cheaper per task.'
                                }
                              >
                                ★ Pareto
                              </span>
                            )}
                          </td>
                          <td
                            className="py-1.5 px-2.5 align-middle text-right font-mono tabular-nums whitespace-nowrap"
                            title={rangeTitle}
                          >
                            {hasTaskCost ? (
                              <div className="inline-flex flex-col items-end leading-tight">
                                <span className="font-bold text-slate-900 dark:text-white">
                                  {formatCleanUsd(item.costPerTaskUsd!)}
                                </span>
                                {item.costPerTaskRangeUsd && (
                                  <span className="text-[10px] text-slate-400 dark:text-slate-500">
                                    {formatCleanUsd(item.costPerTaskRangeUsd[0])}–
                                    {formatCleanUsd(item.costPerTaskRangeUsd[1])}
                                  </span>
                                )}
                              </div>
                            ) : (
                              <span
                                className="text-slate-400 dark:text-slate-500"
                                title={
                                  isDe
                                    ? 'Noch nicht im AA Intelligence Index v5 gemessen'
                                    : 'Not yet measured in AA Intelligence Index v5'
                                }
                              >
                                —
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2.5 align-middle text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {typeof item.aaIntelligenceIndex === 'number'
                              ? item.aaIntelligenceIndex.toFixed(1)
                              : '—'}
                          </td>
                          <td
                            className="py-1.5 px-2.5 align-middle text-right font-mono tabular-nums text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap"
                            title={
                              isDe
                                ? `Eingabe ${formatCleanUsd(item.inputPer1M)} / Ausgabe ${formatCleanUsd(item.outputPer1M)} pro 1 Mio. Token (Ø 3:1: ${formatCleanUsd(item.blendedPer1M)})`
                                : `Input ${formatCleanUsd(item.inputPer1M)} / Output ${formatCleanUsd(item.outputPer1M)} per 1M tokens (Avg 3:1: ${formatCleanUsd(item.blendedPer1M)})`
                            }
                          >
                            {formatCompactRate(item.inputPer1M)} /{' '}
                            {formatCompactRate(item.outputPer1M)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>

            {/* Quiet Explanatory Footnote */}
            <p className="text-[11px] leading-relaxed text-slate-500 dark:text-slate-400 px-0.5">
              {isDe ? (
                <>
                  <strong>Warum Kosten/Aufgabe + Pareto-Front statt nur Tokenpreis?</strong>{' '}
                  Tokenpreise täuschen massiv: z.&nbsp;B. kosten Claude Fable 5.2 und GPT-6.2 Astra
                  pro Million Token exakt gleich viel ($8/$40), doch pro anspruchsvoller Aufgabe
                  verbraucht Fable im Max-Modus über 6× mehr Geld wegen längerer interner
                  Denkketten. Die Hauptspalte zeigt daher reale, empirisch gemessene Kosten pro
                  Aufgabe aus dem{' '}
                  <a
                    href="https://artificialanalysis.ai/leaderboards/models"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-blue-600 dark:hover:text-blue-400"
                  >
                    Artificial Analysis Intelligence Index v5
                  </a>{' '}
                  (bei Modellen mit mehreren Denk-Stufen steht die Spanne Low–Max klein darunter).{' '}
                  <strong>★ Pareto</strong> markiert Modelle, die von keinem anderen Modell
                  gleichzeitig bei IQ und Aufgabenkosten geschlagen werden. Token-Tarife via{' '}
                  <a
                    href="https://openrouter.ai/models"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-blue-600 dark:hover:text-blue-400"
                  >
                    OpenRouter
                  </a>
                  .
                </>
              ) : (
                <>
                  <strong>Why Cost/Task + Pareto Frontier instead of token rates alone?</strong>{' '}
                  Token rates mislead heavily: e.g., Claude Fable 5.2 and GPT-6.2 Astra share the
                  exact same $8/$40 per-1M-token rate, yet Fable Max costs over 6× more per complex
                  task due to longer hidden thinking chains. The primary column therefore reports
                  real empirical Cost per Task from the{' '}
                  <a
                    href="https://artificialanalysis.ai/leaderboards/models"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-blue-600 dark:hover:text-blue-400"
                  >
                    Artificial Analysis Intelligence Index v5
                  </a>{' '}
                  (effort range Low–Max shown below when available). <strong>★ Pareto</strong> marks
                  models not simultaneously beaten in both IQ and task cost by any other model. Raw
                  token rates via{' '}
                  <a
                    href="https://openrouter.ai/models"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-blue-600 dark:hover:text-blue-400"
                  >
                    OpenRouter
                  </a>
                  .
                </>
              )}
            </p>
          </div>
        )}
      </div>
    );
  }
);

ApiTokenPricingSection.displayName = 'ApiTokenPricingSection';
