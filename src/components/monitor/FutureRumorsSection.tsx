import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Globe,
  RefreshCw,
  Save,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  PlusCircle,
  GitCompareArrows,
  Trash2,
  EyeOff,
  HelpCircle,
} from 'lucide-react';
import { CheckerRunButton } from './CheckerRowPrimitives';
import { ModelRecord, SheetColumnLayout } from '../../types';
import {
  FutureRumorConfidence,
  FutureRumorDiffUpdate,
  FutureRumorModel,
  FutureRumorsReport,
} from '../../types/futureRumors';
import { Language } from '../../utils/i18n';
import { toSafeHttpUrl } from '../../utils/urlSafety';
import {
  applyFutureRumorDiffUpdatesToSheet,
  applyLiveImputationToFutureRumor,
  deleteFutureRowFromSheet,
  fetchFutureRumorsJobStatus,
  findExistingFutureRowRange,
  hydrateFutureRumorsReport,
  resolveLabDefaultsForRumor,
  startFutureRumorsJobRequest,
  syncFutureModelRename,
  writeFutureRumorsToSheet,
} from '../../services/futureRumorsService';
import {
  DEFAULT_FUTURE_CORE_ANCHOR_KEYS,
  fitLiveImputationsFromRows,
} from '../../services/imputationSetupService';
import { GoogleSheetsApiError } from '../../services/googleSheetsService';
import type { FutureEstimatedScores } from '../../types/futureRumors';
import { TOP_LLM_RUMOR_SOURCES } from '../../data/futureRumorSources';

const CORE_ANCHOR_SET = new Set<keyof FutureEstimatedScores>(DEFAULT_FUTURE_CORE_ANCHOR_KEYS);

const FORECAST_BENCH_FIELDS: Array<{
  key: keyof FutureEstimatedScores;
  shortDe: string;
  shortEn: string;
}> = [
  { key: 'iq', shortDe: 'IQ', shortEn: 'IQ' },
  { key: 'nonHallucination', shortDe: 'Fakt.', shortEn: 'NonH' },
  { key: 'scienceKnowledge', shortDe: 'Wiss.', shortEn: 'Sci' },
  { key: 'integrity', shortDe: 'Integ.', shortEn: 'Integ' },
  { key: 'diagnostics', shortDe: 'Diag.', shortEn: 'Diag' },
  { key: 'excelAnalyst', shortDe: 'Excel', shortEn: 'Excel' },
  { key: 'gdpx', shortDe: 'GDPx', shortEn: 'GDPx' },
  { key: 'vals', shortDe: 'Vals', shortEn: 'Vals' },
];

type FutureEditableField = keyof Pick<
  FutureRumorModel,
  | 'modelName'
  | 'companyName'
  | 'expectedWindow'
  | 'estimatedReleaseDate'
  | 'storyline'
  | 'sourceUrl'
  | 'dePrice'
  | 'usPrice'
  | 'chatUrl'
  | 'apiUrl'
>;

type FutureUpdateEditableField = keyof Pick<
  FutureRumorDiffUpdate,
  | 'proposedModelName'
  | 'proposedCompanyName'
  | 'proposedReleaseDate'
  | 'proposedStoryline'
  | 'proposedDePrice'
  | 'proposedUsPrice'
  | 'proposedChatUrl'
  | 'proposedApiUrl'
>;

function isStealthText(...fields: Array<string | undefined | null>): boolean {
  return fields.some((f) => typeof f === 'string' && /\bstealth\b/i.test(f));
}

function isStealthExistingModel(m: ModelRecord): boolean {
  return isStealthText(
    m.displayName,
    m.name,
    m.companyName,
    m.creator,
    m.storyline,
    m.apiModelSource
  );
}

function isStealthDiffUpdate(upd: FutureRumorDiffUpdate, existing?: ModelRecord): boolean {
  return (
    (existing ? isStealthExistingModel(existing) : false) ||
    isStealthText(
      upd.existingModelName,
      upd.proposedModelName,
      upd.existingCompanyName,
      upd.proposedCompanyName,
      upd.existingStoryline,
      upd.proposedStoryline,
      upd.sourceName,
      upd.changeSummary
    )
  );
}

function isStealthNewRumor(item: FutureRumorModel): boolean {
  return (
    Boolean(item.isLiveStealth) ||
    isStealthText(
      item.modelName,
      item.companyName,
      item.storyline,
      item.sourceName,
      item.apiProviderSource
    )
  );
}

function renderStealthBadge() {
  return (
    <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-cyan-100 dark:bg-cyan-950/70 text-cyan-800 dark:text-cyan-200 border border-cyan-400/80 dark:border-cyan-600/80">
      <EyeOff className="w-2.5 h-2.5 shrink-0" />
      <span>Stealth</span>
    </span>
  );
}

function renderConfidenceBadge(conf: FutureRumorConfidence, isDe: boolean) {
  if (conf === 'high') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/70">
        {isDe ? 'Starkes Indiz' : 'High Signal'}
      </span>
    );
  }
  if (conf === 'medium') {
    return (
      <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-800/70">
        {isDe ? 'Plausibel' : 'Medium'}
      </span>
    );
  }
  return (
    <span className="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase tracking-wide bg-violet-100 dark:bg-violet-950/60 text-violet-700 dark:text-violet-300 border border-violet-200 dark:border-violet-800/70">
      {isDe ? 'Spekulativ' : 'Speculative'}
    </span>
  );
}

interface FutureDiffRowCardProps {
  upd: FutureRumorDiffUpdate;
  checked: boolean;
  isDe: boolean;
  isStealth: boolean;
  onToggleSelect: (id: string, checked: boolean) => void;
  onFieldChange: (id: string, field: FutureUpdateEditableField, value: string) => void;
}

