import React from 'react';
import { Loader2, RefreshCw, X } from 'lucide-react';
import { Language } from '../../utils/i18n';
import type { AuditBatchProgress } from '../../services/monitorApiClient';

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

export type CheckerProgressTone = 'indigo' | 'sky' | 'teal';

interface CheckerProgressBarProps {
  lang: Language;
  label: string;
  progress: AuditBatchProgress | null;
  tone?: CheckerProgressTone;
  centered?: boolean;
  onCancel?: () => void;
}

const PROGRESS_TONE_CLASSES: Record<
  CheckerProgressTone,
  { container: string; spinner: string; counter: string; track: string; bar: string }
> = {
  indigo: {
    container:
      'px-3 py-3 border-b border-slate-200/80 dark:border-slate-800/80 bg-indigo-50/40 dark:bg-indigo-950/20 text-indigo-800 dark:text-indigo-200',
    spinner: 'w-3.5 h-3.5 animate-spin shrink-0',
    counter: 'font-mono tabular-nums text-[10px] shrink-0 whitespace-nowrap',
    track: 'h-1 w-full rounded-full bg-indigo-200/70 dark:bg-indigo-900/60 overflow-hidden',
    bar: 'h-full bg-indigo-600 dark:bg-indigo-400 transition-all duration-300',
  },
  sky: {
    container: 'p-3 text-xs text-sky-700 dark:text-sky-300',
    spinner: 'w-3.5 h-3.5 animate-spin shrink-0',
    counter: 'font-mono tabular-nums text-[10px] shrink-0 whitespace-nowrap',
    track: 'h-1 w-full rounded-full bg-sky-200/70 dark:bg-sky-900/60 overflow-hidden',
    bar: 'h-full bg-sky-600 dark:bg-sky-400 transition-all duration-300',
  },
  teal: {
    container: 'p-3 text-xs text-teal-700 dark:text-teal-300',
    spinner: 'w-3.5 h-3.5 animate-spin shrink-0',
    counter: 'font-mono tabular-nums text-[10px] shrink-0 whitespace-nowrap',
    track: 'h-1 w-full rounded-full bg-teal-200/70 dark:bg-teal-900/60 overflow-hidden',
    bar: 'h-full bg-teal-600 dark:bg-teal-400 transition-all duration-300',
  },
};

export const CheckerProgressBar: React.FC<CheckerProgressBarProps> = ({
  lang,
  label,
  progress,
  tone = 'indigo',
  centered = false,
  onCancel,
}) => {
  const isDe = lang === 'de';
  const cls = PROGRESS_TONE_CLASSES[tone];
  const showBatch = Boolean(progress && progress.totalBatches > 1);
  const percent = showBatch && progress
    ? Math.round((progress.completedRows / Math.max(1, progress.totalRows)) * 100)
    : 0;

  return (
    <div
      className={
        centered
          ? 'py-4 px-2 space-y-2 text-slate-600 dark:text-slate-300'
          : `${cls.container} space-y-1.5`
      }
    >
      <div
        className={
          centered
            ? 'flex flex-wrap items-center justify-center gap-2 text-[11px]'
            : 'flex flex-wrap items-center justify-between gap-2 text-[11px]'
        }
      >
        <span className="flex items-center gap-1.5 min-w-0">
          <Loader2
            className={
              centered
                ? 'w-4 h-4 animate-spin text-indigo-600 dark:text-indigo-400 shrink-0'
                : cls.spinner
            }
          />
          <span className={centered ? 'text-center' : 'truncate'}>{label}</span>
        </span>
        <div className="flex items-center gap-2 shrink-0">
          {showBatch && progress && (
            <span
              className={
                centered
                  ? 'font-mono tabular-nums text-[10px] text-indigo-700 dark:text-indigo-300 whitespace-nowrap'
                  : cls.counter
              }
            >
              {progress.completedRows}/{progress.totalRows} · {isDe ? 'Paket' : 'Batch'}{' '}
              {Math.min(progress.completedBatches + 1, progress.totalBatches)}/{progress.totalBatches}
            </span>
          )}
          {onCancel && (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-300 dark:border-slate-600 bg-white/90 dark:bg-slate-900/90 hover:bg-rose-50 dark:hover:bg-rose-950/50 hover:border-rose-300 dark:hover:border-rose-700 text-slate-700 dark:text-slate-200 hover:text-rose-700 dark:hover:text-rose-300 text-[10px] font-semibold cursor-pointer whitespace-nowrap"
            >
              <X className="w-3 h-3 shrink-0" />
              <span>{isDe ? 'Abbrechen' : 'Cancel'}</span>
            </button>
          )}
        </div>
      </div>
      {showBatch && (
        <div
          className={
            centered
              ? 'h-1.5 w-full rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden'
              : cls.track
          }
        >
          <div className={cls.bar} style={{ width: `${percent}%` }} />
        </div>
      )}
    </div>
  );
};

