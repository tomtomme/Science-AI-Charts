import React, { useState } from 'react';
import { AlertTriangle, ArrowRight, EyeOff, HelpCircle, RotateCcw, ShieldCheck } from 'lucide-react';
import { PricingCheckReport, PricingDiffItem } from '../../types/pricingMonitor';
import { Language } from '../../utils/i18n';
import { roundCurrencyString, roundCurrencyTokensInText } from '../../utils/priceFormat';
import { LAB_BADGE } from '../../data/pricingPlansFallback';

interface PricingDiffSectionProps {
  lang: Language;
  report: PricingCheckReport;
  actionableDiffs: PricingDiffItem[];
  ignoredRows?: Array<{ id: string; name: string }>;
  selectedPriceIds: Record<string, boolean>;
  onTogglePriceItem: (modelId: string) => void;
  onIgnorePriceItem?: (modelId: string, displayName: string) => void;
  onUnignorePriceItem?: (modelId: string) => void;
}

function formatRegionalPriceCell(val: string | null | undefined, lang: Language): string {
  if (!val || !val.trim()) return '—';
  if (/\bus\s*only\b/i.test(val)) return lang === 'de' ? 'Nur US' : 'US only';
  return roundCurrencyString(val) || '—';
}

function localizePriceReason(reason: string | undefined, lang: Language): string {
  if (!reason) return 'OK';
  let text = roundCurrencyTokensInText(reason);
  if (lang === 'de') {
    text = text
      .replace(/\bUS only\b/gi, 'Nur US')
      .replace(/\bprice changed\b/gi, 'Preis geändert')
      .replace(/\bmissing in sheet\b/gi, 'fehlt in Tabelle')
      .replace(/\bMatched\b/g, 'Zugeordnet');
  } else {
    text = text
      .replace(/Abgelöst durch (.+?) → Preis entfernen/g, 'Superseded by $1 → clear price')
      .replace(/Nachfolger von (.+?) → Preis übernehmen/g, 'Replaces $1 → transfer price')
      .replace(/\bAuto-Recherche\b/g, 'Auto-research')
      .replace(/\bTarif unklar\b/g, 'Unclear tier')
      .replace(/bitte manuell prüfen/gi, 'please review manually')
      .replace(/bitte prüfen/gi, 'please review');
  }
  return text;
}

