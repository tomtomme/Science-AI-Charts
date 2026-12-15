import React, { useCallback, useState } from 'react';
import { flushSync } from 'react-dom';
import { BenchmarkPickerOption } from './BenchmarkDiffSection';
import { IGNORE_OPTION_VALUE, INSERT_NEW_ROW_OPTION_VALUE } from './monitorTypes';
import { Language } from '../../utils/i18n';

interface LazyRowAssignSelectProps {
  value: number | string;
  selectedRowLabel?: string | null;
  lang: Language;
  supportsInsertNewRow?: boolean;
  ignoreLabelDe?: string;
  className: string;
  getOptions: () => BenchmarkPickerOption[];
  onChange: (value: string) => void;
}

/**
 * High-performance `<select>` for assigning unmatched checker rows to Sheet rows.
 * Avoids eagerly computing similarity-sorted lists and mounting 200+ `<option>` DOM nodes
 * per row on every render; instead populates options lazily on first hover / pointerDown / focus.
 */
export const LazyRowAssignSelect: React.FC<LazyRowAssignSelectProps> = React.memo(
  ({
    value,
    selectedRowLabel,
    lang,
    supportsInsertNewRow = false,
    ignoreLabelDe = '🚫 Ignorieren (nicht mehr nachfragen)',
    className,
    getOptions,
    onChange,
  }) => {
    const [options, setOptions] = useState<BenchmarkPickerOption[] | null>(null);

    const ensureOptionsSync = useCallback(() => {
      if (options !== null) return;
      flushSync(() => {
        setOptions(getOptions());
      });
    }, [options, getOptions]);

    const prewarmOptions = useCallback(() => {
      if (options !== null) return;
      setOptions(getOptions());
    }, [options, getOptions]);

    const hasNumericValue =
      typeof value === 'number' &&
      Number.isFinite(value) &&
      value > 0 &&
      String(value) !== String(IGNORE_OPTION_VALUE) &&
      String(value) !== String(INSERT_NEW_ROW_OPTION_VALUE);

    return (
      <select
        value={value}
        onMouseEnter={prewarmOptions}
        onPointerDown={ensureOptionsSync}
        onFocus={ensureOptionsSync}
        onChange={(e) => onChange(e.target.value)}
        className={className}
      >
        <option value="">
          {supportsInsertNewRow
            ? lang === 'de'
              ? '— Zuordnen / ergänzen —'
              : '— Assign / Add —'
            : lang === 'de'
            ? '— Zuordnen —'
            : '— Assign —'}
        </option>
        {supportsInsertNewRow && (
          <option value={INSERT_NEW_ROW_OPTION_VALUE}>
            {lang === 'de' ? '➕ Als neues Modell ergänzen' : '➕ Add as new model'}
          </option>
        )}
        <option value={IGNORE_OPTION_VALUE}>
          {lang === 'de' ? ignoreLabelDe : "🚫 Ignore (don't ask again)"}
        </option>
        {options !== null ? (
          options.map((opt) => (
            <option key={opt.id} value={opt.sheetRowNumber}>
              {opt.displayName} ({opt.labelSuffix})
            </option>
          ))
        ) : hasNumericValue ? (
          <option value={value}>
            {selectedRowLabel ? `${selectedRowLabel} (#${value})` : `#${value}`}
          </option>
        ) : null}
      </select>
    );
  }
);

LazyRowAssignSelect.displayName = 'LazyRowAssignSelect';
