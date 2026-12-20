import { ModelRecord, SheetColumnLayout } from '../types';
import {
  AaCheckReport,
  AaMonitorStatusResponse,
  AaSheetModelSnapshot,
  ModelResearchRequest,
  NewModelRowDraft,
  ReasoningLevel,
  ReasoningResolveResponse,
  ReasoningResolveRowInput,
} from '../types/aaMonitor';
import {
  buildAuthJsonHeaders,
  createMonitorApiClient,
  parseMonitorCellNumber,
  parseMonitorJsonResponse,
} from './monitorApiClient';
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
        hasSeparate && rawRows ? parseMonitorCellNumber(rawRows[rowIdx]?.[colIdx]) : numOrNull(fallback);
      const rawAh = String(rawRows?.[rowIdx]?.[colAaModelName] ?? '').trim();
      const rawReasoningCell =
        typeof layout?.colReasoning === 'number' && layout.colReasoning >= 0
          ? String(rawRows?.[rowIdx]?.[layout.colReasoning] ?? '').trim().toLowerCase()
          : '';
      const sheetReasoningLevel: ReasoningLevel | null =
        rawReasoningCell === 'none' || rawReasoningCell === 'non-reasoning'
          ? 'None'
          : rawReasoningCell === 'minimal' || rawReasoningCell === 'min'
          ? 'Minimal'
          : rawReasoningCell === 'low'
          ? 'Low'
          : rawReasoningCell === 'medium' || rawReasoningCell === 'med'
          ? 'Medium'
          : rawReasoningCell === 'high'
          ? 'High'
          : rawReasoningCell === 'xhigh' || rawReasoningCell === 'extra high' || rawReasoningCell === 'extra-high'
          ? 'Xhigh'
          : rawReasoningCell === 'max' || rawReasoningCell === 'maximum'
          ? 'Max'
          : rawReasoningCell === 'reasoning' || rawReasoningCell === 'thinking'
          ? 'Reasoning'
          : null;
      const sheetIsReasoning: boolean | null =
        sheetReasoningLevel !== null
          ? sheetReasoningLevel !== 'None'
          : rawReasoningCell === 'yes' ||
            rawReasoningCell === 'ja' ||
            rawReasoningCell === 'true' ||
            rawReasoningCell === '1'
          ? true
          : rawReasoningCell === 'no' ||
            rawReasoningCell === 'nein' ||
            rawReasoningCell === 'false' ||
            rawReasoningCell === '0'
          ? false
          : null;

      return {
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        ...(rawAh ? { aaModelName: rawAh } : {}),
        companyName: m.companyName,
        releaseDate: m.releaseDate,
        sheetRowNumber: rowNum,
        isReasoning: sheetIsReasoning,
        reasoningLevel: sheetReasoningLevel,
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

export async function resolveReasoningFlagsApi(
  rows: ReasoningResolveRowInput[]
): Promise<ReasoningResolveResponse> {
  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    '/api/aa-monitor/resolve-reasoning',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({ rows }),
    },
    60_000
  );
  const data = await parseMonitorJsonResponse<ReasoningResolveResponse & { error?: string }>(res);
  if (!Array.isArray(data.resolved)) {
    throw new Error(data.error || `Reasoning lookup failed (HTTP ${res.status})`);
  }
  return data;
}

