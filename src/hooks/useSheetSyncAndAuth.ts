import { useState, useEffect, useCallback, useRef } from 'react';
import type { User } from 'firebase/auth';
import { LabEntry } from '../types';
import { FALLBACK_CSV_CONTENT } from '../data/rawCsvFallback';
import { DEFAULT_SPREADSHEET_ID } from '../data/sheetConstants';
import {
  buildScoreDatasetFromAll,
  extractSheetDateFromRows,
  extractHeaderMetadataFromRows,
  extractCsvNotesMetadataFromRows,
  parseAllModelsFromRows,
  parseCsvRows,
  detectSheetColumns,
} from '../utils/csvParser';
import { LoadedDatasets, loadModelsData } from '../services/dataService';
import {
  fetchWeeklySheetTranslations,
  fetchWeeklyStorylineTranslations,
  getBundledSheetTranslation,
  WeeklyTranslationApiResponse,
} from '../services/translationService';
import { registerDynamicStorylineTranslations } from '../utils/storylineHelper';
import { initGoogleAuth, googleSignIn, googleSignOut, clearAccessToken } from '../services/googleAuthService';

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
      titleDe: /^\s*AI\s+for\s+Science\s*$/i.test(data.headerMeta.cellA1 || '')
        ? 'KI für die Wissenschaft'
        : translated.titleDe || data.headerMeta.titleDe,
      subtitleDe: translated.subtitleDe || data.headerMeta.subtitleDe,
      categoryNamesDe:
        Array.isArray(translated.categoryNamesDe) && translated.categoryNamesDe.length === 9
          ? translated.categoryNamesDe
          : data.headerMeta.categoryNamesDe,
      compositeScoreNamesDe:
        Array.isArray(translated.compositeScoreNamesDe) && translated.compositeScoreNamesDe.length >= 1
          ? translated.compositeScoreNamesDe
          : data.headerMeta.compositeScoreNamesDe,
      retiredCategoryNamesDe:
        Array.isArray(translated.retiredCategoryNamesDe) &&
        translated.retiredCategoryNamesDe.length >= (data.headerMeta.retiredCategoryNames?.length ?? 1)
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

