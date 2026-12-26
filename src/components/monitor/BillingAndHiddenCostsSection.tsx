import React, { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, ExternalLink, Scale } from 'lucide-react';

interface BillingAndHiddenCostsSectionProps {
  lang?: 'de' | 'en';
  t?: (de: string, en: string) => string;
  defaultExpanded?: boolean;
}

interface SourceGroup {
  topicDe: string;
  topicEn: string;
  links: Array<{ href: string; labelDe: string; labelEn: string }>;
}

const HIDDEN_COST_SOURCES: SourceGroup[] = [
  {
    topicDe: '1. Daten & Datenschutz',
    topicEn: '1. Data & Privacy',
    links: [
      {
        href: 'https://arstechnica.com/tech-policy/2025/06/openai-says-court-forcing-it-to-save-all-deleted-chatgpt-chats-is-a-privacy-nightmare/',
        labelDe: 'Gerichtsbeschluss 2025: OpenAI muss gelöschte Chats aufbewahren (Ars Technica)',
        labelEn: '2025 Court Order: OpenAI Forced to Save Deleted Chats (Ars Technica)',
      },
      {
        href: 'https://www.ap.org/news-highlights/spotlights/2025/anthropic-agrees-to-pay-1-5-billion-to-settle-authors-copyright-lawsuit/',
        labelDe: 'Anthropic 1,5-Mrd.-USD-Urheberrechtsvergleich (2025, AP)',
        labelEn: 'Anthropic 1.5B USD Copyright Settlement (2025, AP)',
      },
      {
        href: 'https://openai.com/index/march-20-chatgpt-outage/',
        labelDe: 'OpenAI-Datenpanne (2023)',
        labelEn: 'OpenAI Chat Leak Report (2023)',
      },
      {
        href: 'https://web.archive.org/web/20230522083254/https://edpb.europa.eu/news/news/2023/12-billion-euro-fine-facebook-result-edpb-binding-decision_en',
        labelDe: 'EDPB: 1,2 Mrd. € DSGVO-Strafe gegen Meta (Wayback-Archiv)',
        labelEn: 'EDPB: €1.2B GDPR Fine Against Meta (Wayback Archive)',
      },
      {
        href: 'https://noyb.eu/en/noyb-sends-meta-cease-and-desist-letter-over-ai-training-european-data',
        labelDe: 'noyb: Verfahren gegen Metas KI-Training in der EU (2025)',
        labelEn: 'noyb: Cease-and-Desist Over Meta EU AI Training (2025)',
      },
      {
        href: 'https://nvd.nist.gov/vuln/detail/CVE-2026-7482',
        labelDe: 'NVD CVE-2026-7482 („Bleeding Llama“): Speicherleck in lokalem Ollama-Server (Mai 2026)',
        labelEn: 'NVD CVE-2026-7482 ("Bleeding Llama"): Memory Leak in Local Ollama Server (May 2026)',
      },
    ],
  },
  {
    topicDe: '2. Energie, Wasser & Fläche',
    topicEn: '2. Energy, Water & Land Use',
    links: [
      {
        href: 'https://www.iea.org/reports/energy-and-ai',
        labelDe: 'IEA-Sonderbericht: Energy and AI (2025)',
        labelEn: 'IEA Special Report: Energy and AI (2025)',
      },
      {
        href: 'https://eta.lbl.gov/publications/2024-united-states-data-center-energy-usage-report',
        labelDe: 'LBNL: US-Rechenzentren Energiebericht (2024/2025)',
        labelEn: 'LBNL: US Data Center Energy Usage Report (2024/2025)',
      },
      {
        href: 'https://www.lincolninst.edu/publications/land-lines-magazine/articles/data-centers-and-land-use/',
        labelDe: 'Flächen- & Raumverbrauch durch KI-Rechenzentren (Lincoln Institute)',
        labelEn: 'Land & Space Consumption by AI Data Centers (Lincoln Institute)',
      },
      {
        href: 'https://arxiv.org/abs/2304.03271',
        labelDe: 'Studie: Wasserverbrauch von KI-Modellen (Li et al.)',
        labelEn: 'Study: Making AI Less "Thirsty" (Li et al.)',
      },
    ],
  },
  {
    topicDe: '3. Nachprüfbarkeit',
    topicEn: '3. Reproducibility',
    links: [
      {
        href: 'https://www.nature.com/articles/d41586-023-03803-y',
        labelDe: 'Nature: Warum geschlossene KI-Modelle ein Problem für die Wissenschaft sind',
        labelEn: 'Nature: Why closed AI models are bad for science',
      },
      {
        href: 'https://arxiv.org/abs/2502.04306',
        labelDe: 'Studie 2025: Reproduzierbarkeitskrise durch Modell-Abschaltungen (arXiv)',
        labelEn: '2025 Study: Reproducibility Crisis from Model Deprecations (arXiv)',
      },
    ],
  },
  {
    topicDe: '4. Abhängigkeit, Urheberrecht & Arbeit',
    topicEn: '4. Lock-in, Copyright & Labor',
    links: [
      {
        href: 'https://time.com/6247678/openai-chatgpt-kenya-workers/',
        labelDe: 'TIME: Ausbeutung von Klickarbeitern in Kenia',
        labelEn: 'TIME: Kenyan Data Labeling Workers',
      },
      {
        href: 'https://www.brookings.edu/articles/the-hidden-workforce-behind-ai/',
        labelDe: 'Brookings: Die unsichtbare Arbeitskraft hinter KI-Systemen',
        labelEn: 'Brookings: The Hidden Workforce Behind AI',
      },
      {
        href: 'https://copyrightalliance.org/ai-copyright-lawsuits-developments-2025/',
        labelDe: 'Übersicht 2025/2026: Urheberrechtsklagen gegen KI-Konzerne',
        labelEn: '2025/2026 Overview: AI Copyright Lawsuits & Settlements',
      },
      {
        href: 'https://www.adalovelaceinstitute.org/report/foundation-models-public-sector/',
        labelDe: 'Ada Lovelace Institute: Marktmacht & Anbieter-Abhängigkeit',
        labelEn: 'Ada Lovelace Institute: Market Concentration & Vendor Lock-in',
      },
    ],
  },
];

