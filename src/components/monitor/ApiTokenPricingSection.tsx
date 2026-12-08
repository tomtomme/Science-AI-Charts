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
import { ApiTokenPriceItem, ApiTokenTier } from '../../types/pricingMonitor';
import {
  DEFAULT_API_TOKEN_PRICES,
  DEFAULT_API_TOKEN_SNAPSHOT_DATE,
} from '../../data/pricingPlansFallback';
import { fetchLiveApiTokenPricesFromOpenRouter } from '../../utils/openRouterTokenPricing';
import { Language } from '../../utils/i18n';
import { toSafeHttpUrl } from '../../utils/urlSafety';

interface ApiTokenPricingSectionProps {
  lang: Language;
  serverItems?: ApiTokenPriceItem[];
  serverCheckedAt?: string;
  defaultExpanded?: boolean;
}

type GroupFilter = 'all' | 'core6' | 'extended';
type SortKey = 'default' | 'inputPer1M' | 'outputPer1M' | 'blendedPer1M';

const SESSION_CACHE_KEY = 'science_iq_live_api_token_prices_v1';
const SESSION_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour

function formatCleanUsd(value: number): string {
  if (!Number.isFinite(value) || value < 0) return '—';
  if (value >= 1) return `$${value.toFixed(2)}`;
  const three = value.toFixed(3);
  return three.endsWith('0') ? `$${value.toFixed(2)}` : `$${three}`;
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
  ({ lang, serverItems, serverCheckedAt, defaultExpanded = false }) => {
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

    // Prefer the freshest available dataset (manual live refresh > server Checker report > bundled snapshot)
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
      return {
        activeItems: candidates[0].items,
        activeCheckedAt: candidates[0].checkedAt,
      };
    }, [serverItems, serverCheckedAt, liveOverride]);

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
          : activeItems.filter((item) => item.group === groupFilter);

      if (sortKey === 'default') return filtered;

      return [...filtered].sort((a, b) => {
        const diff = a[sortKey] - b[sortKey];
        return sortAsc ? diff : -diff;
      });
    }, [activeItems, groupFilter, sortKey, sortAsc]);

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
        setSortAsc(true);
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
                  ? `API-Preise pro 1 Mio. Token (Top ${labCount} Labore)`
                  : `API Pricing per 1M Tokens (Top ${labCount} Labs)`}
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
                ? 'Aktuelle USD-Tokenpreise direkt von OpenRouter abrufen'
                : 'Fetch current USD token prices live from OpenRouter'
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
                  ? 'USD pro 1 Mio. Token · Ø 3:1 = 75 % Eingabe + 25 % Ausgabe'
                  : 'USD per 1M tokens · Avg 3:1 = 75% input + 25% output'}
              </span>
            </div>

            {/* Clean Tabular Pricing Grid */}
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
              <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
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
                          onClick={() => handleSortClick('inputPer1M')}
                          className={`inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white ${
                            sortKey === 'inputPer1M'
                              ? 'text-blue-600 dark:text-blue-400'
                              : ''
                          }`}
                        >
                          <span>{isDe ? 'Eingabe / 1 Mio.' : 'Input / 1M'}</span>
                          <ArrowUpDown className="w-3 h-3 opacity-70" />
                        </button>
                      </th>
                      <th className="py-1.5 px-2.5 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleSortClick('outputPer1M')}
                          className={`inline-flex items-center gap-1 cursor-pointer hover:text-slate-900 dark:hover:text-white ${
                            sortKey === 'outputPer1M'
                              ? 'text-blue-600 dark:text-blue-400'
                              : ''
                          }`}
                        >
                          <span>{isDe ? 'Ausgabe / 1 Mio.' : 'Output / 1M'}</span>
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
                              ? 'Typischer Mischpreis bei 3:1 Eingabe-zu-Ausgabe-Verhältnis'
                              : 'Typical blended price at a 3:1 input-to-output ratio'
                          }
                        >
                          <span>{isDe ? 'Ø 3:1' : 'Avg 3:1'}</span>
                          <ArrowUpDown className="w-3 h-3 opacity-70" />
                        </button>
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200/75 dark:divide-slate-800/75">
                    {visibleItems.map((item, idx) => {
                      const prevItem = idx > 0 ? visibleItems[idx - 1] : null;
                      const isFirstInLabGroup =
                        sortKey !== 'default' || !prevItem || prevItem.lab !== item.lab;
                      const safeConsoleUrl = toSafeHttpUrl(item.consoleUrl);
                      const isGroupBoundary =
                        sortKey === 'default' &&
                        prevItem !== null &&
                        prevItem.group === 'core6' &&
                        item.group === 'extended';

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
                            </span>
                          </td>
                          <td className="py-1.5 px-2.5 align-middle text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {formatCleanUsd(item.inputPer1M)}
                          </td>
                          <td className="py-1.5 px-2.5 align-middle text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                            {formatCleanUsd(item.outputPer1M)}
                          </td>
                          <td className="py-1.5 px-2.5 align-middle text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {formatCleanUsd(item.blendedPer1M)}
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
                  1 Mio. Token entsprechen ca. 750.000 Wörtern (~1.500 Buchseiten). Interne
                  Denkschritte zählen bei Denkmodellen als Ausgabetoken. Alle Preise in USD netto
                  via{' '}
                  <a
                    href="https://openrouter.ai/models"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-blue-600 dark:hover:text-blue-400"
                  >
                    OpenRouter-Katalog
                  </a>{' '}
                  (Klick auf ein Labor öffnet die offizielle API-Preisseite; Aktualisierung erfolgt
                  automatisch mit dem Prüfer oder jederzeit per „Jetzt aktualisieren“).
                </>
              ) : (
                <>
                  1M tokens equal roughly 750,000 words (~1,500 book pages). Internal thinking /
                  reasoning tokens are billed as output tokens. All prices in net USD via the{' '}
                  <a
                    href="https://openrouter.ai/models"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline hover:text-blue-600 dark:hover:text-blue-400"
                  >
                    OpenRouter catalog
                  </a>{' '}
                  (click any lab to open its official API pricing docs; updated automatically by the
                  Checker or anytime via “Refresh live”).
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
