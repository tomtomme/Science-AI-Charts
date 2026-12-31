import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Loader2,
  MessageSquare,
  Save,
} from 'lucide-react';
import { CheckerProgressBar, CheckerRunButton, CheckerSourcesBar } from './CheckerRowPrimitives';
import { ModelRecord, SheetColumnLayout } from '../../types';
import type {
  ChatLinkAuditInputRow,
  ChatLinkAuditItem,
  ChatLinkAuditResponse,
} from '../../types/chatLinkAudit';
import { Language } from '../../utils/i18n';
import { isPaidApiConsoleChatLink } from '../../utils/priceFormat';
import {
  CHAT_LINK_AUDIT_BATCH_SIZE,
  requestHistoricalChatLinkAudit,
} from '../../services/chatLinkAuditService';
import type { AuditBatchProgress } from '../../services/monitorApiClient';
import {
  batchUpdateSheetCells,
  CellUpdateSpec,
  columnIndexToA1,
  formatCellRange,
  GoogleSheetsApiError,
} from '../../services/googleSheetsService';

interface HistoricalChatLinkAuditSectionProps {
  lang: Language;
  models: ModelRecord[];
  rawRows?: string[][];
  columnLayout?: SheetColumnLayout;
  activeSpreadsheetId: string;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  apiAvailable?: boolean;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  onSheetsAuthExpired?: () => void;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
}

function shortenUrlLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./i, '');
    const rest = `${parsed.pathname}${parsed.search}`.replace(/\/$/, '');
    const combined = rest ? `${host}${rest}` : host;
    return combined.length > 48 ? `${combined.slice(0, 45)}…` : combined;
  } catch {
    return url.length > 48 ? `${url.slice(0, 45)}…` : url;
  }
}

