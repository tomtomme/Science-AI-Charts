import React from 'react';

interface BillingAndHiddenCostsSectionProps {
  lang?: 'de' | 'en';
  t?: (de: string, en: string) => string;
}

export const BillingAndHiddenCostsSection: React.FC<BillingAndHiddenCostsSectionProps> = ({
  lang = 'de',
  t: propT,
}) => {
  const t = propT ?? ((de: string, en: string) => (lang === 'de' ? de : en));
  return (
    <details open className="mt-4 bg-slate-900/60 border border-slate-700/80 rounded-xl overflow-hidden group">
      <summary className="px-4 py-3 cursor-pointer flex items-center justify-between text-xs font-semibold text-slate-200 hover:bg-slate-800/60 transition-colors select-none">
        <span className="flex items-center gap-2">
          <span className="text-amber-400">💳</span>
          {t(
            'Monatsabo ≠ Schnittstellen-Schlüssel (API) — Abrechnung, Ausnahmen & versteckte Kosten (Stand 2026)',
            'Monthly Subscription ≠ Interface Key (API) — Billing, Exceptions & Hidden Costs (2026)'
          )}
        </span>
        <span className="text-slate-500 group-open:rotate-180 transition-transform">▼</span>
      </summary>
      <div className="px-4 pb-4 pt-2 border-t border-slate-800/80 text-[11px] text-slate-300 space-y-3 leading-relaxed">
        <div className="bg-amber-950/30 border border-amber-500/30 rounded-lg p-2.5 text-amber-200/90">
          <strong>{t('Grundregel kurz erklärt:', 'Basic Rule in Plain Words:')}</strong>{' '}
          {t(
            'Ein normales Monatsabo (ca. 20 USD/Monat, wie eine Flatrate beim Streaming) gilt fast immer nur für das Chatten direkt auf der Webseite oder in der Handy-App des Anbieters. Wenn Sie die KI jedoch in ein anderes Programm einbinden möchten — etwa in die Statistik-Software JASP, ein Literaturprogramm oder ein Auswertungsskript —, brauchen Sie einen digitalen Zugangscode (einen sogenannten „API-Schlüssel“ bzw. Schnittstellen-Schlüssel). Dieser Zugang wird getrennt vom Monatsabo wie ein Stromzähler nach der tatsächlich verarbeiteten Textmenge abgerechnet.',
            'A standard monthly subscription (approx. 20 USD/month, like a streaming flat rate) almost always applies only to chatting directly on the provider’s website or phone app. However, if you want to connect the AI to another program — such as the statistics software JASP, a reference manager, or an analysis script — you need a digital access code (called an “API key” or interface key). This connection is billed separately from your monthly subscription, like an electricity meter, based on the actual amount of text processed.'
          )}
          <div className="mt-1.5 text-[10px] text-amber-100/85 bg-amber-900/30 rounded px-2 py-1 border border-amber-500/20">
            <strong>{t('Was bedeutet „Abrechnung nach Textmenge“ (oft „Token“ genannt)?', 'What does “billing by text volume” (often called “tokens”) mean?')}</strong>{' '}
            {t(
              'In den Preislisten der Anbieter steht meist ein Preis „pro 1 Million Token (1M)“. Ein „Token“ ist schlicht ein kleines Textbausteinchen (etwa eine Wortsilbe bzw. rund ¾ eines Wortes). 1 Million dieser Textbausteine entsprechen rund 750.000 Wörtern — also etwa 1.500 Buchseiten. Abgerechnet wird getrennt nach dem Text, den Sie der KI schicken (Eingabetext, meist sehr günstig), und dem Text, den die KI als Antwort neu verfasst (Antworttext, meist 3- bis 5-mal teurer, da hier die meiste Rechenarbeit anfällt).',
              'Provider price lists usually show a price “per 1 million tokens (1M)”. A “token” is simply a small piece of text (roughly one word syllable or about ¾ of a word). 1 million of these text pieces equal roughly 750,000 words — about 1,500 book pages. Billing is split between the text you send to the AI (input text, usually very cheap) and the text the AI writes back (output text, usually 3 to 5 times more expensive because generating new text takes much more computing effort).'
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          <div className="bg-slate-800/50 border border-slate-700/60 rounded-lg p-3">
            <h5 className="font-semibold text-rose-300 mb-1.5 flex items-center gap-1.5">
              <span>🔒</span>
              {t('Strikte Trennung (Monatsabo enthält KEINEN Programm-Zugang)', 'Strict Separation (Monthly Subscription Includes NO Program Access)')}
            </h5>
            <ul className="list-disc list-inside space-y-1 text-slate-300">
              <li>
                <strong>OpenAI:</strong>{' '}
                {t(
                  'ChatGPT Plus/Pro/Team und die Programm-Schnittstelle (OpenAI Platform) haben getrennte Konten. Für externe Programme wie JASP muss auf platform.openai.com separat ein Guthaben (ab 5 USD) aufgeladen werden.',
                  'ChatGPT Plus/Pro/Team and the program interface (OpenAI Platform) use separate accounts. For external tools like JASP, you must load separate prepaid credit (from 5 USD) at platform.openai.com.'
                )}
              </li>
              <li>
                <strong>Anthropic:</strong>{' '}
                {t(
                  'Das Claude-Pro/Max-Abo ist komplett getrennt vom Schnittstellen-Konto (Claude Console). Hinweis: Manche Zusatzprogramme erlauben eine Anmeldung über das Claude-Max-Abo, klassische Auswertungsprogramme benötigen aber ein separates Guthaben.',
                  'The Claude Pro/Max subscription is completely separate from the interface account (Claude Console). Note: Some companion tools allow signing in via a Claude Max subscription, but standard analysis software requires separate prepaid credit.'
                )}
              </li>
              <li>
                <strong>Google Gemini:</strong>{' '}
                {t(
                  'Das Privat-Abo „Google One AI Premium“ enthält kein Guthaben für externe Programme. Allerdings bietet Google AI Studio einen kostenlosen Zugang für kleinere Mengen (Achtung: Im kostenlosen Tarif darf Google Ihre Eingaben zum Training nutzen!).',
                  'The consumer “Google One AI Premium” subscription includes no credit for external programs. However, Google AI Studio offers free access for smaller volumes (Note: in the free tier, Google may use your inputs for model training!).'
                )}
              </li>
            </ul>
          </div>

          <div className="bg-slate-800/50 border border-slate-700/60 rounded-lg p-3">
            <h5 className="font-semibold text-emerald-300 mb-1.5 flex items-center gap-1.5">
              <span>✅</span>
              {t('Ausnahmen & Kombi-Angebote (Stand 2026)', 'Exceptions & Combined Offers (as of 2026)')}
            </h5>
            <ul className="list-disc list-inside space-y-1 text-slate-300">
              <li>
                <strong>xAI (Grok):</strong>{' '}
                {t(
                  'Wer ein X-Premium+- oder SuperGrok-Abo verknüpft, konnte lange Zeit monatliches Frei-Guthaben in der xAI-Konsole aktivieren (je nach aktueller Aktion).',
                  'Users linking an X Premium+ or SuperGrok subscription have historically been able to claim monthly free interface credits in the xAI Console (subject to current promotions).'
                )}
              </li>
              <li>
                <strong>Mistral (Le Chat / La Plateforme):</strong>{' '}
                {t(
                  'Bietet einen kostenlosen Einstiegstarif („Experiment“-Plan) für den Programm-Zugang (mit begrenzter Geschwindigkeit und Freigabe der Daten fürs Training) sowie günstige Studierenden-Abos.',
                  'Offers a free starter tier (“Experiment” plan) for program access (with speed limits and data sharing for training) as well as discounted student plans.'
                )}
              </li>
              <li>
                <strong>GitHub Education (Studierende / Forschende):</strong>{' '}
                {t(
                  'Über das kostenlose GitHub Student Developer Pack erhalten Studierende kostenlosen Zugang zu GitHub Copilot und GitHub Models (zum Ausprobieren vieler KI-Modelle mit kleinem Kontingent).',
                  'Via the free GitHub Student Developer Pack, students receive free access to GitHub Copilot and GitHub Models (for testing many AI models with a small quota).'
                )}
              </li>
              <li>
                <strong>{t('Sammel-Plattformen (z. B. OpenRouter, Poe, Perplexity Pro):', 'Bundle Platforms (e.g. OpenRouter, Poe, Perplexity Pro):')}</strong>{' '}
                {t(
                  'Bei OpenRouter lädt man einmal ein Guthaben auf und erhält einen einzigen Zugangscode, mit dem man hunderte Modelle (OpenAI, Anthropic, Google, DeepSeek, Qwen) in Programmen wie JASP nutzen kann — ganz ohne 20-USD-Monatsbindung.',
                  'With OpenRouter, you load prepaid credit once and get a single access code that lets you use hundreds of models (OpenAI, Anthropic, Google, DeepSeek, Qwen) in programs like JASP — with no 20 USD monthly commitment.'
                )}
              </li>
            </ul>
          </div>
        </div>

        {/* Hidden Costs Section */}
        <div className="bg-rose-950/25 border border-rose-500/30 rounded-lg p-3 space-y-2.5 mt-3">
          <h5 className="font-semibold text-rose-300 flex items-center gap-1.5 text-xs">
            <span>⚠️</span>
            {t(
              'Versteckte Kosten: Daten-, Energie-, Umwelt- & Vertrauenskosten („Trust-me-bro“-Versprechen)',
              'Hidden Costs: Data, Energy, Environmental & Trust Costs (“Trust-me-bro” Policies)'
            )}
          </h5>
          <p className="text-slate-300 text-[11px]">
            {t(
              'Der Preis in US-Dollar oder Euro ist nur die halbe Wahrheit. Wer KI in Forschung, Lehre oder Psychologie einsetzt, zahlt oft unsichtbare Zusatzkosten — insbesondere weil unsere Eingaben nicht in allen Tarifen geschützt bleiben:',
              'The price in dollars or euros is only half the story. Anyone using AI in research, teaching, or psychology often pays invisible extra costs — especially because our inputs are not protected across all plans:'
            )}
          </p>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-[11px]">
            <div className="bg-slate-900/70 border border-slate-700/70 rounded p-2.5">
              <strong className="text-amber-300 block mb-1">
                {t('1. Datenkosten & fragwürdige „Wir speichern nichts“-Versprechen', '1. Data Costs & Questionable “We Store Nothing” Promises')}
              </strong>
              <p className="text-slate-300 leading-relaxed">
                {t(
                  'In kostenlosen Tarifen (z. B. Google AI Studio kostenlos, Mistral kostenlos) und normalen Privat-Abos (ChatGPT Plus, Claude Pro) ist das Mittrainieren an Ihren Eingaben oft standardmäßig eingeschaltet oder Daten werden zur Missbrauchsprüfung bis zu 30 Tage gespeichert. Selbst wenn Anbieter bei kostenpflichtigen Programm-Zugängen versprechen, keine Daten zu speichern („Zero Data Retention“), ist dieses Versprechen von außen nicht überprüfbar. Wie brüchig solche Zusagen sind, zeigte 2025 der Rechtsstreit der New York Times gegen OpenAI: Ein US-Bundesgericht verpflichtete OpenAI per Gerichtsbeschluss, sämtliche gelöschten Nutzer-Chats und Schnittstellen-Protokolle auf unbestimmte Zeit aufzubewahren — selbst für Kunden mit vertraglicher Sofort-Löschung (Zero-Data-Retention)! Zudem belegen Vorfälle wie der ChatGPT-Datenleck-Fehler (März 2023), Metas 1,2-Mrd.-Euro-DSGVO-Strafe (2023) und das Training auf europäischen Nutzerbeiträgen (2024/2025) sowie das heimliche Abgreifen von Web-Inhalten (Anthropic-Buchvergleich über 1,5 Mrd. USD im Sept. 2025), dass sensible Forschungs- oder Patientendaten niemals ungeschwärzt an fremde Online-Server geschickt werden sollten.',
                  'In free tiers (e.g., Google AI Studio Free, Mistral Free) and consumer subscriptions (ChatGPT Plus, Claude Pro), training on your inputs is often enabled by default, or data is retained for up to 30 days for abuse review. Even when providers promise not to store data on paid program connections (“Zero Data Retention”), that promise cannot be verified from outside. Just how fragile such assurances are became clear in 2025 in the New York Times v. OpenAI lawsuit: a U.S. federal court ordered OpenAI to preserve all deleted user chats and interface logs indefinitely — overriding even contractual immediate-deletion (Zero Data Retention) agreements! Furthermore, incidents like the ChatGPT data-leak bug (March 2023), Meta’s €1.2B GDPR fine (2023) and training on European user posts (2024/2025), and scraping controversies (Anthropic’s $1.5B book copyright settlement in Sept 2025) prove that sensitive research or patient data should never be sent unredacted to external online servers.'
                )}
              </p>
              <div className="mt-2 flex flex-wrap gap-2 text-[10px]">
                <a
                  href="https://arstechnica.com/tech-policy/2025/06/openai-says-court-forcing-it-to-save-all-deleted-chatgpt-chats-is-a-privacy-nightmare/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('Gerichtsbeschluss 2025: OpenAI muss gelöschte Chats speichern (Ars Technica) ↗', '2025 Court Order: OpenAI Forced to Save Deleted Chats (Ars Technica) ↗')}
                </a>
                <a
                  href="https://www.ap.org/news-highlights/spotlights/2025/anthropic-agrees-to-pay-1-5-billion-to-settle-authors-copyright-lawsuit/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('Anthropic 1,5-Mrd.-USD-Urheberrechtsvergleich (Sept. 2025, AP) ↗', 'Anthropic $1.5B Copyright Settlement (Sept 2025, AP) ↗')}
                </a>
                <a
                  href="https://openai.com/index/march-20-chatgpt-outage/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('OpenAI-Datenpanne (2023) ↗', 'OpenAI Chat Leak Report (2023) ↗')}
                </a>
                <a
                  href="https://web.archive.org/web/20230522083254/https://edpb.europa.eu/news/news/2023/12-billion-euro-fine-facebook-result-edpb-binding-decision_en"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('EDPB: 1,2 Mrd. € DSGVO-Strafe gegen Meta (Wayback-Archiv) ↗', 'EDPB: €1.2B GDPR Fine Against Meta (Wayback Archive) ↗')}
                </a>
                <a
                  href="https://noyb.eu/en/noyb-sends-meta-cease-and-desist-letter-over-ai-training-european-data"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('noyb: Unterlassungsverfahren gegen Metas KI-Training in der EU (2025) ↗', 'noyb: Cease-and-Desist Over Meta EU AI Training (2025) ↗')}
                </a>
              </div>
            </div>

            <div className="bg-slate-900/70 border border-slate-700/70 rounded p-2.5">
              <strong className="text-emerald-300 block mb-1">
                {t('2. Energie-, Wasser-, Flächen- & Umweltkosten', '2. Energy, Water, Land-Use & Environmental Costs')}
              </strong>
              <p className="text-slate-300 leading-relaxed">
                {t(
                  'Jede Anfrage an ein großes Spitzenmodell — erst recht bei Modellen mit langem „Nachdenk-Modus“, die im Hintergrund tausende unsichtbare Zwischenschritte berechnen — verbraucht ein Vielfaches an Strom und Kühlwasser im Vergleich zu einer klassischen Suchmaschinen-Anfrage (laut LBNL-Studie 2024/2025 und IEA-Bericht 2025 verdoppelt sich der weltweite Strombedarf von Rechenzentren bis 2030 auf rund 945 TWh — mehr als der gesamte Stromverbrauch Japans). Hinzu kommt ein massiver Flächen- und Raumverbrauch: Neue Groß-Rechenzentren versiegeln hunderte Hektar Boden, verdrängen Wohn- oder Agrarflächen und belasten lokale Strom- und Trinkwassernetze erheblich. Ein kleines, lokal auf dem eigenen Laptop laufendes Modell oder ein sparsames Mini-/Flash-Modell spart bis zu 95 % dieser Ressourcen.',
                  'Every query to a large frontier model — especially models with an extended “thinking mode” that compute thousands of invisible intermediate steps in the background — consumes many times more electricity and cooling water than a classic search engine query (according to the 2024/2025 LBNL report and the 2025 IEA report, global data center electricity demand is set to more than double to ~945 TWh by 2030 — exceeding the entire electricity consumption of Japan). In addition, massive land and space consumption is taking place: hyperscale data center campuses seal hundreds of hectares of land, compete with housing and agriculture, and strain local power grids and municipal water supplies. Running a small model locally on your own laptop or choosing a lightweight Mini/Flash model saves up to 95% of these resources.'
                )}
              </p>
              <div className="mt-2 flex flex-wrap gap-2 text-[10px]">
                <a
                  href="https://www.iea.org/reports/energy-and-ai"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('IEA-Sonderbericht: Energy and AI (April 2025) ↗', 'IEA Special Report: Energy and AI (April 2025) ↗')}
                </a>
                <a
                  href="https://eta.lbl.gov/publications/2024-united-states-data-center-energy-usage-report"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('LBNL: US-Rechenzentren Energiebericht (Dez. 2024 / 2025) ↗', 'LBNL: US Data Center Energy Usage Report (Dec 2024 / 2025) ↗')}
                </a>
                <a
                  href="https://www.Lincolninst.edu/publications/land-lines-magazine/articles/data-centers-and-land-use/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('Flächen- & Raumverbrauch durch KI-Rechenzentren (Lincoln Institute) ↗', 'Land & Space Consumption by AI Data Centers (Lincoln Institute) ↗')}
                </a>
                <a
                  href="https://arxiv.org/abs/2304.03271"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('Studie: Wasserverbrauch von KI-Modellen (Li et al.) ↗', 'Study: Making AI Less “Thirsty” (Li et al.) ↗')}
                </a>
              </div>
            </div>

            <div className="bg-slate-900/70 border border-slate-700/70 rounded p-2.5">
              <strong className="text-purple-300 block mb-1">
                {t('3. Wissenschaftliche Nachprüfbarkeit &stille Modell-Abschaltung', '3. Scientific Reproducibility & Silent Model Shutdowns')}
              </strong>
              <p className="text-slate-300 leading-relaxed">
                {t(
                  'Geschlossene Online-Modelle werden regelmäßig im Hintergrund verändert oder nach wenigen Monaten komplett abgeschaltet (sogenannte „Model Deprecation“). Wer eine psychologische Studie mit einem Online-Modell durchführt, kann das Experiment oft ein Jahr später nicht mehr exakt wiederholen. Nur frei herunterladbare Modelle („Open-Weight“-Modelle wie Qwen, Llama, DeepSeek, Mistral, Gemma), die lokal gespeichert werden, garantieren 100 % wissenschaftliche Wiederholbarkeit und echten Datenschutz ohne Weitergabe an Dritte.',
                  'Closed online models are regularly modified behind the scenes or completely shut down after a few months (“model deprecation”). If you run a psychological study using an online model, you often cannot repeat the exact experiment a year later. Only freely downloadable models (“open-weight” models like Qwen, Llama, DeepSeek, Mistral, Gemma) stored locally guarantee 100% scientific reproducibility and genuine data privacy without sharing data with third parties.'
                )}
              </p>
              <div className="mt-2 flex flex-wrap gap-2 text-[10px]">
                <a
                  href="https://www.nature.com/articles/d41586-023-03803-y"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('Nature: Warum geschlossene KI-Modelle ein Problem für die Wissenschaft sind ↗', 'Nature: Why closed AI models are bad for science ↗')}
                </a>
                <a
                  href="https://arxiv.org/abs/2502.04306"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('Studie 2025: Reproduzierbarkeitskrise durch Modell-Abschaltungen (arXiv) ↗', '2025 Study: Reproducibility Crisis from Model Deprecations (arXiv) ↗')}
                </a>
              </div>
            </div>

            <div className="bg-slate-900/70 border border-slate-700/70 rounded p-2.5">
              <strong className="text-sky-300 block mb-1">
                {t('4. Abhängigkeits-, Urheberrechts- & Sozialkosten', '4. Lock-in, Copyright & Social Labor Costs')}
              </strong>
              <p className="text-slate-300 leading-relaxed">
                {t(
                  'Das Training moderner Sprachmodelle stützt sich auf millionenfach unvergütet kopierte Fachliteratur, Bücher und Web-Inhalte sowie auf extrem niedrig bezahlte Klickarbeiter im Globalen Süden, die beim Aussortieren gewalttätiger oder toxischer Texte teils schweren psychischen Belastungen ausgesetzt sind. Zudem führt eine einseitige Gewöhnung an einen einzigen US-Konzern zu starker Abhängigkeit („Vendor Lock-in“) bei späteren Preiserhöhungen oder Nutzungsbeschränkungen.',
                  'Training modern language models relies on millions of uncompensated copied academic papers, books, and web articles, as well as extremely low-paid clickworkers in the Global South who face severe psychological strain while filtering violent or toxic text. Furthermore, relying exclusively on a single corporate provider creates strong dependency (“vendor lock-in”) when prices rise or terms change.'
                )}
              </p>
              <div className="mt-2 flex flex-wrap gap-2 text-[10px]">
                <a
                  href="https://time.com/6247678/openai-chatgpt-kenya-workers/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('TIME-Recherche: Ausbeutung von Klickarbeitern in Kenia ↗', 'TIME Investigation: Kenyan Data Labeling Workers ↗')}
                </a>
                <a
                  href="https://www.brookings.edu/articles/the-hidden-workforce-behind-ai/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('Brookings: Die unsichtbare Arbeitskraft hinter KI-Systemen ↗', 'Brookings: The Hidden Workforce Behind AI Systems ↗')}
                </a>
                <a
                  href="https://copyrightalliance.org/ai-copyright-lawsuits-developments-2025/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('Übersicht 2025/2026: Urheberrechtsklagen gegen KI-Konzerne ↗', '2025/2026 Overview: AI Copyright Lawsuits & Settlements ↗')}
                </a>
                <a
                  href="https://www.adalovelaceinstitute.org/report/foundation-models-public-sector/"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-sky-400 hover:text-sky-300 underline"
                >
                  {t('Ada Lovelace Institute: Marktmacht & Anbieter-Abhängigkeit (Vendor Lock-in) ↗', 'Ada Lovelace Institute: Market Concentration & Vendor Lock-in ↗')}
                </a>
              </div>
            </div>
          </div>
        </div>
      </div>
    </details>
  );
};
