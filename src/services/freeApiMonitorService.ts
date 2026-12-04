import { ModelRecord, SheetColumnLayout } from '../types';
import {
  FreeApiCheckReport,
  FreeApiMonitorStatusResponse,
  FreeApiSheetModelSnapshot,
} from '../types/freeApiMonitor';
import { createMonitorApiClient } from './monitorApiClient';

export const NVIDIA_FREE_CATALOG_PAGE_URL =
  'https://build.nvidia.com/models?filters=nimType%3Anim_type_preview';
export const OPENROUTER_FREE_CATALOG_PAGE_URL =
  'https://openrouter.ai/models?max_output_price=0&max_price=0';

export function resolveFreeApiSheetColumns(layout?: SheetColumnLayout) {
  const colStoryline = layout?.colStoryline ?? 14; // Col O
  const colApiLink = layout?.colApiLink ?? 16; // Col Q
  const colApiModelName =
    layout?.colApiModelName ?? Math.max(40, (layout?.colFlag ?? 37) + 2); // Col AO
  const colApiModelSource = layout?.colApiModelSource ?? colApiModelName + 1; // Col AP
  const colApiEndpointUrl = layout?.colApiEndpointUrl ?? colApiModelName + 2; // Col AQ
  return {
    colStoryline,
    colApiLink,
    colApiModelName,
    colApiModelSource,
    colApiEndpointUrl,
  };
}

export function extractFreeApiSheetSnapshots(
  models: ModelRecord[],
  rawRows?: string[][],
  layout?: SheetColumnLayout,
  minHistoryRow: number = 36
): FreeApiSheetModelSnapshot[] {
  const cols = resolveFreeApiSheetColumns(layout);

  return models
    .filter((m) => typeof m.sheetRowNumber === 'number' && m.sheetRowNumber >= minHistoryRow)
    .map((m) => {
      const rowNum = m.sheetRowNumber as number;
      const row = rawRows?.[rowNum - 1];
      const storyline = String(row?.[cols.colStoryline] ?? m.storyline ?? '').trim();
      const apiLink = String(row?.[cols.colApiLink] ?? m.apiLink ?? '').trim();
      const apiModelId = String(row?.[cols.colApiModelName] ?? '').trim();
      const apiModelSource = String(row?.[cols.colApiModelSource] ?? '').trim();
      const apiEndpointUrl = String(row?.[cols.colApiEndpointUrl] ?? '').trim();

      return {
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        companyName: m.companyName,
        releaseDate: m.releaseDate,
        sheetRowNumber: rowNum,
        storyline,
        apiLink,
        apiModelId,
        apiModelSource,
        apiEndpointUrl,
      };
    });
}

export const freeApiMonitorApi = createMonitorApiClient<
  FreeApiMonitorStatusResponse,
  FreeApiCheckReport,
  FreeApiSheetModelSnapshot
>('/api/free-api-monitor');
