import { ModelRecord } from '../types';
import {
  GdpxCheckReport,
  GdpxMonitorStatusResponse,
  GdpxSheetModelSnapshot,
} from '../types/gdpxMonitor';
import { createMonitorApiClient } from './monitorApiClient';

export const GDPX_COL_INDEX = 9; // Default Column J (0-based index 9)

export function parseGdpxCellNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const clean = raw.trim().replace(/\s+/g, '').replace(',', '.').replace(/%$/, '');
  if (!clean || clean === '-' || clean === '—' || !/^-?\d+(\.\d+)?$/.test(clean)) {
    return null;
  }
  const num = Number(clean);
  return Number.isFinite(num) ? num : null;
}

export function extractGdpxSheetSnapshots(
  models: ModelRecord[],
  rawRows?: string[][],
  boldMask?: boolean[][],
  colIndex: number = GDPX_COL_INDEX,
  minHistoryRow: number = 36,
  hasSeparateRaw: boolean = false
): GdpxSheetModelSnapshot[] {
  return models
    .filter((m) => typeof m.sheetRowNumber === 'number' && m.sheetRowNumber >= minHistoryRow)
    .map((m) => {
      const rowNum = m.sheetRowNumber as number;
      const maskCell = boldMask?.[rowNum - 1]?.[colIndex];
      const colJVal =
        hasSeparateRaw && rawRows
          ? parseGdpxCellNumber(rawRows[rowNum - 1]?.[colIndex])
          : typeof m.rawScores.trickQuestions === 'number'
          ? m.rawScores.trickQuestions
          : null;
      return {
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        companyName: m.companyName,
        releaseDate: m.releaseDate,
        sheetRowNumber: rowNum,
        colJ: colJVal,
        colJIsBold: typeof maskCell === 'boolean' ? maskCell : null,
      };
    });
}

export const gdpxMonitorApi = createMonitorApiClient<
  GdpxMonitorStatusResponse,
  GdpxCheckReport,
  GdpxSheetModelSnapshot
>('/api/gdpx-monitor');

export const fetchGdpxMonitorStatus = gdpxMonitorApi.fetchStatus;
export const triggerGdpxCheck = gdpxMonitorApi.triggerCheck;
export const updateGdpxPreferencesApi = gdpxMonitorApi.updatePreferences;