export const PricingDiffSection: React.FC<PricingDiffSectionProps> = React.memo(({
  lang,
  report,
  actionableDiffs,
  ignoredRows = [],
  selectedPriceIds,
  onTogglePriceItem,
  onIgnorePriceItem,
  onUnignorePriceItem,
}) => {
  const [showIgnored, setShowIgnored] = useState(false);

  const visibleChangedCount = actionableDiffs.filter(
    (d) => d.deStatus === 'changed' || d.usStatus === 'changed'
  ).length;
  const visibleMissingCount = actionableDiffs.filter(
    (d) =>
      d.deStatus !== 'changed' &&
      d.usStatus !== 'changed' &&
      (d.deStatus === 'missing' || d.usStatus === 'missing')
  ).length;
  const visibleUncertainCount = actionableDiffs.filter(
    (d) =>
      d.deStatus !== 'changed' &&
      d.usStatus !== 'changed' &&
      d.deStatus !== 'missing' &&
      d.usStatus !== 'missing' &&
      (d.deStatus === 'uncertain' || d.usStatus === 'uncertain')
  ).length;

  const renderPriceStatusLabel = (
    status: PricingDiffItem['deStatus'],
    item: PricingDiffItem
  ) => {
    if (status === 'changed' && item.supersededBy) {
      return (
        <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-300">
          {lang === 'de' ? 'Abgelöst' : 'Superseded'}
        </span>
      );
    }
    if (status === 'changed') {
      return (
        <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300">
          {lang === 'de' ? 'Geändert' : 'Changed'}
        </span>
      );
    }
    if (status === 'missing' && item.replacesModel) {
      return (
        <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-violet-100 dark:bg-violet-900/60 text-violet-800 dark:text-violet-300">
          {lang === 'de' ? 'Übertragen' : 'Transfer'}
        </span>
      );
    }
    if (status === 'missing') {
      return (
        <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300">
          {lang === 'de' ? 'Fehlt' : 'Missing'}
        </span>
      );
    }
    if (status === 'uncertain') {
      return (
        <span className="px-1.5 py-0.5 rounded text-xs font-mono font-bold bg-violet-100 dark:bg-violet-900/60 text-violet-800 dark:text-violet-300">
          {lang === 'de' ? 'Prüfen' : 'Review'}
        </span>
      );
    }
    return null;
  };

  return (
    <div className="space-y-1.5">
      <div
        className={`px-2.5 py-1.5 rounded-lg border flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 ${
          visibleChangedCount > 0
            ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30'
            : visibleMissingCount > 0
            ? 'border-blue-300 dark:border-blue-800 bg-blue-50/70 dark:bg-blue-950/25'
            : visibleUncertainCount > 0
            ? 'border-violet-300 dark:border-violet-800 bg-violet-50/70 dark:bg-violet-950/25'
            : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/25'
        }`}
        title={roundCurrencyTokensInText(lang === 'de' ? report.summaryDe : report.summaryEn)}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {visibleChangedCount > 0 ? (
            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
          ) : visibleMissingCount > 0 ? (
            <AlertTriangle className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
          ) : visibleUncertainCount > 0 ? (
            <HelpCircle className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
          ) : (
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
          )}
          <span className="text-xs font-bold text-slate-900 dark:text-white whitespace-nowrap">
            {lang === 'de' ? 'Preise (DE)' : 'Prices (US)'}
          </span>
        </div>

        <div className="flex items-center gap-1 font-mono tabular-nums text-[11px] shrink-0 flex-wrap">
          {visibleChangedCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 font-bold">
              {visibleChangedCount} {lang === 'de' ? 'geändert' : 'changed'}
            </span>
          )}
          {visibleMissingCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300 font-bold">
              {visibleMissingCount} {lang === 'de' ? 'fehlt' : 'missing'}
            </span>
          )}
          {visibleUncertainCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-violet-100 dark:bg-violet-900/60 text-violet-800 dark:text-violet-300 font-bold">
              {visibleUncertainCount} {lang === 'de' ? 'unklar' : 'unclear'}
            </span>
          )}
          {ignoredRows.length > 0 && (
            <button
              type="button"
              onClick={() => setShowIgnored((prev) => !prev)}
              className="px-1.5 py-0.5 rounded bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700 font-bold cursor-pointer"
              title={
                lang === 'de'
                  ? 'Ignorierte Preis-Hinweise anzeigen / wiederherstellen'
                  : 'Show / restore ignored price alerts'
              }
            >
              {ignoredRows.length} ign.
            </button>
          )}
          <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-700 dark:text-emerald-300 font-bold">
            {report.unchangedCount} OK
          </span>
        </div>
      </div>

      {showIgnored && ignoredRows.length > 0 && (
        <div className="px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            {lang === 'de'
              ? 'Dauerhaft ignorierte Preis-Hinweise (Klick hebt Ignorier-Status wieder auf):'
              : 'Permanently ignored price alerts (click to restore):'}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ignoredRows.map((entry) => (
              <button
                key={entry.id}
                type="button"
                onClick={() => onUnignorePriceItem?.(entry.id)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:border-blue-400 hover:text-blue-700 dark:hover:text-blue-300 cursor-pointer"
                title={lang === 'de' ? 'Wieder anzeigen' : 'Restore'}
              >
                <RotateCcw className="w-2.5 h-2.5 shrink-0" />
                <span>{entry.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {actionableDiffs.length > 0 && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto max-h-[50dvh] sm:max-h-[340px] overflow-y-auto overscroll-contain">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-600 dark:text-slate-400">
                  <th className="py-1 px-2 w-7"></th>
                  <th className="py-1 px-2">{lang === 'de' ? 'Modell' : 'Model'}</th>
                  <th className="py-1 px-2">{lang === 'de' ? 'Labor · Tarif' : 'Lab · Plan'}</th>
                  <th className="py-1 px-2">{lang === 'de' ? 'Preis (DE)' : 'Price (US)'}</th>
                  <th className="py-1 px-2">{lang === 'de' ? 'Notiz' : 'Note'}</th>
                  {onIgnorePriceItem && <th className="py-1 px-2 w-8"></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {actionableDiffs.map((item) => {
                  const isChanged = item.deStatus === 'changed' || item.usStatus === 'changed';
                  const isUncertainOnly =
                    !isChanged &&
                    item.deStatus !== 'missing' &&
                    item.usStatus !== 'missing' &&
                    (item.deStatus === 'uncertain' || item.usStatus === 'uncertain');
                  const activeStatus = lang === 'de' ? item.deStatus : item.usStatus;
                  const activeCurrent = lang === 'de' ? item.currentDe : item.currentUs;
                  const activeLive = lang === 'de' ? item.liveDe : item.liveUs;
                  const otherStatus = lang === 'de' ? item.usStatus : item.deStatus;
                  const otherLabel = lang === 'de' ? 'US' : 'DE';
                  const otherCurrent = lang === 'de' ? item.currentUs : item.currentDe;
                  const otherLive = lang === 'de' ? item.liveUs : item.liveDe;
                  const reasonText = localizePriceReason(item.reason, lang);

                  return (
                    <tr
                      key={item.modelId}
                      className={
                        isChanged
                          ? 'bg-amber-50/45 dark:bg-amber-950/15'
                          : isUncertainOnly
                          ? 'bg-violet-50/40 dark:bg-violet-950/15'
                          : 'bg-white dark:bg-slate-900'
                      }
                    >
                      <td className="py-1 px-2 align-middle">
                        {isUncertainOnly ? (
                          <span
                            className="inline-flex items-center justify-center text-violet-500 dark:text-violet-400"
                            title={
                              lang === 'de'
                                ? 'Nur Prüfhinweis – wird nicht automatisch überschrieben'
                                : 'Review hint only — will not auto-overwrite'
                            }
                          >
                            <HelpCircle className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          <input
                            type="checkbox"
                            checked={Boolean(selectedPriceIds[item.modelId])}
                            onChange={() => onTogglePriceItem(item.modelId)}
                            className="rounded border-slate-300 text-blue-600 cursor-pointer"
                          />
                        )}
                      </td>
                      <td className="py-1 px-2 align-middle whitespace-nowrap">
                        <span className="font-semibold text-slate-900 dark:text-white">
                          {item.displayName}
                        </span>
                      </td>
                      <td className="py-1.5 px-3 align-middle whitespace-nowrap">
                        {(() => {
                          const normalizedLab =
                            (item.lab as string) === 'xAI' ? 'SpaceXSI' : item.lab;
                          return (
                            <span
                              className={`inline-block px-1.5 py-0.5 rounded text-xs font-bold ${
                                LAB_BADGE[normalizedLab] || LAB_BADGE.SpaceXSI
                              }`}
                            >
                              {normalizedLab}
                            </span>
                          );
                        })()}
                        {item.matchedPlanName && (
                          <span className="ml-1.5 text-xs text-slate-700 dark:text-slate-300">
                            {item.matchedPlanName === 'Tarif unklar' && lang === 'en'
                              ? 'Unclear tier'
                              : item.matchedPlanName.replace(
                                  /^(ChatGPT|Claude|Google AI|Grok|Kimi)\s+/i,
                                  ''
                                )}
                          </span>
                        )}
                      </td>
                      <td className="py-1.5 px-3 align-middle font-mono tabular-nums whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          {activeStatus === 'unchanged' ? (
                            <span className="text-slate-700 dark:text-slate-200">
                              {formatRegionalPriceCell(activeCurrent, lang)}
                            </span>
                          ) : activeStatus === 'uncertain' ? (
                            <>
                              <span className="text-slate-700 dark:text-slate-200">
                                {formatRegionalPriceCell(activeCurrent, lang)}
                              </span>
                              {renderPriceStatusLabel(activeStatus, item)}
                            </>
                          ) : (
                            <>
                              <span className="text-slate-600 dark:text-slate-400 line-through">
                                {formatRegionalPriceCell(activeCurrent, lang)}
                              </span>
                              <ArrowRight className="w-3 h-3 text-slate-600 dark:text-slate-400" />
                              <span className="font-bold text-slate-900 dark:text-white">
                                {formatRegionalPriceCell(activeLive, lang)}
                              </span>
                              {renderPriceStatusLabel(activeStatus, item)}
                            </>
                          )}
                          {otherStatus !== 'unchanged' && otherStatus !== 'uncertain' && (
                            <span
                              className="px-1 py-0.5 rounded text-[10px] font-mono bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300"
                              title={`${otherLabel}: ${otherCurrent || '—'} → ${otherLive || '—'}`}
                            >
                              +{otherLabel}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="py-1.5 px-3 align-middle max-w-[220px]">
                        <span
                          className="block truncate text-xs text-slate-600 dark:text-slate-400"
                          title={reasonText}
                        >
                          {reasonText}
                        </span>
                      </td>
                      {onIgnorePriceItem && (
                        <td className="py-1 px-2 align-middle text-right">
                          <button
                            type="button"
                            onClick={() => onIgnorePriceItem(item.modelId, item.displayName)}
                            className="p-1 rounded text-slate-400 hover:text-rose-600 hover:bg-rose-50 dark:hover:text-rose-300 dark:hover:bg-rose-950/40 cursor-pointer"
                            title={
                              lang === 'de'
                                ? 'Preis-Hinweis dauerhaft ignorieren (kann oben über „ign.“ wiederhergestellt werden)'
                                : 'Permanently ignore price alert (can be restored via "ign." above)'
                            }
                            aria-label={lang === 'de' ? 'Ignorieren' : 'Ignore'}
                          >
                            <EyeOff className="w-3.5 h-3.5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
});
