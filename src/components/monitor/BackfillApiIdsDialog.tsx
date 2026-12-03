import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Code2, Loader2, Search, X } from 'lucide-react';
import { BatchApiModelIdResult } from '../../types/aaMonitor';
import { useModalDialog } from '../../hooks/useModalDialog';
import { Language } from '../../utils/i18n';

export interface BackfillApiRowWriteItem {
  sheetRowNumber: number;
  apiModelId: string;
  apiModelSource: string;
  apiEndpointUrl: string;
}

interface BackfillApiIdsDialogProps {
  lang: Language;
  colLetter: string;
  sourceColLetter: string;
  endpointColLetter: string;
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
  onConfirmWrite: (selectedRows: BackfillApiRowWriteItem[]) => Promise<void>;
}

export const BackfillApiIdsDialog: React.FC<BackfillApiIdsDialogProps> = ({
  lang,
  colLetter,
  sourceColLetter,
  endpointColLetter,
  items,
  stats,
  isWriting,
  onCancel,
  onConfirmWrite,
}) => {
  const [editedIds, setEditedIds] = useState<Record<number, string>>({});
  const [editedSources, setEditedSources] = useState<Record<number, string>>({});
  const [editedEndpoints, setEditedEndpoints] = useState<Record<number, string>>({});
  const [selectedMap, setSelectedMap] = useState<Record<number, boolean>>({});
  const [filterMode, setFilterMode] = useState<'all' | 'matched' | 'unmatched'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  useModalDialog(true, onCancel, { disableEscape: isWriting });

  useEffect(() => {
    const initIds: Record<number, string> = {};
    const initSources: Record<number, string> = {};
    const initEndpoints: Record<number, string> = {};
    const initSel: Record<number, boolean> = {};
    for (const item of items) {
      const idVal = (item.apiModelId || '').trim();
      const srcVal = (item.apiModelIdSource || '').trim();
      const urlVal = (item.apiEndpointUrl || '').trim();
      initIds[item.sheetRowNumber] = idVal;
      initSources[item.sheetRowNumber] = srcVal;
      initEndpoints[item.sheetRowNumber] = urlVal;
      const hasWritable =
        (!item.existingApiModelId && Boolean(idVal)) ||
        (!item.existingApiModelSource && Boolean(srcVal)) ||
        (!item.existingApiEndpointUrl && Boolean(urlVal));
      initSel[item.sheetRowNumber] = hasWritable;
    }
    setEditedIds(initIds);
    setEditedSources(initSources);
    setEditedEndpoints(initEndpoints);
    setSelectedMap(initSel);
  }, [items]);

  const rowHasWritableData = (item: BatchApiModelIdResult): boolean => {
    const idVal = (editedIds[item.sheetRowNumber] ?? '').trim();
    const srcVal = (editedSources[item.sheetRowNumber] ?? '').trim();
    const urlVal = (editedEndpoints[item.sheetRowNumber] ?? '').trim();
    return (
      (!item.existingApiModelId && Boolean(idVal)) ||
      (!item.existingApiModelSource && Boolean(srcVal)) ||
      (!item.existingApiEndpointUrl && Boolean(urlVal))
    );
  };

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return items.filter((item) => {
      const idVal = (editedIds[item.sheetRowNumber] ?? '').trim();
      const srcVal = (editedSources[item.sheetRowNumber] ?? '').trim();
      const urlVal = (editedEndpoints[item.sheetRowNumber] ?? '').trim();
      const hasAny = Boolean(idVal || srcVal || urlVal);
      if (filterMode === 'matched' && !hasAny) return false;
      if (filterMode === 'unmatched' && hasAny) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.companyName.toLowerCase().includes(q) ||
        idVal.toLowerCase().includes(q) ||
        srcVal.toLowerCase().includes(q) ||
        urlVal.toLowerCase().includes(q) ||
        String(item.sheetRowNumber).includes(q)
      );
    });
  }, [items, editedIds, editedSources, editedEndpoints, filterMode, searchQuery]);

  const { selectedPayload, selectedCellCount } = useMemo(() => {
    const out: BackfillApiRowWriteItem[] = [];
    let cells = 0;
    for (const item of items) {
      if (!selectedMap[item.sheetRowNumber]) continue;
      const idVal = (editedIds[item.sheetRowNumber] ?? '').trim();
      const srcVal = (editedSources[item.sheetRowNumber] ?? '').trim();
      const urlVal = (editedEndpoints[item.sheetRowNumber] ?? '').trim();
      const willWriteAo = !item.existingApiModelId && Boolean(idVal);
      const willWriteAp = !item.existingApiModelSource && Boolean(srcVal);
      const willWriteAq = !item.existingApiEndpointUrl && Boolean(urlVal);
      if (willWriteAo || willWriteAp || willWriteAq) {
        out.push({
          sheetRowNumber: item.sheetRowNumber,
          apiModelId: idVal,
          apiModelSource: srcVal,
          apiEndpointUrl: urlVal,
        });
        if (willWriteAo) cells++;
        if (willWriteAp) cells++;
        if (willWriteAq) cells++;
      }
    }
    return { selectedPayload: out, selectedCellCount: cells };
  }, [items, editedIds, editedSources, editedEndpoints, selectedMap]);

  const handleToggleAllVisible = (checked: boolean) => {
    setSelectedMap((prev) => {
      const next = { ...prev };
      for (const item of filteredItems) {
        next[item.sheetRowNumber] = checked && rowHasWritableData(item);
      }
      return next;
    });
  };

  const handleFieldChange = (
    item: BatchApiModelIdResult,
    field: 'id' | 'source' | 'endpoint',
    value: string
  ) => {
    const rowNum = item.sheetRowNumber;
    const nextId = field === 'id' ? value : (editedIds[rowNum] ?? '');
    const nextSrc = field === 'source' ? value : (editedSources[rowNum] ?? '');
    const nextUrl = field === 'endpoint' ? value : (editedEndpoints[rowNum] ?? '');

    if (field === 'id') setEditedIds((prev) => ({ ...prev, [rowNum]: value }));
    if (field === 'source') setEditedSources((prev) => ({ ...prev, [rowNum]: value }));
    if (field === 'endpoint') setEditedEndpoints((prev) => ({ ...prev, [rowNum]: value }));

    const hasWritable =
      (!item.existingApiModelId && Boolean(nextId.trim())) ||
      (!item.existingApiModelSource && Boolean(nextSrc.trim())) ||
      (!item.existingApiEndpointUrl && Boolean(nextUrl.trim()));
    setSelectedMap((prev) => ({ ...prev, [rowNum]: hasWritable }));
  };

  const colRangeLabel = `${colLetter}–${endpointColLetter}`;

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-2 sm:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget && !isWriting) onCancel();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="backfill-api-ids-title"
        className="w-full max-w-7xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="px-4 sm:px-5 py-3 border-b border-slate-200 dark:border-slate-800 bg-blue-50/80 dark:bg-blue-950/30 flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-start gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-blue-100 dark:bg-blue-900/60 text-blue-700 dark:text-blue-300 shrink-0 mt-0.5">
              <Code2 className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 id="backfill-api-ids-title" className="text-sm font-bold text-slate-900 dark:text-white leading-tight">
                {lang === 'de'
                  ? `Spalten ${colLetter} (ID), ${sourceColLetter} (Quelle) & ${endpointColLetter} (Endpunkt-URL) füllen`
                  : `Backfill Columns ${colLetter} (ID), ${sourceColLetter} (Source) & ${endpointColLetter} (Endpoint URL)`}
              </h3>
              <p className="text-xs text-slate-700 dark:text-slate-300 mt-0.5">
                {stats.matched}/{stats.total}{' '}
                {lang === 'de' ? 'gefunden' : 'matched'} (
                {stats.matchedDeterministic}{' '}
                {lang === 'de' ? 'Katalog' : 'catalog'}
                {stats.matchedGemini > 0 ? `, ${stats.matchedGemini} Gemini` : ''}) ·{' '}
                {lang === 'de'
                  ? 'Bestehende Werte & Formeln in AO/AP/AQ werden niemals überschrieben.'
                  : 'Existing values & formulas in AO/AP/AQ are never overwritten.'}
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
                placeholder={lang === 'de' ? 'Modell / ID / Quelle / URL…' : 'Filter model / ID / source / URL…'}
                className="pl-7 pr-2.5 py-1 rounded-md border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white w-56"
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
        <div className="flex-1 min-h-0 overflow-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-b border-slate-200 dark:border-slate-700">
              <tr>
                <th className="py-2 px-3 w-8"></th>
                <th className="py-2 px-2 w-12 font-mono">{lang === 'de' ? 'Zeile' : 'Row'}</th>
                <th className="py-2 px-2 min-w-[155px]">{lang === 'de' ? 'Modell' : 'Model'}</th>
                <th className="py-2 px-2 w-14">{lang === 'de' ? 'Typ' : 'Type'}</th>
                <th className="py-2 px-2 min-w-[205px]">
                  {lang === 'de' ? `API-Modellname (${colLetter})` : `API Model Name (${colLetter})`}
                </th>
                <th className="py-2 px-2 min-w-[140px]">
                  {lang === 'de' ? `Quelle (${sourceColLetter})` : `Source (${sourceColLetter})`}
                </th>
                <th className="py-2 px-2 min-w-[270px]">
                  {lang === 'de' ? `Endpunkt-URL (${endpointColLetter})` : `Endpoint URL (${endpointColLetter})`}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {filteredItems.map((item) => {
                const idVal = editedIds[item.sheetRowNumber] ?? '';
                const srcVal = editedSources[item.sheetRowNumber] ?? '';
                const urlVal = editedEndpoints[item.sheetRowNumber] ?? '';
                const writable = rowHasWritableData(item);
                const checked = Boolean(selectedMap[item.sheetRowNumber] && writable);
                return (
                  <tr
                    key={item.sheetRowNumber}
                    className={`hover:bg-slate-50 dark:hover:bg-slate-800/40 ${
                      !writable ? 'opacity-65' : ''
                    }`}
                  >
                    <td className="py-1.5 px-3">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!writable}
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
                      {item.sheetRowNumber}
                    </td>
                    <td className="py-1.5 px-2 font-medium text-slate-900 dark:text-slate-100">
                      <div className="truncate max-w-[180px]" title={`${item.name} (${item.companyName})`}>
                        {item.name}
                      </div>
                      <div className="text-[10px] text-slate-500 dark:text-slate-400 truncate max-w-[180px]">
                        {item.companyName}
                      </div>
                    </td>
                    <td className="py-1.5 px-2">
                      <span
                        className={`inline-block px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                          item.isOpenWeights
                            ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                            : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
                        }`}
                      >
                        {item.isOpenWeights
                          ? lang === 'de'
                            ? 'Offen'
                            : 'Open'
                          : lang === 'de'
                          ? 'Geschl.'
                          : 'Closed'}
                      </span>
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        value={idVal}
                        readOnly={Boolean(item.existingApiModelId)}
                        title={
                          item.existingApiModelId
                            ? lang === 'de'
                              ? `Bereits in ${colLetter}${item.sheetRowNumber} vorhanden (wird nicht überschrieben)`
                              : `Already present in ${colLetter}${item.sheetRowNumber} (will not be overwritten)`
                            : undefined
                        }
                        onChange={(e) => handleFieldChange(item, 'id', e.target.value)}
                        placeholder="—"
                        className={`w-full px-2 py-1 rounded border font-mono text-xs ${
                          item.existingApiModelId
                            ? 'border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white'
                        }`}
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        value={srcVal}
                        readOnly={Boolean(item.existingApiModelSource)}
                        title={
                          item.existingApiModelSource
                            ? lang === 'de'
                              ? `Bereits in ${sourceColLetter}${item.sheetRowNumber} vorhanden`
                              : `Already present in ${sourceColLetter}${item.sheetRowNumber}`
                            : undefined
                        }
                        onChange={(e) => handleFieldChange(item, 'source', e.target.value)}
                        placeholder="—"
                        className={`w-full px-2 py-1 rounded border font-mono text-[11px] ${
                          item.existingApiModelSource
                            ? 'border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white'
                        }`}
                      />
                    </td>
                    <td className="py-1.5 px-2">
                      <input
                        type="text"
                        value={urlVal}
                        readOnly={Boolean(item.existingApiEndpointUrl)}
                        title={
                          item.existingApiEndpointUrl
                            ? lang === 'de'
                              ? `Bereits in ${endpointColLetter}${item.sheetRowNumber} vorhanden`
                              : `Already present in ${endpointColLetter}${item.sheetRowNumber}`
                            : urlVal || undefined
                        }
                        onChange={(e) => handleFieldChange(item, 'endpoint', e.target.value)}
                        placeholder="—"
                        className={`w-full px-2 py-1 rounded border font-mono text-[11px] ${
                          item.existingApiEndpointUrl
                            ? 'border-slate-200 dark:border-slate-800 bg-slate-100/80 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400'
                            : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-900 dark:text-white'
                        }`}
                      />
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
            {lang === 'de'
              ? `Zeilen (${selectedCellCount} leere Zellen in ${colRangeLabel}) ausgewählt`
              : `rows (${selectedCellCount} empty cells in ${colRangeLabel}) selected`}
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
                    ? `Schreibe ${colRangeLabel}…`
                    : `Writing ${colRangeLabel}…`
                  : lang === 'de'
                  ? `${selectedCellCount} Zellen in ${colRangeLabel} schreiben`
                  : `Write ${selectedCellCount} cells to ${colRangeLabel}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
