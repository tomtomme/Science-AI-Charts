import React from 'react';
import { RefreshCw } from 'lucide-react';
import { Language } from '../../utils/i18n';

export const CHECKER_RUN_BTN_CLASS =
  'inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-indigo-600 hover:bg-indigo-700 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-400 text-white font-sans text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0';

export const CHECKER_SECONDARY_BTN_CLASS =
  'inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-700 dark:text-slate-200 font-sans text-[11px] font-semibold cursor-pointer disabled:cursor-not-allowed whitespace-nowrap shrink-0';

export interface CheckerSourceEntry {
  label: string;
  url?: string;
}

interface CheckerSourcesBarProps {
  lang: Language;
  sources: CheckerSourceEntry[];
}

export const CheckerSourcesBar: React.FC<CheckerSourcesBarProps> = ({ lang, sources }) => {
  if (sources.length === 0) return null;
  return (
    <div className="px-2.5 py-1.5 border-b border-slate-200/80 dark:border-slate-800/80 bg-slate-50/70 dark:bg-slate-950/40 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] text-slate-600 dark:text-slate-400">
      <span className="font-semibold text-slate-700 dark:text-slate-300 shrink-0">
        {lang === 'de' ? 'Quellen:' : 'Sources:'}
      </span>
      {sources.map((src, idx) => (
        <React.Fragment key={`${src.label}-${idx}`}>
          {idx > 0 && <span className="text-slate-300 dark:text-slate-700">·</span>}
          {src.url ? (
            <a
              href={src.url}
              target="_blank"
              rel="noopener noreferrer"
              className="font-mono hover:text-indigo-600 dark:hover:text-indigo-400 hover:underline whitespace-nowrap"
            >
              {src.label}
            </a>
          ) : (
            <span className="font-mono whitespace-nowrap">{src.label}</span>
          )}
        </React.Fragment>
      ))}
    </div>
  );
};

interface CheckerRunButtonProps {
  lang: Language;
  isRunning?: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
}

export const CheckerRunButton: React.FC<CheckerRunButtonProps> = ({
  lang,
  isRunning = false,
  disabled = false,
  title,
  onClick,
}) => (
  <button
    type="button"
    disabled={isRunning || disabled}
    onClick={onClick}
    title={title}
    className={CHECKER_RUN_BTN_CLASS}
  >
    <RefreshCw className={`w-3 h-3 shrink-0 ${isRunning ? 'animate-spin' : ''}`} />
    <span>
      {isRunning
        ? lang === 'de'
          ? 'Prüfe…'
          : 'Checking…'
        : lang === 'de'
        ? 'Prüfen'
        : 'Check'}
    </span>
  </button>
);