export function useSheetSyncAndAuth(onSignedOut?: () => void, shouldLoadLabs = false) {
  const [loadedData, setLoadedData] = useState<LoadedDatasets>(() => {
    const fallbackRows = parseCsvRows(FALLBACK_CSV_CONTENT);
    const allModels = parseAllModelsFromRows(fallbackRows);
    const newModels = buildScoreDatasetFromAll(allModels, 'new');
    return applySheetTranslation(
      {
        models: newModels,
        allModels,
        newModels,
        sheetFileDate: extractSheetDateFromRows(fallbackRows),
        sheetHeaderDate: null,
        lastSyncedAt: new Date(),
        isLive: false,
        columnLayout: detectSheetColumns(fallbackRows),
        error: null,
        headerMeta: extractHeaderMetadataFromRows(fallbackRows),
        notesMeta: extractCsvNotesMetadataFromRows(fallbackRows),
      },
      getBundledSheetTranslation()
    );
  });

  const [labs, setLabs] = useState<LabEntry[]>([]);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<Date | null>(new Date());
  const [syncWarning, setSyncWarning] = useState<string | null>(null);

  const [authUser, setAuthUser] = useState<User | null>(null);
  const [oauthAccessToken, setOauthAccessToken] = useState<string | null>(null);
  const [isSigningIn, setIsSigningIn] = useState<boolean>(false);
  const [signInError, setSignInError] = useState<string | null>(null);
  const [activeSpreadsheetId] = useState<string>(DEFAULT_SPREADSHEET_ID);
  const syncSeqRef = useRef<number>(0);
  const labsFallbackSeededRef = useRef<boolean>(false);
  const labsLiveLoadedRef = useRef<boolean>(false);
  const labsFetchSeqRef = useRef<number>(0);
  const labsInFlightRef = useRef<{
    key: string;
    promise: Promise<Awaited<ReturnType<typeof import('../services/labDataService').fetchLiveLabEntries>>>;
  } | null>(null);
  const shouldLoadLabsRef = useRef<boolean>(shouldLoadLabs);
  shouldLoadLabsRef.current = shouldLoadLabs;
  const lastAuthedTranslationSeqRef = useRef<number>(-1);

  const isSheetsConnected =
    Boolean(oauthAccessToken) && loadedData.dataSource === 'sheets_api';

  const loadLabsLazily = useCallback(
    async (
      effectiveToken: string | null | undefined,
      effectiveSpreadsheetId: string,
      forceRefresh: boolean
    ) => {
      const key = `${effectiveToken ? 'auth' : 'pub'}::${effectiveSpreadsheetId}::${forceRefresh ? '1' : '0'}`;
      if (!forceRefresh && labsInFlightRef.current?.key === key) {
        return labsInFlightRef.current.promise;
      }

      const promise = (async () => {
        const labMod = await import('../services/labDataService');
        if (!labsFallbackSeededRef.current) {
          labsFallbackSeededRef.current = true;
          setLabs((prev) => (prev.length > 0 ? prev : labMod.FALLBACK_LAB_ENTRIES));
        }
        return labMod.fetchLiveLabEntries({
          accessToken: effectiveToken,
          spreadsheetId: effectiveSpreadsheetId,
          forceRefresh,
        });
      })();

      labsInFlightRef.current = { key, promise };
      try {
        return await promise;
      } finally {
        if (labsInFlightRef.current?.promise === promise) {
          labsInFlightRef.current = null;
        }
      }
    },
    []
  );

  const refreshData = useCallback(
    async (tokenOverride?: string | null, spreadsheetIdOverride?: string, forceRefresh = false) => {
      const effectiveToken = tokenOverride !== undefined ? tokenOverride : oauthAccessToken;
      const effectiveSpreadsheetId = spreadsheetIdOverride || activeSpreadsheetId;
      const includeLabs = shouldLoadLabsRef.current || labsFallbackSeededRef.current;
      const seq = ++syncSeqRef.current;
      setIsSyncing(true);
      try {
        const [modelsSettled, labsSettled] = await Promise.allSettled([
          loadModelsData({
            accessToken: effectiveToken,
            spreadsheetId: effectiveSpreadsheetId,
            forceRefresh,
          }),
          includeLabs
            ? loadLabsLazily(effectiveToken, effectiveSpreadsheetId, forceRefresh)
            : Promise.resolve(null),
        ]);

        if (seq !== syncSeqRef.current) return;

        const warnings: string[] = [];

        if (modelsSettled.status === 'fulfilled') {
          const result = modelsSettled.value;
          if (result.authError) {
            clearAccessToken();
            setOauthAccessToken(null);
          }
          if (result.error) {
            warnings.push(result.error);
          }
          if (result.newModels.length > 0 || result.allModels.length > 0) {
            setLoadedData(applySheetTranslation(result, getBundledSheetTranslation()));
            if (result.isLive) {
              fetchWeeklySheetTranslations(result.headerMeta, result.notesMeta)
                .then((tr) => {
                  if (seq !== syncSeqRef.current || !tr?.translation) return;
                  setLoadedData((prev) => applySheetTranslation(prev, tr));
                })
                .catch((err) => {
                  console.warn('Translation sync skipped:', err);
                });

              const liveStorylines = result.allModels
                .map((m) => m.storyline?.trim() || '')
                .filter((s) => s.length > 0);
              if (liveStorylines.length > 0) {
                fetchWeeklyStorylineTranslations(liveStorylines)
                  .then((storyTr) => {
                    if (seq !== syncSeqRef.current || !storyTr?.translations) return;
                    registerDynamicStorylineTranslations(storyTr.translations);
                  })
                  .catch((err) => {
                    console.warn('Storyline translation sync skipped:', err);
                  });
              }
            }
          }
        } else {
          console.warn('Model dataset sync failed:', modelsSettled.reason);
          warnings.push('Benchmark-Daten konnten nicht aktualisiert werden');
        }

        if (labsSettled.status === 'fulfilled') {
          const labRes = labsSettled.value;
          if (labRes) {
            if (labRes.entries && labRes.entries.length > 0) {
              setLabs(labRes.entries);
              if (labRes.isLive) {
                labsLiveLoadedRef.current = true;
              }
            }
            if (!labRes.isLive && modelsSettled.status === 'fulfilled' && modelsSettled.value.isLive) {
              warnings.push('Ökosystem-Daten nutzen lokalen Stand');
            }
          }
        } else {
          console.warn('Lab ecosystem sync failed:', labsSettled.reason);
          warnings.push('Ökosystem-Daten konnten nicht aktualisiert werden');
        }

        setSyncWarning(warnings.length > 0 ? warnings.join(' · ') : null);
        if (modelsSettled.status === 'fulfilled' || labsSettled.status === 'fulfilled') {
          setLastSyncedAt(new Date());
        }
      } catch (e) {
        if (seq === syncSeqRef.current) {
          console.warn('Sync notice:', e);
          setSyncWarning(e instanceof Error ? e.message : 'Sync fehlgeschlagen');
        }
      } finally {
        if (seq === syncSeqRef.current) {
          setIsSyncing(false);
        }
      }
    },
    [oauthAccessToken, activeSpreadsheetId, loadLabsLazily]
  );

  // Lazily load & fetch Lab Ecosystem entries on first visit to Ecosystem/Compare/Checker
  useEffect(() => {
    if (!shouldLoadLabs || (labsLiveLoadedRef.current && !oauthAccessToken)) return;
    const reqId = ++labsFetchSeqRef.current;
    void loadLabsLazily(oauthAccessToken, activeSpreadsheetId, false)
      .then((labRes) => {
        if (reqId !== labsFetchSeqRef.current) return;
        if (labRes?.entries && labRes.entries.length > 0) {
          setLabs(labRes.entries);
          if (labRes.isLive) {
            labsLiveLoadedRef.current = true;
          }
        }
      })
      .catch((err) => {
        console.warn('Lazy lab ecosystem sync failed:', err);
      });
  }, [shouldLoadLabs, oauthAccessToken, activeSpreadsheetId, loadLabsLazily]);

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

  const handleGoogleSignIn = useCallback(async (): Promise<boolean> => {
    setIsSigningIn(true);
    setSignInError(null);
    try {
      const result = await googleSignIn();
      if (result) {
        setAuthUser(result.user);
        setOauthAccessToken(result.accessToken);
        return true;
      }
      return false;
    } catch (err) {
      const code = (err as { code?: string })?.code || '';
      if (code === 'auth/popup-blocked') {
        setSignInError(
          'Anmelde-Popup wurde vom Browser blockiert. Bitte Popups für diese Seite erlauben und erneut versuchen.'
        );
      } else if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        setSignInError('Google-Anmeldung wurde abgebrochen.');
      } else if (code === 'auth/network-request-failed') {
        setSignInError(
          'Verbindung zur Google-Anmeldung fehlgeschlagen (Zeitüberschreitung oder Browser-/Tracking-Blocker für firebaseapp.com). Bitte Verbindung bzw. Blocker prüfen und erneut versuchen.'
        );
      } else {
        setSignInError(
          err instanceof Error && err.message
            ? err.message
            : 'Google-Anmeldung fehlgeschlagen. Bitte erneut versuchen.'
        );
      }
      const isExpectedPopupOutcome =
        code === 'auth/popup-blocked' ||
        code === 'auth/popup-closed-by-user' ||
        code === 'auth/cancelled-popup-request' ||
        code === 'auth/network-request-failed';
      if (isExpectedPopupOutcome) {
        console.warn('Google sign-in popup interrupted:', code);
      } else {
        console.error('Google sign-in failed:', err);
      }
      return false;
    } finally {
      setIsSigningIn(false);
    }
  }, []);

  const handleGoogleSignOut = useCallback(async () => {
    setSignInError(null);
    await googleSignOut();
    setAuthUser(null);
    setOauthAccessToken(null);
    onSignedOut?.();
  }, [onSignedOut]);

  const clearSignInError = useCallback(() => {
    setSignInError(null);
  }, []);

  const handleSheetsAuthExpired = useCallback(() => {
    clearAccessToken();
    setOauthAccessToken(null);
  }, []);

  useEffect(() => {
    refreshData();
  }, [refreshData]);

  // Once Firebase Auth finishes restoring from IndexedDB on initial load,
  // re-run translation checks with the authenticated Bearer token so any newly
  // added Sheet storylines (e.g. Future Rumors in Col AE) or C34 edits are translated immediately.
  // Deduplicated via localStorage + in-flight cache in translationService.ts and syncSeqRef guard.
  useEffect(() => {
    if (!authUser?.uid || !loadedData.isLive) return;
    if (lastAuthedTranslationSeqRef.current === syncSeqRef.current) return;
    lastAuthedTranslationSeqRef.current = syncSeqRef.current;

    let cancelled = false;
    fetchWeeklySheetTranslations(loadedData.headerMeta, loadedData.notesMeta)
      .then((tr) => {
        if (cancelled || !tr?.translation) return;
        setLoadedData((prev) => applySheetTranslation(prev, tr));
      })
      .catch(() => {
        // ignore background translation errors
      });

    const liveStorylines = loadedData.allModels
      .map((m) => m.storyline?.trim() || '')
      .filter((s) => s.length > 0);
    if (liveStorylines.length > 0) {
      fetchWeeklyStorylineTranslations(liveStorylines)
        .then((storyTr) => {
          if (cancelled || !storyTr?.translations) return;
          registerDynamicStorylineTranslations(storyTr.translations);
        })
        .catch(() => {
          // ignore background storyline translation errors
        });
    }
    return () => {
      cancelled = true;
    };
  }, [authUser?.uid, loadedData.isLive, loadedData.headerMeta, loadedData.notesMeta, loadedData.allModels]);

  useEffect(() => {
    const timer = setInterval(() => {
      void refreshData();
    }, SYNC_INTERVAL_SECONDS * 1000);
    return () => clearInterval(timer);
  }, [refreshData]);

  return {
    loadedData,
    labs,
    isSyncing,
    lastSyncedAt,
    syncWarning,
    authUser,
    oauthAccessToken,
    isSigningIn,
    signInError,
    clearSignInError,
    activeSpreadsheetId,
    isSheetsConnected,
    refreshData,
    handleGoogleSignIn,
    handleGoogleSignOut,
    handleSheetsAuthExpired,
  };
}
