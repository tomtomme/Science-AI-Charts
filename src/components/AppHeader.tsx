import React from 'react';
import { BookOpen, Check, Coins, MapPin, Moon, Share2, Sliders, Sun } from 'lucide-react';
import { CsvHeaderMetadata } from '../utils/csvParser';
import { AutoThemeResult, formatGeoCoords, GeoCoords, ThemePreference } from '../hooks/useAutoTheme';
import { PricingCheckReport } from '../types/pricingMonitor';
import { AaCheckReport } from '../types/aaMonitor';
import { GdpxCheckReport } from '../types/gdpxMonitor';
import { ValsCheckReport } from '../types/valsMonitor';
import { SimpleBenchCheckReport } from '../types/simpleBenchMonitor';
import { IntegrityCheckReport } from '../types/integrityMonitor';
import { FreeApiCheckReport } from '../types/freeApiMonitor';
import { Language, TRANSLATIONS } from '../utils/i18n';
import { Tooltip } from './Tooltip';

interface AppHeaderProps {
  lang: Language;
  headerMeta?: CsvHeaderMetadata;
  onResetToDefaults: (e?: React.MouseEvent) => void;
  showWeighting: boolean;
  onToggleWeighting: () => void;
  isCustomWeighted: boolean;
  onOpenGlossary: () => void;
  onSelectLanguage: (lang: Language) => void;
  themePref: ThemePreference;
  effectiveTheme: 'light' | 'dark';
  autoThemeInfo: AutoThemeResult;
  geoCoords: GeoCoords | null;
  isLocating: boolean;
  locationStatus: string | null;
  onSelectTheme: (mode: ThemePreference) => void;
  onRequestGeoLocation: (e?: React.MouseEvent) => void;
  onCopyShareLink?: () => void;
  shareCopied?: boolean;
  onOpenCheckerModal: () => void;
  onPrepareCheckerModal?: () => void;
  totalAlerts: number;
  isAnyMonitorChecking: boolean;
  allSyncedOk: boolean;
  pricingReport: PricingCheckReport | null;
  isPricingDiffValidForSheet: boolean;
  aaReport: AaCheckReport | null;
  isAaDiffValidForSheet: boolean;
  gdpxReport: GdpxCheckReport | null;
  isGdpxDiffValidForSheet: boolean;
  valsReport: ValsCheckReport | null;
  isValsDiffValidForSheet: boolean;
  simpleBenchReport: SimpleBenchCheckReport | null;
  isSimpleBenchDiffValidForSheet: boolean;
  integrityReport: IntegrityCheckReport | null;
  isIntegrityDiffValidForSheet: boolean;
  freeApiReport: FreeApiCheckReport | null;
  isFreeApiDiffValidForSheet: boolean;
}

