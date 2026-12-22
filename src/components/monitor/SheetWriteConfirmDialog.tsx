import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Trash2 } from 'lucide-react';
import { useModalDialog } from '../../hooks/useModalDialog';
import { Language } from '../../utils/i18n';
import { roundCurrencyString } from '../../utils/priceFormat';
import { PendingSheetCellChange } from './monitorTypes';

interface SheetWriteConfirmDialogProps {
  lang: Language;
  pendingWrite: PendingSheetCellChange[];
  isWriting: boolean;
  onCancel: () => void;
  onConfirm: (changesToWrite?: PendingSheetCellChange[]) => Promise<void>;
}

export const SheetWriteConfirmDialog: React.FC<SheetWriteConfirmDialogProps> = ({
  lang,
  pendingWrite,
  isWriting,
  onCancel,
  onConfirm,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);
  useModalDialog(true, onCancel, { disableEscape: isWriting, containerRef: dialogRef });

  const [excludedIndices, setExcludedIndices] = useState<Set<number>>(() => new Set());

  useEffect(() => {
    setExcludedIndices(new Set());
  }, [pendingWrite]);

  const activeChanges = useMemo(
    () => pendingWrite.filter((_, idx) => !excludedIndices.has(idx)),
    [pendingWrite, excludedIndices]
  );

  const clearItemCount = useMemo(
    () => pendingWrite.filter((c) => c.isClearCell).length,
    [pendingWrite]
  );

  const toggleIndex = (idx: number) => {
    setExcludedIndices((prev) => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx);
      else next.add(idx);
      return next;
    });
  };

  const dialogNode = (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/80 p-0 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isWriting) onCancel();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sheet-write-confirm-title"
        className="w-full max-w-2xl bg-white dark:bg-slate-900 border-t sm:border border-slate-300 dark:border-slate-700 rounded-t-2xl sm:rounded-2xl overflow-hidden flex flex-col max-h-[94dvh] outline-none"
      >
        <div className="px-3 sm:px-5 py-2 sm:py-3.5 border-b border-slate-200 dark:border-slate-800 bg-amber-50/80 dark:bg-amber-950/30 flex items-start gap-2 sm:gap-3 shrink-0">
          <AlertTriangle className="w-4 h-4 sm:w-5 sm:h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div className="min-w-0">
            <h3 id="sheet-write-confirm-title" className="text-xs sm:text-sm font-bold text-slate-900 dark:text-white leading-snug">
              {lang === 'de'
                ? `${activeChanges.length} Änderung(en) in Google Sheets schreiben?`
                : `Write ${activeChanges.length} change(s) to Google Sheets?`}
            </h3>
            {clearItemCount > 0 && (
              <p className="text-[11px] text-amber-800 dark:text-amber-300 mt-0.5">
                {lang === 'de'
                  ? 'Alte Werte aus geänderten/aufgehobenen Zuordnungen sind zum Leeren vorausgewählt und können einzeln abgewählt werden.'
                  : 'Previous values from reassigned/removed mappings are pre-selected for clearing and can be unchecked individually.'}
              </p>
            )}
          </div>
        </div>

        <div className="flex-1 min-h-0 p-2.5 sm:p-4 overflow-y-auto overscroll-contain space-y-1.5 sm:space-y-2">
          {pendingWrite.map((c, idx) => {
            const isExcluded = excludedIndices.has(idx);
            return (
              <div
                key={`${c.cellRef}-${idx}`}
                className={`p-2.5 rounded-lg border text-xs space-y-1 transition-opacity ${
                  c.isClearCell
                    ? isExcluded
                      ? 'border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 opacity-55'
                      : 'border-rose-300/90 dark:border-rose-800/80 bg-rose-50/50 dark:bg-rose-950/25'
                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  {c.isClearCell ? (
                    <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!isExcluded}
                        disabled={isWriting}
                        onChange={() => toggleIndex(idx)}
                        className="rounded border-rose-400 text-rose-600 focus:ring-rose-500 cursor-pointer shrink-0"
                      />
                      <Trash2 className="w-3.5 h-3.5 text-rose-600 dark:text-rose-400 shrink-0" />
                      <span className="font-semibold text-rose-900 dark:text-rose-200 truncate">
                        {c.label}
                      </span>
                    </label>
                  ) : (
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{c.label}</span>
                  )}
                  <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 shrink-0">
                    {c.cellRef}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-1.5 sm:gap-2 font-mono text-[11px] sm:text-xs">
                  <div
                    className={`px-2 py-1 rounded bg-rose-50 dark:bg-rose-950/30 text-rose-800 dark:text-rose-300 break-words ${
                      c.beforeIsBold ? 'font-bold' : 'font-normal'
                    }`}
                  >
                    − {c.kind === 'price' ? roundCurrencyString(c.before) : c.before}
                    {c.beforeIsBold === false && !c.isNewRowInsert && !c.isClearCell
                      ? lang === 'de'
                        ? ' (Schätzwert)'
                        : ' (Estimate)'
                      : ''}
                  </div>
                  <div
                    className={`px-2 py-1 rounded break-words ${
                      c.isClearCell
                        ? 'bg-slate-100 dark:bg-slate-800/80 text-slate-600 dark:text-slate-300 italic'
                        : 'bg-emerald-50 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300'
                    } ${c.afterIsBold ? 'font-bold' : 'font-normal'}`}
                  >
                    {c.isClearCell ? '∅ ' : '+ '}
                    {c.kind === 'price' ? roundCurrencyString(c.after) : c.after}
                  </div>
                </div>
                {c.imputedComparisonNote && (
                  <div
                    className={`px-2 py-1 rounded text-[11px] font-mono tabular-nums ${
                      c.imputedIsLargeDiff
                        ? 'bg-amber-50 dark:bg-amber-950/30 text-amber-900 dark:text-amber-200 border border-amber-200/80 dark:border-amber-800/70'
                        : 'bg-indigo-50/80 dark:bg-indigo-950/30 text-indigo-800 dark:text-indigo-200 border border-indigo-200/70 dark:border-indigo-800/60'
                    }`}
                  >
                    {c.imputedComparisonNote}
                  </div>
                )}
              </div>
            );
          })}
        </div>

        <div className="px-3 sm:px-5 py-2 sm:py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex flex-row items-center justify-end gap-2 shrink-0">
          <button
            type="button"
            disabled={isWriting}
            onClick={onCancel}
            className="px-3 sm:px-3.5 py-2 sm:py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer disabled:opacity-50 shrink-0"
          >
            {lang === 'de' ? 'Abbrechen' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={isWriting || activeChanges.length === 0}
            onClick={() => void onConfirm(activeChanges)}
            className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-3 sm:px-4 py-2 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>
              {isWriting
                ? lang === 'de'
                  ? 'Schreibe…'
                  : 'Writing…'
                : lang === 'de'
                ? 'Bestätigen & schreiben'
                : 'Confirm & Write'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode;
};