function isSafeHttpUrl(raw: string): boolean {
  return /^https?:\/\/[^\s<>"]+$/i.test(raw.trim());
}

export const HistoricalChatLinkAuditSection: React.FC<HistoricalChatLinkAuditSectionProps> =
  React.memo(
    ({
      lang,
      models,
      rawRows,
      columnLayout,
      activeSpreadsheetId,
      activeSheetTitle,
      accessToken,
      isSheetsConnected,
      apiAvailable = true,
      onRefreshFromSheets,
      onSheetsAuthExpired,
      onWriteSuccess,
      onWriteError,
    }) => {
      const isDe = lang === 'de';
      const colChatLink = columnLayout?.colChatLink ?? 15;
      const colChatLetter = columnIndexToA1(colChatLink);

      // Identify all non-future, currently unpriced rows whose Chat-Link is a paid console / paid OpenRouter link
      const candidateRows = useMemo<ChatLinkAuditInputRow[]>(() => {
        const list: ChatLinkAuditInputRow[] = [];
        const seen = new Set<number>();

        for (const m of models) {
          if (m.isFuture) continue;
          if (m.isPaid) continue;
          const rowNum = m.sheetRowNumber;
          if (typeof rowNum !== 'number' || rowNum < 3 || seen.has(rowNum)) continue;

          const rawCell = (rawRows?.[rowNum - 1]?.[colChatLink] || '').trim();
          const effectiveChatLink = (m.chatLink || rawCell || '').trim();
          const isConsole =
            m.isPaidApiOrConsoleOnly ||
            isPaidApiConsoleChatLink(rawCell || effectiveChatLink, effectiveChatLink);
          if (!isConsole || !effectiveChatLink) continue;

          seen.add(rowNum);
          list.push({
            sheetRowNumber: rowNum,
            displayName: m.displayName || m.name,
            companyName: m.companyName || '',
            releaseDate: m.releaseDate || '',
            currentChatLink: effectiveChatLink,
            apiLink: m.apiLink || '',
            storyline: m.storyline || '',
            era: m.era || '',
          });
        }

        return list.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
      }, [models, rawRows, colChatLink]);

      const totalMonitoredCount = useMemo(
        () => models.filter((m) => !m.isFuture && typeof m.sheetRowNumber === 'number' && m.sheetRowNumber >= 3).length,
        [models]
      );

      const [isExpanded, setIsExpanded] = useState(false);
      const [showKeepGroup, setShowKeepGroup] = useState(false);
      const [isAuditing, setIsAuditing] = useState(false);
      const [auditProgress, setAuditProgress] = useState<AuditBatchProgress | null>(null);
      const [auditError, setAuditError] = useState<string | null>(null);
      const [auditReport, setAuditReport] = useState<ChatLinkAuditResponse | null>(null);
      const [selectedRows, setSelectedRows] = useState<Record<number, boolean>>({});
      const [editedUrls, setEditedUrls] = useState<Record<number, string>>({});
      const [isWriting, setIsWriting] = useState(false);
      const abortControllerRef = useRef<AbortController | null>(null);

      // Keep audit report synced with live candidateRows (drops rows already fixed in Sheet)
      const activeCandidateRowNums = useMemo(
        () => new Set(candidateRows.map((c) => c.sheetRowNumber)),
        [candidateRows]
      );

      const visibleAuditItems = useMemo<ChatLinkAuditItem[]>(() => {
        if (!auditReport) return [];
        return auditReport.items.filter((item) =>
          activeCandidateRowNums.has(item.sheetRowNumber)
        );
      }, [auditReport, activeCandidateRowNums]);

      const switchItems = useMemo(
        () => visibleAuditItems.filter((i) => i.verdict === 'switch_to_free_chat'),
        [visibleAuditItems]
      );

      const keepItems = useMemo(
        () => visibleAuditItems.filter((i) => i.verdict === 'keep_paid_console'),
        [visibleAuditItems]
      );

      const selectedUpdates = useMemo(() => {
        const list: Array<{ item: ChatLinkAuditItem; targetUrl: string }> = [];
        for (const item of visibleAuditItems) {
          if (!selectedRows[item.sheetRowNumber]) continue;
          const url = (editedUrls[item.sheetRowNumber] ?? item.proposedChatUrl ?? '').trim();
          if (!isSafeHttpUrl(url)) continue;
          if (url === item.currentChatLink.trim()) continue;
          list.push({ item, targetUrl: url });
        }
        return list;
      }, [visibleAuditItems, selectedRows, editedUrls]);

      const handleRunAudit = async () => {
        if (candidateRows.length === 0 || isAuditing) return;
        const applyReport = (result: ChatLinkAuditResponse) => {
          setAuditReport(result);
          const nextSelected: Record<number, boolean> = {};
          const nextUrls: Record<number, string> = {};
          for (const item of result.items) {
            nextUrls[item.sheetRowNumber] = item.proposedChatUrl || '';
            if (
              item.verdict === 'switch_to_free_chat' &&
              isSafeHttpUrl(item.proposedChatUrl) &&
              item.confidence !== 'low'
            ) {
              nextSelected[item.sheetRowNumber] = true;
            }
          }
          setSelectedRows(nextSelected);
          setEditedUrls(nextUrls);
        };

        const controller = new AbortController();
        abortControllerRef.current = controller;

        setIsExpanded(true);
        setIsAuditing(true);
        setAuditProgress({
          completedRows: 0,
          totalRows: candidateRows.length,
          completedBatches: 0,
          totalBatches: Math.ceil(candidateRows.length / CHAT_LINK_AUDIT_BATCH_SIZE),
        });
        setAuditError(null);
        try {
          const result = await requestHistoricalChatLinkAudit(candidateRows, {
            signal: controller.signal,
            onBatch: (progress, merged) => {
              setAuditProgress(progress);
              applyReport(merged);
            },
          });
          applyReport(result);
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : isDe
              ? 'Prüfung der historischen Chat-Links fehlgeschlagen.'
              : 'Historical chat-link audit failed.';
          setAuditError(msg);
        } finally {
          if (abortControllerRef.current === controller) {
            abortControllerRef.current = null;
          }
          setIsAuditing(false);
          setAuditProgress(null);
        }
      };

      const handleToggleRow = (rowNum: number) => {
        setSelectedRows((prev) => ({ ...prev, [rowNum]: !prev[rowNum] }));
      };

      const handleSelectAllSwitch = (checked: boolean) => {
        setSelectedRows((prev) => {
          const next = { ...prev };
          for (const item of switchItems) {
            const url = (editedUrls[item.sheetRowNumber] ?? item.proposedChatUrl ?? '').trim();
            next[item.sheetRowNumber] = checked && isSafeHttpUrl(url);
          }
          return next;
        });
      };

      const handleUrlChange = (rowNum: number, val: string) => {
        setEditedUrls((prev) => ({ ...prev, [rowNum]: val }));
        if (isSafeHttpUrl(val)) {
          setSelectedRows((prev) => ({ ...prev, [rowNum]: true }));
        }
      };

      const handleWriteSelected = async () => {
        if (!accessToken || !activeSpreadsheetId || selectedUpdates.length === 0) return;
        setIsWriting(true);
        setAuditError(null);
        try {
          const updates: CellUpdateSpec[] = selectedUpdates.map(({ item, targetUrl }) => ({
            range: formatCellRange(activeSheetTitle, `${colChatLetter}${item.sheetRowNumber}`),
            value: targetUrl,
          }));

          await batchUpdateSheetCells(
            activeSpreadsheetId,
            updates,
            accessToken,
            'USER_ENTERED'
          );

          const writtenSet = new Set(
            selectedUpdates.map((u) => u.item.sheetRowNumber)
          );
          setSelectedRows((prev) => {
            const next = { ...prev };
            for (const rowNum of writtenSet) {
              next[rowNum] = false;
            }
            return next;
          });

          onWriteSuccess(
            isDe
              ? `${selectedUpdates.length} Chat-Link(s) auf Gratis-Chat umgestellt.`
              : `Updated ${selectedUpdates.length} chat link(s) to free chat URLs.`
          );
          await onRefreshFromSheets(activeSpreadsheetId);
        } catch (err) {
          if (err instanceof GoogleSheetsApiError && err.isAuthError) {
            onSheetsAuthExpired?.();
          }
          const msg =
            err instanceof Error
              ? err.message
              : isDe
              ? 'Fehler beim Schreiben der Chat-Links ins Google Sheet.'
              : 'Failed to write chat links to Google Sheet.';
          onWriteError(msg);
        } finally {
          setIsWriting(false);
        }
      };

      const renderConfidenceBadge = (item: ChatLinkAuditItem) => {
        const confStyle =
          item.confidence === 'high'
            ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
            : item.confidence === 'medium'
            ? 'bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300'
            : 'bg-slate-200 dark:bg-slate-800 text-slate-700 dark:text-slate-300';
        const srcLabel =
          item.source === 'verified_rule'
            ? isDe
              ? 'Verifiziert'
              : 'Verified'
            : isDe
            ? 'KI-Check'
            : 'AI check';
        const confLabel =
          item.confidence === 'high'
            ? isDe
              ? 'hoch'
              : 'high'
            : item.confidence === 'medium'
            ? isDe
              ? 'mittel'
              : 'med'
            : isDe
            ? 'unsicher'
            : 'low';

        return (
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold whitespace-nowrap ${confStyle}`}
          >
            {srcLabel} · {confLabel}
          </span>
        );
      };

      return (
        <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden w-full min-w-0 max-w-full">
          <div className="px-2.5 py-2 bg-slate-50/90 dark:bg-slate-900/90 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 sm:gap-2 min-w-0 max-w-full">
            <button
              type="button"
              onClick={() => setIsExpanded((prev) => !prev)}
              className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
            >
              {isExpanded ? (
                <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              ) : (
                <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
              )}
              <MessageSquare
                className={`w-3.5 h-3.5 shrink-0 ${
                  candidateRows.length === 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-indigo-600 dark:text-indigo-400'
                }`}
              />
              <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug truncate">
                {isDe ? 'Historische Chat-Links' : 'Historical Chat Links'}
              </span>
            </button>

            <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] min-w-0 max-w-full shrink-0">
              {candidateRows.length === 0 ? (
                <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-bold whitespace-nowrap">
                  {totalMonitoredCount}/{totalMonitoredCount} OK
                </span>
              ) : (
                <>
                  <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 font-bold whitespace-nowrap">
                    {candidateRows.length} {isDe ? 'offen' : 'open'}
                  </span>
                  <span className="px-1.5 py-0.5 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300 font-bold whitespace-nowrap">
                    {Math.max(0, totalMonitoredCount - candidateRows.length)}/{totalMonitoredCount} OK
                  </span>
                  {auditReport && (
                    <span className="px-1.5 py-0.5 rounded bg-indigo-100 dark:bg-indigo-900/50 text-indigo-800 dark:text-indigo-300 font-bold whitespace-nowrap">
                      {switchItems.length} {isDe ? 'Gratis-Chat' : 'free chat'}
                    </span>
                  )}
                </>
              )}
              <CheckerRunButton
                lang={lang}
                isRunning={isAuditing}
                disabled={!apiAvailable || !accessToken || candidateRows.length === 0}
                title={
                  !accessToken
                    ? isDe
                      ? 'Bitte zuerst mit Google anmelden'
                      : 'Sign in with Google first'
                    : isDe
                    ? 'Prüft alle unbepreisten Konsolen-Links und schlägt offizielle Free-Chat-Links vor'
                    : 'Audits all unpriced console links and proposes official free chat URLs'
                }
                onClick={() => void handleRunAudit()}
              />
            </div>
          </div>

          {auditError && (
            <div className="flex items-start gap-2 px-2.5 py-1.5 border-t border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-xs">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{auditError}</span>
            </div>
          )}

          {isExpanded && (
            <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden">
              <CheckerSourcesBar
                lang={lang}
                sources={[
                  { label: 'OpenRouter API', url: 'https://openrouter.ai/models' },
                  { label: 'models.dev', url: 'https://models.dev/' },
                  { label: isDe ? 'Verifizierte Labor-Regeln' : 'Verified lab rules' },
                  { label: 'Gemini' },
                ]}
              />
              {candidateRows.length === 0 ? null : (
                <>

              {isAuditing && (
                <CheckerProgressBar
                  lang={lang}
                  tone="sky"
                  progress={auditProgress}
                  onCancel={() => abortControllerRef.current?.abort()}
                  label={
                    isDe
                      ? `Recherchiere ${candidateRows.length} Konsolen-Links (max. 25/Paket)…`
                      : `Auditing ${candidateRows.length} console links (max 25/batch)…`
                  }
                />
              )}

              {auditReport && !isAuditing && (
                <div className="divide-y divide-slate-200 dark:divide-slate-800">
                  {auditReport.warnings && auditReport.warnings.length > 0 && (
                    <div className="px-3 py-2 bg-amber-50/80 dark:bg-amber-950/30 text-amber-800 dark:text-amber-200 text-[11px] space-y-0.5">
                      {auditReport.warnings.map((w, idx) => (
                        <div key={idx} className="flex items-start gap-1.5">
                          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span>{w}</span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Group 1: Proposed switches to Free Chat */}
                  <div className="p-2.5 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-emerald-800 dark:text-emerald-300">
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>
                          {isDe
                            ? `Auf Gratis-Chat umstellen (${switchItems.length})`
                            : `Switch to Free Chat (${switchItems.length})`}
                        </span>
                      </div>
                      {switchItems.length > 0 && (
                        <div className="flex items-center gap-2 text-[11px]">
                          <button
                            type="button"
                            onClick={() => handleSelectAllSwitch(true)}
                            className="text-sky-700 dark:text-sky-400 hover:underline font-semibold cursor-pointer"
                          >
                            {isDe ? 'Alle wählen' : 'Select all'}
                          </button>
                          <span className="text-slate-300 dark:text-slate-700">·</span>
                          <button
                            type="button"
                            onClick={() => handleSelectAllSwitch(false)}
                            className="text-slate-600 dark:text-slate-400 hover:underline cursor-pointer"
                          >
                            {isDe ? 'Keine' : 'None'}
                          </button>
                        </div>
                      )}
                    </div>

                    {switchItems.length === 0 ? (
                      <div className="text-xs text-slate-500 dark:text-slate-400 py-1">
                        {isDe
                          ? 'Alle verbleibenden Konsolen-Links wurden als echte Bezahl-/API-Modelle eingestuft.'
                          : 'All remaining console links were classified as genuinely paid/API-only models.'}
                      </div>
                    ) : (
                      <div className="max-h-[55dvh] sm:max-h-[360px] overflow-y-auto overscroll-contain divide-y divide-slate-100 dark:divide-slate-800/80 border border-slate-200 dark:border-slate-800 rounded-md">
                        {switchItems.map((item) => {
                          const rowNum = item.sheetRowNumber;
                          const checked = Boolean(selectedRows[rowNum]);
                          const urlVal = editedUrls[rowNum] ?? item.proposedChatUrl;
                          const urlValid = isSafeHttpUrl(urlVal);
                          return (
                            <div
                              key={rowNum}
                              className={`p-2 text-xs space-y-1.5 ${
                                checked
                                  ? 'bg-emerald-50/40 dark:bg-emerald-950/15'
                                  : 'bg-white dark:bg-slate-900'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <label className="flex flex-1 flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-0.5 min-w-0 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => handleToggleRow(rowNum)}
                                    className="rounded border-slate-300 text-emerald-600 cursor-pointer shrink-0"
                                  />
                                  <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 shrink-0">
                                    Z.{rowNum}
                                  </span>
                                  <span className="font-bold text-slate-900 dark:text-white truncate">
                                    {item.displayName}
                                  </span>
                                  <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                                    {item.companyName}
                                    {item.releaseDate ? ` · ${item.releaseDate}` : ''}
                                  </span>
                                </label>
                                {renderConfidenceBadge(item)}
                              </div>

                              <div className="pl-0 sm:pl-6 flex flex-wrap items-center gap-1.5 text-[11px]">
                                <a
                                  href={item.currentChatLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title={item.currentChatLink}
                                  className="inline-flex items-center gap-0.5 font-mono text-rose-700 dark:text-rose-400 line-through hover:underline max-w-full sm:max-w-[260px] truncate"
                                >
                                  <span className="truncate">
                                    {shortenUrlLabel(item.currentChatLink)}
                                  </span>
                                  <ExternalLink className="w-2.5 h-2.5 shrink-0" />
                                </a>
                                <span className="text-slate-400 font-bold">→</span>
                                <input
                                  type="url"
                                  value={urlVal}
                                  onChange={(e) => handleUrlChange(rowNum, e.target.value)}
                                  className={`w-full sm:w-auto sm:flex-1 sm:min-w-[200px] px-1.5 py-1 sm:py-0.5 rounded border font-mono text-[11px] bg-white dark:bg-slate-950 ${
                                    urlValid
                                      ? 'border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300'
                                      : 'border-rose-400 text-rose-700 dark:text-rose-300'
                                  }`}
                                />
                              </div>

                              <div className="pl-0 sm:pl-6 text-[11px] text-slate-600 dark:text-slate-400">
                                {isDe ? item.reasonDe : item.reasonEn}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Group 2: Confirmed Paid-Only / API-Only (Keep Console Link) */}
                  {keepItems.length > 0 && (
                    <div className="bg-slate-50/60 dark:bg-slate-950/40">
                      <button
                        type="button"
                        onClick={() => setShowKeepGroup((v) => !v)}
                        className="w-full px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-left text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100/70 dark:hover:bg-slate-900/60 cursor-pointer"
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          {showKeepGroup ? (
                            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                          )}
                          <span>
                            {isDe
                              ? `Bezahl-Konsole behalten (${keepItems.length} Modelle — reine Bezahl-/API-Modelle)`
                              : `Keep Paid Console (${keepItems.length} models — genuinely paid/API-only)`}
                          </span>
                        </span>
                        <span className="text-[10px] font-mono text-slate-500 shrink-0">
                          {showKeepGroup
                            ? isDe
                              ? 'einklappen'
                              : 'collapse'
                            : isDe
                            ? 'prüfen / manuell überschreiben'
                            : 'inspect / override'}
                        </span>
                      </button>

                      {showKeepGroup && (
                        <div className="px-2.5 pb-2.5">
                          <div className="max-h-[48dvh] sm:max-h-[280px] overflow-y-auto overscroll-contain divide-y divide-slate-200/70 dark:divide-slate-800/70 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900">
                            {keepItems.map((item) => {
                              const rowNum = item.sheetRowNumber;
                              const checked = Boolean(selectedRows[rowNum]);
                              const urlVal = editedUrls[rowNum] ?? '';
                              return (
                                <div key={rowNum} className="p-2 text-xs space-y-1.5">
                                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                                    <label className="flex flex-1 flex-wrap sm:flex-nowrap items-center gap-x-2 gap-y-0.5 min-w-0 cursor-pointer">
                                      <input
                                        type="checkbox"
                                        checked={checked}
                                        onChange={() => handleToggleRow(rowNum)}
                                        className="rounded border-slate-300 text-sky-600 cursor-pointer shrink-0"
                                      />
                                      <span className="font-mono text-[10px] px-1 py-0.5 rounded bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 shrink-0">
                                        Z.{rowNum}
                                      </span>
                                      <span className="font-semibold text-slate-800 dark:text-slate-200 truncate">
                                        {item.displayName}
                                      </span>
                                      <span className="text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                                        {item.companyName}
                                        {item.releaseDate ? ` · ${item.releaseDate}` : ''}
                                      </span>
                                    </label>
                                    {renderConfidenceBadge(item)}
                                  </div>
                                  <div className="pl-0 sm:pl-6 text-[11px] text-slate-600 dark:text-slate-400">
                                    {isDe ? item.reasonDe : item.reasonEn}
                                  </div>
                                  {checked && (
                                    <div className="pl-0 sm:pl-6 flex flex-wrap sm:flex-nowrap items-center gap-1.5">
                                      <span className="text-[10px] text-slate-500 shrink-0">
                                        {isDe ? 'Neuer Chat-Link:' : 'New chat URL:'}
                                      </span>
                                      <input
                                        type="url"
                                        placeholder="https://..."
                                        value={urlVal}
                                        onChange={(e) => handleUrlChange(rowNum, e.target.value)}
                                        className="w-full sm:w-auto sm:flex-1 px-1.5 py-1 sm:py-0.5 rounded border border-sky-300 dark:border-sky-800 font-mono text-[11px] bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100"
                                      />
                                    </div>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Footer Write Action */}
                  <div className="px-3 py-2 bg-slate-50/90 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-600 dark:text-slate-400 font-mono tabular-nums">
                      {!isSheetsConnected
                        ? isDe
                          ? 'Zum Schreiben bitte oben mit Google anmelden.'
                          : 'Sign in with Google above to write updates.'
                        : isDe
                        ? `${selectedUpdates.length} ausgewählt`
                        : `${selectedUpdates.length} selected`}
                    </span>

                    <button
                      type="button"
                      disabled={
                        isWriting ||
                        !isSheetsConnected ||
                        !accessToken ||
                        !activeSpreadsheetId ||
                        selectedUpdates.length === 0
                      }
                      onClick={() => void handleWriteSelected()}
                      className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-400 text-white text-xs font-bold cursor-pointer disabled:cursor-not-allowed"
                    >
                      {isWriting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Save className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {isWriting
                          ? isDe
                            ? 'Schreibe…'
                            : 'Writing…'
                          : isDe
                          ? `${selectedUpdates.length} Chat-Link(s) ins Sheet schreiben`
                          : `Write ${selectedUpdates.length} chat link(s) to Sheet`}
                      </span>
                    </button>
                  </div>
                </div>
              )}
                </>
              )}
            </div>
          )}
        </div>
      );
    }
  );

HistoricalChatLinkAuditSection.displayName = 'HistoricalChatLinkAuditSection';