export const AppHeader: React.FC<AppHeaderProps> = React.memo(({
  lang,
  headerMeta,
  onResetToDefaults,
  showWeighting,
  onToggleWeighting,
  isCustomWeighted,
  onOpenGlossary,
  onSelectLanguage,
  themePref,
  effectiveTheme,
  autoThemeInfo,
  geoCoords,
  isLocating,
  locationStatus,
  onSelectTheme,
  onRequestGeoLocation,
  onCopyShareLink,
  shareCopied = false,
  onOpenCheckerModal,
  onPrepareCheckerModal,
  totalAlerts,
  isAnyMonitorChecking,
  allSyncedOk,
  pricingReport,
  isPricingDiffValidForSheet,
  aaReport,
  isAaDiffValidForSheet,
  gdpxReport,
  isGdpxDiffValidForSheet,
  valsReport,
  isValsDiffValidForSheet,
  simpleBenchReport,
  isSimpleBenchDiffValidForSheet,
  integrityReport,
  isIntegrityDiffValidForSheet,
  freeApiReport,
  isFreeApiDiffValidForSheet,
}) => {
  const t = TRANSLATIONS[lang];

  const monitorRows = [
    {
      label: lang === 'de' ? 'Preise' : 'Plans',
      valid: isPricingDiffValidForSheet && Boolean(pricingReport),
      count: (pricingReport?.changedCount ?? 0) + (pricingReport?.missingCount ?? 0),
    },
    {
      label: 'AA (6)',
      valid: isAaDiffValidForSheet && Boolean(aaReport),
      count: aaReport?.actionableCount ?? 0,
    },
    {
      label: 'GDPx',
      valid: isGdpxDiffValidForSheet && Boolean(gdpxReport),
      count: gdpxReport?.actionableCount ?? 0,
    },
    {
      label: 'Vals',
      valid: isValsDiffValidForSheet && Boolean(valsReport),
      count: valsReport?.actionableCount ?? 0,
    },
    {
      label: 'SimpleBench',
      valid: isSimpleBenchDiffValidForSheet && Boolean(simpleBenchReport),
      count: simpleBenchReport?.actionableCount ?? 0,
    },
    {
      label: 'Integrity',
      valid: isIntegrityDiffValidForSheet && Boolean(integrityReport),
      count: integrityReport?.actionableCount ?? 0,
    },
    {
      label: 'Free API',
      valid: isFreeApiDiffValidForSheet && Boolean(freeApiReport),
      count: freeApiReport?.actionableCount ?? 0,
    },
  ];
  const hasAnyValidMonitor = monitorRows.some((row) => row.valid);

  return (
    <header className="relative z-40 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 sm:px-3.5 md:px-4 xl:px-6 py-2 sm:py-2.5">
      <div className="w-full max-w-[1720px] mx-auto flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-2 gap-y-1.5 sm:gap-2 lg:gap-3">
        {/* Title directly from CSV: links to site & resets on click; subtitle popup on hover */}
        <div className="order-1 min-w-0 flex-1">
          <Tooltip
            content={
              <div className="space-y-2 text-xs text-slate-100 font-normal leading-relaxed">
                <p className="leading-relaxed text-slate-200">
                  {lang === 'de'
                    ? headerMeta?.subtitleDe || t.subtitle
                    : headerMeta?.subtitle || t.subtitle}
                </p>
                <div className="pt-1.5 border-t border-slate-700/60 flex items-center text-[11px] font-mono">
                  <button
                    type="button"
                    onClick={onResetToDefaults}
                    className="text-left text-slate-400 hover:text-emerald-400 transition-colors cursor-pointer focus:outline-hidden"
                  >
                    {lang === 'de'
                      ? 'Titel klicken: Alle Filter & Ansichten auf Standard zurücksetzen'
                      : 'Click title: Reset all filters & views to defaults'}
                  </button>
                </div>
              </div>
            }
            position="bottom"
            align="left"
            width="w-[min(90vw,460px)]"
            popupClassName="shadow-2xl rounded-xl bg-slate-900/98 dark:bg-slate-950/98 border border-slate-700/90"
            className="inline-block max-w-full"
          >
            <a
              href="https://tomtomme.github.io/Science-AI-Charts/"
              onClick={onResetToDefaults}
              className="group cursor-pointer inline-flex items-center gap-1.5 sm:gap-2 lg:gap-2.5 max-w-full text-left focus:outline-hidden"
            >
              <img
                src={`${import.meta.env.BASE_URL}favicon.svg`}
                alt=""
                aria-hidden="true"
                width={28}
                height={28}
                className="w-6 h-6 md:w-7 md:h-7 lg:w-8 lg:h-8 shrink-0 transition-transform group-hover:scale-105"
              />
              <h1 className="text-[15px] sm:text-[13px] md:text-[15px] lg:text-lg font-bold text-slate-900 dark:text-white tracking-tight leading-tight sm:leading-snug line-clamp-2 text-balance transition-colors group-hover:text-blue-600 dark:group-hover:text-blue-400">
                {lang === 'de'
                  ? headerMeta?.titleDe || t.title
                  : headerMeta?.combinedTitle || t.title}
              </h1>
            </a>
          </Tooltip>
        </div>

        {/* Glossary, Language, Prices / Costs, Weighting, Theme & Share Controls
            Mobile (< sm): compact utility cluster (Glossary, DE/EN, Share) sits on the title row;
            action controls (Costs, Weights, Theme) sit together on one second row.
            Desktop (>= sm): single unified strip in original order via sm:contents + sm:order-*. */}
        <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-1 md:gap-1.5 lg:gap-2 text-xs sm:text-[11px] lg:text-xs font-mono sm:shrink-0 sm:self-center sm:justify-end sm:order-2">
          {/* Mobile Row 1 right cluster: Glossary, Language, Share */}
          <div className="order-2 flex items-center gap-1 shrink-0 sm:contents">
            {/* Interactive Glossary button */}
            <Tooltip
              title={lang === 'de' ? 'Interaktives Glossar' : 'Interactive Glossary'}
              badge={lang === 'de' ? 'Fachbegriffe' : 'Key Concepts'}
              content={
                lang === 'de'
                  ? 'Öffnet das Glossar mit anschaulichen Erklärungen für Einsteiger zu wissenschaftlichen Modellen, Regressionen, Konfidenzbändern und KI-Grundlagen.'
                  : 'Opens the interactive glossary with intuitive explanations of scientific models, regressions, confidence ribbons, and AI concepts.'
              }
              align="center"
              width="w-72"
              className="sm:order-1"
            >
              <button
                type="button"
                onClick={onOpenGlossary}
                className="p-1.5 rounded-md bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-300 transition-colors cursor-pointer border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-center"
                aria-label={lang === 'de' ? 'Glossar öffnen' : 'Open glossary'}
              >
                <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              </button>
            </Tooltip>

            {/* Language Switcher DE / EN */}
            <div
              className="flex items-center bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg p-0.5 sm:order-2"
              role="group"
              aria-label={lang === 'de' ? 'Sprache wählen' : 'Select language'}
            >
              <Tooltip
                content={lang === 'de' ? 'Auf Deutsch umschalten' : 'Switch to German'}
                align="center"
                width="w-40"
              >
                <button
                  type="button"
                  onClick={() => onSelectLanguage('de')}
                  aria-pressed={lang === 'de'}
                  className={`px-1.5 lg:px-2 py-1 sm:py-0.5 rounded text-xs sm:text-[11px] lg:text-xs font-bold transition-colors cursor-pointer ${
                    lang === 'de'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  DE
                </button>
              </Tooltip>
              <Tooltip
                content={lang === 'de' ? 'Auf Englisch umschalten' : 'Switch to English'}
                align="center"
                width="w-40"
              >
                <button
                  type="button"
                  onClick={() => onSelectLanguage('en')}
                  aria-pressed={lang === 'en'}
                  className={`px-1.5 lg:px-2 py-1 sm:py-0.5 rounded text-xs sm:text-[11px] lg:text-xs font-bold transition-colors cursor-pointer ${
                    lang === 'en'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  EN
                </button>
              </Tooltip>
            </div>

            {onCopyShareLink && (
              <Tooltip
                title={lang === 'de' ? 'Ansicht teilen' : 'Share current view'}
                content={
                  lang === 'de'
                    ? 'Kopiert einen direkten Link mit allen aktuell aktiven Filtern, Kategorien, Vergleichsmodellen und Gewichtungen.'
                    : 'Copies a direct link preserving all active filters, categories, compared models, and custom weights.'
                }
                align="right"
                width="w-64"
                className="shrink-0 sm:order-6"
              >
                <button
                  type="button"
                  onClick={onCopyShareLink}
                  className={`inline-flex items-center justify-center gap-1.5 p-1.5 sm:px-2 sm:py-1 rounded-lg text-xs sm:text-[11px] lg:text-xs font-mono font-bold border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                    shareCopied
                      ? 'bg-emerald-600 text-white border-emerald-500 shadow-2xs'
                      : 'bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700/80 hover:text-blue-600 dark:hover:text-blue-400'
                  }`}
                  aria-label={lang === 'de' ? 'Link zur aktuellen Ansicht kopieren' : 'Copy link to current view'}
                >
                  {shareCopied ? (
                    <>
                      <Check className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden sm:inline">{lang === 'de' ? 'Kopiert' : 'Copied'}</span>
                    </>
                  ) : (
                    <Share2 className="w-3.5 h-3.5 shrink-0" />
                  )}
                </button>
              </Tooltip>
            )}
          </div>

          {/* Mobile Row 2: Costs, Weighting, Theme (+ optional GPS status) */}
          <div className="order-3 w-full flex flex-wrap items-center gap-1.5 sm:contents">
            {/* Prices / Costs & Live Monitor Modal Trigger */}
            <Tooltip
              title={lang === 'de' ? 'Preise / Kosten' : 'Prices / Costs'}
              badge={
                isAnyMonitorChecking
                  ? lang === 'de'
                    ? 'Prüfe…'
                    : 'Checking…'
                  : totalAlerts > 0
                  ? `${totalAlerts} Diff`
                  : allSyncedOk
                  ? 'OK'
                  : lang === 'de'
                  ? 'Abos & API'
                  : 'Plans & API'
              }
              content={
                <div className="space-y-1.5 text-[11px]">
                  <p className="text-slate-200 font-sans leading-snug">
                    {lang === 'de'
                      ? 'Monatsabos, API-Preise pro 1 Mio. Token sowie versteckte Kosten (Energie, Umwelt, Daten & Datenschutz).'
                      : 'Monthly plans, API prices per 1M tokens, plus hidden costs (energy, environment, data & privacy).'}
                  </p>
                  {hasAnyValidMonitor && (
                    <div className="pt-1 border-t border-slate-700/70 space-y-0.5 font-mono tabular-nums">
                      {monitorRows.map((row) => (
                        <div key={row.label} className="flex items-center justify-between gap-3">
                          <span className="text-slate-300">{row.label}</span>
                          {!row.valid ? (
                            <span className="text-slate-500">—</span>
                          ) : row.count > 0 ? (
                            <span className="text-amber-400 font-bold">{row.count} Diff</span>
                          ) : (
                            <span className="text-emerald-400 font-semibold">OK</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              }
              position="bottom"
              align="center"
              width="w-60"
              className="sm:order-3"
            >
              <button
                type="button"
                onClick={onOpenCheckerModal}
                onPointerEnter={onPrepareCheckerModal}
                onFocus={onPrepareCheckerModal}
                onTouchStart={onPrepareCheckerModal}
                className={`relative inline-flex items-center gap-1 lg:gap-1.5 px-1.5 md:px-2 lg:px-2.5 py-1 rounded-lg text-xs sm:text-[11px] lg:text-xs font-mono font-bold transition-colors cursor-pointer border shrink-0 whitespace-nowrap ${
                  totalAlerts > 0
                    ? 'bg-amber-50 dark:bg-amber-950/60 border-amber-300 dark:border-amber-700 text-amber-800 dark:text-amber-300 hover:bg-amber-100 dark:hover:bg-amber-900/60'
                    : 'bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700/80'
                }`}
                aria-label={
                  lang === 'de'
                    ? 'Preise, Kosten und Daten-Prüfer öffnen'
                    : 'Open prices, costs and data checker'
                }
              >
                <Coins
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isAnyMonitorChecking
                      ? 'animate-pulse text-blue-500'
                      : totalAlerts > 0
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-amber-600 dark:text-amber-400'
                  }`}
                />
                <span>{lang === 'de' ? 'Kosten' : 'Costs'}</span>
                {totalAlerts > 0 && (
                  <span className="min-w-[17px] h-[17px] px-1 rounded-full text-[10px] leading-[17px] text-center font-mono font-bold tabular-nums bg-amber-600 text-white">
                    {totalAlerts}
                  </span>
                )}
              </button>
            </Tooltip>

            {/* Global Personalized Benchmark Weighting Toggle (above all tabs) */}
            <button
              type="button"
              onClick={onToggleWeighting}
              aria-expanded={showWeighting}
              className={`sm:order-4 inline-flex items-center gap-1 lg:gap-1.5 px-1.5 md:px-2 lg:px-2.5 py-1 rounded-lg text-xs sm:text-[11px] lg:text-xs font-mono font-bold transition-all cursor-pointer border shrink-0 whitespace-nowrap ${
                showWeighting
                  ? 'bg-emerald-600 text-white border-emerald-500 shadow-2xs ring-2 ring-emerald-500/20'
                  : isCustomWeighted
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 border-emerald-400 dark:border-emerald-700'
                  : 'bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700/80'
              }`}
            >
              <Sliders
                className={`w-3.5 h-3.5 ${
                  showWeighting
                    ? 'text-white'
                    : 'text-emerald-600 dark:text-emerald-400'
                }`}
              />
              <span>
                {lang === 'de'
                  ? isCustomWeighted && !showWeighting
                    ? 'Gewichtung (Aktiv)'
                    : 'Gewichtung'
                  : isCustomWeighted && !showWeighting
                  ? 'Weights (Active)'
                  : 'Weights'}
              </span>
              <span
                className={`text-xs ${
                  showWeighting
                    ? 'text-emerald-100'
                    : isCustomWeighted
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {showWeighting ? '▲' : '▼'}
              </span>
            </button>

            {/* Compact Theme Switcher (Single Sun/Moon toggle + Combined Auto/GPS) */}
            <div
              className="sm:order-5 flex items-center bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg p-0.5 shrink-0 ml-auto sm:ml-0"
              role="group"
              aria-label={
                lang === 'de'
                  ? 'Designmodus (Hell/Dunkel oder Auto mit GPS)'
                  : 'Theme mode (Light/Dark or Auto with GPS)'
              }
            >
              <Tooltip
                title={
                  effectiveTheme === 'dark'
                    ? lang === 'de'
                      ? 'Dunkelmodus aktiv'
                      : 'Dark Mode active'
                    : lang === 'de'
                    ? 'Hellmodus aktiv'
                    : 'Light Mode active'
                }
                content={
                  effectiveTheme === 'dark'
                    ? lang === 'de'
                      ? 'Klicken wechselt manuell in den Hellmodus (überschreibt Auto-Modus).'
                      : 'Click to switch manually to Light Mode (overrides Auto mode).'
                    : lang === 'de'
                    ? 'Klicken wechselt manuell in den Dunkelmodus (überschreibt Auto-Modus).'
                    : 'Click to switch manually to Dark Mode (overrides Auto mode).'
                }
                align="center"
                width="w-52"
              >
                <button
                  type="button"
                  onClick={() => onSelectTheme(effectiveTheme === 'dark' ? 'light' : 'dark')}
                  className={`p-1.5 min-[560px]:px-1.5 min-[560px]:py-0.5 rounded text-xs font-bold transition-all cursor-pointer flex items-center justify-center ${
                    themePref !== 'auto'
                      ? effectiveTheme === 'dark'
                        ? 'bg-white dark:bg-slate-700 text-blue-500 dark:text-blue-400 shadow-2xs'
                        : 'bg-white dark:bg-slate-700 text-amber-500 shadow-2xs'
                      : effectiveTheme === 'dark'
                      ? 'text-blue-400/80 hover:text-blue-400'
                      : 'text-amber-500/80 hover:text-amber-500'
                  }`}
                  aria-pressed={themePref !== 'auto'}
                  aria-label={
                    effectiveTheme === 'dark'
                      ? lang === 'de'
                        ? 'Zum Hellmodus wechseln'
                        : 'Switch to Light Mode'
                      : lang === 'de'
                      ? 'Zum Dunkelmodus wechseln'
                      : 'Switch to Dark Mode'
                  }
                >
                  {effectiveTheme === 'dark' ? (
                    <Moon className="w-3.5 h-3.5" />
                  ) : (
                    <Sun className="w-3.5 h-3.5" />
                  )}
                </button>
              </Tooltip>

              <Tooltip
                title={
                  geoCoords
                    ? lang === 'de'
                      ? 'Auto-Modus + GPS aktiv'
                      : 'Auto Mode + GPS active'
                    : lang === 'de'
                    ? 'Auto-Modus (GPS)'
                    : 'Auto Mode (GPS)'
                }
                badge={
                  themePref === 'auto'
                    ? lang === 'de'
                      ? 'Aktiv'
                      : 'Active'
                    : lang === 'de'
                    ? 'Inaktiv'
                    : 'Inactive'
                }
                content={
                  themePref === 'auto'
                    ? geoCoords
                      ? lang === 'de'
                        ? `Auto-Modus aktiv (${autoThemeInfo.detail}). 📍 GPS: ${formatGeoCoords(geoCoords, 'de')} (Aufgang ${autoThemeInfo.sunriseStr || '-'}, Untergang ${autoThemeInfo.sunsetStr || '-'}). Erneuter Klick aktualisiert GPS.`
                        : `Auto mode active (${autoThemeInfo.detail}). 📍 GPS: ${formatGeoCoords(geoCoords, 'en')} (Sunrise ${autoThemeInfo.sunriseStr || '-'}, Sunset ${autoThemeInfo.sunsetStr || '-'}). Click again to refresh GPS.`
                      : lang === 'de'
                      ? `Auto-Modus aktiv (${autoThemeInfo.detail}). Erneuter Klick fragt den GPS-Standort für exakte Sonnenauf- & -untergangszeiten ab.`
                      : `Auto mode active (${autoThemeInfo.detail}). Click again to request GPS location for exact sunrise & sunset times.`
                    : lang === 'de'
                    ? `Manuell auf ${themePref === 'dark' ? 'Dunkel' : 'Hell'} gestellt. Klicken aktiviert den Auto-Modus; erneuter Klick im Auto-Modus fragt den GPS-Standort ab.`
                    : `Manually set to ${themePref === 'dark' ? 'Dark' : 'Light'}. Click to enable Auto mode; click again while active to query GPS location.`
                }
                align="right"
                width="w-64"
              >
                <button
                  type="button"
                  onClick={(e) => {
                    if (themePref !== 'auto') {
                      onSelectTheme('auto');
                    } else {
                      onRequestGeoLocation(e);
                    }
                  }}
                  disabled={isLocating && themePref === 'auto'}
                  className={`inline-flex items-center gap-1 px-2 min-[560px]:px-1.5 py-1 min-[560px]:py-0.5 rounded text-xs sm:text-[11px] lg:text-xs font-bold font-mono transition-all cursor-pointer ${
                    themePref === 'auto'
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-2xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  } ${isLocating ? 'animate-pulse opacity-75' : ''}`}
                  aria-pressed={themePref === 'auto'}
                  aria-label={
                    themePref === 'auto'
                      ? lang === 'de'
                        ? 'Auto-Modus aktiv – klicken, um GPS-Standort abzufragen'
                        : 'Auto mode active – click to query GPS location'
                      : lang === 'de'
                      ? 'Auto-Modus aktivieren'
                      : 'Enable Auto mode'
                  }
                >
                  <span>Auto</span>
                  <MapPin
                    className={`w-3 h-3 shrink-0 ${
                      isLocating
                        ? 'text-blue-500'
                        : geoCoords
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-400 dark:text-slate-500'
                    }`}
                  />
                </button>
              </Tooltip>
            </div>

            {locationStatus && (
              <span className="sm:order-7 text-xs text-blue-600 dark:text-blue-400 font-mono whitespace-nowrap">
                {locationStatus}
              </span>
            )}
          </div>
        </div>
      </div>
    </header>
  );
});
