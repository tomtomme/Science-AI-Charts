import { ModelRecord } from '../types';
import {
  GdpxCheckReport,
  GdpxMonitorStatusResponse,
  GdpxSheetModelSnapshot,
} from '../types/gdpxMonitor';
import { createMonitorApiClient, parseMonitorCellNumber } from './monitorApiClient';

export const GDPX_COL_INDEX = 9; // Default Column J (0-based index 9)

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
          ? parseMonitorCellNumber(rawRows[rowNum - 1]?.[colIndex])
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
