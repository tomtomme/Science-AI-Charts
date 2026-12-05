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

export function parseAaCellNumber(raw: string | undefined): number | null {
  if (!raw) return null;
  const clean = raw.trim().replace(/\s+/g, '').replace(',', '.').replace(/%$/, '');
  if (!clean || clean === '-' || clean === '—' || !/^-?\d+(\.\d+)?$/.test(clean)) {
    return null;
  }
  const num = Number(clean);
  return Number.isFinite(num) ? num : null;
}

export function extractAaSheetSnapshots(
  allModels: ModelRecord[],
  rawRows?: string[][],
  boldMask?: boolean[][],
  layout?: SheetColumnLayout,
  minHistoryRow = 36
): AaSheetModelSnapshot[] {
  const colIq = layout?.colActCodeReasonRaw ?? layout?.colActCodeReason ?? 3;
  const colNonHallu = layout?.colNonHallucinationRaw ?? layout?.colNonHallucination ?? 4;
  const colAcc = layout?.colScienceKnowledgeRaw ?? layout?.colScienceKnowledge ?? 5;
  const colMmmu = layout?.colMmmuProOldRaw ?? layout?.colMmmuProOld ?? 27;
  const colMlcr = layout?.colMedReasoningRaw ?? layout?.colMedReasoning ?? 7;
  const colExcel = layout?.colExcelAgentRaw ?? layout?.colExcelAgent ?? 8;
  const colAaModelName = layout?.colAaModelName ?? DEFAULT_AA_COL_AH_INDEX;

  const hasSeparateIqRaw =
    layout?.colActCodeReasonRaw !== undefined && layout.colActCodeReasonRaw !== layout.colActCodeReason;
  const hasSeparateNonHalluRaw =
    layout?.colNonHallucinationRaw !== undefined &&
    layout.colNonHallucinationRaw !== layout.colNonHallucination;
  const hasSeparateAccRaw =
    layout?.colScienceKnowledgeRaw !== undefined &&
    layout.colScienceKnowledgeRaw !== layout.colScienceKnowledge;
  const hasSeparateMmmuRaw =
    layout?.colMmmuProOldRaw !== undefined && layout.colMmmuProOldRaw !== layout.colMmmuProOld;
  const hasSeparateMlcrRaw =
    layout?.colMedReasoningRaw !== undefined && layout.colMedReasoningRaw !== layout.colMedReasoning;
  const hasSeparateExcelRaw =
    layout?.colExcelAgentRaw !== undefined && layout.colExcelAgentRaw !== layout.colExcelAgent;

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
      const readMetric = (
        hasSeparate: boolean,
        colIdx: number,
        fallback: number | null | undefined
      ): number | null =>
        hasSeparate && rawRows ? parseAaCellNumber(rawRows[rowIdx]?.[colIdx]) : numOrNull(fallback);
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
          iq: readMetric(hasSeparateIqRaw, colIq, s.actCodeReason),
          nonHallucination: readMetric(hasSeparateNonHalluRaw, colNonHallu, s.nonHallucination),
          accuracy: readMetric(hasSeparateAccRaw, colAcc, s.scienceKnowledge),
          mmmuPro: readMetric(hasSeparateMmmuRaw, colMmmu, s.visionPlotOld),
          mlcr: readMetric(hasSeparateMlcrRaw, colMlcr, s.medReasoning),
          excelAgent: readMetric(hasSeparateExcelRaw, colExcel, s.excelAgent),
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
  const colMmmu = layout?.colMmmuProOldRaw ?? layout?.colMmmuProOld ?? 27;
  const isRawColumn =
    layout?.colMmmuProOldRaw !== undefined && layout.colMmmuProOldRaw !== layout.colMmmuProOld;
  const numOrNull = (v: number | null | undefined): number | null =>
    typeof v === 'number' && Number.isFinite(v) ? v : null;

  const models: MmmuVisionAuditInput[] = allModels
    .filter((m) => typeof m.sheetRowNumber === 'number' && m.sheetRowNumber >= minHistoryRow)
    .map((m) => {
      const rowNum = m.sheetRowNumber as number;
      const rawAh = String(rawRows?.[rowNum - 1]?.[colAaModelName] ?? '').trim();
      const currentMmmuPro =
        isRawColumn && rawRows
          ? parseAaCellNumber(rawRows[rowNum - 1]?.[colMmmu])
          : numOrNull(m.rawScores.visionPlotOld);
      return {
        id: m.id,
        sheetRowNumber: rowNum,
        name: m.name,
        displayName: m.displayName,
        ...(rawAh ? { aaModelName: rawAh } : {}),
        companyName: m.companyName,
        releaseDate: m.releaseDate,
        currentMmmuPro,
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
      body: JSON.stringify({ models, isRawColumn }),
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
