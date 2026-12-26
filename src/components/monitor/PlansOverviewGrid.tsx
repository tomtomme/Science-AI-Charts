import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CreditCard,
  ExternalLink,
} from 'lucide-react';
import { LabPlanInfo, GroundingSource } from '../../types/pricingMonitor';
import {
  LAB_ACCENT,
  LAB_BADGE,
  MONITORED_LAB_META,
  MONITORED_LAB_ORDER,
  formatShortPlanLabel,
  getMonitoredLabDisplayLabel,
  normalizeMonitoredLab,
} from '../../data/pricingPlansFallback';
import { Language } from '../../utils/i18n';
import { roundCurrencyString } from '../../utils/priceFormat';
import { Tooltip } from '../Tooltip';
import { CheckerRunButton } from './CheckerRowPrimitives';

export { LAB_ACCENT, LAB_BADGE };

function getApiAccessBadgeText(plan: LabPlanInfo, lang: Language): string {
  if (plan.apiAccessKind === 'key') {
    return '(+API key)';
  }
  if (plan.apiAccessKind === 'coding-key') {
    return '(+Coding-API)';
  }
  return lang === 'de' ? '(+API-Credits)' : '(+API credits)';
}

function formatRegionalPlanPrice(plan: LabPlanInfo, lang: Language): { text: string; muted: boolean } {
  const raw = lang === 'de' ? plan.deMonthly : plan.usMonthly;
  if (!raw || !raw.trim()) {
    return { text: '—', muted: true };
  }
  if (/\bus\s*only\b/i.test(raw)) {
    return { text: lang === 'de' ? 'Nur US' : 'US only', muted: true };
  }
  const rounded = roundCurrencyString(raw);
  return { text: rounded || '—', muted: !rounded };
}

interface PlansOverviewGridProps {
  lang: Language;
  displayedLabs: LabPlanInfo[];
  displayedSources: GroundingSource[];
  defaultExpanded?: boolean;
  showRunButton?: boolean;
  isChecking?: boolean;
  canRunCheck?: boolean;
  onRunCheck?: () => void;
}

export const PlansOverviewGrid: React.FC<PlansOverviewGridProps> = React.memo(({
  lang,
  displayedLabs,
  displayedSources,
  defaultExpanded = false,
  showRunButton = false,
  isChecking = false,
  canRunCheck = false,
  onRunCheck,
}) => {
  const [isExpanded, setIsExpanded] = useState(Boolean(defaultExpanded));

  useEffect(() => {
    if (defaultExpanded) {
      setIsExpanded(true);
    }
  }, [defaultExpanded]);

  return (
    <div className="space-y-2">
      <div className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 text-xs">
        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          className="flex-1 min-w-0 flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100 text-left cursor-pointer"
        >
          {isExpanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          <CreditCard className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
          <span className="leading-snug truncate">
            {lang === 'de'
              ? 'Chat-Tarif-Übersicht (DE)'
              : 'Chat Plan Overview (US)'}
          </span>
        </button>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] shrink-0">
          <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap">
            {MONITORED_LAB_ORDER.length} {lang === 'de' ? 'Labore' : 'Labs'} · {displayedLabs.length}{' '}
            {lang === 'de' ? 'Tarife' : 'Plans'}
          </span>
          {showRunButton && onRunCheck && (
            <CheckerRunButton
              lang={lang}
              isRunning={isChecking}
              disabled={!canRunCheck}
              title={
                !canRunCheck
                  ? lang === 'de'
                    ? 'Bitte zuerst mit Google anmelden'
                    : 'Sign in with Google first'
                  : undefined
              }
              onClick={onRunCheck}
            />
          )}
        </div>
      </div>

      {isExpanded && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {MONITORED_LAB_ORDER.map((lab) => {
              const labPlans = displayedLabs.filter((p) => normalizeMonitoredLab(p.lab) === lab);
              const meta = MONITORED_LAB_META[lab];
              const labUrl =
                labPlans.find((p) => p.sourceUrl)?.sourceUrl ||
                displayedSources.find(
                  (s) =>
                    s.title.startsWith(`${lab}: `) ||
                    (lab === 'SpaceXSI' && s.title.startsWith('xAI:'))
                )?.uri ||
                (lang === 'de' ? meta?.bookingUrlDe : meta?.bookingUrlEn);
              return (
                <div key={lab} className={`p-2 rounded-lg border ${LAB_ACCENT[lab]} space-y-1.5`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${LAB_BADGE[lab]}`}>
                      {getMonitoredLabDisplayLabel(lab, lang)}
                    </span>
                    {labUrl && (
                      <a
                        href={labUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400"
                      >
                        <span>{lang === 'de' ? 'Quelle' : 'Source'}</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>

                  {labPlans.length === 0 ? (
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      {lang === 'de' ? 'Keine Daten.' : 'No data.'}
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-200/70 dark:divide-slate-800/70 rounded-md bg-white/85 dark:bg-slate-900/80 border border-slate-200/80 dark:border-slate-800 px-2">
                      {labPlans.map((plan, idx) => {
                        const priceInfo = formatRegionalPlanPrice(plan, lang);
                        const shortName = formatShortPlanLabel(plan.planName);
                        const apiBadgeText = getApiAccessBadgeText(plan, lang);
                        const apiTooltip =
                          lang === 'de'
                            ? plan.apiKeyNoteDe || 'Enthält API-Schlüssel bzw. monatliches API-Guthaben'
                            : plan.apiKeyNoteEn || 'Includes API key or monthly API credits';
                        const nameEl = plan.sourceUrl ? (
                          <a
                            href={plan.sourceUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-semibold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 truncate block"
                          >
                            {shortName}
                          </a>
                        ) : (
                          <span className="font-semibold text-slate-900 dark:text-white truncate block">
                            {shortName}
                          </span>
                        );
                        return (
                          <div key={`${lab}-${plan.planName}-${idx}`} className="py-1.5 text-xs">
                            <div className="flex items-baseline justify-between gap-1.5">
                              <div className="flex items-baseline gap-1 min-w-0">
                                {plan.billingNotes ? (
                                  <Tooltip
                                    title={plan.planName}
                                    badge={priceInfo.text}
                                    content={plan.billingNotes}
                                    position="top"
                                    align="left"
                                    width="w-72"
                                    className="min-w-0 max-w-full"
                                  >
                                    {nameEl}
                                  </Tooltip>
                                ) : (
                                  nameEl
                                )}
                                {plan.includesApiKey && (
                                  <Tooltip
                                    title={plan.planName}
                                    badge={apiBadgeText.replace(/^\(|\)$/g, '')}
                                    content={apiTooltip}
                                    position="top"
                                    align="center"
                                    width="w-72"
                                    className="shrink-0"
                                  >
                                    <span className="font-mono text-[10px] font-medium text-emerald-700 dark:text-emerald-400 cursor-help underline decoration-dotted decoration-emerald-500/50 underline-offset-2">
                                      {apiBadgeText}
                                    </span>
                                  </Tooltip>
                                )}
                              </div>
                              <span
                                className={`font-mono tabular-nums text-[11px] shrink-0 ${
                                  priceInfo.muted
                                    ? 'text-slate-500 dark:text-slate-400'
                                    : 'font-bold text-slate-800 dark:text-slate-100'
                                }`}
                              >
                                {priceInfo.text}
                              </span>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
});
