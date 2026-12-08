import { FALLBACK_CSV_CONTENT, RAW_CSV_URL, DIRECT_EXPORT_CSV_URL } from '../data/rawCsvFallback';
import { AuthorSocialLink, ModelRecord, CsvNotesMetadata, SheetColumnLayout } from '../types';
import {
  buildScoreDatasetFromAll,
  extractHeaderMetadata,
  extractHeaderMetadataFromRows,
  extractSheetDate,
  extractSheetDateFromRows,
  parseModelDataset,
  parseModelDatasetFromRows,
  parseAllModels,
  parseAllModelsFromRows,
  extractCsvNotesMetadata,
  extractCsvNotesMetadataFromRows,
  findSheetStructuralRows,
  detectSheetColumns,
  parseCsvRows,
  CsvHeaderMetadata,
} from '../utils/csvParser';
import { DEFAULT_SPREADSHEET_ID, MAIN_SHEET_GID } from '../data/sheetConstants';

export type LoadedDataSource = 'sheets_api' | 'csv' | 'fallback';

export interface SyncState {
  isSyncing: boolean;
  lastSyncedAt: Date | null;
  sheetFileDate: string | null;
  sheetHeaderDate: string | null;
  error: string | null;
  isUsingFallback: boolean;
  dataSource: 'live' | 'fallback';
}

export interface LoadedDatasets {
  models: ModelRecord[];
  allModels: ModelRecord[];
  newModels: ModelRecord[];
  worstCaseModels: ModelRecord[];
  sheetFileDate: string | null;
  sheetHeaderDate: string | null;
  lastSyncedAt: Date;
  isLive: boolean;
  dataSource?: LoadedDataSource;
  spreadsheetId?: string;
  spreadsheetTitle?: string;
  activeSheetId?: number;
  activeSheetTitle?: string;
  historyStartRow?: number;
  sourcesNotesRow?: number | null;
  notesRow?: number;
  rawRows?: string[][];
  boldMask?: boolean[][];
  columnLayout?: SheetColumnLayout;
  error: string | null;
  authError?: boolean;
  headerMeta: CsvHeaderMetadata;
  notesMeta: CsvNotesMetadata;
}

export interface LoadModelsOptions {
  accessToken?: string | null;
  spreadsheetId?: string;
  sheetGid?: number;
  forceRefresh?: boolean;
}

/**
 * Fallback CSV fetcher used strictly before Google Workspace authentication is established.
 */
export async function fetchLiveCsv(): Promise<{
  csvText: string;
  isLive: boolean;
  headerDate: string | null;
}> {
  const cacheBuster = `_t=${Date.now()}`;
  const endpoints = [
    `${DIRECT_EXPORT_CSV_URL}&${cacheBuster}`,
    `${RAW_CSV_URL}&${cacheBuster}`,
  ];

  for (const url of endpoints) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 8000);

      const response = await fetch(url, {
        signal: controller.signal,
        cache: 'no-store',
        headers: {
          Accept: 'text/csv, text/plain, */*',
          'Cache-Control': 'no-cache, no-store, must-revalidate',
          Pragma: 'no-cache',
        },
      });

      clearTimeout(timeoutId);

      if (response.ok) {
        const headerDate = response.headers.get('last-modified') || response.headers.get('date');
        const csvText = await response.text();

        if (!csvText.includes('<HTML>') && !csvText.includes('<!DOCTYPE') && csvText.length >= 200) {
          return { csvText, isLive: true, headerDate };
        }
      }
    } catch (err) {
      console.warn(`Failed fetching from ${url}:`, err);
    }
  }

  // Weekly server-cached backup snapshot (kept max 7 days old) before static bundle fallback
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const snapRes = await fetch('/api/snapshots/weekly', {
      signal: controller.signal,
      cache: 'no-store',
    });
    clearTimeout(timeoutId);
    if (snapRes.ok && (snapRes.headers.get('content-type') || '').includes('application/json')) {
      const snap = (await snapRes.json()) as { mainCsv?: string | null; updatedAt?: string | null };
      if (snap?.mainCsv && snap.mainCsv.length >= 200) {
        return { csvText: snap.mainCsv, isLive: false, headerDate: snap.updatedAt ?? null };
      }
    }
  } catch {
    // Fall through to embedded bundle snapshot
  }

  return { csvText: FALLBACK_CSV_CONTENT, isLive: false, headerDate: null };
}

/**
 * Loads model datasets.
 * - When an OAuth accessToken is provided, fetches directly via Google Sheets API v4 (no CSV).
 * - Otherwise falls back to public CSV / embedded snapshot so charts still render before sign-in.
 */