export function getCheckerSourceBadgeMeta(
  source: string,
  isDe: boolean
): { label: string; className: string } {
  switch (source) {
    case 'aa_leaderboard':
      return {
        label: 'AA',
        className: 'bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-300',
      };
    case 'sheet_aa_tag':
      return {
        label: isDe ? 'AA-Tag' : 'AA Tag',
        className: 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300',
      };
    case 'aa_page':
      return {
        label: isDe ? 'AA-Seite' : 'AA Page',
        className: 'bg-violet-100 dark:bg-violet-900/50 text-violet-800 dark:text-violet-300',
      };
    case 'gdpx':
      return {
        label: 'GDPx',
        className: 'bg-cyan-100 dark:bg-cyan-900/50 text-cyan-800 dark:text-cyan-300',
      };
    case 'models_dev':
      return {
        label: 'models.dev',
        className: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300',
      };
    case 'openrouter':
      return {
        label: 'OpenRouter',
        className: 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300',
      };
    case 'openrouter_hf':
      return {
        label: 'OpenRouter/HF',
        className: 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300',
      };
    case 'huggingface':
      return {
        label: 'HF',
        className: 'bg-orange-100 dark:bg-orange-900/50 text-orange-800 dark:text-orange-300',
      };
    case 'hf_hub':
      return {
        label: 'HF Hub',
        className: 'bg-orange-100 dark:bg-orange-900/50 text-orange-800 dark:text-orange-300',
      };
    case 'hf_config':
      return {
        label: 'HF config',
        className: 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300',
      };
    case 'litellm':
      return {
        label: 'LiteLLM',
        className: 'bg-teal-100 dark:bg-teal-900/50 text-teal-800 dark:text-teal-300',
      };
    case 'sheet_lookup':
      return {
        label: 'Lookup',
        className: 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300',
      };
    case 'sheet_signal':
      return {
        label: isDe ? 'Tabelle' : 'Sheet',
        className: 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300',
      };
    case 'name_signal':
      return {
        label: 'Name',
        className: 'bg-cyan-100 dark:bg-cyan-900/50 text-cyan-800 dark:text-cyan-300',
      };
    case 'known_family':
      return {
        label: isDe ? 'Familie' : 'Family',
        className: 'bg-sky-100 dark:bg-sky-900/50 text-sky-800 dark:text-sky-300',
      };
    case 'existing_looped':
      return {
        label: 'Looped',
        className: 'bg-fuchsia-100 dark:bg-fuchsia-900/50 text-fuchsia-800 dark:text-fuchsia-300',
      };
    case 'provider_rule':
      return {
        label: isDe ? 'Regel' : 'Rule',
        className: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
      };
    case 'lab_policy':
      return {
        label: isDe ? 'Labor-Regel' : 'Lab policy',
        className: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
      };
    case 'pre_o1_era':
      return {
        label: '< 09/2024',
        className: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
      };
    case 'gemini_llm':
      return {
        label: isDe ? 'KI-Check' : 'AI check',
        className: 'bg-violet-100 dark:bg-violet-900/50 text-violet-800 dark:text-violet-300',
      };
    case 'estimated':
      return {
        label: isDe ? 'Vermutung ?' : 'Est. ?',
        className: 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300',
      };
    case 'sheet_fallback':
      return {
        label: isDe ? 'Bestand' : 'Sheet',
        className: 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300',
      };
    case 'unknown':
    default:
      return {
        label: isDe ? 'Offen' : 'Open',
        className: 'bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-400',
      };
  }
}
