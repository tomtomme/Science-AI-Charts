import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Save,
} from 'lucide-react';
import { CheckerRunButton, CheckerSourcesBar } from './CheckerRowPrimitives';
import { Language } from '../../utils/i18n';
import {
  batchUpdateSheetCells,
  CellUpdateSpec,
} from '../../services/googleSheetsService';
import {
  buildSheetNotesAuditReport,
  NotesColumnLayout,
  SheetNoteItemId,
} from '../../services/sheetNotesAuditService';

function formatSheetCellRange(sheetTitle: string | undefined, cellA1: string): string {
  const trimmed = (sheetTitle || '').trim();
  if (!trimmed) return cellA1;
  return `'${trimmed.replace(/'/g, "''")}'!${cellA1}`;
}

interface SheetNotesDiffSectionProps {
  lang: Language;
  rawRows?: string[][];
  columnLayout?: NotesColumnLayout;
  activeSpreadsheetId: string | null;
  activeSheetTitle?: string;
  accessToken: string | null;
  isSheetsConnected: boolean;
  onRefreshFromSheets?: () => Promise<void>;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
}

export const SheetNotesDiffSection: React.FC<SheetNotesDiffSectionProps> = React.memo(({
  lang,
  rawRows,
  columnLayout,
  activeSpreadsheetId,
  activeSheetTitle,
  accessToken,
  isSheetsConnected,
  onRefreshFromSheets,
  onWriteSuccess,
  onWriteError,
}) => {
  const isDe = lang === 'de';

  const report = useMemo(() => {
    if (!rawRows || rawRows.length === 0 || !columnLayout) {
      return { items: [], changedCount: 0 };
    }
    return buildSheetNotesAuditReport(rawRows, columnLayout);
  }, [rawRows, columnLayout]);

  const [isOpen, setIsOpen] = useState(false);
  const [selectedIds, setSelectedIds] = useState<Record<SheetNoteItemId, boolean>>({
    subtitle: true,
    how_to_read: true,
    what_ai_can_do: true,
  });
  const [isWriting, setIsWriting] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);

  const handleRecheck = async () => {
    setIsOpen(true);
    if (!onRefreshFromSheets || !isSheetsConnected) return;
    setIsRefreshing(true);
    try {
      await onRefreshFromSheets();
    } finally {
      setIsRefreshing(false);
    }
  };

  const actionableItems = useMemo(
    () => report.items.filter((i) => i.hasChanges),
    [report.items]
  );

  const selectedActionable = useMemo(
    () => actionableItems.filter((i) => selectedIds[i.id]),
    [actionableItems, selectedIds]
  );

  const toggleItem = (id: SheetNoteItemId) => {
    setSelectedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const handleWriteSelected = async () => {
    if (!activeSpreadsheetId || !accessToken || selectedActionable.length === 0) return;
    setIsWriting(true);
    try {
      const updates: CellUpdateSpec[] = selectedActionable.map((item) => ({
        range: formatSheetCellRange(activeSheetTitle, item.cellA1),
        value: item.proposedText,
      }));
      // CRITICAL: Use 'RAW' so leading`-` bullets are never parsed as formulas
      // and all existing Sheet cell formatting (`userEnteredFormat`) stays 100% intact.
      await batchUpdateSheetCells(activeSpreadsheetId, updates, accessToken, 'RAW');

      const cellsList = selectedActionable.map((i) => i.cellA1).join(', ');
      setSelectedIds((prev) => {
        const next = { ...prev };
        for (const key of Object.keys(next) as SheetNoteItemId[]) {
          next[key] = false;
        }
        return next;
      });
      onWriteSuccess(
        isDe
          ? `Sheet-Texte (${cellsList}) formatierungserhaltend aktualisiert.`
          : `Updated Sheet notes (${cellsList}) while preserving formatting.`
      );
      if (onRefreshFromSheets) {
        await onRefreshFromSheets();
      }
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : isDe
          ? 'Fehler beim Schreiben der Sheet-Texte.'
          : 'Failed to update Sheet notes.';
      onWriteError(msg);
    } finally {
      setIsWriting(false);
    }
  };

  if (report.items.length === 0) return null;

  return (
    <section className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden w-full min-w-0 max-w-full">
      <div className="px-2.5 py-2 bg-slate-50/90 dark:bg-slate-900/90 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 sm:gap-2 min-w-0 max-w-full">
        <button
          type="button"
          onClick={() => setIsOpen((v) => !v)}
          className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
        >
          {isOpen ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          )}
          <FileText
            className={`w-3.5 h-3.5 shrink-0 ${
              report.changedCount > 0
                ? 'text-indigo-600 dark:text-indigo-400'
                : 'text-emerald-600 dark:text-emerald-400'
            }`}
          />
          <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug truncate">
            {isDe ? 'Sheet-Texte & Hinweise' : 'Sheet Notes'}
          </span>
        </button>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] min-w-0 max-w-full shrink-0">
          {report.changedCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-300 font-bold whitespace-nowrap">
              {isDe ? `${report.changedCount} offen` : `${report.changedCount} open`}
            </span>
          )}
          <span
            className={`px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${
              report.changedCount === 0
                ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {report.items.length - report.changedCount}/{report.items.length} OK
          </span>
          <CheckerRunButton
            lang={lang}
            isRunning={isRefreshing}
            disabled={!accessToken || !isSheetsConnected}
            title={
              !accessToken || !isSheetsConnected
                ? isDe
                  ? 'Bitte zuerst mit Google anmelden'
                  : 'Sign in with Google first'
                : undefined
            }
            onClick={() => void handleRecheck()}
          />
        </div>
      </div>

      {isOpen && (
        <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 min-w-0 max-w-full overflow-hidden">
          <CheckerSourcesBar
            lang={lang}
            sources={[
              {
                label: isDe
                  ? 'Lokale Methodik-Vorlagen & Google Sheets (interner Diff)'
                  : 'Local methodology templates & Google Sheets (internal diff)',
              },
            ]}
          />
          <div className="p-2.5 space-y-2.5 min-w-0 max-w-full overflow-hidden">
          <div className="space-y-2.5">
            {report.items.map((item) => {
              const checked = Boolean(selectedIds[item.id]);
              return (
                <div
                  key={item.id}
                  className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-3 space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <label className="flex items-start gap-2 cursor-pointer min-w-0">
                      {item.hasChanges ? (
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleItem(item.id)}
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-blue-600 cursor-pointer"
                        />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                          <span>{isDe ? item.titleDe : item.titleEn}</span>
                        </div>
                        {item.hasChanges ? (
                          <ul className="mt-1 space-y-0.5 text-[11px] text-slate-600 dark:text-slate-400">
                            {item.reasons.map((r) => (
                              <li key={r.id}>• {isDe ? r.labelDe : r.labelEn}</li>
                            ))}
                          </ul>
                        ) : (
                          <div className="mt-0.5 text-[11px] text-emerald-700 dark:text-emerald-400">
                            {isDe ? 'Keine veralteten Stellen erkannt.' : 'No outdated passages detected.'}
                          </div>
                        )}
                      </div>
                    </label>
                  </div>

                  {item.hasChanges && item.diffLines.length > 0 && (
                    <div className="rounded-md border border-slate-200 dark:border-slate-800 overflow-hidden font-mono text-[11px] leading-relaxed">
                      {item.diffLines.map((line, idx) => (
                        <div
                          key={idx}
                          className={
                            line.type === 'removed'
                              ? 'px-2.5 py-1.5 bg-rose-50/90 dark:bg-rose-950/40 text-rose-900 dark:text-rose-200 border-b border-rose-200/60 dark:border-rose-900/50 whitespace-pre-wrap break-words'
                              : 'px-2.5 py-1.5 bg-emerald-50/90 dark:bg-emerald-950/35 text-emerald-900 dark:text-emerald-200 border-b last:border-b-0 border-emerald-200/60 dark:border-emerald-900/50 whitespace-pre-wrap break-words'
                          }
                        >
                          <span className="select-none font-bold mr-1.5 opacity-75">
                            {line.type === 'removed' ? '−' : '+'}
                          </span>
                          <span>{line.text}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {actionableItems.length > 0 && isSheetsConnected && accessToken && activeSpreadsheetId && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                {selectedActionable.length === 0
                  ? isDe
                    ? 'Keine offenen Änderungen ausgewählt.'
                    : 'No pending changes selected.'
                  : isDe
                  ? `${selectedActionable.length} Textblock/-blöcke bereit zum Schreiben`
                  : `${selectedActionable.length} note block(s) ready to update`}
              </span>
              <button
                type="button"
                disabled={isWriting || selectedActionable.length === 0}
                onClick={handleWriteSelected}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-400 disabled:cursor-not-allowed"
              >
                {isWriting ? (
                  <Loader2 className="w-3.5 h-3.5" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>
                  {isDe
                    ? `${selectedActionable.length} Textblock/-blöcke ins Sheet schreiben`
                    : `Write ${selectedActionable.length} note block(s) to Sheet`}
                </span>
              </button>
            </div>
          )}
          </div>
        </div>
      )}
    </section>
  );
});
