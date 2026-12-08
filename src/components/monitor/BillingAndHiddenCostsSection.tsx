import React, { useState } from 'react';
import {
  Brain,
  ChevronDown,
  ChevronRight,
  Droplets,
  ExternalLink,
  KeyRound,
  LandPlot,
  Scale,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { Language } from '../../utils/i18n';

interface BillingAndHiddenCostsSectionProps {
  lang: Language;
}

export const BillingAndHiddenCostsSection: React.FC<BillingAndHiddenCostsSectionProps> = ({
  lang,
}) => {
  const [isExpanded, setIsExpanded] = useState(true);

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        className="w-full px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/75 hover:bg-slate-100/80 dark:hover:bg-slate-800/80 flex items-center justify-between gap-2 text-xs transition-colors cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 font-semibold text-slate-800 dark:text-slate-100 text-left">
          {isExpanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          )}
          <KeyRound className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
          <span>
            {lang === 'de'
              ? 'Monatsabo ≠ API-Key — Abrechnung, Ausnahmen & versteckte Kosten'
              : 'Monthly Subscription ≠ API Key — Billing, Exceptions & Hidden Costs'}
          </span>
        </span>
        <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
          {lang === 'de' ? 'Abo · API · Folgekosten' : 'Sub · API · Hidden Costs'}
        </span>
      </button>

      {isExpanded && (
        <div className="space-y-2">
          {/* Monatsabo vs. API-Key Explainer */}
          <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-900/75 px-3 py-2.5 text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 space-y-1.5">
            <p className="text-slate-600 dark:text-slate-400">
              {lang === 'de'
                ? 'Die unten gelisteten Monatstarife gelten für Browser- und App-Chats und enthalten nicht automatisch einen API-Schlüssel. API-Zugänge werden in der Regel separat nach Verbrauch abgerechnet (pro 1 Mio. Eingabe- bzw. Ausgabetoken) — siehe Tarif-Übersicht und API-Preistabelle direkt darunter.'
                : 'The monthly plans below cover browser and app chats and do not automatically include a developer API key. API access is normally billed separately per token (per 1M input and output tokens) — see the plan overview and API pricing table right below.'}
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-4 gap-y-1 pt-0.5 text-[11px]">
              <div>
                <span className="font-semibold text-slate-800 dark:text-slate-200">
                  {lang === 'de'
                    ? 'Mit API-Guthaben im Abo (Ausnahmen):'
                    : 'Plans bundling API credits (exceptions):'}
                </span>
                <ul className="mt-0.5 space-y-0.5 text-slate-600 dark:text-slate-400">
                  <li>
                    <span className="font-medium text-slate-800 dark:text-slate-200">Google:</span>{' '}
                    {lang === 'de'
                      ? 'AI Pro (+10 USD/Mo.) & AI Ultra (+100 USD/Mo.) inkl. Gemini-/Cloud-API-Guthaben (+ Gratis-Kontingent in AI Studio).'
                      : 'AI Pro (+$10/mo) & AI Ultra (+$100/mo) include Gemini/Cloud API credits (+ free AI Studio tier).'}
                  </li>
                  <li>
                    <span className="font-medium text-slate-800 dark:text-slate-200">Anthropic:</span>{' '}
                    {lang === 'de'
                      ? 'Claude Max (+100 USD/Mo.) & Ultra (+200 USD/Mo.) inkl. Plattform-API-Guthaben (Claude Pro ohne API).'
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
                  {lang === 'de'
                    ? 'Strikt getrennt (reine Token-Abrechnung):'
                    : 'Strictly separate (pay-per-token only):'}
                </span>
                <p className="mt-0.5 text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? 'Bei Meta (Muse), SpaceXSI (Grok), Moonshot (Kimi) sowie den meisten Einstiegstarifen und Anbietern offener Modelle (Qwen, DeepSeek, GLM, MiniMax, Mistral, Xiaomi) sind Browser-Abo und API-Zugang getrennt — API-Schlüssel laufen immer über separate Entwicklerkonten oder Vermittler wie OpenRouter.'
                    : 'Meta (Muse), SpaceXSI (Grok), Moonshot (Kimi), most entry-level plans, and open-weight labs (Qwen, DeepSeek, GLM, MiniMax, Mistral, Xiaomi) keep browser subscriptions and API keys completely separate — API keys are always billed pay-per-token via developer consoles or aggregators like OpenRouter.'}
                </p>
              </div>
            </div>
          </div>

          {/* Versteckte Kosten (Energie, Umwelt & Flächenverbrauch, Daten, Kognition, Anbieterbindung/Urheberrecht/Soziales) */}
          <div className="rounded-lg border border-amber-200/80 dark:border-amber-900/60 bg-amber-50/45 dark:bg-amber-950/15 px-3 py-2.5 text-[11px] leading-relaxed text-slate-700 dark:text-slate-300 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                <ShieldAlert className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                <span>
                  {lang === 'de'
                    ? 'Versteckte Kosten: Energie, Fläche, Daten & unverbindliche Datenschutz-Zusagen'
                    : 'Hidden Costs: Energy, Land, Data & “Trust me, bro” Privacy'}
                </span>
              </div>
            </div>

            <p className="text-slate-600 dark:text-slate-400">
              {lang === 'de'
                ? 'Der Monatspreis oder Token-Tarif zeigt nur die direkte Rechnung. Auch „kostenlose“ oder subventionierte KI-Tarife verursachen reale externe und mittelbare Kosten:'
                : 'The monthly fee or per-token rate only reflects the visible bill. Even “free” or subsidized AI plans carry real external and indirect costs:'}
            </p>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
              {/* 1. Energie, Wasser & Flächenverbrauch */}
              <div className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-2 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    {lang === 'de'
                      ? 'Energie-, Wasser- & Flächenverbrauch'
                      : 'Energy, Water & Land Footprint'}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? 'Das Training von Spitzenmodellen und lange Denkschritte pro Antwort (erhöhte Rechenzeit beim Ausführen) verbrauchen erhebliche Strommengen. Hinzu kommen hoher Frischwasserbedarf für Kühlung und Stromerzeugung, CO₂-Emissionen, kurze Lebenszyklen von Grafikchips (Elektroschrott) sowie massiver Raum- und Flächenverbrauch durch neue Großrechenzentren, Umspannwerke und Energieinfrastruktur (laut UNU-INWEH über 14.500 km² bis 2030).'
                    : 'Training frontier models and running long reasoning chains (test-time compute) draw substantial electricity. Additional footprints include freshwater for cooling and power generation, grid-dependent CO₂ emissions, rapid GPU turnover (e-waste), and massive land consumption from hyperscale data-center campuses, substations, and dedicated energy infrastructure (projected by UNU-INWEH to exceed 14,500 km² by 2030).'}
                </p>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[10px] font-mono">
                  <a
                    href="https://unu.edu/inweh/news/environmental-cost-of-AIs-Enrgy-use-carbon-water-and-land-footprints"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <LandPlot className="w-2.5 h-2.5" />
                    <span>
                      {lang === 'de'
                        ? 'UNU-INWEH: Fläche, Wasser & CO₂ (06/2026)'
                        : 'UNU-INWEH: Land, Water & CO₂ (06/2026)'}
                    </span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://www.iea.org/reports/powering-artificial-intelligence/executive-summary"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <Zap className="w-2.5 h-2.5" />
                    <span>{lang === 'de' ? 'IEA: Strombedarf von KI (10/2026)' : 'IEA: Powering AI (10/2026)'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://www.chathamhouse.org/2026/12/ais-environmental-footprint-growing-developing-and-emerging-countries-without-strong-water"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <Droplets className="w-2.5 h-2.5" />
                    <span>
                      {lang === 'de'
                        ? 'Chatham House: Wasser- & Umweltfolgen (12/2026)'
                        : 'Chatham House: Water & Footprint (12/2026)'}
                    </span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              </div>

              {/* 2. Datenkosten & unverbindliche Datenschutz-Zusagen */}
              <div className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-2 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <ShieldAlert className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                  <span>
                    {lang === 'de'
                      ? 'Datenkosten & unverbindliche Zusagen („Trust me, bro“)'
                      : 'Data Costs & “Trust me, bro” Policies'}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? 'Viele Gratis- und Verbrauchertarife werten Eingaben fürs Training aus. Selbst wo Anbieter „Keine Datenspeicherung“ („No Retention“) versprechen, bleiben solche Zusagen auf fremden Servern von außen technisch kaum überprüfbar: Programmfehler, geänderte Nutzungsbedingungen oder Gerichtsbeschlüsse haben Datenschutz-Versprechen mehrfach unterlaufen — sensible Forschungs- oder Personendaten gehören nicht ungeprüft in Cloud-Chats.'
                    : 'Many free and consumer tiers train on user inputs. Even where vendors advertise “Zero Data Retention / No Retention”, promises on third-party servers are largely unverifiable from the outside (“trust me, bro”): bugs, policy shifts, or court orders have repeatedly undermined privacy assurances — sensitive research or personal data should not be pasted blindly into cloud chats.'}
                </p>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[10px] font-mono">
                  <a
                    href="https://openai.com/index/march-20-chatgpt-outage/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>{lang === 'de' ? 'OpenAI Chat-Datenleck (2023)' : 'OpenAI Chat Leak (2023)'}</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://openai.com/index/response-to-nyt-data-demands/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>
                      {lang === 'de' ? 'OpenAI/NYT Speicherpflicht (2025)' : 'OpenAI/NYT Log Hold (2025)'}
                    </span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://web.archive.org/web/20260520082758/https://www.edpb.europa.eu/news/news/2023/12-billion-euro-fine-facebook-result-edpb-binding-decision_en"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>
                      {lang === 'de'
                        ? 'Meta 1,2-Mrd.-€-DSGVO-Strafe (EDPB-Archiv)'
                        : 'Meta €1.2B GDPR Fine (EDPB Archive)'}
                    </span>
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

              {/* 3. Kognitive & Prüfkosten */}
              <div className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-2 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Brain className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                  <span>
                    {lang === 'de'
                      ? 'Kognitive & Prüfkosten (Zeit & Lernen)'
                      : 'Cognitive & Verification Costs'}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? 'Wer Denken, Schreiben und Analysieren unkritisch auslagert (kognitives Auslagern), verliert Übung, Durchhaltevermögen und kritisches Urteilsvermögen. Gleichzeitig kostet das Nachprüfen plausibel klingender Halluzinationen und erfundener Quellen echte Arbeitszeit.'
                    : 'Uncritical delegation of writing and reasoning (cognitive offloading) erodes practice, persistence, and critical judgment. At the same time, fact-checking plausible hallucinations and fabricated citations consumes real researcher time.'}
                </p>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[10px] font-mono">
                  <a
                    href="https://arxiv.org/abs/2604.04721"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>
                      {lang === 'de'
                        ? 'Liu et al.: Weniger Ausdauer (10/2026)'
                        : 'Liu et al.: Reduced Persistence (10/2026)'}
                    </span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://arxiv.org/abs/2604.03501"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>
                      {lang === 'de'
                        ? 'Caosun & Aral: Unterstützungsfalle (07/2026)'
                        : 'Caosun & Aral: Augmentation Trap (07/2026)'}
                    </span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              </div>

              {/* 4. Anbieterbindung, Urheberrechts- & Sozialkosten */}
              <div className="rounded-md border border-slate-200/80 dark:border-slate-800 bg-white/85 dark:bg-slate-900/80 p-2 space-y-1.5">
                <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                  <Scale className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400 shrink-0" />
                  <span>
                    {lang === 'de'
                      ? 'Anbieterbindung, Urheberrechts- & Sozialkosten'
                      : 'Lock-in, Copyright & Social Costs'}
                  </span>
                </div>
                <p className="text-slate-600 dark:text-slate-400">
                  {lang === 'de'
                    ? 'Subventionierte Startpreise und geschlossene Ökosysteme (Erinnerungsfunktion, Chat-Verläufe, Agenten) erschweren später den Wechsel bei Preiserhöhungen (Anbieterbindung). Zudem nutzen Trainingsdaten teils unvergütete Texte und Forschung, und Sicherheitsfilter entstanden oft mithilfe prekär bezahlter Klickarbeit.'
                    : 'Subsidized introductory tiers and closed ecosystems (memory, chat history, agents) create vendor lock-in when prices rise later. Training corpora also draw heavily on uncompensated writing/research, and safety filtering has frequently relied on low-wage data labeling.'}
                </p>
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 pt-0.5 text-[10px] font-mono">
                  <a
                    href="https://www.oecd.org/en/publications/competition-and-agentic-ai_d1a3ee15-en/full-report.html"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>
                      {lang === 'de'
                        ? 'OECD: KI-Agenten & Anbieterbindung (11/2026)'
                        : 'OECD: Agentic AI & Lock-in (11/2026)'}
                    </span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://apnews.com/article/ai-anthropic-copyright-settlement-claude-books-bartz-74b140444023898aeba8579b6e9f0d63"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>
                      {lang === 'de'
                        ? 'Bartz v. Anthropic: Urheberrecht (07/2026)'
                        : 'Bartz v. Anthropic: Copyright (07/2026)'}
                    </span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://www.ilo.org/sites/default/files/2026-05/ILC114-I%28B%29-EN.pdf"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>
                      {lang === 'de'
                        ? 'ILO: Plattform- & Klickarbeit (05/2026)'
                        : 'ILO: Platform & Data Labor (05/2026)'}
                    </span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                  <a
                    href="https://fairwork.oii.ox.ac.uk/en/fw/fairwork-reports/"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-blue-700 dark:text-blue-400 hover:underline"
                  >
                    <span>Fairwork (Oxford OII)</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
