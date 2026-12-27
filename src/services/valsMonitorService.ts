import { ModelRecord } from '../types';
import {
  ValsCheckReport,
  ValsMonitorStatusResponse,
  ValsSheetModelSnapshot,
} from '../types/valsMonitor';
import {
  createMonitorApiClient,
  parseMonitorCellNumber,
} from './monitorApiClient';

export const VALS_COL_INDEX = 10; // Default Column K (0-based index 10)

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
          ? parseMonitorCellNumber(rawRows[rowNum - 1]?.[colIndex])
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
