import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import type { User } from 'firebase/auth';
import { BenchmarkMonitorApiClient } from '../services/monitorApiClient';
import { isGitHubPagesHost, isStaticPreviewError } from '../services/pricingMonitorService';
import { ManualRowMapping } from '../types/integrityMonitor';
import {
  LocalMonitorKey,
  MonitorKey,
  MonitorPreferencesState,
  loadLocalMonitorPreferences,
  prefsSignature,
  sanitizeMonitorPreferences,
  saveLocalMonitorPreferences,
  saveMonitorPreferencesToFirestore,
  seedMonitorPreferencesIfMissing,
  subscribeMonitorPreferences,
  toMonitorKey,
} from '../services/monitorPreferencesStore';

export interface BenchmarkMonitorStatusBase<TReport> {
  report: TReport | null;
  isDue: boolean;
  isRunning: boolean;
  lastError: string | null;
}

interface ReportWithPreferences {
  ignoredIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
}

interface UseBenchmarkMonitorOptions<
  TStatus extends BenchmarkMonitorStatusBase<TReport>,
  TReport,
  TSnapshot,
> {
  label: string;
  api: BenchmarkMonitorApiClient<TStatus, TReport, TSnapshot>;
  extractSnapshots: () => TSnapshot[];
  doesReportMatchLiveSheet: (report: TReport) => boolean;
  authUser: User | null;
  isSheetsConnected: boolean;
  hasLoadedModels: boolean;
  isModalOpen: boolean;
  dailyAutoCheckEnabled: boolean;
  useFirestore?: boolean;
  localMonitorKey?: LocalMonitorKey;
}

export function useBenchmarkMonitor<
  TStatus extends BenchmarkMonitorStatusBase<TReport>,
  TReport extends ReportWithPreferences,
  TSnapshot,
