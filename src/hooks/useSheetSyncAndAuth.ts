import { useState, useEffect, useCallback } from 'react';
import { User } from 'firebase/auth';
import { LabEntry } from '../types';
import { FALLBACK_CSV_CONTENT } from '../data/rawCsvFallback';
import { FALLBACK_LAB_ENTRIES } from '../data/rawLabCsvFallback';
import {
  extractSheetDate,
  extractHeaderMetadata,
  extractCsvNotesMetadata,
  parseModelDataset,
  parseAllModels,
  parseCsvRows,
  detectSheetColumns,
} from '../utils/csvParser';
import { LoadedDatasets, loadModelsData } from '../services/dataService';
import { fetchLiveLabEntries } from '../services/labDataService';
import {
  fetchWeeklySheetTranslations,
  getBundledSheetTranslation,
  WeeklyTranslationApiResponse,
} from '../services/translationService';
import { initGoogleAuth, googleSignIn, googleSignOut, clearAccessToken } from '../services/googleAuthService';
import { DEFAULT_SPREADSHEET_ID } from '../services/googleSheetsService';

const SYNC_INTERVAL_SECONDS = 3600;

function applySheetTranslation(
  data: LoadedDatasets,
  tr: WeeklyTranslationApiResponse | null
): LoadedDatasets {
  const translated = tr?.translation;
  if (!translated) return data;
  return {
    ...data,
    headerMeta: {
      ...data.headerMeta,
      titleDe: translated.titleDe || data.headerMeta.titleDe,
      subtitleDe: translated.subtitleDe || data.headerMeta.subtitleDe,
      categoryNamesDe:
        Array.isArray(translated.categoryNamesDe) && translated.categoryNamesDe.length === 8
          ? translated.categoryNamesDe
          : data.headerMeta.categoryNamesDe,
      compositeScoreNamesDe:
        Array.isArray(translated.compositeScoreNamesDe) && translated.compositeScoreNamesDe.length === 3
          ? translated.compositeScoreNamesDe
          : data.headerMeta.compositeScoreNamesDe,
      retiredCategoryNamesDe:
        Array.isArray(translated.retiredCategoryNamesDe) && translated.retiredCategoryNamesDe.length === 4
          ? translated.retiredCategoryNamesDe
          : data.headerMeta.retiredCategoryNamesDe,
      translatedAt: tr.translatedAt ?? data.headerMeta.translatedAt,
      translationSource: 'gemini_weekly',
    },
    notesMeta: {
      ...data.notesMeta,
      section1TitleDe: translated.section1TitleDe || data.notesMeta.section1TitleDe,
      section1ContentDe: translated.section1ContentDe || data.notesMeta.section1ContentDe,
      section2TitleDe: translated.section2TitleDe || data.notesMeta.section2TitleDe,
      section2ContentDe: translated.section2ContentDe || data.notesMeta.section2ContentDe,
      section2ContentEn: translated.section2ContentEn || data.notesMeta.section2ContentEn,
    },
  };
}

export function useSheetSyncAndAuth(onSignedOut?: () => void) {
  const [loadedData, setLoadedData] = useState<LoadedDatasets>(() =>
    applySheetTranslation(
      {
        models: parseModelDataset(FALLBACK_CSV_CONTENT, 'new'),
        allModels: parseAllModels(FALLBACK_CSV_CONTENT),
        newModels: parseModelDataset(FALLBACK_CSV_CONTENT, 'new'),
        oldModels: parseModelDataset(FALLBACK_CSV_CONTENT, 'old'),
        worstCaseModels: parseModelDataset(FALLBACK_CSV_CONTENT, 'worstCase'),
        sheetFileDate: extractSheetDate(FALLBACK_CSV_CONTENT),
        sheetHeaderDate: null,
        lastSyncedAt: new Date(),
        isLive: false,
        columnLayout: detectSheetColumns(parseCsvRows(FALLBACK_CSV_CONTENT)),
        error: null,
        headerMeta: extractHeaderMetadata(FALLBACK_CSV_CONTENT),
        notesMeta: extractCsvNotesMetadata(FALLBACK_CSV_CONTENT),
      },
      getBundledSheetTranslation()
    )
  );

  const [labs, setLabs] = useState<LabEntry[]>(FALLBACK_LAB_ENTRIES);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(new Date());
  const [, setCountdown] = useState<number>(SYNC_INTERVAL_SECONDS);

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [oauthAccessToken, setOauthAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [activeSpreadsheetId] = useState<string>(DEFAULT_SPREADSHEET_ID);

  const isSheetsConnected =
    Boolean(oauthAccessToken) && loadedData.dataSource === 'sheets_api';

  const refreshData = useCallback(
    async (tokenOverride?: string | null, spreadsheetIdOverride?: string, forceRefresh = false) => {
      const effectiveToken = tokenOverride !== undefined ? tokenOverride : oauthAccessToken;
      const effectiveSpreadsheetId = spreadsheetIdOverride || activeSpreadsheetId;
      setIsSyncing(true);
      try {
        const [result, labRes] = await Promise.all([
          loadModelsData({
            accessToken: effectiveToken,
            spreadsheetId: effectiveSpreadsheetId,
            forceRefresh,
          }),
          fetchLiveLabEntries({
            accessToken: effectiveToken,
            spreadsheetId: effectiveSpreadsheetId,
            forceRefresh,
          }),
        ]);
        if (result.authError) {
          clearAccessToken();
          setOauthAccessToken(null);
        }
        if (result.newModels.length > 0 || result.oldModels.length > 0) {
          setLoadedData(applySheetTranslation(result, getBundledSheetTranslation()));
          if (result.isLive) {
            fetchWeeklySheetTranslations(result.headerMeta, result.notesMeta).then((tr) => {
              if (!tr?.translation) return;
              setLoadedData((prev) => applySheetTranslation(prev, tr));
            });
          }
        }
        if (labRes.entries && labRes.entries.length > 0) {
          setLabs(labRes.entries);
        }
        setLastSyncedAt(new Date());
        setCountdown(SYNC_INTERVAL_SECONDS);
      } catch (e) {
        console.warn('Sync notice:', e);
      } finally {
        setIsSyncing(false);
      }
    },
    [oauthAccessToken, activeSpreadsheetId]
  );

  useEffect(() => {
    const unsubscribe = initGoogleAuth(
      (user, token) => {
        setAuthUser(user);
        setOauthAccessToken(token);
      },
      (user) => {
        setAuthUser(user);
        setOauthAccessToken(null);
      }
    );
    return () => unsubscribe();
  }, []);

  const handleGoogleSignIn = useCallback(async () => {
    setIsSigningIn(true);
    try {
      const result = await googleSignIn();
      if (result) {
        setAuthUser(result.user);
        setOauthAccessToken(result.accessToken);
      }
    } catch (err) {
      console.error('Google sign-in failed:', err);
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const handleGoogleSignOut = useCallback(async () => {
    await googleSignOut();
    setAuthUser(null);
    setOauthAccessToken(null);
    onSignedOut?.();
  }, [onSignedOut]);

  useEffect(() => {
    refreshData();
  }, [refreshData]);

  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown((prev) => {
        if (prev <= 1) {
          refreshData();
          return SYNC_INTERVAL_SECONDS;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [refreshData]);

  return {
    loadedData,
    labs,
    isSyncing,
    lastSyncedAt,
    authUser,
    oauthAccessToken,
    isSigningIn,
    activeSpreadsheetId,
    isSheetsConnected,
    refreshData,
    handleGoogleSignIn,
    handleGoogleSignOut,
  };
}
