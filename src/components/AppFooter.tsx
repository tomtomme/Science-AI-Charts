import React from 'react';
import { FileSpreadsheet, Github, RefreshCw } from 'lucide-react';
import { GITHUB_REPO_URL } from '../data/rawCsvFallback';
import { LABS_SHEET_GID, MAIN_SHEET_GID } from '../data/sheetConstants';
import { LoadedDatasets } from '../services/dataService';
import { Language, TRANSLATIONS } from '../utils/i18n';
import { AuthorSocialSubtitle } from './AuthorSocialIcons';
import { Tooltip } from './Tooltip';

interface AppFooterProps {
  lang: Language;
  loadedData: LoadedDatasets;
  lastSyncedAt: Date | null;
  isSyncing: boolean;
  syncWarning?: string | null;
  onSync: () => void;
  activeSpreadsheetId: string;
}

export const AppFooter: React.FC<AppFooterProps> = React.memo(({
  lang,
  loadedData,
  lastSyncedAt,
  isSyncing,
  syncWarning,
  onSync,
  activeSpreadsheetId,
}) => {
  const t = TRANSLATIONS[lang];

  const formatSyncDate = (d: Date | null) => {
    if (!d) return '';
    return d.toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-US', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  };

  return (
    <footer className="mt-auto border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 sm:px-6 py-3">
      <div className="w-full max-w-[1720px] mx-auto flex flex-col sm:flex-row items-center justify-between gap-3 text-xs font-mono">
        {/* Left: Author / Social Links (Cell O1) */}
        <div className="flex flex-col items-center sm:items-start">
          <AuthorSocialSubtitle authorMeta={loadedData.headerMeta?.authorMeta} lang={lang} />
        </div>

        {/* Right: Sync, Unified Checker, Data Source Link & Code Source Link */}
        <div className="flex flex-wrap items-center justify-center sm:justify-end gap-2">
          {/* Sync */}
          <Tooltip
            title="Google Sheets Sync"
            badge={
              isSyncing
                ? t.syncingText
                : loadedData.dataSource === 'sheets_api'
                ? 'Sheets API'
                : loadedData.isLive
                ? 'CSV Live'
                : 'Fallback'
            }
            content={
              <div className="flex flex-col gap-1.5 text-xs">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-400 font-medium">{t.lastSync}</span>
                  <span className="font-mono text-emerald-400 font-bold">
                    {formatSyncDate(lastSyncedAt)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-3">
                  <span className="text-slate-400 font-medium">
                    {lang === 'de' ? 'Quelle:' : 'Source:'}
                  </span>
                  <span className="font-mono text-blue-300 font-semibold">
                    {loadedData.dataSource === 'sheets_api'
                      ? `Google Sheets API (${loadedData.activeSheetTitle || 'Live'})`
                      : loadedData.dataSource === 'csv'
                      ? 'Public CSV'
                      : 'Embedded Snapshot'}
                  </span>
                </div>
                {syncWarning && (
                  <div className="text-xs text-amber-400 border-t border-slate-700/60 pt-1 leading-normal">
                    {syncWarning}
                  </div>
                )}
                <div className="text-xs text-slate-400 border-t border-slate-700/60 pt-1 leading-normal">
                  {t.autoSyncNotice}
                </div>
              </div>
            }
            position="top"
            align="center"
            width="w-64"
          >
            <button
              type="button"
              onClick={onSync}
              disabled={isSyncing}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors cursor-pointer disabled:opacity-50"
              aria-label={t.syncButtonTitle}
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${
                  isSyncing
                    ? 'animate-spin text-blue-500'
                    : loadedData.dataSource === 'sheets_api'
                    ? 'text-emerald-500'
                    : ''
                }`}
              />
              <span>{isSyncing ? t.syncingText : 'Sync'}</span>
            </button>
          </Tooltip>

          {/* Chatbot Data Source Link */}
          <Tooltip
            content={
              lang === 'de'
                ? 'Google-Tabelle der Chatbot-Benchmarks öffnen'
                : 'Open Chatbot Benchmarks Google Sheet'
            }
            position="top"
            align="right"
            width="w-56"
          >
            <a
              href={`https://docs.google.com/spreadsheets/d/${activeSpreadsheetId}/edit?gid=${loadedData.activeSheetId ?? MAIN_SHEET_GID}#gid=${loadedData.activeSheetId ?? MAIN_SHEET_GID}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
              aria-label={
                lang === 'de'
                  ? 'Google-Tabelle der Chatbot-Benchmarks öffnen'
                  : 'Open Chatbot Benchmarks Google Sheet'
              }
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>{lang === 'de' ? 'Chatbot-Daten' : 'Chatbot Data'}</span>
            </a>
          </Tooltip>

          {/* AI Labs Data Source Link */}
          <Tooltip
            content={
              lang === 'de'
                ? 'Google-Tabelle der KI-Labore & Ökosystem-Matrix öffnen'
                : 'Open AI Labs & Ecosystem Matrix Google Sheet'
            }
            position="top"
            align="right"
            width="w-56"
          >
            <a
              href={`https://docs.google.com/spreadsheets/d/${activeSpreadsheetId}/edit?gid=${LABS_SHEET_GID}#gid=${LABS_SHEET_GID}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
              aria-label={
                lang === 'de'
                  ? 'Google-Tabelle der KI-Labore & Ökosystem-Matrix öffnen'
                  : 'Open AI Labs & Ecosystem Matrix Google Sheet'
              }
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>{lang === 'de' ? 'KI-Labor-Daten' : 'AI Lab Data'}</span>
            </a>
          </Tooltip>

          {/* Code Source Link */}
          <Tooltip content={t.githubRepoOpen} position="top" align="right" width="w-36">
            <a
              href={GITHUB_REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 transition-colors"
              aria-label={t.githubRepoOpen}
            >
              <Github className="w-3.5 h-3.5" />
              <span>{lang === 'de' ? 'Quellcode' : 'Code Source'}</span>
            </a>
          </Tooltip>
        </div>
      </div>
    </footer>
  );
});
