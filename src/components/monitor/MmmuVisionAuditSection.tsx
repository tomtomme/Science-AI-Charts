import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  ExternalLink,
  EyeOff,
  Loader2,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { ModelRecord, SheetColumnLayout } from '../../types';
import { MmmuVisionAuditItem, MmmuVisionAuditReport } from '../../types/aaMonitor';
import { Language } from '../../utils/i18n';
import { requestMmmuVisionAudit } from '../../services/aaMonitorService';
import {
  applyCellsBoldFormatting,
  batchUpdateSheetCells,
  CellBoldSpec,
  CellUpdateSpec,
  columnIndexToA1,
  GoogleSheetsApiError,
  MAIN_SHEET_GID,
  quoteSheetTitle,
} from '../../services/googleSheetsService';
import { formatExactScore } from './monitorTypes';

interface MmmuVisionAuditSectionProps {
  lang: Language;
  models: ModelRecord[];
  rawRows?: string[][];
  columnLayout?: SheetColumnLayout;
  minHistoryRow: number;
  activeSpreadsheetId: string;
  activeSheetId?: number;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
}

export const MmmuVisionAuditSection: React.FC<MmmuVisionAuditSectionProps> = React.memo(({
  lang,
  models,
  rawRows,
  columnLayout,
  minHistoryRow,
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
  const [report, setReport] = useState<MmmuVisionAuditReport | null>(null);
  const [isAuditing, setIsAuditing] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [isWriting, setIsWriting] = useState(false);

  const colMmmuIdx = columnLayout?.colMmmuProOldRaw ?? columnLayout?.colMmmuProOld ?? 27;
  const colMmmuLetter = columnIndexToA1(colMmmuIdx);
  const sheetTitle = activeSheetTitle || 'Sheet1';

  useEffect(() => {
    if (!report) {
      setSelectedIds({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const item of report.items) {
      next[item.id] = true;
    }
    setSelectedIds(next);
  }, [report]);

  const selectedItems = useMemo(() => {
    if (!report) return [];
    return report.items.filter((item) => selectedIds[item.id]);
  }, [report, selectedIds]);

  const handleRunAudit = async () => {
    setIsAuditing(true);
    setAuditError(null);
    try {
      const nextReport = await requestMmmuVisionAudit(
        models,
        rawRows,
        columnLayout,
        minHistoryRow
      );
      setReport(nextReport);
    } catch (err) {
      setAuditError(
        err instanceof Error
          ? err.message
          : lang === 'de'
          ? 'MMMU-Pro Bild-Input-Audit fehlgeschlagen.'
          : 'MMMU-Pro image-input audit failed.'
      );
    } finally {
      setIsAuditing(false);
    }
  };

  const handleToggleAll = (checked: boolean) => {
    if (!report) return;
    const next: Record<string, boolean> = {};
    for (const item of report.items) {
      next[item.id] = checked;
    }
    setSelectedIds(next);
  };

  const handleWriteSelected = async () => {
    if (!accessToken || selectedItems.length === 0) return;
    setIsWriting(true);
    setAuditError(null);

    try {
      const quotedTitle = quoteSheetTitle(sheetTitle);
      const updates: CellUpdateSpec[] = selectedItems.map((item) => ({
        range: `${quotedTitle}!${colMmmuLetter}${item.sheetRowNumber}`,
        value: item.proposedMmmuPro,
      }));
      const res = await batchUpdateSheetCells(activeSpreadsheetId, updates, accessToken);

      const formatSpecs: CellBoldSpec[] = selectedItems.map((item) => ({
        row1Based: item.sheetRowNumber,
        col0Based: colMmmuIdx,
        bold: item.proposedBold,
        numberFormatPattern: item.proposedMmmuPro === 0 ? '0' : '0.0',
      }));
      await applyCellsBoldFormatting(
        activeSpreadsheetId,
        activeSheetId ?? MAIN_SHEET_GID,
        formatSpecs,
        accessToken
      );

      onWriteSuccess(
        lang === 'de'
          ? `MMMU-Pro Audit: ${res.totalUpdatedCells} Zellen in Spalte ${colMmmuLetter} aktualisiert.`
          : `MMMU-Pro Audit: Updated ${res.totalUpdatedCells} cells in column ${colMmmuLetter}.`
      );

      // Remove written rows immediately from the open report and refresh live Sheet data
      const writtenIdSet = new Set(selectedItems.map((i) => i.id));
      setReport((prev) => {
        if (!prev) return null;
        const remaining = prev.items.filter((i) => !writtenIdSet.has(i.id));
        return {
          ...prev,
          items: remaining,
          textOnlyNonzeroCount: remaining.filter((i) => i.category === 'text_only_nonzero').length,
          textOnlyBlankCount: remaining.filter((i) => i.category === 'text_only_blank').length,
          multimodalImputeCount: remaining.filter((i) => i.category === 'multimodal_blank_impute').length,
          measuredMismatchCount: remaining.filter((i) => i.category === 'measured_aa_mismatch').length,
        };
      });
      await onRefreshFromSheets(activeSpreadsheetId);
    } catch (err) {
      const isAuthExpired = err instanceof GoogleSheetsApiError && err.isAuthError;
      if (isAuthExpired) {
        onSheetsAuthExpired?.();
        onWriteError(
          lang === 'de'
            ? 'Google-Sheets-Sitzung abgelaufen. Bitte oben rechts erneut mit Google anmelden.'
            : 'Google Sheets session expired. Please sign in with Google again.'
        );
      } else {
        onWriteError(
          err instanceof Error
            ? err.message
            : lang === 'de'
            ? 'Konnte MMMU-Pro-Korrekturen nicht in Google Sheets schreiben.'
            : 'Failed to write MMMU-Pro corrections to Google Sheets.'
        );
      }
    } finally {
      setIsWriting(false);
    }
  };

  const renderCategoryBadge = (item: MmmuVisionAuditItem) => {
    switch (item.category) {
      case 'text_only_nonzero':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 shrink-0">
            <EyeOff className="w-2.5 h-2.5" />
            <span>{lang === 'de' ? 'Text-only' : 'Text-only'}</span>
          </span>
        );
      case 'text_only_blank':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 shrink-0">
            <EyeOff className="w-2.5 h-2.5" />
            <span>{lang === 'de' ? 'Leer · Text-only' : 'Blank · Text-only'}</span>
          </span>
        );
      case 'measured_aa_mismatch':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 shrink-0">
            <span>{lang === 'de' ? 'AA gemessen' : 'AA measured'}</span>
          </span>
        );
      case 'multimodal_blank_impute':
        return (
          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300 shrink-0">
            <Sparkles className="w-2.5 h-2.5" />
            <span>{lang === 'de' ? 'Imputation' : 'Imputed'}</span>
          </span>
        );
    }
  };

  const totalActionable = report?.items.length ?? 0;

  return (
    <div className="space-y-1.5">
      {/* Compact Header & Trigger Bar */}
      <div
        className={`px-2.5 py-1.5 rounded-lg border flex flex-wrap items-center justify-between gap-2 ${
          report
            ? totalActionable > 0
              ? 'border-amber-300 dark:border-amber-800 bg-amber-50/80 dark:bg-amber-950/30'
              : 'border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/25'
            : 'border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/60'
        }`}
      >
        <div className="flex items-center gap-1.5 min-w-0">
          {isAuditing ? (
            <RefreshCw className="w-3.5 h-3.5 text-violet-600 dark:text-violet-400 animate-spin shrink-0" />
          ) : report ? (
            totalActionable > 0 ? (
              <AlertTriangle className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
            ) : (
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            )
          ) : (
            <EyeOff className="w-3.5 h-3.5 text-slate-600 dark:text-slate-400 shrink-0" />
          )}
          <h3 className="text-xs font-bold text-slate-900 dark:text-white whitespace-nowrap">
            {lang === 'de'
              ? `MMMU-Pro Bild-Input-Audit (Spalte ${colMmmuLetter})`
              : `MMMU-Pro Image-Input Audit (Col ${colMmmuLetter})`}
          </h3>
          {isAuditing && (
            <span className="text-[11px] text-slate-600 dark:text-slate-400 truncate">
              · {lang === 'de' ? 'Prüfe alle AA-Modellseiten…' : 'Checking all AA model pages…'}
            </span>
          )}
          {report && !isAuditing && totalActionable === 0 && (
            <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-300 truncate">
              · {lang === 'de' ? `${report.totalAudited} geprüft — alle OK` : `${report.totalAudited} audited — all OK`}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 font-mono tabular-nums text-[11px] shrink-0 flex-wrap">
          {report && totalActionable > 1 && (
            <span className="inline-flex items-center gap-1 mr-0.5">
              <button
                type="button"
                onClick={() => handleToggleAll(true)}
                className="text-blue-700 dark:text-blue-400 hover:underline cursor-pointer"
              >
                {lang === 'de' ? 'Alle' : 'All'}
              </button>
              <span className="text-slate-400 dark:text-slate-600">·</span>
              <button
                type="button"
                onClick={() => handleToggleAll(false)}
                className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
              >
                {lang === 'de' ? 'Keine' : 'None'}
              </button>
            </span>
          )}

          {report && report.textOnlyNonzeroCount + report.textOnlyBlankCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/70 text-rose-800 dark:text-rose-300 font-bold">
              {report.textOnlyNonzeroCount + report.textOnlyBlankCount} → 0
            </span>
          )}
          {report && report.measuredMismatchCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300 font-bold">
              {report.measuredMismatchCount} AA
            </span>
          )}
          {report && report.multimodalImputeCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300 font-bold">
              {report.multimodalImputeCount} Imp.
            </span>
          )}

          <button
            type="button"
            disabled={isAuditing || isWriting}
            onClick={() => void handleRunAudit()}
            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-violet-300 dark:border-violet-700 bg-white dark:bg-slate-800 hover:bg-violet-50 dark:hover:bg-violet-950/50 text-violet-700 dark:text-violet-300 font-sans font-semibold text-[11px] transition-colors cursor-pointer disabled:opacity-50"
          >
            {isAuditing ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <RefreshCw className="w-3 h-3" />
            )}
            <span>
              {report
                ? lang === 'de'
                  ? 'Neu prüfen'
                  : 'Re-audit'
                : lang === 'de'
                ? 'Alle Modelle prüfen'
                : 'Audit All Models'}
            </span>
          </button>

          {isSheetsConnected && accessToken && selectedItems.length > 0 && (
            <button
              type="button"
              disabled={isWriting || isAuditing}
              onClick={() => void handleWriteSelected()}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:bg-emerald-400 text-white font-sans font-bold text-[11px] shadow-2xs transition-colors cursor-pointer"
            >
              {isWriting ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Save className="w-3 h-3" />
              )}
              <span>
                {lang === 'de'
                  ? `${selectedItems.length} in Spalte ${colMmmuLetter} schreiben`
                  : `Write ${selectedItems.length} to Col ${colMmmuLetter}`}
              </span>
            </button>
          )}
        </div>
      </div>

      {auditError && (
        <div className="px-2.5 py-1.5 rounded-lg border border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-xs">
          {auditError}
        </div>
      )}

      {report && report.items.length > 0 && (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 overflow-hidden">
          <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead className="sticky top-0 z-10">
                <tr className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 font-mono text-[11px] text-slate-700 dark:text-slate-300">
                  <th className="py-1 px-2 w-7"></th>
                  <th className="py-1 px-2 w-14">{lang === 'de' ? 'Zelle' : 'Cell'}</th>
                  <th className="py-1 px-2">{lang === 'de' ? 'Modell' : 'Model'}</th>
                  <th className="py-1 px-2">{lang === 'de' ? 'Typ / Grund' : 'Type / Reason'}</th>
                  <th className="py-1 px-2 text-right">{lang === 'de' ? 'Änderung' : 'Change'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/80 dark:divide-slate-800/80">
                {report.items.map((item) => {
                  const checked = Boolean(selectedIds[item.id]);
                  return (
                    <tr
                      key={item.id}
                      className={
                        checked
                          ? 'bg-white dark:bg-slate-900/70'
                          : 'bg-slate-50/70 dark:bg-slate-950/40 opacity-60'
                      }
                    >
                      <td className="py-1 px-2 align-top">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setSelectedIds((prev) => ({ ...prev, [item.id]: !prev[item.id] }))
                          }
                          className="mt-0.5 rounded border-slate-300 text-violet-600 focus:ring-violet-500 cursor-pointer"
                        />
                      </td>
                      <td className="py-1 px-2 align-top font-mono text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                        {colMmmuLetter}
                        {item.sheetRowNumber}
                      </td>
                      <td className="py-1 px-2 align-top whitespace-nowrap">
                        <div className="flex items-center gap-1.5">
                          <span className="font-semibold text-slate-900 dark:text-white">
                            {item.displayName}
                          </span>
                          {item.aaSlug && (
                            <a
                              href={`https://artificialanalysis.ai/models/${item.aaSlug}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-violet-600 dark:text-violet-400 hover:underline inline-flex items-center"
                              title={`artificialanalysis.ai/models/${item.aaSlug}`}
                            >
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                        {item.caveatDe && (
                          <div className="text-[10px] text-amber-700 dark:text-amber-400 whitespace-normal max-w-[260px] leading-tight mt-0.5">
                            {lang === 'de' ? item.caveatDe : item.caveatEn}
                          </div>
                        )}
                      </td>
                      <td className="py-1 px-2 align-top">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {renderCategoryBadge(item)}
                          <span className="text-[11px] text-slate-600 dark:text-slate-400">
                            {lang === 'de' ? item.noteDe : item.noteEn}
                          </span>
                        </div>
                      </td>
                      <td className="py-1 px-2 align-top text-right font-mono tabular-nums whitespace-nowrap">
                        <span className="text-slate-500 dark:text-slate-400 line-through">
                          {item.currentMmmuPro !== null
                            ? formatExactScore(item.currentMmmuPro, lang, 1)
                            : '—'}
                        </span>
                        <ArrowRight className="w-2.5 h-2.5 inline-block mx-1 text-slate-400" />
                        <span
                          className={`${
                            item.proposedBold ? 'font-bold' : 'font-normal'
                          } ${
                            item.proposedMmmuPro === 0
                              ? 'text-rose-700 dark:text-rose-300'
                              : 'text-emerald-700 dark:text-emerald-300'
                          }`}
                        >
                          {formatExactScore(item.proposedMmmuPro, lang, item.proposedMmmuPro === 0 ? 0 : 1)}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {report && report.unmatchedPositive.length > 0 && (
        <div className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-[11px] text-slate-600 dark:text-slate-400">
          <span className="font-semibold text-slate-700 dark:text-slate-300">
            {lang === 'de'
              ? `Ohne AA-Modellseite (${report.unmatchedPositive.length}, unverändert): `
              : `No AA model page (${report.unmatchedPositive.length}, unchanged): `}
          </span>
          {report.unmatchedPositive
            .map((u) => `${u.displayName} (Z.${u.sheetRowNumber})`)
            .join(' · ')}
        </div>
      )}
    </div>
  );
});