const FutureDiffRowCard: React.FC<FutureDiffRowCardProps> = React.memo(
  ({ upd, checked, isDe, isStealth, onToggleSelect, onFieldChange }) => {
    const safeUrl = toSafeHttpUrl(upd.sourceUrl);
    return (
      <div
        className={`rounded-md p-2 ${
          isStealth
            ? checked
              ? 'border-2 border-dashed bg-cyan-50/55 dark:bg-cyan-950/25 border-cyan-500/85 dark:border-cyan-400/75'
              : 'border-2 border-dashed bg-slate-50/70 dark:bg-slate-950/40 border-cyan-300/70 dark:border-cyan-800/60 opacity-65'
            : checked
            ? 'border bg-amber-50/50 dark:bg-amber-950/20 border-amber-300/90 dark:border-amber-800/70'
            : 'border bg-slate-50/70 dark:bg-slate-950/40 border-slate-200 dark:border-slate-800 opacity-60'
        }`}
      >
        <div className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => onToggleSelect(upd.id, e.target.checked)}
            className={`mt-1 rounded border-slate-300 cursor-pointer shrink-0 ${
              isStealth ? 'accent-cyan-600' : 'accent-amber-600'
            }`}
            aria-label={upd.existingModelName}
          />
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5 text-xs">
              <span
                className={`font-mono text-[10px] px-1.5 py-0.5 rounded font-bold ${
                  isStealth
                    ? 'bg-cyan-100 dark:bg-cyan-900/60 text-cyan-800 dark:text-cyan-200'
                    : 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200'
                }`}
              >
                #{upd.sheetRowNumber}
              </span>
              <span className="font-bold text-slate-900 dark:text-white">
                {upd.existingModelName}
              </span>
              {isStealth && renderStealthBadge()}
              {renderConfidenceBadge(upd.confidence, isDe)}
              <span className="text-[11px] text-amber-800 dark:text-amber-300">
                {upd.changeSummary}
              </span>
              {safeUrl && (
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                >
                  <span>{upd.sourceName}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5 text-[11px]">
              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                  <span>{isDe ? 'Name / Codename:' : 'Name / Codename:'}</span>
                  {upd.changedFields.includes('modelName') && (
                    <span className="text-amber-700 dark:text-amber-300 font-mono truncate">
                      {upd.existingModelName} <ArrowRight className="inline w-2.5 h-2.5" />
                    </span>
                  )}
                </span>
                <input
                  type="text"
                  value={upd.proposedModelName}
                  onChange={(e) => onFieldChange(upd.id, 'proposedModelName', e.target.value)}
                  className="px-1.5 py-0.5 text-xs font-semibold bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white"
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                  <span>{isDe ? 'Hersteller:' : 'Company:'}</span>
                  {upd.changedFields.includes('companyName') && (
                    <span className="text-amber-700 dark:text-amber-300 font-mono truncate">
                      {upd.existingCompanyName || '—'} <ArrowRight className="inline w-2.5 h-2.5" />
                    </span>
                  )}
                </span>
                <input
                  type="text"
                  value={upd.proposedCompanyName}
                  onChange={(e) => onFieldChange(upd.id, 'proposedCompanyName', e.target.value)}
                  className="px-1.5 py-0.5 text-xs bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                />
              </label>

              <label className="flex flex-col gap-0.5">
                <span className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                  <span>{isDe ? 'Datum:' : 'Date:'}</span>
                  {upd.changedFields.includes('estimatedReleaseDate') && (
                    <span className="text-amber-700 dark:text-amber-300 font-mono">
                      {upd.existingReleaseDate || '—'} <ArrowRight className="inline w-2.5 h-2.5" />
                    </span>
                  )}
                </span>
                <input
                  type="date"
                  value={upd.proposedReleaseDate}
                  onChange={(e) => onFieldChange(upd.id, 'proposedReleaseDate', e.target.value)}
                  className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                />
              </label>
            </div>

            <input
              type="text"
              value={upd.proposedStoryline}
              onChange={(e) => onFieldChange(upd.id, 'proposedStoryline', e.target.value)}
              className="w-full px-1.5 py-0.5 text-[11px] bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200"
              aria-label="Updated storyline"
            />

            {(upd.changedFields.includes('dePrice') ||
              upd.changedFields.includes('usPrice') ||
              upd.proposedDePrice ||
              upd.proposedUsPrice) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                    <span>{isDe ? 'Preis DE:' : 'DE Price:'}</span>
                    {upd.changedFields.includes('dePrice') && (
                      <span className="text-amber-700 dark:text-amber-300 font-mono">
                        {upd.existingDePrice || '—'} <ArrowRight className="inline w-2.5 h-2.5" />
                      </span>
                    )}
                  </span>
                  <input
                    type="text"
                    value={upd.proposedDePrice ?? ''}
                    placeholder={isDe ? 'z. B. 14-22€ (leer = frei)' : 'e.g. 14-22€ (blank = free)'}
                    onChange={(e) => onFieldChange(upd.id, 'proposedDePrice', e.target.value)}
                    className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                  />
                </label>
                <label className="flex flex-col gap-0.5">
                  <span className="text-[10px] text-slate-500 dark:text-slate-400 inline-flex items-center gap-1">
                    <span>{isDe ? 'Preis US:' : 'US Price:'}</span>
                    {upd.changedFields.includes('usPrice') && (
                      <span className="text-amber-700 dark:text-amber-300 font-mono">
                        {upd.existingUsPrice || '—'} <ArrowRight className="inline w-2.5 h-2.5" />
                      </span>
                    )}
                  </span>
                  <input
                    type="text"
                    value={upd.proposedUsPrice ?? ''}
                    placeholder={isDe ? 'z. B. $17-20 (leer = frei)' : 'e.g. $17-20 (blank = free)'}
                    onChange={(e) => onFieldChange(upd.id, 'proposedUsPrice', e.target.value)}
                    className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                  />
                </label>
              </div>
            )}

            {(upd.changedFields.includes('chatUrl') ||
              upd.changedFields.includes('apiUrl') ||
              upd.proposedChatUrl ||
              upd.proposedApiUrl) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <input
                  type="url"
                  value={upd.proposedChatUrl ?? ''}
                  placeholder="Chat URL"
                  onChange={(e) => onFieldChange(upd.id, 'proposedChatUrl', e.target.value)}
                  className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                />
                <input
                  type="url"
                  value={upd.proposedApiUrl ?? ''}
                  placeholder="API URL"
                  onChange={(e) => onFieldChange(upd.id, 'proposedApiUrl', e.target.value)}
                  className="px-1.5 py-0.5 text-[11px] font-mono bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-800 dark:text-slate-100"
                />
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
);
FutureDiffRowCard.displayName = 'FutureDiffRowCard';

interface FutureNewModelCardProps {
  item: FutureRumorModel;
  idx: number;
  checked: boolean;
  isDe: boolean;
  onToggleSelect: (id: string, checked: boolean) => void;
  onFieldChange: (id: string, field: FutureEditableField, value: string) => void;
  onScoreChange: (id: string, key: keyof FutureEstimatedScores, rawVal: string) => void;
}

const FutureNewModelCard: React.FC<FutureNewModelCardProps> = React.memo(
  ({ item, idx, checked, isDe, onToggleSelect, onFieldChange, onScoreChange }) => {
    const safeSourceUrl = toSafeHttpUrl(item.sourceUrl);
    const isStealth = isStealthNewRumor(item);
    return (
      <div
        className={`rounded-md p-2 ${
          isStealth
            ? checked
              ? 'border-2 border-dashed bg-cyan-50/45 dark:bg-cyan-950/25 border-cyan-500/85 dark:border-cyan-400/75'
              : 'border-2 border-dashed bg-slate-50/70 dark:bg-slate-950/40 border-cyan-300/70 dark:border-cyan-800/60 opacity-65'
            : checked
            ? 'border bg-white dark:bg-slate-900 border-violet-300/80 dark:border-violet-800/70'
            : 'border bg-slate-50/70 dark:bg-slate-950/40 border-slate-200 dark:border-slate-800 opacity-60'
        }`}
      >
        <div className="flex items-start gap-2">
          <input
            type="checkbox"
            checked={checked}
            onChange={(e) => onToggleSelect(item.id, e.target.checked)}
            className={`mt-1 rounded border-slate-300 cursor-pointer shrink-0 ${
              isStealth ? 'accent-cyan-600' : 'accent-violet-600'
            }`}
            aria-label={item.modelName}
          />

          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10px] text-slate-400">+{idx + 1}</span>
              <span className="text-sm">{item.flag}</span>
              <input
                type="text"
                value={item.modelName}
                onChange={(e) => onFieldChange(item.id, 'modelName', e.target.value)}
                className="px-1.5 py-0.5 text-xs font-bold bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-900 dark:text-white w-36 sm:w-44"
                aria-label={isDe ? 'Modellname' : 'Model name'}
              />
              <input
                type="text"
                value={item.companyName}
                onChange={(e) => onFieldChange(item.id, 'companyName', e.target.value)}
                className="px-1.5 py-0.5 text-xs bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200 w-24 sm:w-28"
                aria-label={isDe ? 'Hersteller' : 'Company'}
              />
              <input
                type="date"
                value={item.estimatedReleaseDate}
                onChange={(e) => onFieldChange(item.id, 'estimatedReleaseDate', e.target.value)}
                title={isDe ? 'Geschätztes Erscheinungsdatum' : 'Estimated release date'}
                className="px-1.5 py-0.5 text-[11px] font-mono bg-violet-50 dark:bg-violet-950/40 border border-violet-200 dark:border-violet-800 rounded text-violet-800 dark:text-violet-200"
                aria-label={isDe ? 'Geschätztes Erscheinungsdatum' : 'Estimated release date'}
              />
              <input
                type="text"
                value={item.expectedWindow}
                onChange={(e) => onFieldChange(item.id, 'expectedWindow', e.target.value)}
                className="px-1.5 py-0.5 text-[11px] font-mono bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded text-slate-600 dark:text-slate-300 w-20"
                aria-label={isDe ? 'Zeitfenster' : 'Window'}
              />
              <input
                type="text"
                value={item.dePrice ?? ''}
                onChange={(e) => onFieldChange(item.id, 'dePrice', e.target.value)}
                placeholder={isDe ? 'DE € (frei)' : 'DE € (free)'}
                title={
                  isDe
                    ? 'Geschätzter DE-Monatspreis (leer = kostenlos)'
                    : 'Estimated DE monthly price (blank = free)'
                }
                className="px-1.5 py-0.5 text-[11px] font-mono bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 rounded text-emerald-800 dark:text-emerald-200 w-24"
                aria-label={isDe ? 'Geschätzter DE-Preis' : 'Estimated DE price'}
              />
              <input
                type="text"
                value={item.usPrice ?? ''}
                onChange={(e) => onFieldChange(item.id, 'usPrice', e.target.value)}
                placeholder={isDe ? 'US $ (frei)' : 'US $ (free)'}
                title={
                  isDe
                    ? 'Geschätzter US-Monatspreis (leer = kostenlos)'
                    : 'Estimated US monthly price (blank = free)'
                }
                className="px-1.5 py-0.5 text-[11px] font-mono bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/70 rounded text-emerald-800 dark:text-emerald-200 w-24"
                aria-label={isDe ? 'Geschätzter US-Preis' : 'Estimated US price'}
              />
              {item.estimatedNewScore !== null && (
                <span
                  className="px-1.5 py-0.5 rounded font-mono text-[11px] font-bold bg-slate-900 dark:bg-slate-200 text-slate-100 dark:text-slate-900 border border-slate-400/60 tabular-nums"
                  title={
                    item.forecastBasis
                      ? `${isDe ? 'Prognose-Basis' : 'Forecast basis'}: ${item.forecastBasis}`
                      : isDe
                      ? 'Prognostizierte Finale Punktzahl'
                      : 'Projected Final Score'
                  }
                >
                  ~{item.estimatedNewScore.toFixed(1)} Final
                </span>
              )}
              {isStealth && renderStealthBadge()}
              {renderConfidenceBadge(item.confidence, isDe)}
              {safeSourceUrl && (
                <a
                  href={safeSourceUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-blue-600 dark:text-blue-400 hover:underline shrink-0"
                >
                  <span>{item.sourceName}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>

            {/* Core anchors (bold Raw) + live-imputed dependent scores (italic Imp, manually overridable) */}
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-1 pt-0.5">
              {FORECAST_BENCH_FIELDS.map((bf) => {
                const val = item.estimatedScores?.[bf.key];
                const isCoreAnchor = CORE_ANCHOR_SET.has(bf.key);
                const isAnchoredRaw =
                  isCoreAnchor || Boolean(item.rawAnchorKeys?.includes(bf.key));
                return (
                  <label
                    key={bf.key}
                    className={`flex flex-col gap-0.5 rounded px-1 py-0.5 border ${
                      isCoreAnchor
                        ? 'bg-violet-100/70 dark:bg-violet-950/45 border-violet-300 dark:border-violet-700'
                        : isAnchoredRaw
                        ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300/80 dark:border-amber-700/70'
                        : 'bg-slate-50/70 dark:bg-slate-900/40 border-slate-200/80 dark:border-slate-800'
                    }`}
                  >
                    <span className="flex items-center justify-between gap-0.5 text-[9px] font-mono leading-none truncate">
                      <span
                        className={
                          isCoreAnchor
                            ? 'font-bold text-violet-800 dark:text-violet-200'
                            : 'font-semibold text-slate-600 dark:text-slate-400'
                        }
                      >
                        {isDe ? bf.shortDe : bf.shortEn}
                      </span>
                      {!isAnchoredRaw && (
                        <span className="text-[8px] text-slate-400 dark:text-slate-500">Imp</span>
                      )}
                    </span>
                    <input
                      type="number"
                      step="0.5"
                      value={val ?? ''}
                      onChange={(e) => onScoreChange(item.id, bf.key, e.target.value)}
                      className={`w-full text-[11px] font-mono bg-transparent focus:outline-hidden tabular-nums ${
                        isAnchoredRaw
                          ? 'font-semibold text-slate-900 dark:text-white'
                          : 'italic text-slate-600 dark:text-slate-300'
                      }`}
                      aria-label={`${item.modelName} ${bf.shortEn}`}
                    />
                  </label>
                );
              })}
            </div>

            {(item.isLiveStealth ||
              item.chatUrl ||
              item.apiUrl ||
              /stealth|unknown/i.test(item.companyName)) && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                <input
                  type="url"
                  value={item.chatUrl ?? ''}
                  placeholder="Chat URL"
                  onChange={(e) => onFieldChange(item.id, 'chatUrl', e.target.value)}
                  className="px-1.5 py-0.5 text-[11px] font-mono bg-cyan-50/50 dark:bg-cyan-950/25 border border-cyan-200/80 dark:border-cyan-800/60 rounded text-slate-800 dark:text-slate-100"
                  aria-label="Live Stealth Chat URL"
                />
                <input
                  type="url"
                  value={item.apiUrl ?? ''}
                  placeholder="API URL"
                  onChange={(e) => onFieldChange(item.id, 'apiUrl', e.target.value)}
                  className="px-1.5 py-0.5 text-[11px] font-mono bg-cyan-50/50 dark:bg-cyan-950/25 border border-cyan-200/80 dark:border-cyan-800/60 rounded text-slate-800 dark:text-slate-100"
                  aria-label="Live Stealth API URL"
                />
              </div>
            )}

            <input
              type="text"
              value={item.storyline}
              onChange={(e) => onFieldChange(item.id, 'storyline', e.target.value)}
              className="w-full px-1.5 py-0.5 text-[11px] bg-slate-50 dark:bg-slate-800/80 border border-slate-200 dark:border-slate-700 rounded text-slate-700 dark:text-slate-200"
              aria-label="Storyline"
            />

            {(item.forecastBasis || item.signals.length > 0) && (
              <div className="flex flex-wrap gap-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                {item.forecastBasis && (
                  <span className="px-1.5 py-0.5 rounded bg-violet-100/70 dark:bg-violet-950/50 text-violet-700 dark:text-violet-300 font-medium">
                    {item.forecastBasis}
                  </span>
                )}
                {item.signals.map((sig, sIdx) => (
                  <span key={sIdx} className="px-1.5 py-0.5 rounded bg-slate-100 dark:bg-slate-800/90">
                    · {sig}
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }
);
FutureNewModelCard.displayName = 'FutureNewModelCard';

interface FutureRumorsSectionProps {
  lang: Language;
  models: ModelRecord[];
  rawRows?: string[][];
  columnLayout?: SheetColumnLayout;
  firstReleasedHistoryRow: number;
  activeSpreadsheetId: string;
  activeSheetId?: number;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  onRefreshFromSheets?: () => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
}

export const FutureRumorsSection: React.FC<FutureRumorsSectionProps> = React.memo(
  ({
    lang,
    models,
    rawRows,
    columnLayout,
    firstReleasedHistoryRow,
    activeSpreadsheetId,
    activeSheetId,
    activeSheetTitle,
    accessToken,
    isSheetsConnected,
    onRefreshFromSheets,
    onSheetsAuthExpired,
    onWriteSuccess,
    onWriteError,
  }) => {
    const isDe = lang === 'de';
    const [isExpanded, setIsExpanded] = useState(false);
    const [showExistingInSheet, setShowExistingInSheet] = useState(false);
    const [showSources, setShowSources] = useState(false);
    const [isResearching, setIsResearching] = useState(false);
    const [jobProgressMessage, setJobProgressMessage] = useState<string | null>(null);
    const [researchError, setResearchError] = useState<string | null>(null);
    const [report, setReport] = useState<FutureRumorsReport | null>(null);
    const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const activeJobIdRef = useRef<string | null>(null);
    const isUnmountedRef = useRef(false);

    useEffect(() => {
      isUnmountedRef.current = false;
      return () => {
        isUnmountedRef.current = true;
        activeJobIdRef.current = null;
        if (pollTimerRef.current) {
          clearTimeout(pollTimerRef.current);
          pollTimerRef.current = null;
        }
      };
    }, []);
    const [editableModels, setEditableModels] = useState<FutureRumorModel[]>([]);
    const [selectedModelIds, setSelectedModelIds] = useState<Record<string, boolean>>({});
    const [editableUpdates, setEditableUpdates] = useState<FutureRumorDiffUpdate[]>([]);
    const [selectedUpdateIds, setSelectedUpdateIds] = useState<Record<string, boolean>>({});
    const [confirmingWrite, setConfirmingWrite] = useState(false);
    const [isWriting, setIsWriting] = useState(false);
    const [hasWrittenCurrentReport, setHasWrittenCurrentReport] = useState(false);
    const [pendingDeleteModel, setPendingDeleteModel] = useState<ModelRecord | null>(null);
    const [isDeletingRow, setIsDeletingRow] = useState(false);

    const existingFutureRange = useMemo(
      () =>
        findExistingFutureRowRange(
          models,
          firstReleasedHistoryRow,
          Math.max(36, columnLayout?.historyStartRow || 36)
        ),
      [models, firstReleasedHistoryRow, columnLayout?.historyStartRow]
    );

    const existingFutureModels = useMemo(
      () =>
        models
          .filter((m) => Boolean(m.isFuture))
          .sort((a, b) => (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999)),
      [models]
    );

    const selectedModels = useMemo(
      () =>
        editableModels.filter(
          (m) => selectedModelIds[m.id] && m.modelName.trim() && m.companyName.trim()
        ),
      [editableModels, selectedModelIds]
    );

    const selectedUpdates = useMemo(
      () => editableUpdates.filter((u) => selectedUpdateIds[u.id]),
      [editableUpdates, selectedUpdateIds]
    );

    const totalActionCount = selectedModels.length + selectedUpdates.length;

    const liveImputationCtx = useMemo(
      () =>
        isExpanded && rawRows && rawRows.length > 0
          ? fitLiveImputationsFromRows(rawRows, columnLayout)
          : null,
      [isExpanded, rawRows, columnLayout]
    );
    const liveImputationCtxRef = useRef(liveImputationCtx);
    liveImputationCtxRef.current = liveImputationCtx;

    const applyReportSnapshot = useCallback(
      (rawReport: FutureRumorsReport) => {
        const nextReport = hydrateFutureRumorsReport(rawReport, rawRows, columnLayout);
        const releasedOnly = models.filter((m) => !m.isFuture);
        const ctxForHydrate =
          liveImputationCtxRef.current ??
          (rawRows && rawRows.length > 0 ? fitLiveImputationsFromRows(rawRows, columnLayout) : null);
        const hydratedModels = nextReport.models.map((m) => {
          const defaults = resolveLabDefaultsForRumor(m, releasedOnly);
          return applyLiveImputationToFutureRumor(
            {
              ...m,
              dePrice: m.dePrice ?? defaults.dePrice,
              usPrice: m.usPrice ?? defaults.usPrice,
            },
            ctxForHydrate
          );
        });
        setReport(nextReport);
        setEditableModels(hydratedModels);
        setEditableUpdates(nextReport.updates || []);

        const initialModelSel: Record<string, boolean> = {};
        for (const m of hydratedModels) {
          initialModelSel[m.id] = true;
        }
        setSelectedModelIds(initialModelSel);

        const initialUpdateSel: Record<string, boolean> = {};
        for (const u of nextReport.updates || []) {
          initialUpdateSel[u.id] = true;
        }
        setSelectedUpdateIds(initialUpdateSel);
      },
      [columnLayout, models, rawRows]
    );

    const stopPolling = useCallback(() => {
      activeJobIdRef.current = null;
      if (pollTimerRef.current) {
        clearTimeout(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    }, []);

    const handleRunResearch = async () => {
      stopPolling();
      setIsExpanded(true);
      setIsResearching(true);
      setJobProgressMessage(
        isDe
          ? 'Starte Hintergrund-Recherche…'
          : 'Starting background research…'
      );
      setResearchError(null);
      setConfirmingWrite(false);
      setHasWrittenCurrentReport(false);

      try {
        const startedJob = await startFutureRumorsJobRequest(models, rawRows, columnLayout, 10);
        if (isUnmountedRef.current) return;

        const jobId = startedJob.jobId;
        activeJobIdRef.current = jobId;
        setJobProgressMessage(startedJob.progressMessage);
        if (startedJob.report) {
          applyReportSnapshot(startedJob.report);
        }

        let lastUpdatedAt = startedJob.updatedAt;
        let lastPhase = startedJob.phase;

        const pollNext = async () => {
          if (isUnmountedRef.current || activeJobIdRef.current !== jobId) return;
          try {
            const snapshot = await fetchFutureRumorsJobStatus(jobId);
            if (isUnmountedRef.current || activeJobIdRef.current !== jobId) return;

            setJobProgressMessage(snapshot.progressMessage);
            if (
              snapshot.report &&
              (snapshot.updatedAt !== lastUpdatedAt ||
                snapshot.phase !== lastPhase ||
                snapshot.status === 'completed')
            ) {
              applyReportSnapshot(snapshot.report);
              lastUpdatedAt = snapshot.updatedAt;
              lastPhase = snapshot.phase;
            }

            if (snapshot.status === 'completed') {
              stopPolling();
              setIsResearching(false);
              setJobProgressMessage(null);
              return;
            }
            if (snapshot.status === 'failed') {
              stopPolling();
              setIsResearching(false);
              setJobProgressMessage(null);
              setResearchError(
                snapshot.error ||
                  (isDe
                    ? 'Recherche der Gerüchteküche fehlgeschlagen.'
                    : 'Future rumors research failed.')
              );
              return;
            }

            pollTimerRef.current = setTimeout(() => {
              void pollNext();
            }, 2500);
          } catch (pollErr) {
            if (isUnmountedRef.current || activeJobIdRef.current !== jobId) return;
            stopPolling();
            setIsResearching(false);
            setJobProgressMessage(null);
            setResearchError(
              pollErr instanceof Error
                ? pollErr.message
                : isDe
                ? 'Statusabfrage der Hintergrund-Recherche fehlgeschlagen.'
                : 'Failed to poll background research status.'
            );
          }
        };

        pollTimerRef.current = setTimeout(() => {
          void pollNext();
        }, 2500);
      } catch (err) {
        if (isUnmountedRef.current) return;
        stopPolling();
        setIsResearching(false);
        setJobProgressMessage(null);
        setResearchError(
          err instanceof Error
            ? err.message
            : isDe
            ? 'Recherche der Gerüchteküche fehlgeschlagen.'
            : 'Future rumors research failed.'
        );
      }
    };

    const handleToggleModelSelect = useCallback((id: string, checked: boolean) => {
      setHasWrittenCurrentReport(false);
      setSelectedModelIds((prev) => ({ ...prev, [id]: checked }));
    }, []);

    const handleToggleUpdateSelect = useCallback((id: string, checked: boolean) => {
      setHasWrittenCurrentReport(false);
      setSelectedUpdateIds((prev) => ({ ...prev, [id]: checked }));
    }, []);

    const handleFieldChange = useCallback(
      (id: string, field: FutureEditableField, value: string) => {
        setHasWrittenCurrentReport(false);
        setEditableModels((prev) =>
          prev.map((item) => {
            if (item.id !== id) return item;
            if (field === 'modelName') {
              return syncFutureModelRename(item, value);
            }
            const updated: FutureRumorModel = { ...item, [field]: value };
            if (field === 'companyName') {
              return applyLiveImputationToFutureRumor(updated, liveImputationCtxRef.current);
            }
            return updated;
          })
        );
      },
      []
    );

    const handleUpdateFieldChange = useCallback(
      (id: string, field: FutureUpdateEditableField, value: string) => {
        setHasWrittenCurrentReport(false);
        setEditableUpdates((prev) =>
          prev.map((item) => (item.id === id ? { ...item, [field]: value } : item))
        );
      },
      []
    );

    const handleEstimatedScoreChange = useCallback(
      (id: string, key: keyof FutureEstimatedScores, rawVal: string) => {
        setHasWrittenCurrentReport(false);
        const cleaned = rawVal.trim().replace(',', '.');
        const parsed = cleaned === '' ? null : Number(cleaned);
        const validVal = parsed !== null && Number.isFinite(parsed) ? parsed : null;
        setEditableModels((prev) =>
          prev.map((item) => {
            if (item.id !== id) return item;
            const anchorSet = new Set<keyof FutureEstimatedScores>(
              item.rawAnchorKeys && item.rawAnchorKeys.length > 0
                ? item.rawAnchorKeys
                : DEFAULT_FUTURE_CORE_ANCHOR_KEYS
            );
            if (CORE_ANCHOR_SET.has(key)) {
              anchorSet.add(key);
            } else if (validVal !== null) {
              anchorSet.add(key);
            } else {
              anchorSet.delete(key);
            }
            const nextItem: FutureRumorModel = {
              ...item,
              rawAnchorKeys: Array.from(anchorSet),
              estimatedScores: {
                ...item.estimatedScores,
                [key]: validVal,
              },
            };
            return applyLiveImputationToFutureRumor(nextItem, liveImputationCtxRef.current);
          })
        );
      },
      []
    );

    const handleConfirmApply = async () => {
      if (!accessToken || !isSheetsConnected || activeSheetId === undefined || !columnLayout) {
        onWriteError(
          isDe
            ? 'Bitte zuerst oben mit Google Sheets verbinden.'
            : 'Please connect to Google Sheets first.'
        );
        return;
      }
      if (totalActionCount === 0) return;

      setIsWriting(true);
      setResearchError(null);
      try {
        const sheetTitle = activeSheetTitle || 'Sheet1';
        const summaryParts: string[] = [];

        // 1. Apply checked diff updates in-place on existing future rows (0 rows deleted!)
        //    and automatically re-sort the Future block chronologically whenever a date changed.
        let didReorderFutureBlock = false;
        if (selectedUpdates.length > 0) {
          const updRes = await applyFutureRumorDiffUpdatesToSheet({
            spreadsheetId: activeSpreadsheetId,
            sheetId: activeSheetId,
            sheetTitle,
            layout: columnLayout,
            updates: selectedUpdates,
            existingFutureRange,
            accessToken,
            rawRows,
          });
          didReorderFutureBlock = updRes.reorderedRowCount > 0;
          if (updRes.updatedRowCount > 0) {
            const sortSuffix = didReorderFutureBlock
              ? isDe
                ? `, nach Datum neu sortiert`
                : `, re-sorted by date`
              : '';
            summaryParts.push(
              isDe
                ? `${updRes.updatedRowCount} bestehende Zukunfts-Zeile(n) aktualisiert (${updRes.totalUpdatedCells} Zellen${sortSuffix})`
                : `updated ${updRes.updatedRowCount} existing future row(s) (${updRes.totalUpdatedCells} cells${sortSuffix})`
            );
          }
        }

        // 2. Insert checked NEW future models chronologically by date (newer higher up, non-destructive!)
        if (selectedModels.length > 0) {
          const updatedDateByRow = new Map<number, string>();
          for (const upd of selectedUpdates) {
            if (/^\d{4}-\d{2}-\d{2}$/.test((upd.proposedReleaseDate || '').trim())) {
              updatedDateByRow.set(upd.sheetRowNumber, upd.proposedReleaseDate.trim());
            }
          }
          let existingFutureRows = existingFutureModels
            .filter((m) => typeof m.sheetRowNumber === 'number')
            .map((m) => ({
              sheetRowNumber: m.sheetRowNumber as number,
              releaseDate:
                updatedDateByRow.get(m.sheetRowNumber as number) ||
                m.releaseDate ||
                m.expectedRelease ||
                null,
            }));

          if (didReorderFutureBlock && existingFutureRows.length > 1) {
            const sortedRowNums = existingFutureRows
              .map((r) => r.sheetRowNumber)
              .sort((a, b) => a - b);
            const sortedEntries = [...existingFutureRows].sort((a, b) => {
              const isoA = /^\d{4}-\d{2}-\d{2}$/.test(a.releaseDate || '') ? a.releaseDate : null;
              const isoB = /^\d{4}-\d{2}-\d{2}$/.test(b.releaseDate || '') ? b.releaseDate : null;
              if (!isoA && !isoB) return a.sheetRowNumber - b.sheetRowNumber;
              if (!isoA) return -1;
              if (!isoB) return 1;
              const cmp = isoB.localeCompare(isoA);
              return cmp !== 0 ? cmp : a.sheetRowNumber - b.sheetRowNumber;
            });
            existingFutureRows = sortedEntries.map((entry, idx) => ({
              sheetRowNumber: sortedRowNums[idx],
              releaseDate: entry.releaseDate,
            }));
          }

          const addRes = await writeFutureRumorsToSheet({
            spreadsheetId: activeSpreadsheetId,
            sheetId: activeSheetId,
            sheetTitle,
            layout: columnLayout,
            firstReleasedHistoryRow,
            existingFutureRange,
            existingFutureRows,
            replaceExisting: false,
            rumors: selectedModels,
            releasedModels: models.filter((m) => !m.isFuture),
            accessToken,
          });
          const rowsLabel =
            addRes.insertedRows.length <= 4
              ? addRes.insertedRows.join(', ')
              : `${addRes.insertedStartRow}–${addRes.insertedEndRow}`;
          summaryParts.push(
            isDe
              ? `${selectedModels.length} neue Zukunfts-Prognose(n) chronologisch in Zeile(n) ${rowsLabel} einsortiert`
              : `inserted ${selectedModels.length} new future forecast(s) chronologically at row(s) ${rowsLabel}`
          );
        }

        setConfirmingWrite(false);
        setHasWrittenCurrentReport(true);
        onWriteSuccess(
          summaryParts.length > 0
            ? isDe
              ? `Zukunfts-Modelle ergänzt (nichts gelöscht): ${summaryParts.join(' · ')}.`
              : `Future models updated (non-destructive): ${summaryParts.join(' · ')}.`
            : isDe
            ? 'Keine Änderungen zum Schreiben vorhanden.'
            : 'No changes to write.'
        );
        if (onRefreshFromSheets) {
          await onRefreshFromSheets();
        }
      } catch (err) {
        if (err instanceof GoogleSheetsApiError && err.isAuthError) {
          onSheetsAuthExpired?.();
        }
        const msg =
          err instanceof Error
            ? err.message
            : isDe
            ? 'Schreiben der Zukunfts-Modelle ins Sheet fehlgeschlagen.'
            : 'Failed to write future models to Sheet.';
        setResearchError(msg);
        onWriteError(msg);
      } finally {
        setIsWriting(false);
      }
    };

    const handleConfirmDeleteFutureRow = async () => {
      if (!pendingDeleteModel || typeof pendingDeleteModel.sheetRowNumber !== 'number') return;
      if (!accessToken || !isSheetsConnected || activeSheetId === undefined || !columnLayout) {
        onWriteError(
          isDe
            ? 'Bitte zuerst oben mit Google Sheets verbinden.'
            : 'Please connect to Google Sheets first.'
        );
        return;
      }

      const targetRow = pendingDeleteModel.sheetRowNumber;
      const targetName = pendingDeleteModel.displayName || pendingDeleteModel.name;
      setIsDeletingRow(true);
      setResearchError(null);
      try {
        await deleteFutureRowFromSheet({
          spreadsheetId: activeSpreadsheetId,
          sheetId: activeSheetId,
          sheetTitle: activeSheetTitle || 'Sheet1',
          layout: columnLayout,
          deleteRow1Based: targetRow,
          existingFutureRange,
          accessToken,
        });
        // Remove any stale diff card pointing to the deleted row and shift row refs below it
        setEditableUpdates((prev) =>
          prev
            .filter((u) => u.sheetRowNumber !== targetRow)
            .map((u) =>
              u.sheetRowNumber > targetRow
                ? { ...u, sheetRowNumber: u.sheetRowNumber - 1 }
                : u
            )
        );
        setPendingDeleteModel(null);
        onWriteSuccess(
          isDe
            ? `Zukunfts-Zeile #${targetRow} (${targetName}) gelöscht (Lookup-Tabelle blieb geschützt).`
            : `Deleted future row #${targetRow} (${targetName}; lookup table preserved).`
        );
        if (onRefreshFromSheets) {
          await onRefreshFromSheets();
        }
      } catch (err) {
        if (err instanceof GoogleSheetsApiError && err.isAuthError) {
          onSheetsAuthExpired?.();
        }
        const msg =
          err instanceof Error
            ? err.message
            : isDe
            ? `Löschen von Zeile #${targetRow} fehlgeschlagen.`
            : `Failed to delete row #${targetRow}.`;
        setResearchError(msg);
        onWriteError(msg);
      } finally {
        setIsDeletingRow(false);
      }
    };

    const existingFutureByRow = useMemo(() => {
      const map = new Map<number, ModelRecord>();
      for (const m of existingFutureModels) {
        if (typeof m.sheetRowNumber === 'number') {
          map.set(m.sheetRowNumber, m);
        }
      }
      return map;
    }, [existingFutureModels]);


    return (
      <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden w-full min-w-0 max-w-full">
        {/* Section Header */}
        <div className="px-2.5 py-2 bg-slate-50/90 dark:bg-slate-900/90 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 sm:gap-2 min-w-0 max-w-full">
          <button
            type="button"
            onClick={() => setIsExpanded((prev) => !prev)}
            className="flex items-center gap-1.5 text-left min-w-0 flex-1 cursor-pointer"
          >
            {isExpanded ? (
              <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            ) : (
              <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
            <Sparkles className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
            <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug truncate">
              {isDe ? 'Zukunfts-Modelle & Prognosen' : 'Future Models & Forecasts'}
            </span>
          </button>

          <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] min-w-0 max-w-full shrink-0">
            <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap">
              {existingFutureModels.length} {isDe ? 'überwacht' : 'tracked'}
            </span>
            <CheckerRunButton
              lang={lang}
              isRunning={isResearching}
              disabled={!accessToken || isWriting}
              title={
                !accessToken
                  ? isDe
                    ? 'Bitte zuerst mit Google anmelden'
                    : 'Sign in with Google first'
                  : undefined
              }
              onClick={() => void handleRunResearch()}
            />
          </div>
        </div>

        {/* Expanded Body */}
        {isExpanded && (
          <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 min-w-0 max-w-full overflow-hidden">
            <div className="p-2.5 space-y-2.5 min-w-0 max-w-full overflow-hidden">
            {/* Existing future models summary in Sheet (collapsed by default, with Stealth highlight + safe row deletion) */}
            {existingFutureModels.length > 0 && (
              <div className="space-y-1.5">
                <div className="text-[11px] text-slate-600 dark:text-slate-400 bg-white/70 dark:bg-slate-900/50 rounded-md border border-slate-200/80 dark:border-slate-800 overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowExistingInSheet((prev) => !prev)}
                    aria-expanded={showExistingInSheet}
                    className="w-full px-2 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/50 cursor-pointer"
                  >
                    <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700 dark:text-slate-300">
                      {showExistingInSheet ? (
                        <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                      )}
                      <span>
                        {isDe
                          ? `Bisherige Modelle im Sheet (${existingFutureModels.length})`
                          : `Existing models in Sheet (${existingFutureModels.length})`}
                      </span>
                    </span>
                    <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                      {showExistingInSheet
                        ? isDe
                          ? 'Einklappen'
                          : 'Hide'
                        : isDe
                        ? 'Anzeigen'
                        : 'Show'}
                    </span>
                  </button>
                  {showExistingInSheet && (
                    <div className="px-2 pb-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70 flex flex-wrap items-center gap-1.5">
                      {existingFutureModels.map((m) => {
                        const isStealth = isStealthExistingModel(m);
                        const isPendingDel = pendingDeleteModel?.id === m.id;
                        return (
                          <span
                            key={m.id}
                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono text-[10px] ${
                              isPendingDel
                                ? 'border-2 border-rose-500 bg-rose-50 dark:bg-rose-950/60 text-rose-800 dark:text-rose-200'
                                : isStealth
                                ? 'border border-dashed border-cyan-500/90 dark:border-cyan-400/80 bg-cyan-50/90 dark:bg-cyan-950/55 text-cyan-900 dark:text-cyan-200'
                                : 'bg-violet-100/80 dark:bg-violet-950/60 text-violet-800 dark:text-violet-200'
                            }`}
                          >
                            {isStealth && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] font-sans font-bold uppercase px-1 py-0 rounded bg-cyan-200/80 dark:bg-cyan-900/80 text-cyan-900 dark:text-cyan-100">
                                <EyeOff className="w-2.5 h-2.5 shrink-0" />
                                Stealth
                              </span>
                            )}
                            <span className="inline-flex items-center gap-1">
                              {m.flag && m.flag !== '🌐' ? (
                                <span>{m.flag}</span>
                              ) : !isStealth ? (
                                <HelpCircle
                                  className="w-2.5 h-2.5 shrink-0 text-slate-400 dark:text-slate-500"
                                  aria-label={isDe ? 'Herkunft unbekannt' : 'Unknown origin'}
                                />
                              ) : null}
                              <span>
                                {m.displayName}
                                {m.releaseDate ? ` ${m.releaseDate}` : ''}
                                {m.sheetRowNumber ? ` #${m.sheetRowNumber}` : ''}
                              </span>
                            </span>
                            {typeof m.sheetRowNumber === 'number' && (
                              <button
                                type="button"
                                disabled={isDeletingRow || isWriting}
                                onClick={() =>
                                  setPendingDeleteModel((prev) => (prev?.id === m.id ? null : m))
                                }
                                title={
                                  isDe
                                    ? `Zeile #${m.sheetRowNumber} (${m.displayName}) aus dem Sheet löschen`
                                    : `Delete row #${m.sheetRowNumber} (${m.displayName}) from Sheet`
                                }
                                aria-label={
                                  isDe
                                    ? `${m.displayName} löschen`
                                    : `Delete ${m.displayName}`
                                }
                                className="ml-0.5 p-0.5 rounded hover:bg-rose-200/80 dark:hover:bg-rose-900/70 text-slate-500 hover:text-rose-700 dark:text-slate-400 dark:hover:text-rose-300 cursor-pointer disabled:opacity-40"
                              >
                                <Trash2 className="w-2.5 h-2.5" />
                              </button>
                            )}
                          </span>
                        );
                      })}
                    </div>
                  )}
                </div>

                {pendingDeleteModel && typeof pendingDeleteModel.sheetRowNumber === 'number' && (
                  <div className="rounded-md border border-rose-300 dark:border-rose-800 bg-rose-50/90 dark:bg-rose-950/40 px-2.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="text-rose-900 dark:text-rose-200">
                      <span className="font-bold">
                        {isDe
                          ? `Zeile #${pendingDeleteModel.sheetRowNumber} (${pendingDeleteModel.displayName}) endgültig löschen?`
                          : `Permanently delete row #${pendingDeleteModel.sheetRowNumber} (${pendingDeleteModel.displayName})?`}
                      </span>{' '}
                      <span className="text-[11px] text-rose-700 dark:text-rose-300">
                        {isDe
                          ? 'Die Favicon-/Link-Lookup-Tabelle bleibt geschützt.'
                          : 'The Favicon/Link lookup table stays protected.'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isDeletingRow}
                        onClick={() => setPendingDeleteModel(null)}
                        className="px-2 py-1 rounded text-[11px] font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                      >
                        {isDe ? 'Abbrechen' : 'Cancel'}
                      </button>
                      {isSheetsConnected && accessToken ? (
                        <button
                          type="button"
                          disabled={isDeletingRow}
                          onClick={() => void handleConfirmDeleteFutureRow()}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-rose-600 hover:bg-rose-700 text-white text-[11px] font-bold cursor-pointer disabled:opacity-55"
                        >
                          <Trash2 className="w-3 h-3" />
                          <span>
                            {isDeletingRow
                              ? isDe
                                ? 'Lösche…'
                                : 'Deleting…'
                              : isDe
                              ? 'Jetzt löschen'
                              : 'Confirm Delete'}
                          </span>
                        </button>
                      ) : (
                        <span className="text-[11px] font-medium text-amber-700 dark:text-amber-300">
                          {isDe ? 'Zuerst oben mit Sheets verbinden' : 'Connect Google Sheets above first'}
                        </span>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}

            {isResearching && jobProgressMessage && (
              <div className="flex items-center gap-2 rounded-md border border-violet-300/90 dark:border-violet-800/80 bg-violet-50/90 dark:bg-violet-950/35 px-2.5 py-2 text-[11px] text-violet-900 dark:text-violet-200">
                <RefreshCw className="w-3.5 h-3.5 shrink-0 animate-spin text-violet-600 dark:text-violet-400" />
                <span>{jobProgressMessage}</span>
              </div>
            )}

            {researchError && (
              <div className="flex items-start gap-2 rounded-md border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 px-2.5 py-2 text-xs text-rose-700 dark:text-rose-300">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{researchError}</span>
              </div>
            )}

            {report?.warnings && report.warnings.length > 0 && (
              <div className="space-y-1">
                {report.warnings.map((w, idx) => (
                  <div
                    key={idx}
                    className="flex items-start gap-2 rounded-md border border-amber-300 dark:border-amber-800/80 bg-amber-50/90 dark:bg-amber-950/35 px-2.5 py-1.5 text-[11px] text-amber-900 dark:text-amber-200"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
                    <span>{w}</span>
                  </div>
                ))}
              </div>
            )}

            {/* Compact Linked Sources Bar (collapsed by default) */}
            <div className="rounded-md border border-slate-200/90 dark:border-slate-800 bg-white/80 dark:bg-slate-900/70 overflow-hidden text-[11px]">
              <button
                type="button"
                onClick={() => setShowSources((prev) => !prev)}
                aria-expanded={showSources}
                className="w-full px-2 py-1.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50/80 dark:hover:bg-slate-800/50 cursor-pointer"
              >
                <span className="inline-flex items-center gap-1.5 font-semibold text-slate-600 dark:text-slate-300 shrink-0">
                  {showSources ? (
                    <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                  )}
                  <Globe className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 shrink-0" />
                  <span>
                    {isDe
                      ? `Quellen (${(report?.sources || TOP_LLM_RUMOR_SOURCES).length})`
                      : `Sources (${(report?.sources || TOP_LLM_RUMOR_SOURCES).length})`}
                  </span>
                </span>
                <span className="font-mono text-[10px] text-slate-500 dark:text-slate-400 shrink-0">
                  {showSources
                    ? isDe
                      ? 'Einklappen'
                      : 'Hide'
                    : isDe
                    ? 'Anzeigen'
                    : 'Show'}
                </span>
              </button>
              {showSources && (
                <div className="px-2.5 pb-2 pt-1.5 border-t border-slate-200/70 dark:border-slate-800/70 flex flex-wrap items-center gap-1.5">
                  {(report?.sources || TOP_LLM_RUMOR_SOURCES).map((src) => {
                    const safeUrl = toSafeHttpUrl(src.url);
                    const hasLive = typeof src.signalCount === 'number' && src.signalCount > 0;
                    return safeUrl ? (
                      <a
                        key={src.id}
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={isDe ? src.descriptionDe : src.descriptionEn}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200 hover:border-violet-400 hover:text-violet-700 dark:hover:text-violet-300"
                      >
                        <span>{src.name}</span>
                        {hasLive && (
                          <span className="font-mono text-[10px] text-emerald-700 dark:text-emerald-400 font-semibold">
                            ({src.signalCount})
                          </span>
                        )}
                        <ExternalLink className="w-2.5 h-2.5 opacity-60 shrink-0" />
                      </a>
                    ) : (
                      <span
                        key={src.id}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700/80 bg-slate-50 dark:bg-slate-800/70 text-slate-700 dark:text-slate-200"
                      >
                        {src.name}
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Section 1: Concrete Diff Updates for EXISTING Future Models */}
            {report && (
              <div className="space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="inline-flex items-center gap-1.5 font-bold text-amber-800 dark:text-amber-300">
                    <GitCompareArrows className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isDe
                        ? `Diffs für bestehende Zukunfts-Modelle (${selectedUpdates.length}/${editableUpdates.length})`
                        : `Diffs for Existing Future Models (${selectedUpdates.length}/${editableUpdates.length})`}
                    </span>
                  </div>
                  {editableUpdates.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected = selectedUpdates.length === editableUpdates.length;
                        const next: Record<string, boolean> = {};
                        for (const u of editableUpdates) next[u.id] = !allSelected;
                        setHasWrittenCurrentReport(false);
                        setSelectedUpdateIds(next);
                      }}
                      className="text-amber-700 dark:text-amber-300 font-semibold hover:underline cursor-pointer"
                    >
                      {selectedUpdates.length === editableUpdates.length
                        ? isDe
                          ? 'Keine'
                          : 'None'
                        : isDe
                        ? 'Alle'
                        : 'All'}
                    </button>
                  )}
                </div>

                {editableUpdates.length === 0 ? (
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 bg-white/70 dark:bg-slate-900/50 rounded-md px-2.5 py-1.5 border border-slate-200/80 dark:border-slate-800">
                    {existingFutureModels.length > 0
                      ? isDe
                        ? `Alle ${existingFutureModels.length} bestehenden Zukunfts-Modelle im Sheet sind aktuell — keine neuen Änderungen bei Datum, Codename oder Gerüchtelage gefunden.`
                        : `All ${existingFutureModels.length} existing future models in the Sheet are up to date — no new date, codename, or rumor changes detected.`
                      : isDe
                      ? 'Noch keine bestehenden Zukunfts-Modelle im Sheet vorhanden.'
                      : 'No existing future models in the Sheet yet.'}
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {editableUpdates.map((upd) => (
                      <FutureDiffRowCard
                        key={upd.id}
                        upd={upd}
                        checked={Boolean(selectedUpdateIds[upd.id])}
                        isDe={isDe}
                        isStealth={isStealthDiffUpdate(upd, existingFutureByRow.get(upd.sheetRowNumber))}
                        onToggleSelect={handleToggleUpdateSelect}
                        onFieldChange={handleUpdateFieldChange}
                      />
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Section 2: Strictly NEW Future Models to Append */}
            {report && (
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="inline-flex items-center gap-1.5 font-bold text-violet-800 dark:text-violet-300">
                    <PlusCircle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isDe
                        ? `Neue Zukunfts-Modelle zum Ergänzen (${selectedModels.length}/${editableModels.length})`
                        : `New Future Models to Append (${selectedModels.length}/${editableModels.length})`}
                    </span>
                  </div>
                  {editableModels.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        const allSelected = selectedModels.length === editableModels.length;
                        const next: Record<string, boolean> = {};
                        for (const m of editableModels) next[m.id] = !allSelected;
                        setHasWrittenCurrentReport(false);
                        setSelectedModelIds(next);
                      }}
                      className="text-violet-700 dark:text-violet-300 font-semibold hover:underline cursor-pointer"
                    >
                      {selectedModels.length === editableModels.length
                        ? isDe
                          ? 'Keine'
                          : 'None'
                        : isDe
                        ? 'Alle'
                        : 'All'}
                    </button>
                  )}
                </div>

                {editableModels.length === 0 ? (
                  <div className="text-[11px] text-slate-600 dark:text-slate-400 bg-white/70 dark:bg-slate-900/50 rounded-md px-2.5 py-1.5 border border-slate-200/80 dark:border-slate-800">
                    {isDe
                      ? `Keine weiteren neuen Zukunfts-Modelle über die bestehenden ${existingFutureModels.length} hinaus gefunden.`
                      : `No additional new future models found beyond the ${existingFutureModels.length} already in the Sheet.`}
                  </div>
                ) : (
                  <div className="space-y-2 max-h-[55dvh] sm:max-h-[420px] overflow-y-auto overscroll-contain pr-0.5">
                    {editableModels.map((item, idx) => (
                      <FutureNewModelCard
                        key={item.id}
                        item={item}
                        idx={idx}
                        checked={Boolean(selectedModelIds[item.id])}
                        isDe={isDe}
                        onToggleSelect={handleToggleModelSelect}
                        onFieldChange={handleFieldChange}
                        onScoreChange={handleEstimatedScoreChange}
                      />
                    ))}
                  </div>
                )}

                {/* Unified Non-Destructive Write Confirmation Bar */}
                {(totalActionCount > 0 || hasWrittenCurrentReport) && (
                  isSheetsConnected && accessToken ? (
                    confirmingWrite && !hasWrittenCurrentReport ? (
                      <div className="rounded-md border border-emerald-300 dark:border-emerald-800 bg-emerald-50/80 dark:bg-emerald-950/30 p-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="text-xs font-bold text-emerald-900 dark:text-emerald-200">
                          {isDe
                            ? [
                                selectedUpdates.length > 0
                                  ? `${selectedUpdates.length} Diff(s)`
                                  : null,
                                selectedModels.length > 0
                                  ? `${selectedModels.length} neue Prognose(n)`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' + ') + ' schreiben?'
                            : [
                                selectedUpdates.length > 0
                                  ? `${selectedUpdates.length} diff(s)`
                                  : null,
                                selectedModels.length > 0
                                  ? `${selectedModels.length} new forecast(s)`
                                  : null,
                              ]
                                .filter(Boolean)
                                .join(' + ') + '?'}
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isWriting}
                            onClick={() => setConfirmingWrite(false)}
                            className="px-2.5 py-1 rounded text-xs font-semibold border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            {isDe ? 'Abbrechen' : 'Cancel'}
                          </button>
                          <button
                            type="button"
                            disabled={isWriting || hasWrittenCurrentReport}
                            onClick={() => void handleConfirmApply()}
                            className="inline-flex items-center gap-1.5 px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-55 disabled:cursor-not-allowed"
                          >
                            {isWriting ? (
                              <RefreshCw className="w-3.5 h-3.5" />
                            ) : (
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            )}
                            <span>
                              {isWriting
                                ? isDe
                                  ? 'Schreibe…'
                                  : 'Writing…'
                                : isDe
                                ? 'Jetzt ins Sheet schreiben'
                                : 'Confirm & Write to Sheet'}
                            </span>
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-center justify-end">
                        <button
                          type="button"
                          disabled={
                            totalActionCount === 0 ||
                            isWriting ||
                            isResearching ||
                            hasWrittenCurrentReport
                          }
                          onClick={() => setConfirmingWrite(true)}
                          className={
                            hasWrittenCurrentReport
                              ? 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-slate-300 dark:bg-slate-700 text-slate-600 dark:text-slate-300 text-xs font-bold cursor-not-allowed opacity-75'
                              : 'inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-45 disabled:cursor-not-allowed'
                          }
                        >
                          {hasWrittenCurrentReport ? (
                            <CheckCircle2 className="w-3.5 h-3.5" />
                          ) : (
                            <Save className="w-3.5 h-3.5" />
                          )}
                          <span>
                            {hasWrittenCurrentReport
                              ? isDe
                                ? 'Ins Sheet geschrieben'
                                : 'Written to Sheet'
                              : isDe
                              ? [
                                  selectedUpdates.length > 0
                                    ? `${selectedUpdates.length} Diff(s) anwenden`
                                    : null,
                                  selectedModels.length > 0
                                    ? `${selectedModels.length} neue ergänzen`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' & ')
                              : [
                                  selectedUpdates.length > 0
                                    ? `Apply ${selectedUpdates.length} Diff(s)`
                                    : null,
                                  selectedModels.length > 0
                                    ? `Append ${selectedModels.length} New`
                                    : null,
                                ]
                                  .filter(Boolean)
                                  .join(' & ')}
                          </span>
                        </button>
                      </div>
                    )
                  ) : (
                    <div className="text-[11px] text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 rounded px-2.5 py-1.5">
                      {isDe
                        ? 'Google Sheets oben verbinden.'
                        : 'Connect Google Sheets above.'}
                    </div>
                  )
                )}
              </div>
            )}
            </div>
          </div>
        )}
      </div>
    );
  }
);

FutureRumorsSection.displayName = 'FutureRumorsSection';
