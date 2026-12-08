import React, { useEffect, useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronRight,
  CreditCard,
  Droplets,
  ExternalLink,
  KeyRound,
  Scale,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { MonitoredLab, LabPlanInfo, GroundingSource } from '../../types/pricingMonitor';
import { normalizeMonitoredLab } from '../../data/pricingPlansFallback';
import { Language } from '../../utils/i18n';
import { roundCurrencyString } from '../../utils/priceFormat';

const LAB_ORDER: MonitoredLab[] = [
  'OpenAI',
  'Anthropic',
  'Google',
  'Meta',
  'SpaceXSI',
  'Moonshot',
];

const LAB_DISPLAY_LABEL: Record<MonitoredLab, string> = {
  OpenAI: 'OpenAI - ChatGPT',
  Anthropic: 'Anthropic - Claude',
  Google: 'Google - Gemini',
  Meta: 'Meta - Muse',
  SpaceXSI: 'SpaceXSI - Grok',
  Moonshot: 'Moonshot - Kimi',
};

export const LAB_ACCENT: Record<MonitoredLab, string> = {
  OpenAI: 'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/20',
  Anthropic: 'border-amber-200 dark:border-amber-900/70 bg-amber-50/60 dark:bg-amber-950/20',
  Google: 'border-blue-200 dark:border-blue-900/70 bg-blue-50/60 dark:bg-blue-950/20',
  Meta: 'border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/60 dark:bg-indigo-950/20',
  SpaceXSI: 'border-slate-300 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-800/40',
  Moonshot: 'border-cyan-200 dark:border-cyan-900/70 bg-cyan-50/60 dark:bg-cyan-950/20',
};

export const LAB_BADGE: Record<MonitoredLab, string> = {
  OpenAI: 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300',
  Anthropic: 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300',
  Google: 'bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300',
  Meta: 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-300',
  SpaceXSI: 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-slate-100',
  Moonshot: 'bg-cyan-100 dark:bg-cyan-900/60 text-cyan-800 dark:text-cyan-300',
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
        title={
          lang === 'de'
            ? 'Top-10-Labore mit Browser-Chat-Abos pro Monat (ohne reine CLI-/API-Tarife)'
            : 'Top-10 labs with monthly consumer browser-chat plans (CLI/API-only excluded)'
        }
      >
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100">
          {isExpanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500" />
          )}
          <CreditCard className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" />
          <span>{lang === 'de' ? 'Tarif-Übersicht (DE)' : 'Plan Overview (US)'}</span>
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
                      {LAB_DISPLAY_LABEL[lab]}
                    </span>
                    {labUrl && (
                      <a
                        href={labUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] font-mono text-slate-600 hover:text-blue-600 dark:text-slate-400 dark:hover:text-blue-400"
                        title={labUrl}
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
                        return (
                          <div key={`${lab}-${plan.planName}-${idx}`} className="py-1.5 text-xs">
                            <div className="flex items-baseline justify-between gap-1.5">
                              {plan.sourceUrl ? (
                                <a
                                  href={plan.sourceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="font-semibold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 truncate"
                                  title={plan.sourceUrl}
                                >
                                  {plan.planName.replace(/^(ChatGPT|Claude|Google AI|Grok|Kimi)\s+/i, '')}
                                </a>
                              ) : (
                                <span className="font-semibold text-slate-900 dark:text-white truncate">
                                  {plan.planName.replace(/^(ChatGPT|Claude|Google AI|Grok|Kimi)\s+/i, '')}
                                </span>
                              )}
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

          {/* Monatsabo vs. API-Key Explainer */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/75 px-3 py-2.5 text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 space-y-1.5">
            <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
              <KeyRound className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
              <span>
                {lang === 'de'
                  ? 'Monatsabo ≠ API-Key — Abrechnung & aktuelle Ausnahmen'
                  : 'Monthly Subscription ≠ API Key — Billing & Current Exceptions'}
              </span>
            </div>
            <p className="text-slate-600 dark:text-slate-400">
              {lang === 'de'
                ? 'Die oben gelisteten Monatstarife gelten für Browser- und App-Chats und enthalten nicht automatisch einen API-Key. API-Zugänge werden in der Regel separat nutzungsbasiert pro Token (je 1 Mio. Input- bzw. Output-Token) abgerechnet — siehe API-Preistabelle direkt darunter.'
                : 'The monthly plans above cover browser and app chats and do not automatically include a developer API key. API access is normally billed separately per token (per 1M input and output tokens) — see the API pricing table right below.'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 pt-0.5 text-[11px]">
              <div>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {lang === 'de' ? 'Mit API-Guthaben im Abo (Ausnahmen):' : 'Plans bundling API credits (exceptions):'}
                </span>
                <ul className="mt-0.5 space-y-0.5 text-slate-600 dark:text-slate-400">
                  <li>
                    <span className="font-medium text-slate-800 dark:text-slate-200">Google:</span>{' '}
                    {lang === 'de'
                      ? 'AI Pro (+10 USD/Mo.) & AI Ultra (+100 USD/Mo.) inkl. Gemini-/Cloud-API-Guthaben (+ AI Studio Free-Tier).'
                      : 'AI Pro (+$10/mo) & AI Ultra (+$100/mo) include Gemini/Cloud API credits (+ free AI Studio tier).'}
                  </li>
                  <li>
                    <span className="font-medium text-slate-800 dark:text-slate-200">Anthropic:</span>{' '}
                    {lang === 'de'
                      ? 'Claude Max (+100 USD/Mo.) & Ultra (+200 USD/Mo.) inkl. Plattform-API-Credits (Claude Pro ohne API).'
                      : 'Claude Max (+$100/mo) & Ultra (+$200/mo) include platform API credits (Claude Pro excludes API).'}
                  </li>
                  <li>
                    <span className="font-medium text-slate-800 dark:text-slate-200">OpenAI:</span>{' '}
                    {lang === 'de'
                      ? 'ChatGPT Pro (100–500 USD) inkl. passendem API-Guthaben (Go & Plus ohne API).'
                      : 'ChatGPT Pro ($100–$500) includes matching monthly API credits (Go & Plus exclude API).'}
                  </li>
                </ul>
              </div>
              <div>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {lang === 'de' ? 'Strikt getrennt (nur Pay-per-Token):' : 'Strictly separate (pay-per-token only):'}
                </span>
                <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? 'Bei Meta (Muse), SpaceXSI (Grok), Moonshot (Kimi) sowie den meisten Einstiegstarifen und Open-Weight-Anbietern (Qwen, DeepSeek, GLM, MiniMax, Mistral, Xiaomi) sind Browser-Abo und API-Key getrennt — API-Keys laufen immer über separate Entwickler-Konten oder Aggregatoren wie OpenRouter.'
                    : 'Meta (Muse), SpaceXSI (Grok), Moonshot (Kimi), most entry-level plans, and open-weight labs (Qwen, DeepSeek, GLM, MiniMax, Mistral, Xiaomi) keep browser subscriptions and API keys completely separate — API keys are always billed pay-per-token via developer consoles or aggregators like OpenRouter.'}
                </p>
              </div>
            </div>
          </div>

          {/* Versteckte Kosten (Energie, Umwelt, Daten & "Trust me, bro"-Datenschutz, Kognition, Lock-in) */}
          <div className="rounded-lg border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/45 dark:bg-amber-950/15 px-3 py-2.5 text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  {lang === 'de'
                    ? 'Versteckte Kosten: Energie, Umwelt, Daten & „Trust me, bro“-Datenschutz'
                    : 'Hidden Costs: Energy, Environment, Data & “Trust me, bro” Privacy'}
                </span>
              </div>
            </div>

            <p className="text-slate-600 dark:text-slate-400">
              {lang === 'de'
                ? 'Der Monatspreis oder Token-Tarif zeigt nur die direkte Rechnung. Auch „kostenlose“ oder subventionierte KI-Tarife verursachen reale externe und mittelbare Kosten:'
                : 'The monthly fee or per-token rate only reflects the visible bill. Even “free” or subsidized AI plans carry real external and indirect costs:'}
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {/* 1. Energie & Umwelt */}
              <div className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-2 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>{lang === 'de' ? 'Energie- & Umweltkosten' : 'Energy & Environmental Costs'}</span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? 'Training von Frontier-Modellen und besonders lange Reasoning-Ketten (Test-Time Compute) verbrauchen erhebliche Strommengen in Rechenzentren. Hinzu kommen hoher Frischwasserbedarf für Verdunstungskühlung, CO₂-Emissionen je nach lokalem Strommix sowie kurze GPU-Lebenszyklen und Elektroschrott.'
                    : 'Training frontier models and running long reasoning chains (test-time compute) draw substantial data-center electricity. Additional footprints include freshwater consumed for evaporative cooling, grid-dependent CO₂ emissions, and rapid GPU hardware turnover / e-waste.'}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[10px] font-mono">
                  <a
                    href="https://www.iea.org/reports/energy-and-ai"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <Zap className="w-2.5 h-2.5" />
                    <span>{lang === 'de' ? 'IEA: Energy & AI' : 'IEA: Energy & AI'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://arxiv.org/abs/2304.03271"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <Droplets className="w-2.5 h-2.5" />
                    <span>{lang === 'de' ? 'Li et al.: Wasser- & Energiebedarf' : 'Li et al.: Making AI Less Thirsty'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              </div>

              {/* 2. Datenkosten & "Trust me, bro"-Datenschutz */}
              <div className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-2 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>
                    {lang === 'de'
                      ? 'Datenkosten & „Trust me, bro“-Policies'
                      : 'Data Costs & “Trust me, bro” Policies'}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? 'Viele Gratis- und Verbrauchertarife werten Prompts fürs Training aus. Selbst wo Anbieter „Zero Data Retention / No Retention“ versprechen, bleiben solche Zusagen auf fremden Servern von außen technisch kaum überprüfbar („Trust me, bro“): Software-Bugs, geänderte AGB oder Gerichtsbeschlüsse haben Datenschutz-Versprechen mehrfach unterlaufen — sensible Forschungs- oder Personendaten gehören nicht ungeprüft in Cloud-Chats.'
                    : 'Many free and consumer tiers train on user inputs. Even where vendors advertise “Zero Data Retention / No Retention”, promises on third-party servers are largely unverifiable from the outside (“trust me, bro”): bugs, policy shifts, or court orders have repeatedly undermined privacy assurances — sensitive research or personal data should not be pasted blindly into cloud chats.'}
                </p>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[10px] font-mono">
                  <a
                    href="https://openai.com/index/march-20-chatgpt-outage/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>{lang === 'de' ? 'OpenAI Chat-Leak (2023)' : 'OpenAI Chat Leak (2023)'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://openai.com/index/response-to-nyt-data-demands/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>{lang === 'de' ? 'OpenAI/NYT Log-Pflicht (2025)' : 'OpenAI/NYT Log Hold (2025)'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://www.edpb.europa.eu/news/news/2023/12-billion-euro-fine-facebook-result-edpb-binding-decision_en"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>{lang === 'de' ? 'Meta 1,2-Mrd.-€-DSGVO-Strafe' : 'Meta €1.2B GDPR Fine'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://noyb.eu/en/noyb-urges-11-dpas-immediately-stop-metas-abuse-personal-data-ai"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>{lang === 'de' ? 'Meta KI-Training (noyb)' : 'Meta AI Training (noyb)'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://en.wikipedia.org/wiki/Facebook%E2%80%93Cambridge_Analytica_data_scandal"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>Cambridge Analytica</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              </div>

              {/* 3. Kognitive & Verifikationskosten */}
              <div className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-2 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Brain className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                  <span>
                    {lang === 'de'
                      ? 'Kognitive & Prüf-Kosten (Zeit & Lernen)'
                      : 'Cognitive & Verification Costs'}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? 'Wer Denken, Schreiben und Analysieren unkritisch auslagert (Cognitive Offloading), verliert Übung und kritisches Urteilsvermögen. Gleichzeitig frisst das Nachprüfen plausibel klingender Halluzinationen und erfundener Quellen reale Arbeitszeit.'
                    : 'Uncritical delegation of writing and reasoning (cognitive offloading) erodes domain mastery and critical thinking. At the same time, fact-checking plausible hallucinations and fabricated citations consumes real researcher time.'}
                </p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-0.5 text-[10px] font-mono">
                  <a
                    href="https://arxiv.org/abs/2506.08872"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>{lang === 'de' ? 'MIT Media Lab: Cognitive Debt (2025)' : 'MIT Media Lab: Cognitive Debt (2025)'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://www.mdpi.com/2075-4698/15/1/6"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>{lang === 'de' ? 'Gerlich: Cognitive Offloading (2025)' : 'Gerlich: Cognitive Offloading (2025)'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              </div>

              {/* 4. Lock-in-, Urheberrechts- & Sozialkosten */}
              <div className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-2 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Scale className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400 shrink-0" />
                  <span>
                    {lang === 'de'
                      ? 'Lock-in-, Urheberrechts- & Sozialkosten'
                      : 'Lock-in, Copyright & Social Costs'}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? 'Subventionierte Startpreise und geschlossene Ökosysteme (Memory, Chat-Historien, Agenten) erschweren später den Wechsel bei Preiserhöhungen (Vendor Lock-in). Zudem nutzen Trainingskorpora teils unvergütete Texte/Forschung, und Sicherheitsfilter entstanden oft mithilfe prekär bezahlter Klickarbeit.'
                    : 'Subsidized introductory tiers and closed ecosystems (memory, chat history, agents) create vendor lock-in when prices rise later. Training corpora also draw heavily on uncompensated writing/research, and safety filtering has frequently relied on low-wage data labeling.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
