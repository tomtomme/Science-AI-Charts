import { ModelRecord } from '../types';
import {
  ValsCheckReport,
  ValsMonitorStatusResponse,
  ValsSheetModelSnapshot,
} from '../types/valsMonitor';
import { createMonitorApiClient } from './monitorApiClient';

export const VALS_COL_INDEX = 10; // Default Column K (0-based index 10)

export function parseValsCellNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const clean = raw.trim().replace(/\s+/g, '').replace(',', '.').replace(/%$/, '');
  if (!clean || clean === '-' || clean === '—' || !/^-?\d+(\.\d+)?$/.test(clean)) {
    return null;
  }
  const num = Number(clean);
  return Number.isFinite(num) ? num : null;
}

export function extractValsSheetSnapshots(
  models: ModelRecord[],
  rawRows?: string[][],
  boldMask?: boolean[][],
  colIndex: number = VALS_COL_INDEX,
  minHistoryRow: number = 36,
  hasSeparateRaw: boolean = false
): ValsSheetModelSnapshot[] {
  return models
    .filter((m) => typeof m.sheetRowNumber === 'number' && m.sheetRowNumber >= minHistoryRow)
    .map((m) => {
      const rowNum = m.sheetRowNumber as number;
      const maskCell = boldMask?.[rowNum - 1]?.[colIndex];
      const colKVal =
        hasSeparateRaw && rawRows
          ? parseValsCellNumber(rawRows[rowNum - 1]?.[colIndex])
          : typeof m.rawScores.econLegal === 'number'
          ? m.rawScores.econLegal
          : null;
      return {
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        companyName: m.companyName,
        releaseDate: m.releaseDate,
        sheetRowNumber: rowNum,
        colK: colKVal,
        colKIsBold: typeof maskCell === 'boolean' ? maskCell : null,
      };
    });
}

export const valsMonitorApi = createMonitorApiClient<
  ValsMonitorStatusResponse,
  ValsCheckReport,
  ValsSheetModelSnapshot
>('/api/vals-monitor');

export const fetchValsMonitorStatus = valsMonitorApi.fetchStatus;
export const triggerValsCheck = valsMonitorApi.triggerCheck;
export const updateValsPreferencesApi = valsMonitorApi.updatePreferences;
