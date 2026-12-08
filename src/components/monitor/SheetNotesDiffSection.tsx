import React, { useMemo, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  FileText,
  Loader2,
  Save,
} from 'lucide-react';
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

export const SheetNotesDiffSection: React.FC<SheetNotesDiffSectionProps> = ({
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
      // CRITICAL: Use 'RAW' so leading `- ` bullets are never parsed as formulas
      // and all existing Sheet cell formatting (`userEnteredFormat`) stays 100% intact.
      await batchUpdateSheetCells(activeSpreadsheetId, updates, accessToken, 'RAW');

      const cellsList = selectedActionable.map((i) => i.cellA1).join(', ');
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
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {isOpen ? (
            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
          )}
          <FileText className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-bold text-slate-900 dark:text-white truncate">
              {isDe
                ? 'Sheet-Texte & Hinweise prüfen (Untertitel, How to read this, Was KI kann)'
                : 'Audit Sheet Notes (Subtitle, How to read this, What AI can/cannot do)'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400">
              {report.changedCount > 0
                ? isDe
                  ? `${report.changedCount} Textblock/-blöcke mit veralteten Stellen gefunden · formatierungserhaltendes Update (RAW)`
                  : `${report.changedCount} text block(s) with outdated passages found · format-preserving update (RAW)`
                : isDe
                ? 'Alle drei Hinweistexte im Sheet sind aktuell.'
                : 'All three documentation blocks in the Sheet are up to date.'}
            </div>
          </div>
        </div>
        <span
          className={`text-[11px] font-mono font-bold shrink-0 tabular-nums ${
            report.changedCount > 0
              ? 'text-amber-700 dark:text-amber-300'
              : 'text-emerald-700 dark:text-emerald-400'
          }`}
        >
          {report.changedCount > 0
            ? isDe
              ? `${report.changedCount} Diff(s)`
              : `${report.changedCount} diff(s)`
            : isDe
            ? 'Aktuell'
            : 'Current'}
        </span>
      </button>

      {isOpen && (
        <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-3 bg-slate-50/40 dark:bg-slate-950/30">
          <div className="text-[11px] text-slate-600 dark:text-slate-400 leading-relaxed">
            {isDe
              ? 'Änderungen greifen ausschließlich gezielt in veraltete Sätze ein (eigene Anpassungen bleiben erhalten). Das Schreiben nutzt den RAW-Modus der Sheets API: Zeilenformatierung, Farben, Umbrüche und App-Überschriften (--- / - Titel:) bleiben vollständig erhalten.'
              : 'Updates surgically target only outdated sentences (preserving your custom edits). Writing uses Sheets API RAW mode so cell formatting, wrapping, and app headings (--- / - Heading:) remain completely intact.'}
          </div>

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
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500 cursor-pointer"
                        />
                      ) : (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 mt-0.5 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white flex items-center gap-2 flex-wrap">
                          <span>{isDe ? item.titleDe : item.titleEn}</span>
                          <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                            {item.cellA1}
                          </span>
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

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <span className="text-[11px] text-slate-500 dark:text-slate-400">
              {!isSheetsConnected
                ? isDe
                  ? 'Zum Übernehmen bitte oben mit Google Sheets anmelden.'
                  : 'Sign in with Google Sheets above to write updates.'
                : selectedActionable.length === 0
                ? isDe
                  ? 'Keine offenen Änderungen ausgewählt.'
                  : 'No pending changes selected.'
                : isDe
                ? `${selectedActionable.length} Zelle(n) bereit zum Schreiben (${selectedActionable.map((i) => i.cellA1).join(', ')})`
                : `${selectedActionable.length} cell(s) ready to update (${selectedActionable.map((i) => i.cellA1).join(', ')})`}
            </span>
            <button
              type="button"
              disabled={
                isWriting ||
                !isSheetsConnected ||
                !accessToken ||
                !activeSpreadsheetId ||
                selectedActionable.length === 0
              }
              onClick={handleWriteSelected}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
            >
              {isWriting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>
                {isDe
                  ? selectedActionable.length > 0
                    ? `${selectedActionable.length} Textblock/-blöcke ins Sheet schreiben`
                    : 'Alle Texte aktuell'
                  : selectedActionable.length > 0
                  ? `Write ${selectedActionable.length} note block(s) to Sheet`
                  : 'All notes up to date'}
              </span>
            </button>
          </div>
        </div>
      )}
    </section>
  );
};