export async function loadModelsData(options: LoadModelsOptions = {}): Promise<LoadedDatasets> {
  const {
    accessToken,
    spreadsheetId = DEFAULT_SPREADSHEET_ID,
    sheetGid = MAIN_SHEET_GID,
    forceRefresh = false,
  } = options;
  const now = new Date();

  let sheetsAuthError = false;
  let sheetsApiError: string | null = null;

  if (accessToken) {
    try {
      const {
        fetchSpreadsheetMetadata,
        fetchSheetGridWithFormatting,
        resolveSheetTab,
        GoogleSheetsApiError,
      } = await import('./googleSheetsService');
      try {
        const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken);
        const tab = resolveSheetTab(meta, sheetGid);
        const { rows, boldMask, cellO1Links } = await fetchSheetGridWithFormatting(
          spreadsheetId,
          tab.title,
          accessToken
        );

        const allModels = parseAllModelsFromRows(rows);
        const newModels = buildScoreDatasetFromAll(allModels, 'new');
        const worstCaseModels = buildScoreDatasetFromAll(allModels, 'worstCase');
        const sheetFileDate = extractSheetDateFromRows(rows);
        const headerMeta = extractHeaderMetadataFromRows(rows, cellO1Links);
        const notesMeta = extractCsvNotesMetadataFromRows(rows);
        const structure = findSheetStructuralRows(rows);
        const columnLayout = detectSheetColumns(rows);

        if (newModels.length === 0 && worstCaseModels.length === 0 && allModels.length === 0) {
          throw new Error(`No model records found in sheet "${tab.title}".`);
        }

        return {
          models: newModels,
          allModels,
          newModels,
          worstCaseModels,
          sheetFileDate,
          sheetHeaderDate: null,
          lastSyncedAt: now,
          isLive: true,
          dataSource: 'sheets_api',
          spreadsheetId: meta.spreadsheetId,
          spreadsheetTitle: meta.title,
          activeSheetId: tab.sheetId,
          activeSheetTitle: tab.title,
          historyStartRow: structure.historyStartRow,
          sourcesNotesRow: structure.sourcesNotesRow,
          notesRow: structure.notesRow,
          rawRows: rows,
          boldMask,
          columnLayout,
          error: null,
          headerMeta,
          notesMeta,
        };
      } catch (err) {
        sheetsAuthError = err instanceof GoogleSheetsApiError && err.isAuthError;
        sheetsApiError = err instanceof Error ? err.message : 'Google Sheets API error';
        console.warn('Google Sheets API load failed, falling back to live public CSV:', err);
      }
    } catch (importErr) {
      sheetsApiError = importErr instanceof Error ? importErr.message : 'Google Sheets API error';
      console.warn('Google Sheets API module load failed, falling back to live public CSV:', importErr);
    }
  }

  const fetchLiveO1Links = async (): Promise<AuthorSocialLink[] | undefined> => {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4500);
      const endpoint = forceRefresh ? '/api/sheet-o1-links?refresh=1' : '/api/sheet-o1-links';
      const res = await fetch(endpoint, {
        signal: controller.signal,
        cache: 'no-store',
      });
      clearTimeout(timeoutId);
      if (!res.ok) return undefined;
      const payload = await res.json();
      if (Array.isArray(payload?.links) && payload.links.length > 0) {
        return payload.links.filter(
          (item: any): item is AuthorSocialLink =>
            typeof item?.label === 'string' && typeof item?.url === 'string'
        );
      }
    } catch {
      // Static preview or offline mode falls back to KNOWN_AUTHOR_SOCIAL_URLS inside parseCellO1
    }
    return undefined;
  };

  const [{ csvText, isLive, headerDate }, liveO1Links] = await Promise.all([
    fetchLiveCsv(),
    fetchLiveO1Links(),
  ]);
  try {
    const parsedRows = parseCsvRows(csvText);
    const allModels = parseAllModelsFromRows(parsedRows);
    const newModels = buildScoreDatasetFromAll(allModels, 'new');
    const worstCaseModels = buildScoreDatasetFromAll(allModels, 'worstCase');
    const sheetFileDate = extractSheetDateFromRows(parsedRows);
    const headerMeta = extractHeaderMetadataFromRows(parsedRows, liveO1Links);
    const notesMeta = extractCsvNotesMetadataFromRows(parsedRows);
    const columnLayout = detectSheetColumns(parsedRows);
    const structure = findSheetStructuralRows(parsedRows);

    if (newModels.length === 0 && worstCaseModels.length === 0 && allModels.length === 0) {
      throw new Error('Keine Datensätze gefunden');
    }

    return {
      models: newModels,
      allModels,
      newModels,
      worstCaseModels,
      sheetFileDate,
      sheetHeaderDate: headerDate,
      lastSyncedAt: now,
      isLive,
      dataSource: isLive ? 'csv' : 'fallback',
      spreadsheetId,
      historyStartRow: structure.historyStartRow,
      sourcesNotesRow: structure.sourcesNotesRow,
      notesRow: structure.notesRow,
      rawRows: parsedRows,
      columnLayout,
      error: sheetsApiError,
      authError: sheetsAuthError || undefined,
      headerMeta,
      notesMeta,
    };
  } catch (err) {
    const fallbackRows = parseCsvRows(FALLBACK_CSV_CONTENT);
    const fallbackAll = parseAllModelsFromRows(fallbackRows);
    const fallbackNew = buildScoreDatasetFromAll(fallbackAll, 'new');
    const fallbackWorstCase = buildScoreDatasetFromAll(fallbackAll, 'worstCase');
    const sheetFileDate = extractSheetDateFromRows(fallbackRows);
    const headerMeta = extractHeaderMetadataFromRows(fallbackRows);
    const notesMeta = extractCsvNotesMetadataFromRows(fallbackRows);
    const columnLayout = detectSheetColumns(fallbackRows);
    const structure = findSheetStructuralRows(fallbackRows);

    return {
      models: fallbackNew,
      allModels: fallbackAll,
      newModels: fallbackNew,
      worstCaseModels: fallbackWorstCase,
      sheetFileDate,
      sheetHeaderDate: null,
      lastSyncedAt: now,
      isLive: false,
      dataSource: 'fallback',
      spreadsheetId,
      historyStartRow: structure.historyStartRow,
      sourcesNotesRow: structure.sourcesNotesRow,
      notesRow: structure.notesRow,
      rawRows: fallbackRows,
      columnLayout,
      error: sheetsApiError || (err instanceof Error ? err.message : 'Parser-Fehler'),
      authError: sheetsAuthError || undefined,
      headerMeta,
      notesMeta,
    };
  }
}
