import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Code2, Loader2, Search, X } from 'lucide-react';
import { BatchApiModelIdResult } from '../../types/aaMonitor';
import { Language } from '../../utils/i18n';

interface BackfillApiIdsDialogProps {
  lang: Language;
  colLetter: string;
  items: BatchApiModelIdResult[];
  stats: {
    total: number;
    matched: number;
    matchedDeterministic: number;
    matchedGemini: number;
    unmatched: number;
  };
  isWriting: boolean;
  onCancel: () => void;
  onConfirmWrite: (
    selectedRows: Array<{ sheetRowNumber: number; apiModelId: string }>
  ) => Promise<void>;
}

export const BackfillApiIdsDialog: React.FC<BackfillApiIdsDialogProps> = ({
  lang,
  colLetter,
  items,
  stats,
  isWriting,
  onCancel,
  onConfirmWrite,
}) => {
  const [editedIds, setEditedIds] = useState<Record<number, string>>({});
  const [selectedMap, setSelectedMap] = useState<Record<number, boolean>>({});
  const [filterMode, setFilterMode] = useState<'all' | 'matched' | 'unmatched'>('all');
  const [searchQuery, setSearchQuery] = useState('');

  useEffect(() => {
    const initIds: Record<number, string> = {};
    const initSel: Record<number, boolean> = {};
    for (const item of items) {
      initIds[item.sheetRowNumber] = item.apiModelId || '';
      initSel[item.sheetRowNumber] = Boolean(item.apiModelId?.trim());
    }
    setEditedIds(initIds);
    setSelectedMap(initSel);
  }, [items]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const val = (editedIds[item.sheetRowNumber] ?? '').trim();
      if (filterMode === 'matched' && !val) return false;
      if (filterMode === 'unmatched' && val) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.companyName.toLowerCase().includes(q) ||
        val.toLowerCase().includes(q) ||
        String(item.sheetRowNumber).includes(q)
      );
    });
  }, [items, editedIds, filterMode, searchQuery]);

  const selectedPayload = useMemo(() => {
    const out: Array<{ sheetRowNumber: number; apiModelId: string }> = [];
    for (const item of items) {
      const val = (editedIds[item.sheetRowNumber] ?? '').trim();
      if (selectedMap[item.sheetRowNumber] && val) {
        out.push({ sheetRowNumber: item.sheetRowNumber, apiModelId: val });
      }
    }
    return out;
  }, [items, editedIds, selectedMap]);

  const handleToggleAllVisible = (checked: boolean) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      for (const item of filteredItems) {
        const val = (editedIds[item.sheetRowNumber] ?? '').trim();
        next[item.sheetRowNumber] = checked && Boolean(val);
      }
      return next;
    });
  };

  const handleIdChange = (rowNum: number, value: string) => {
    setEditedIds((prev) => ({ ...prev, [rowNum]: value }));
    setSelectedMap((prev) => ({ ...prev, [rowNum]: Boolean(value.trim()) }));
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-2 sm:p-4">
      <div className="w-full max-w-5xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-blue-50/80 dark:bg-blue-950/30 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 shrink-0 mt-0.5">
              <Code2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                {lang === 'de'
                  ? `API-Modellnamen in Spalte ${colLetter} für bestehende Modelle füllen`
                  : `Backfill API Model Names in Column ${colLetter} for existing models`}
              </h3>
              <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                {stats.matched}/{stats.total}{' '}
                {lang === 'de' ? 'gefunden' : 'matched'} (
                {stats.matchedDeterministic}{' '}
                {lang === 'de' ? 'Katalog' : 'catalog'}
                {stats.matchedGemini > 0 ? `, ${stats.matchedGemini} Gemini` : ''}) ·{' '}
                {lang === 'de'
                  ? 'Bestehende Werte & Formeln werden niemals überschrieben.'
                  : 'Existing values & formulas are never overwritten.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isWriting}
            onClick={onCancel}
            className="p-1 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800 cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Filter & Search Bar */}
        <div className="px-4 py-2 border-b border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/80 flex flex-wrap items-center justify-between gap-2 text-xs shrink-0">
          <div className="flex items-center gap-1">
            {(
              [
                ['all', lang === 'de' ? `Alle (${items.length})` : `All (${items.length})`],
                ['matched', lang === 'de' ? `Gefunden (${stats.matched})` : `Matched (${stats.matched})`],
                ['unmatched', lang === 'de' ? `Offen (${stats.unmatched})` : `Empty (${stats.unmatched})`],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setFilterMode(key)}
                className={`px-2.5 py-1 rounded-md font-semibold transition-colors cursor-pointer ${
                  filterMode === key
                    ? 'bg-blue-600 text-white'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={lang === 'de' ? 'Modell / ID filtern…' : 'Filter model / ID…'}
                className="pl-7 pr-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white w-48"
              />
            </div>
            <button
              type="button"
              onClick={() => handleToggleAllVisible(true)}
              className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
            >
              {lang === 'de' ? 'Alle' : 'All'}
            </button>
            <button
              type="button"
              onClick={() => handleToggleAllVisible(false)}
              className="px-2 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 cursor-pointer"
            >
              {lang === 'de' ? 'Keine' : 'None'}
            </button>
          </div>
        </div>

        {/* Table */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="py-2 px-3 w-8"></th>
                <th className="py-2 px-2 w-14 font-mono">{lang === 'de' ? 'Zeile' : 'Row'}</th>
                <th className="py-2 px-2">{lang === 'de' ? 'Modell' : 'Model'}</th>
                <th className="py-2 px-2 w-28">{lang === 'de' ? 'Hersteller' : 'Creator'}</th>
                <th className="py-2 px-2 w-20">{lang === 'de' ? 'Typ' : 'Type'}</th>
                <th className="py-2 px-2">
                  {lang === 'de' ? `API-Modellname (${colLetter})` : `API Model Name (${colLetter})`}
                </th>
                <th className="py-2 px-3 w-36">{lang === 'de' ? 'Quelle' : 'Source'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filteredItems.map((item) => {
                const currentVal = editedIds[item.sheetRowNumber] ?? '';
                const hasVal = Boolean(currentVal.trim());
                const checked = Boolean(selectedMap[item.sheetRowNumber] && hasVal);
                return (
                  <tr
                    key={item.sheetRowNumber}
                    className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                      !hasVal ? 'opacity-70' : ''
                    }`}
                  >
                    <td className="py-1.5 px-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!hasVal}
                        onChange={(e) =>
                          setSelectedMap((prev) => ({
                            ...prev,
                            [item.sheetRowNumber]: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 cursor-pointer disabled:opacity-40"
                      />
                    </td>
                    <td className="py-1.5 px-2 font-mono text-slate-500 dark:text-slate-400">
                      {colLetter}
                      {item.sheetRowNumber}
                    </td>
                    <td className="py-1.5 px-2 font-medium text-slate-900 dark:text-slate-100">
                      <div className="truncate max-w-[220px]" title={item.name}>
                        {item.name}
                      </div>
                    </td>
                    <td className="py-1.5 px-2 text-slate-600 dark:text-slate-400 truncate max-w-[110px]">
                      {item.companyName}
                    </td>
                    <td className="py-1.5 px-2">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          item.isOpenWeights
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {item.isOpenWeights ? 'Open' : 'Closed'}
                      </span>
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        value={currentVal}
                        onChange={(e) => handleIdChange(item.sheetRowNumber, e.target.value)}
                        placeholder="—"
                        className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 font-mono text-xs text-slate-900 dark:text-white"
                      />
                    </td>
                    <td className="py-1.5 px-3 text-[11px] font-mono text-slate-500 dark:text-slate-400 truncate max-w-[150px]">
                      {item.apiModelIdSource || '—'}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 flex items-center justify-between gap-3 shrink-0">
          <span className="text-xs font-mono tabular-nums text-slate-600 dark:text-slate-400">
            {selectedPayload.length}{' '}
            {lang === 'de' ? `Zellen für Spalte ${colLetter} ausgewählt` : `cells selected for Col ${colLetter}`}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isWriting}
              onClick={onCancel}
              className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 text-xs font-semibold hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer disabled:opacity-50"
            >
              {lang === 'de' ? 'Abbrechen' : 'Cancel'}
            </button>
            <button
              type="button"
              disabled={isWriting || selectedPayload.length === 0}
              onClick={() => void onConfirmWrite(selectedPayload)}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs transition-colors cursor-pointer disabled:opacity-50"
            >
              {isWriting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5" />
              )}
              <span>
                {isWriting
                  ? lang === 'de'
                    ? `Schreibe Spalte ${colLetter}…`
                    : `Writing Col ${colLetter}…`
                  : lang === 'de'
                  ? `${selectedPayload.length} IDs in Spalte ${colLetter} schreiben`
                  : `Write ${selectedPayload.length} IDs to Col ${colLetter}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