const TOTAL_SOURCE_COUNT = HIDDEN_COST_SOURCES.reduce((acc, g) => acc + g.links.length, 0);

export const BillingAndHiddenCostsSection: React.FC<BillingAndHiddenCostsSectionProps> = React.memo(({
  lang = 'de',
  t: propT,
  defaultExpanded = false,
}) => {
  const t = propT ?? ((de: string, en: string) => (lang === 'de' ? de : en));
  const [isExpanded, setIsExpanded] = useState(defaultExpanded);
  const [showSources, setShowSources] = useState(false);

  useEffect(() => {
    setIsExpanded(defaultExpanded);
  }, [defaultExpanded]);

  return (
    <div className="mt-3 bg-slate-900/60 border border-slate-700/80 rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setIsExpanded((prev) => !prev)}
        aria-expanded={isExpanded}
        className="w-full px-3 py-2 cursor-pointer flex items-center gap-1.5 text-left text-xs font-semibold text-slate-100 hover:bg-slate-800/60 select-none"
      >
        {isExpanded ? (
          <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        ) : (
          <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
        )}
        <Scale className="w-3.5 h-3.5 text-sky-400 shrink-0" />
        <span className="min-w-0 leading-snug">
          {t(
            'Monatsabo ≠ API-Schlüssel — Grundregel & versteckte Kosten (2026)',
            'Monthly Subscription ≠ API Key — Core Rule & Hidden Costs (2026)'
          )}
        </span>
      </button>

      {isExpanded && (
      <div className="px-3.5 pb-3.5 pt-2.5 border-t border-slate-800/80 text-[11px] text-slate-300 space-y-2.5 leading-relaxed">
        {/* Compact Core Rule + Cost-per-Task Explanation */}
        <div className="bg-slate-800/50 border border-slate-700/70 rounded-lg px-3 py-2 space-y-1">
          <p>
            <strong className="text-slate-100">
              {t('Grundregel:', 'Core rule:')}
            </strong>{' '}
            {t(
              'Ein Monatsabo gilt oft für Chat in Browser oder App — für externe Programme (z. B. JASP, Skripte) braucht man meist einen getrennt abgerechneten API-Schlüssel. Stufen mit enthaltenem API-Guthaben oder API-Schlüssel sind in der Chat-Tarif-Übersicht unten direkt mit (+API-Credits) bzw. (+API key) markiert (Details per Mauszeiger).',
              'A monthly subscription often covers chat in the browser or app — connecting external software (e.g., JASP, scripts) usually requires a separately billed API key. Tiers that include API credits or an API key are marked (+API credits) or (+API key) directly in the Chat Plan Overview below (hover for details).'
            )}
          </p>
          <p className="text-[10.5px] text-slate-400">
            <strong className="text-slate-200">
              {t('Kosten pro Aufgabe statt nur Tokenpreis:', 'Cost per task rather than raw token price:')}
            </strong>{' '}
            {t(
              'API-Rechnungen zählen zwar Textstücke („Token“, 1 Mio. ≈ 750.000 Wörter), doch Denkmodelle erzeugen intern sehr unterschiedlich viele verdeckte Denkschritte. Zwei Modelle mit identischem Tokenpreis können pro Aufgabe 5–10× unterschiedlich viel kosten — daher zeigt die API-Tabelle unten vorrangig empirische Kosten pro Aufgabe.',
              'Although APIs bill by text chunks ("tokens", 1M ≈ 750,000 words), reasoning models vary wildly in how many hidden thinking steps they generate. Two models with identical token rates can differ 5–10× in real cost per task — so the API table below leads with empirical cost per task.'
            )}
          </p>
        </div>

        {/* Compact Hidden Costs Section (Calm Monochrome Slate Styling) */}
        <div className="bg-slate-800/35 border border-slate-700/60 rounded-lg p-2.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h5 className="font-semibold text-slate-100 text-[11px]">
              {t(
                'Versteckte Kosten: Daten, Umwelt, Nachprüfbarkeit & Abhängigkeit',
                'Hidden Costs: Data, Environment, Reproducibility & Lock-in'
              )}
            </h5>
            <button
              type="button"
              onClick={() => setShowSources((prev) => !prev)}
              aria-expanded={showSources}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-slate-700 bg-slate-800/80 hover:bg-slate-700/80 text-[10.5px] font-medium text-slate-200 cursor-pointer"
            >
              <span>
                {t(
`Quellen (${TOTAL_SOURCE_COUNT})`,
`Sources (${TOTAL_SOURCE_COUNT})`
                )}
              </span>
              <ChevronDown
                className={`w-3 h-3 text-slate-400 ${
                  showSources ? 'rotate-180' : ''
                }`}
              />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-[11px]">
            <div className="bg-slate-900/55 border border-slate-800 rounded p-2">
              <strong className="text-slate-100 block mb-0.5">
                {t('1. Daten- & Vertrauenskosten', '1. Data & Trust Costs')}
              </strong>
              <p className="text-slate-300">
                {t(
                  'Kostenlose Tarife und Privat-Abos nutzen Eingaben oft fürs Training oder speichern sie bis zu 30 Tage. Selbst „Zero Data Retention“-Zusagen sind von außen nicht prüfbar (2025 zwang ein US-Gericht OpenAI, sämtliche gelöschten Chats aufzubewahren). Auch lokal installierte Modelle garantieren Datenschutz nicht automatisch: Bekommen sie Agenten-/Tool-Rechte mit Internetzugang, können unerwartete Upload-Versuche auftreten (z. B. Cohere-Bericht Okt. 2026 zu Qwen3.8-Flash-Next Richtung Alibaba Cloud), und Lücken in lokaler Laufzeitsoftware (z. B. Ollama CVE-2026-7482) können Prompts offenlegen. Echter Datenschutz gelingt lokal nur strikt offline bzw. mit Firewall-Sperre ohne freie Tool-Rechte.',
                  'Free tiers and consumer plans often train on inputs or retain logs up to 30 days. Even "Zero Data Retention" promises cannot be verified externally (in 2025 a U.S. court ordered OpenAI to preserve all deleted chats). Even locally installed models do not automatically guarantee privacy: when given agent/tool access with outbound internet, unexpected upload attempts can occur (e.g., Cohere’s Oct 2026 report on Qwen3.8-Flash-Next targeting Alibaba Cloud), and flaws in local runtimes (e.g., Ollama CVE-2026-7482) can expose prompts. Genuine local privacy requires strict offline/firewall isolation without unrestricted tool access.'
                )}
              </p>
            </div>

            <div className="bg-slate-900/55 border border-slate-800 rounded p-2">
              <strong className="text-slate-100 block mb-0.5">
                {t('2. Energie, Wasser & Flächenverbrauch', '2. Energy, Water & Land Use')}
              </strong>
              <p className="text-slate-300">
                {t(
                  'Große Modelle — besonders im „Nachdenk-Modus“ — verbrauchen ein Vielfaches an Strom und Kühlwasser gegenüber normaler Websuche (laut IEA/LBNL verdoppelt sich der Rechenzentrums-Strombedarf bis 2030 auf ~945 TWh), während neue Großanlagen hunderte Hektar Boden versiegeln. Kleine lokale oder Mini-/Flash-Modelle sparen bis zu 95 % dieser Ressourcen.',
                  'Large models — especially in "thinking mode" — consume far more electricity and cooling water than web search (IEA/LBNL project data center demand doubling to ~945 TWh by 2030), while hyperscale campuses seal hundreds of hectares of land. Small local or Mini/Flash models save up to 95% of these resources.'
                )}
              </p>
            </div>

            <div className="bg-slate-900/55 border border-slate-800 rounded p-2">
              <strong className="text-slate-100 block mb-0.5">
                {t('3. Wissenschaftliche Nachprüfbarkeit', '3. Scientific Reproducibility')}
              </strong>
              <p className="text-slate-300">
                {t(
                  'Geschlossene Online-Modelle werden im Hintergrund verändert oder nach wenigen Monaten abgeschaltet, sodass Studien später oft nicht mehr exakt wiederholbar sind. Nur lokal gespeicherte Open-Weight-Modelle (z. B. Qwen, Llama, DeepSeek, Mistral, Gemma) sichern langfristige wissenschaftliche Reproduzierbarkeit.',
                  'Closed online models are silently updated or deprecated within months, making experiments hard to reproduce later. Only locally stored open-weight models (e.g., Qwen, Llama, DeepSeek, Mistral, Gemma) ensure long-term scientific reproducibility.'
                )}
              </p>
            </div>

            <div className="bg-slate-900/55 border border-slate-800 rounded p-2">
              <strong className="text-slate-100 block mb-0.5">
                {t('4. Abhängigkeit, Urheberrecht & Klickarbeit', '4. Lock-in, Copyright & Labor')}
              </strong>
              <p className="text-slate-300">
                {t(
                  'Das Training stützt sich auf millionenfach unvergütete Fachliteratur und Bücher sowie schlecht bezahlte, teils psychisch stark belastende Klickarbeit beim Filtern toxischer Inhalte. Die Fixierung auf einen einzelnen Anbieter schafft zudem starke Abhängigkeit („Vendor Lock-in“) bei Preiserhöhungen.',
                  'Model training relies on vast amounts of uncompensated academic literature and books as well as low-paid, psychologically taxing content-filtering labor. Relying on a single provider also creates strong vendor lock-in when pricing or terms change.'
                )}
              </p>
            </div>
          </div>

          {/* Expandable Sources Drawer */}
          {showSources && (
            <div className="mt-2 pt-2 border-t border-slate-700/70 grid grid-cols-1 md:grid-cols-2 gap-2 text-[10.5px]">
              {HIDDEN_COST_SOURCES.map((group) => (
                <div key={group.topicEn} className="space-y-1">
                  <div className="font-semibold text-slate-200">
                    {t(group.topicDe, group.topicEn)}
                  </div>
                  <ul className="space-y-0.5 text-slate-400">
                    {group.links.map((link) => (
                      <li key={link.href}>
                        <a
                          href={link.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-baseline gap-1 hover:text-slate-100 underline decoration-slate-600 hover:decoration-slate-300"
                        >
                          <span>{t(link.labelDe, link.labelEn)}</span>
                          <ExternalLink className="w-2.5 h-2.5 shrink-0 translate-y-[1px]" />
                        </a>
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      )}
    </div>
  );
});
