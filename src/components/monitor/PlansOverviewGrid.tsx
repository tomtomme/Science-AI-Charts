import React, { useEffect, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  CreditCard,
  ExternalLink,
} from 'lucide-react';
import { MonitoredLab, LabPlanInfo, GroundingSource } from '../../types/pricingMonitor';
import { normalizeMonitoredLab } from '../../data/pricingPlansFallback';
import { Language } from '../../utils/i18n';
import { roundCurrencyString } from '../../utils/priceFormat';
import { Tooltip } from '../Tooltip';

const LAB_ORDER: MonitoredLab[] = [
  'OpenAI',
  'Anthropic',
  'Google',
  'Meta',
  'SpaceXSI',
  'Moonshot',
  'Mistral',
  'Perplexity',
  'Poe',
];

function getLabDisplayLabel(lab: MonitoredLab, lang: Language): string {
  switch (lab) {
    case 'OpenAI':
      return 'OpenAI - ChatGPT';
    case 'Anthropic':
      return 'Anthropic - Claude';
    case 'Google':
      return 'Google - Gemini';
    case 'Meta':
      return 'Meta - Muse';
    case 'SpaceXSI':
      return 'SpaceXSI - Grok';
    case 'Moonshot':
      return 'Moonshot - Kimi';
    case 'Mistral':
      return 'Mistral - Vibe (Le Chat)';
    case 'Perplexity':
      return lang === 'de' ? 'Perplexity (Multi-Modell)' : 'Perplexity (Multi-Model)';
    case 'Poe':
      return lang === 'de' ? 'Poe - Quora (Multi-Modell)' : 'Poe - Quora (Multi-Model)';
  }
}

function getApiAccessBadgeText(plan: LabPlanInfo, lang: Language): string {
  if (plan.apiAccessKind === 'key') {
    return '(+API key)';
  }
  if (plan.apiAccessKind === 'coding-key') {
    return '(+Coding-API)';
  }
  return lang === 'de' ? '(+API-Credits)' : '(+API credits)';
}

export const LAB_ACCENT: Record<MonitoredLab, string> = {
  OpenAI: 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/20',
  Anthropic: 'border-amber-200 dark:border-amber-900/70 bg-amber-50/60 dark:bg-amber-950/20',
  Google: 'border-blue-200 dark:border-blue-900/70 bg-blue-50/60 dark:bg-blue-950/20',
  Meta: 'border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/60 dark:bg-indigo-950/20',
  SpaceXSI: 'border-slate-300 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-800/40',
  Moonshot: 'border-cyan-200 dark:border-cyan-900/70 bg-cyan-50/60 dark:bg-cyan-950/20',
  Mistral: 'border-orange-200 dark:border-orange-900/70 bg-orange-50/60 dark:bg-orange-950/20',
  Perplexity: 'border-teal-200 dark:border-teal-900/70 bg-teal-50/60 dark:bg-teal-950/20',
  Poe: 'border-violet-200 dark:border-violet-900/70 bg-violet-50/60 dark:bg-violet-950/20',
};

export const LAB_BADGE: Record<MonitoredLab, string> = {
  OpenAI: 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300',
  Anthropic: 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300',
  Google: 'bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300',
  Meta: 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-300',
  SpaceXSI: 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-slate-100',
  Moonshot: 'bg-cyan-100 dark:bg-cyan-900/60 text-cyan-800 dark:text-cyan-300',
  Mistral: 'bg-orange-100 dark:bg-orange-900/60 text-orange-800 dark:text-orange-300',
  Perplexity: 'bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-300',
  Poe: 'bg-violet-100 dark:bg-violet-900/60 text-violet-800 dark:text-violet-300',
};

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

function getShortPlanLabel(planName: string): string {
  return planName
    .replace(/^(ChatGPT|Claude|Google AI|Grok|Kimi|Mistral|Perplexity|Poe)\s+/i, '')
    .trim();
}

interface PlansOverviewGridProps {
  lang: Language;
  displayedLabs: LabPlanInfo[];
  displayedSources: GroundingSource[];
  defaultExpanded?: boolean;
}

export const PlansOverviewGrid: React.FC<PlansOverviewGridProps> = ({
  lang,
  displayedLabs,
  displayedSources,
  defaultExpanded = false,
}) => {
  const [isExpanded, setIsExpanded] = useState(Boolean(defaultExpanded));

  useEffect(() => {
    if (defaultExpanded) {
      setIsExpanded(true);
    }
  }, [defaultExpanded]);

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/70 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
          {isExpanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
          )}
          <CreditCard className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
          <span>
            {lang === 'de'
              ? 'Chat-Tarif-Übersicht (DE · Täglich / 24 Std.)'
              : 'Chat Plan Overview (US · Daily / 24h)'}
          </span>
        </span>
        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
          {LAB_ORDER.length} {lang === 'de' ? 'Labore' : 'Labs'} · {displayedLabs.length}{' '}
          {lang === 'de' ? 'Tarife' : 'Plans'}
        </span>
      </button>

      {isExpanded && (
        <div className="space-y-2">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
            {LAB_ORDER.map((lab) => {
              const labPlans = displayedLabs.filter((p) => normalizeMonitoredLab(p.lab) === lab);
              const labUrl =
                labPlans.find((p) => p.sourceUrl)?.sourceUrl ||
                displayedSources.find(
                  (s) =>
                    s.title.startsWith(`${lab}:`) ||
                    (lab === 'SpaceXSI' && s.title.startsWith('xAI:'))
                )?.uri;
              return (
                <div key={lab} className={`p-2 rounded-lg border ${LAB_ACCENT[lab]} space-y-1.5`}>
                  <div className="flex items-center justify-between gap-2">
                    <span className={`px-1.5 py-0.5 rounded text-[11px] font-bold ${LAB_BADGE[lab]}`}>
                      {getLabDisplayLabel(lab, lang)}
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
                        const shortName = getShortPlanLabel(plan.planName);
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
};