>({
  label,
  api,
  extractSnapshots,
  doesReportMatchLiveSheet,
  authUser,
  isSheetsConnected,
  hasLoadedModels,
  isModalOpen,
  dailyAutoCheckEnabled,
  useFirestore = true,
  localMonitorKey,
}: UseBenchmarkMonitorOptions<TStatus, TReport, TSnapshot>) {
  const firestoreKey = useMemo<MonitorKey | null>(
    () => (useFirestore ? toMonitorKey(label) : null),
    [label, useFirestore]
  );
  const monitorKey = useMemo<LocalMonitorKey>(
    () => localMonitorKey ?? firestoreKey ?? 'freeapi',
    [localMonitorKey, firestoreKey]
  );
  const authUid = authUser?.uid ?? null;

  const [report, setReport] = useState<TReport | null>(null);
  const [isChecking, setIsChecking] = useState<boolean>(false);
  const [checkError, setCheckError] = useState<string | null>(null);
  const [apiAvailable, setApiAvailable] = useState<boolean>(() => !isGitHubPagesHost());
  const [loadedUid, setLoadedUid] = useState<string | null>(null);

  const prefsReady = !useFirestore || authUid === null || loadedUid === authUid;
  const prefsRef = useRef<MonitorPreferencesState>(
    loadLocalMonitorPreferences(monitorKey, label, authUid)
  );
  const lastPushedSigRef = useRef<string | null>(null);
  const lastAutoResyncSigRef = useRef<string | null>(null);
  const resyncSeqRef = useRef<number>(0);
  const mutationSeqRef = useRef<number>(0);
  const hasAutoCheckedSessionRef = useRef<boolean>(false);

  const extractSnapshotsRef = useRef(extractSnapshots);
  extractSnapshotsRef.current = extractSnapshots;
  const isSheetsConnectedRef = useRef(isSheetsConnected);
  isSheetsConnectedRef.current = isSheetsConnected;
  const hasLoadedModelsRef = useRef(hasLoadedModels);
  hasLoadedModelsRef.current = hasLoadedModels;
  const isCheckingRef = useRef(isChecking);
  isCheckingRef.current = isChecking;
  const checkErrorRef = useRef(checkError);
  checkErrorRef.current = checkError;

  const resetAuthState = useCallback(() => {
    setCheckError(null);
    hasAutoCheckedSessionRef.current = false;
    setLoadedUid(null);
    lastPushedSigRef.current = null;
    lastAutoResyncSigRef.current = null;
  }, []);

  const syncReportWithAuthoritativePrefs = useCallback(
    async (incoming: TReport, targetPrefs: MonitorPreferencesState): Promise<TReport> => {
      const incomingPrefs = sanitizeMonitorPreferences({
        ignoredIds: incoming.ignoredIds,
        manualMappings: incoming.manualMappings,
      });
      const targetClean = sanitizeMonitorPreferences(targetPrefs);
      const targetSig = prefsSignature(targetClean);
      const incomingSig = prefsSignature(incomingPrefs);

      if (incomingSig === targetSig) {
        lastPushedSigRef.current = targetSig;
        return incoming;
      }

      if (
        !authUid &&
        targetClean.ignoredIds.length === 0 &&
        Object.keys(targetClean.manualMappings).length === 0 &&
        (incomingPrefs.ignoredIds.length > 0 ||
          Object.keys(incomingPrefs.manualMappings).length > 0)
      ) {
        prefsRef.current = incomingPrefs;
        saveLocalMonitorPreferences(monitorKey, label, incomingPrefs, null);
        lastPushedSigRef.current = incomingSig;
        return incoming;
      }

      if (!authUid) {
        return incoming;
      }

      try {
        const snapshots =
          isSheetsConnectedRef.current && hasLoadedModelsRef.current
            ? extractSnapshotsRef.current()
            : [];
        lastPushedSigRef.current = targetSig;
        const updated = await api.updatePreferences({
          replaceAll: true,
          ignoredIds: targetClean.ignoredIds,
          manualMappings: targetClean.manualMappings,
          models: snapshots,
        });
        if (updated) {
          if (snapshots.length > 0 && updated.manualMappings) {
            const healed = sanitizeMonitorPreferences({
              ignoredIds: targetClean.ignoredIds,
              manualMappings: updated.manualMappings,
            });
            if (prefsSignature(healed) !== targetSig) {
              prefsRef.current = healed;
              saveLocalMonitorPreferences(monitorKey, label, healed, authUid);
              lastPushedSigRef.current = prefsSignature(healed);
              if (authUid && firestoreKey) {
                void saveMonitorPreferencesToFirestore(authUid, firestoreKey, healed).catch((err) => {
                  console.warn(`Could not persist healed ${label} mappings:`, err);
                });
              }
            }
          }
          return updated;
        }
      } catch {
        // Keep incoming report if server sync fails transiently
      }
      return incoming;
    },
    [api, authUid, firestoreKey, label, monitorKey]
  );

  // Subscribe to Firestore when signed in; load localStorage when anonymous or local-only monitor
  useEffect(() => {
    lastPushedSigRef.current = null;

    if (!authUid || !firestoreKey) {
      prefsRef.current = loadLocalMonitorPreferences(monitorKey, label, authUid);
      if (authUid && !firestoreKey) {
        setLoadedUid(authUid);
      }
      return;
    }

    let cancelled = false;
    prefsRef.current = loadLocalMonitorPreferences(monitorKey, label, authUid);

    const unsubscribe = subscribeMonitorPreferences(authUid, firestoreKey, {
      onSnapshotData: ({ exists, prefs }) => {
        if (cancelled) return;

        if (exists) {
          prefsRef.current = prefs;
          saveLocalMonitorPreferences(monitorKey, label, prefs, authUid);
          setLoadedUid(authUid);

          const nextSig = prefsSignature(prefs);
          if (lastPushedSigRef.current !== nextSig) {
            const seqAtPush = mutationSeqRef.current;
            const snapshots =
              isSheetsConnectedRef.current && hasLoadedModelsRef.current
                ? extractSnapshotsRef.current()
                : [];
            lastPushedSigRef.current = nextSig;
            void api
              .updatePreferences({
                replaceAll: true,
                ignoredIds: prefs.ignoredIds,
                manualMappings: prefs.manualMappings,
                models: snapshots,
              })
              .then((updated) => {
                if (!cancelled && updated && mutationSeqRef.current === seqAtPush) {
                  setReport(updated);
                }
              })
              .catch(() => {
                // ignore offline/static preview errors here
              });
          }
          return;
        }

        // Firestore document does not exist yet: seed from localStorage / active server cache if non-empty
        void (async () => {
          const localPrefs = loadLocalMonitorPreferences(monitorKey, label, authUid);
          const status = await api.fetchStatus().catch(() => null);
          if (cancelled) return;

          const serverReport = status?.report ?? null;
          const serverPrefs = serverReport
            ? sanitizeMonitorPreferences({
                ignoredIds: serverReport.ignoredIds,
                manualMappings: serverReport.manualMappings,
              })
            : { ignoredIds: [], manualMappings: {} };

          const mergedSeed = sanitizeMonitorPreferences({
            ignoredIds: [...localPrefs.ignoredIds, ...serverPrefs.ignoredIds],
            manualMappings: { ...serverPrefs.manualMappings, ...localPrefs.manualMappings },
          });

          prefsRef.current = mergedSeed;
          saveLocalMonitorPreferences(monitorKey, label, mergedSeed, authUid);

          if (
            mergedSeed.ignoredIds.length > 0 ||
            Object.keys(mergedSeed.manualMappings).length > 0
          ) {
            try {
              await seedMonitorPreferencesIfMissing(authUid, firestoreKey, mergedSeed);
            } catch (err) {
              console.warn(`Could not seed ${label} preferences to Firestore:`, err);
            }
          }

          if (!cancelled) {
            setLoadedUid(authUid);
          }
        })();
      },
      onError: (err) => {
        if (cancelled) return;
        console.warn(`Firestore listener notice for ${label}:`, err.message);
        prefsRef.current = loadLocalMonitorPreferences(monitorKey, label, authUid);
        setLoadedUid(authUid);
      },
    });

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [api, authUid, firestoreKey, label, monitorKey]);

  const handleRunCheck = useCallback(
    async (trigger: 'manual' | 'daily_auto' = 'manual') => {
      if (!authUid) {
        return;
      }
      setIsChecking(true);
      setCheckError(null);
      try {
        const snapshots = isSheetsConnected ? extractSnapshots() : [];
        const activePrefs = sanitizeMonitorPreferences(prefsRef.current);
        const canPushPrefs = Boolean(authUid) && isSheetsConnected;
        if (canPushPrefs) {
          lastPushedSigRef.current = prefsSignature(activePrefs);
        }

        const nextReport = await api.triggerCheck(
          snapshots,
          trigger,
          canPushPrefs
            ? {
                replaceAll: true,
                ignoredIds: activePrefs.ignoredIds,
                manualMappings: activePrefs.manualMappings,
              }
            : undefined
        );

        if (snapshots.length > 0 && nextReport.manualMappings) {
          const healed = sanitizeMonitorPreferences({
            ignoredIds: activePrefs.ignoredIds,
            manualMappings: nextReport.manualMappings,
          });
          if (prefsSignature(healed) !== prefsSignature(activePrefs)) {
            prefsRef.current = healed;
            saveLocalMonitorPreferences(monitorKey, label, healed, authUid);
            lastPushedSigRef.current = prefsSignature(healed);
            if (authUid && firestoreKey) {
              void saveMonitorPreferencesToFirestore(authUid, firestoreKey, healed).catch((err) => {
                console.warn(`Could not persist healed ${label} mappings:`, err);
              });
            }
          }
        }

        setApiAvailable(true);
        lastAutoResyncSigRef.current = null;
        setReport(nextReport);
      } catch (err) {
        if (isStaticPreviewError(err)) {
          setApiAvailable(false);
          setCheckError(null);
        } else {
          const msg = err instanceof Error ? err.message : `${label} check failed.`;
          setCheckError(msg);
        }
      } finally {
        setIsChecking(false);
      }
    },
    [api, authUid, extractSnapshots, firestoreKey, isSheetsConnected, label, monitorKey]
  );

  const isDiffValidForSheet = useMemo(() => {
    if (!isSheetsConnected || !report) return false;
    return doesReportMatchLiveSheet(report);
  }, [isSheetsConnected, report, doesReportMatchLiveSheet]);

  const checkStatus = useCallback(async () => {
    if (isGitHubPagesHost()) {
      setApiAvailable(false);
      return null;
    }
    try {
      const status = await api.fetchStatus();
      setApiAvailable(true);
      if (status.report) {
        const synced = await syncReportWithAuthoritativePrefs(
          status.report,
          prefsRef.current
        );
        setReport(synced);
        status.report = synced;
      }
      if (status.lastError) {
        setCheckError(status.lastError);
      }
      return status;
    } catch (err) {
      if (isStaticPreviewError(err)) {
        setApiAvailable(false);
      }
      return null;
    }
  }, [api, syncReportWithAuthoritativePrefs]);

  const checkStatusRef = useRef(checkStatus);
  checkStatusRef.current = checkStatus;
  const handleRunCheckRef = useRef(handleRunCheck);
  handleRunCheckRef.current = handleRunCheck;
  const doesReportMatchLiveSheetRef = useRef(doesReportMatchLiveSheet);
  doesReportMatchLiveSheetRef.current = doesReportMatchLiveSheet;
  const lastStatusFetchRef = useRef<{ authUid: string | null; at: number } | null>(null);

  useEffect(() => {
    if (!prefsReady) return;
    // Skip 6 background monitor status requests on initial load for anonymous visitors
    if (!authUid && !isModalOpen) return;

    const now = Date.now();
    const prevFetch = lastStatusFetchRef.current;
    const isFreshForSession =
      prevFetch !== null &&
      prevFetch.authUid === (authUid ?? null) &&
      now - prevFetch.at < 60_000;
    if (isFreshForSession && (!dailyAutoCheckEnabled || hasAutoCheckedSessionRef.current)) {
      return;
    }

    let cancelled = false;
    (async () => {
      lastStatusFetchRef.current = { authUid: authUid ?? null, at: Date.now() };
      const status = await checkStatusRef.current();
      if (cancelled || !status) return;

      // Only run live checks automatically when authenticated, connected to live Sheets,
      // and the user has daily auto-check enabled (at most once per session to prevent re-trigger loops).
      if (
        authUid &&
        isSheetsConnected &&
        hasLoadedModels &&
        dailyAutoCheckEnabled &&
        !hasAutoCheckedSessionRef.current &&
        !status.isRunning &&
        !isCheckingRef.current &&
        !checkErrorRef.current
      ) {
        const cachedMatchesLive =
          Boolean(status.report) && doesReportMatchLiveSheetRef.current(status.report as TReport);
        const needsRun = !status.report || !cachedMatchesLive || status.isDue;

        if (needsRun) {
          hasAutoCheckedSessionRef.current = true;
          await handleRunCheckRef.current('daily_auto');
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [
    prefsReady,
    authUid,
    isSheetsConnected,
    hasLoadedModels,
    dailyAutoCheckEnabled,
    isModalOpen,
  ]);

  // Fast server-side re-diff whenever the live Sheet changes (e.g. after inserting a new model row
  // or updating cells) while a fetched report is already loaded, so remaining unmatched/new models
  // stay immediately visible with updated row numbers without forcing another "Check now" click.
  useEffect(() => {
    if (
      !isModalOpen ||
      !prefsReady ||
      !authUid ||
      !isSheetsConnected ||
      !hasLoadedModels ||
      !report ||
      isDiffValidForSheet ||
      isCheckingRef.current
    ) {
      return;
    }

    const reportMeta = report as unknown as { checkedAt?: string; models?: unknown[] };
    if (!Array.isArray(reportMeta.models) || reportMeta.models.length === 0) {
      return;
    }

    const snapshots = extractSnapshots();
    if (snapshots.length === 0) return;

    const resyncSig = `${reportMeta.checkedAt ?? ''}::${JSON.stringify(snapshots)}`;
    if (lastAutoResyncSigRef.current === resyncSig) {
      return;
    }
    lastAutoResyncSigRef.current = resyncSig;

    let cancelled = false;
    const myResyncSeq = ++resyncSeqRef.current;
    const seqAtStart = mutationSeqRef.current;
    const activePrefs = sanitizeMonitorPreferences(prefsRef.current);

    void api
      .updatePreferences({
        replaceAll: true,
        ignoredIds: activePrefs.ignoredIds,
        manualMappings: activePrefs.manualMappings,
        models: snapshots,
      })
      .then((updated) => {
        if (
          cancelled ||
          !updated ||
          mutationSeqRef.current !== seqAtStart ||
          resyncSeqRef.current !== myResyncSeq
        ) {
          return;
        }
        if (updated.manualMappings) {
          const healed = sanitizeMonitorPreferences({
            ignoredIds: activePrefs.ignoredIds,
            manualMappings: updated.manualMappings,
          });
          if (prefsSignature(healed) !== prefsSignature(activePrefs)) {
            prefsRef.current = healed;
            saveLocalMonitorPreferences(monitorKey, label, healed, authUid);
            lastPushedSigRef.current = prefsSignature(healed);
            if (authUid && firestoreKey) {
              void saveMonitorPreferencesToFirestore(authUid, firestoreKey, healed).catch((err) => {
                console.warn(`Could not persist healed ${label} mappings:`, err);
              });
            }
          }
        }
        setReport(updated);
      })
      .catch(() => {
        // Keep current report quietly if transient network error occurs during background re-diff
      });

    return () => {
      cancelled = true;
    };
  }, [
    isModalOpen,
    prefsReady,
    authUid,
    isSheetsConnected,
    hasLoadedModels,
    report,
    isDiffValidForSheet,
    extractSnapshots,
    api,
    firestoreKey,
    label,
    monitorKey,
  ]);

  const applyPreferenceMutation = useCallback(
    async (nextPrefsRaw: MonitorPreferencesState, fallbackErrorMessage: string) => {
      const seq = ++mutationSeqRef.current;
      const nextPrefs = sanitizeMonitorPreferences(nextPrefsRaw);
      prefsRef.current = nextPrefs;
      saveLocalMonitorPreferences(monitorKey, label, nextPrefs, authUid);
      lastPushedSigRef.current = prefsSignature(nextPrefs);

      const snapshots = isSheetsConnected ? extractSnapshots() : [];
      const firestorePromise =
        authUid && firestoreKey
          ? saveMonitorPreferencesToFirestore(authUid, firestoreKey, nextPrefs)
          : Promise.resolve();
      const serverPromise = authUid
        ? api.updatePreferences({
            replaceAll: true,
            ignoredIds: nextPrefs.ignoredIds,
            manualMappings: nextPrefs.manualMappings,
            models: snapshots,
          })
        : Promise.resolve(null);

      const [fsResult, serverResult] = await Promise.allSettled([
        firestorePromise,
        serverPromise,
      ]);

      if (serverResult.status === 'fulfilled') {
        if (serverResult.value && mutationSeqRef.current === seq) {
          setReport(serverResult.value);
        }
      } else if (!isStaticPreviewError(serverResult.reason)) {
        const err = serverResult.reason;
        setCheckError(err instanceof Error ? err.message : fallbackErrorMessage);
      }

      if (fsResult.status === 'rejected') {
        console.warn(`Could not persist ${label} preferences to Firestore:`, fsResult.reason);
      }
    },
    [api, authUid, extractSnapshots, firestoreKey, isSheetsConnected, label, monitorKey]
  );

  const handleIgnoreModel = useCallback(
    async (id: string) => {
      const cleanId = id.trim();
      if (!cleanId) return;
      const current = prefsRef.current;
      const nextMappings = { ...current.manualMappings };
      delete nextMappings[cleanId];
      const nextIgnored = current.ignoredIds.includes(cleanId)
        ? current.ignoredIds
        : [...current.ignoredIds, cleanId];
      await applyPreferenceMutation(
        { ignoredIds: nextIgnored, manualMappings: nextMappings },
        `Failed to ignore ${label} model.`
      );
    },
    [applyPreferenceMutation, label]
  );

  const handleRestoreModel = useCallback(
    async (id: string) => {
      const cleanId = id.trim();
      if (!cleanId) return;
      const current = prefsRef.current;
      const nextIgnored = current.ignoredIds.filter((item) => item !== cleanId);
      await applyPreferenceMutation(
        { ignoredIds: nextIgnored, manualMappings: current.manualMappings },
        `Failed to restore ${label} model.`
      );
    },
    [applyPreferenceMutation, label]
  );

  const saveManualMappings = useCallback(
    async (manualMappings: Record<string, ManualRowMapping>) => {
      const current = prefsRef.current;
      const nextMappings = { ...current.manualMappings, ...manualMappings };
      const mappedIds = new Set(Object.keys(manualMappings));
      const nextIgnored = current.ignoredIds.filter((id) => !mappedIds.has(id));
      await applyPreferenceMutation(
        { ignoredIds: nextIgnored, manualMappings: nextMappings },
        `Failed to save ${label} row mapping.`
      );
    },
    [applyPreferenceMutation, label]
  );

  const handleRemoveManualMapping = useCallback(
    async (id: string) => {
      const cleanId = id.trim();
      if (!cleanId) return;
      const current = prefsRef.current;
      const nextMappings = { ...current.manualMappings };
      delete nextMappings[cleanId];
      await applyPreferenceMutation(
        { ignoredIds: current.ignoredIds, manualMappings: nextMappings },
        `Failed to remove ${label} row mapping.`
      );
    },
    [applyPreferenceMutation, label]
  );

  return {
    report,
    isChecking,
    checkError,
    apiAvailable,
    isDiffValidForSheet,
    checkStatus,
    handleRunCheck,
    handleIgnoreModel,
    handleRestoreModel,
    saveManualMappings,
    handleRemoveManualMapping,
    resetAuthState,
  };
}
