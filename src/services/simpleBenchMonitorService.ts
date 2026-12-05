import { ModelRecord } from '../types';
import {
  SimpleBenchCheckReport,
  SimpleBenchMonitorStatusResponse,
  SimpleBenchSheetModelSnapshot,
} from '../types/simpleBenchMonitor';
import { createMonitorApiClient } from './monitorApiClient';

export const DEFAULT_SIMPLEBENCH_COL_INDEX = 25; // Column Z: Trick Questions Raw (SimpleBench confirmed values)

export function parseSimpleBenchCellNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const clean = raw.trim().replace(/\s+/g, '').replace(',', '.').replace(/%$/, '');
  if (!clean || clean === '-' || clean === '—' || !/^-?\d+(\.\d+)?$/.test(clean)) {
    return null;
  }
  const num = Number(clean);
  return Number.isFinite(num) ? num : null;
}

export function extractSimpleBenchSheetSnapshots(
  models: ModelRecord[],
  rawRows?: string[][],
  boldMask?: boolean[][],
  colIndex: number = DEFAULT_SIMPLEBENCH_COL_INDEX,
  minHistoryRow: number = 36
): SimpleBenchSheetModelSnapshot[] {
  return models
    .filter((m) => typeof m.sheetRowNumber === 'number' && m.sheetRowNumber >= minHistoryRow)
    .map((m) => {
      const rowNum = m.sheetRowNumber as number;
      const colY = rawRows
        ? parseSimpleBenchCellNumber(rawRows[rowNum - 1]?.[colIndex])
        : typeof m.rawScores.trickQuestionsOld === 'number' &&
          Number.isFinite(m.rawScores.trickQuestionsOld)
        ? m.rawScores.trickQuestionsOld
        : null;
      const maskCell = boldMask?.[rowNum - 1]?.[colIndex];
      return {
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        companyName: m.companyName,
        releaseDate: m.releaseDate,
        sheetRowNumber: rowNum,
        colY,
        colYIsBold: typeof maskCell === 'boolean' ? maskCell : null,
      };
    });
}

export const simpleBenchMonitorApi = createMonitorApiClient<
  SimpleBenchMonitorStatusResponse,
  SimpleBenchCheckReport,
  SimpleBenchSheetModelSnapshot
>('/api/simplebench-monitor');

export const fetchSimpleBenchMonitorStatus = simpleBenchMonitorApi.fetchStatus;
export const triggerSimpleBenchCheck = simpleBenchMonitorApi.triggerCheck;
export const updateSimpleBenchPreferencesApi = simpleBenchMonitorApi.updatePreferences;
