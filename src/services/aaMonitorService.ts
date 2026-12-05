import { ModelRecord, SheetColumnLayout } from '../types';
import {
  AaCheckReport,
  AaMonitorStatusResponse,
  AaSheetModelSnapshot,
  MmmuVisionAuditInput,
  MmmuVisionAuditReport,
  ModelResearchRequest,
  NewModelRowDraft,
} from '../types/aaMonitor';
import {
  buildAuthJsonHeaders,
  createMonitorApiClient,
  parseMonitorJsonResponse,
} from './monitorApiClient';
import { isStaticPreviewError } from './pricingMonitorService';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';

export const aaMonitorApi = createMonitorApiClient<
  AaMonitorStatusResponse,
  AaCheckReport,
  AaSheetModelSnapshot
>('/api/aa-monitor');

export const DEFAULT_AA_COL_AH_INDEX = 33;

export function extractAaSheetSnapshots(
  allModels: ModelRecord[],
  rawRows?: string[][],
  boldMask?: boolean[][],
  layout?: SheetColumnLayout,
  minHistoryRow = 36
): AaSheetModelSnapshot[] {
  const colIq = layout?.colActCodeReason ?? 3;
  const colNonHallu = layout?.colNonHallucination ?? 4;
  const colAcc = layout?.colScienceKnowledge ?? 5;
  const colMmmu = layout?.colMmmuProOld ?? 25;
  const colMlcr = layout?.colMedReasoning ?? 7;
  const colExcel = layout?.colExcelAgent ?? 8;
  const colAaModelName = layout?.colAaModelName ?? DEFAULT_AA_COL_AH_INDEX;

  const getBold = (rowIdx: number, colIdx: number): boolean | null => {
    const val = boldMask?.[rowIdx]?.[colIdx];
    return typeof val === 'boolean' ? val : null;
  };

  return allModels
    .filter((m) => typeof m.sheetRowNumber === 'number' && m.sheetRowNumber >= minHistoryRow)
    .map((m) => {
      const rowNum = m.sheetRowNumber as number;
      const rowIdx = rowNum - 1;
      const s = m.rawScores;
      const numOrNull = (v: number | null | undefined): number | null =>
        typeof v === 'number' && Number.isFinite(v) ? v : null;
      const rawAh = String(rawRows?.[rowIdx]?.[colAaModelName] ?? '').trim();

      return {
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        ...(rawAh ? { aaModelName: rawAh } : {}),
        companyName: m.companyName,
        releaseDate: m.releaseDate,
        sheetRowNumber: rowNum,
        scores: {
          iq: numOrNull(s.actCodeReason),
          nonHallucination: numOrNull(s.nonHallucination),
          accuracy: numOrNull(s.scienceKnowledge),
          mmmuPro: numOrNull(s.visionPlotOld),
          mlcr: numOrNull(s.medReasoning),
          excelAgent: numOrNull(s.excelAgent),
        },
        boldMask: {
          iq: getBold(rowIdx, colIq),
          nonHallucination: getBold(rowIdx, colNonHallu),
          accuracy: getBold(rowIdx, colAcc),
          mmmuPro: getBold(rowIdx, colMmmu),
          mlcr: getBold(rowIdx, colMlcr),
          excelAgent: getBold(rowIdx, colExcel),
        },
      };
    });
}

export async function requestNewModelRowDraft(
  payload: ModelResearchRequest
): Promise<NewModelRowDraft> {
  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    '/api/model-research/draft',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    90_000
  );
  const data = await parseMonitorJsonResponse<{ draft?: NewModelRowDraft; error?: string }>(res);
  if (!data.draft) {
    throw new Error(data.error || `Model research failed (HTTP ${res.status})`);
  }
  return data.draft;
}

export async function requestMmmuVisionAudit(
  allModels: ModelRecord[],
  rawRows?: string[][],
  layout?: SheetColumnLayout,
  minHistoryRow = 36
): Promise<MmmuVisionAuditReport> {
  const colAaModelName = layout?.colAaModelName ?? DEFAULT_AA_COL_AH_INDEX;
  const numOrNull = (v: number | null | undefined): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;

  const models: MmmuVisionAuditInput[] = allModels
    .filter((m) => typeof m.sheetRowNumber === 'number' && m.sheetRowNumber >= minHistoryRow)
    .map((m) => {
      const rowNum = m.sheetRowNumber as number;
      const rawAh = String(rawRows?.[rowNum - 1]?.[colAaModelName] ?? '').trim();
      return {
        id: m.id,
        sheetRowNumber: rowNum,
        name: m.name,
        displayName: m.displayName,
        ...(rawAh ? { aaModelName: rawAh } : {}),
        companyName: m.companyName,
        releaseDate: m.releaseDate,
        currentMmmuPro: numOrNull(m.rawScores.visionPlotOld),
        iq: numOrNull(m.rawScores.actCodeReason),
        science: numOrNull(m.rawScores.scienceKnowledge),
        dataAnalysis: numOrNull(m.rawScores.excelAgent),
        iqOld: numOrNull(m.rawScores.iqOld),
        scienceOld: numOrNull(m.rawScores.scienceKnowledgeOld),
      };
    });

  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    '/api/aa-monitor/mmmu-vision-audit',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ models }),
    },
    120_000
  );
  const data = await parseMonitorJsonResponse<{
    report?: MmmuVisionAuditReport;
    error?: string;
  }>(res);
  if (!data.report) {
    throw new Error(data.error || `MMMU-Pro vision audit failed (HTTP ${res.status})`);
  }
  return data.report;
}

export { isStaticPreviewError };
