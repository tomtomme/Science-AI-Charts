import { ModelRecord } from '../types';
import {
  IntegrityCheckReport,
  IntegrityMonitorStatusResponse,
  IntegritySheetModelSnapshot,
} from '../types/integrityMonitor';
import { createMonitorApiClient, parseMonitorCellNumber } from './monitorApiClient';

export const INTEGRITY_COL_INDEX = 40; // Col AO: raw Integrity-Bench (-300..+100); dynamically overridden by columnLayout.colIntegrityRaw

export function extractIntegritySheetSnapshots(
  models: ModelRecord[],
  rawRows?: string[][],
  boldMask?: boolean[][],
  colIndex: number = INTEGRITY_COL_INDEX,
  minHistoryRow: number = 36,
  isRescaledSheet: boolean = false
): IntegritySheetModelSnapshot[] {
  return models
    .filter((m) => typeof m.sheetRowNumber === 'number' && m.sheetRowNumber >= minHistoryRow)
    .map((m) => {
      const rowNum = m.sheetRowNumber as number;
      const rawCell = rawRows?.[rowNum - 1]?.[colIndex];
      const maskCell = boldMask?.[rowNum - 1]?.[colIndex];
      return {
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        companyName: m.companyName,
        releaseDate: m.releaseDate,
        sheetRowNumber: rowNum,
        colAN: parseMonitorCellNumber(rawCell),
        colANIsBold: typeof maskCell === 'boolean' ? maskCell : null,
        isRescaledSheet,
      };
    });
}

export const integrityMonitorApi = createMonitorApiClient<
  IntegrityMonitorStatusResponse,
  IntegrityCheckReport,
  IntegritySheetModelSnapshot
>('/api/integrity-monitor');
