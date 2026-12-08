import type { Firestore } from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import { firebaseApp, firebaseAuth } from './googleAuthService';
import type { ManualRowMapping } from '../types/integrityMonitor';

export type MonitorKey = 'gdpx' | 'vals' | 'simplebench' | 'integrity' | 'aa' | 'freeapi';
export type LocalMonitorKey = MonitorKey;

export interface MonitorPreferencesState {
  ignoredIds: string[];
  manualMappings: Record<string, ManualRowMapping>;
}

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId: string | undefined;
    email: string | null | undefined;
    emailVerified: boolean | undefined;
    isAnonymous: boolean | undefined;
    tenantId: string | null | undefined;
    providerInfo: {
      providerId: string;
      displayName: string | null;
      email: string | null;
      photoUrl: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = firebaseAuth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid,
      email: currentUser?.email,
      emailVerified: currentUser?.emailVerified,
      isAnonymous: currentUser?.isAnonymous,
      tenantId: currentUser?.tenantId,
      providerInfo:
        currentUser?.providerData.map((provider) => ({
          providerId: provider.providerId,
          displayName: provider.displayName,
          email: provider.email,
          photoUrl: provider.photoURL,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

type FirestoreSdk = typeof import('firebase/firestore');

interface FirestoreRuntime {
  sdk: FirestoreSdk;
  db: Firestore;
}

let firestoreRuntimePromise: Promise<FirestoreRuntime> | null = null;
let hasTestedFirestoreConnection = false;

/**
 * Lazily loads `firebase/firestore` on first authenticated preference access so
 * anonymous visitors do not download the Firestore SDK during initial page load.
 */
async function getFirestoreRuntime(): Promise<FirestoreRuntime> {
  if (!firestoreRuntimePromise) {
    firestoreRuntimePromise = import('firebase/firestore').then((sdk) => {
      const db = firebaseConfig.firestoreDatabaseId
        ? sdk.getFirestore(firebaseApp, firebaseConfig.firestoreDatabaseId)
        : sdk.getFirestore(firebaseApp);

      if (!hasTestedFirestoreConnection) {
        hasTestedFirestoreConnection = true;
        void sdk
          .getDocFromServer(sdk.doc(db, 'test', 'connection'))
          .catch((error: unknown) => {
            if (error instanceof Error && error.message.includes('the client is offline')) {
              console.error('Please check your Firebase configuration (Firestore client is offline).');
            }
          });
      }

      return { sdk, db };
    });
  }
  return firestoreRuntimePromise;
}

export function toMonitorKey(label: string): MonitorKey {
  const norm = label.trim().toLowerCase();
  if (norm === 'gdpx') return 'gdpx';
  if (norm === 'vals' || norm === 'vals index') return 'vals';
  if (norm === 'simplebench') return 'simplebench';
  if (norm === 'integrity' || norm === 'integrity-bench') return 'integrity';
  if (norm === 'aa' || norm === 'artificial analysis') return 'aa';
  if (norm === 'free api' || norm === 'freeapi') return 'freeapi';
  throw new Error(`Unsupported monitor label: ${label}`);
}

const MAX_PREF_STRING_LEN = 160;
const MAX_PREF_ENTRIES = 500;
const MAX_SHEET_ROW_NUMBER = 50_000;

export function sanitizeIgnoredIds(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const clean = String(item || '').trim();
    if (clean && clean.length <= MAX_PREF_STRING_LEN && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
      if (out.length >= MAX_PREF_ENTRIES) break;
    }
  }
  return out;
}

export function sanitizeManualMappings(raw: unknown): Record<string, ManualRowMapping> {
  const out: Record<string, ManualRowMapping> = {};
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  for (const [rawKey, value] of Object.entries(raw as Record<string, unknown>)) {
    const key = String(rawKey || '').trim().slice(0, MAX_PREF_STRING_LEN);
    if (!key) continue;
    if (value && typeof value === 'object') {
      const rec = value as Partial<ManualRowMapping>;
      if (
        typeof rec.sheetRowNumber === 'number' &&
        Number.isInteger(rec.sheetRowNumber) &&
        rec.sheetRowNumber >= 2 &&
        rec.sheetRowNumber <= MAX_SHEET_ROW_NUMBER
      ) {
        const matchedModelId =
          typeof rec.matchedModelId === 'string'
            ? rec.matchedModelId.trim().slice(0, MAX_PREF_STRING_LEN)
            : '';
        const matchedDisplayName =
          typeof rec.matchedDisplayName === 'string'
            ? rec.matchedDisplayName.trim().slice(0, MAX_PREF_STRING_LEN)
            : '';
        out[key] = {
          sheetRowNumber: rec.sheetRowNumber,
          ...(matchedModelId ? { matchedModelId } : {}),
          ...(matchedDisplayName ? { matchedDisplayName } : {}),
        };
        if (Object.keys(out).length >= MAX_PREF_ENTRIES) break;
      }
    }
  }
  return out;
}

export function sanitizeMonitorPreferences(
  prefs: Partial<MonitorPreferencesState> | null | undefined
): MonitorPreferencesState {
  const ignoredIds = sanitizeIgnoredIds(prefs?.ignoredIds);
  const ignoredSet = new Set(ignoredIds);
  const manualMappings = sanitizeManualMappings(prefs?.manualMappings);
  for (const id of ignoredSet) {
    delete manualMappings[id];
  }
  return { ignoredIds, manualMappings };
}

export function prefsSignature(prefs: MonitorPreferencesState): string {
  const clean = sanitizeMonitorPreferences(prefs);
  const sortedIgnored = [...clean.ignoredIds].sort();
  const sortedMappings = Object.keys(clean.manualMappings)
    .sort()
    .map((id) => {
      const m = clean.manualMappings[id];
      return [id, m.sheetRowNumber, m.matchedModelId || '', m.matchedDisplayName || ''];
    });
  return JSON.stringify({ i: sortedIgnored, m: sortedMappings });
}

const LOCAL_UID_KEY = 'science_iq_monitor_prefs_uid';
const LOCAL_IGNORED_PREFIX = 'science_iq_ignored_ids_';
const LOCAL_MAPPINGS_PREFIX = 'science_iq_manual_mappings_';

export function loadLocalMonitorPreferences(
  monitorKey: LocalMonitorKey,
  legacyLabel: string,
  currentUid?: string | null
): MonitorPreferencesState {
  try {
    const storedUid = localStorage.getItem(LOCAL_UID_KEY);
    if (currentUid && storedUid && storedUid !== currentUid) {
      return { ignoredIds: [], manualMappings: {} };
    }

    const ignoredRaw = localStorage.getItem(`${LOCAL_IGNORED_PREFIX}${monitorKey}`);
    const ignoredIds = ignoredRaw ? sanitizeIgnoredIds(JSON.parse(ignoredRaw)) : [];

    const keyMappingsRaw = localStorage.getItem(`${LOCAL_MAPPINGS_PREFIX}${monitorKey}`);
    const legacyMappingsRaw =
      legacyLabel && legacyLabel !== monitorKey
        ? localStorage.getItem(`${LOCAL_MAPPINGS_PREFIX}${legacyLabel}`)
        : null;

    const legacyMappings = legacyMappingsRaw
      ? sanitizeManualMappings(JSON.parse(legacyMappingsRaw))
      : {};
    const keyMappings = keyMappingsRaw
      ? sanitizeManualMappings(JSON.parse(keyMappingsRaw))
      : {};

    return sanitizeMonitorPreferences({
      ignoredIds,
      manualMappings: { ...legacyMappings, ...keyMappings },
    });
  } catch {
    return { ignoredIds: [], manualMappings: {} };
  }
}

export function saveLocalMonitorPreferences(
  monitorKey: LocalMonitorKey,
  legacyLabel: string,
  prefs: MonitorPreferencesState,
  currentUid?: string | null
): void {
  const clean = sanitizeMonitorPreferences(prefs);
  try {
    if (currentUid) {
      localStorage.setItem(LOCAL_UID_KEY, currentUid);
    }

    if (clean.ignoredIds.length === 0) {
      localStorage.removeItem(`${LOCAL_IGNORED_PREFIX}${monitorKey}`);
    } else {
      localStorage.setItem(
        `${LOCAL_IGNORED_PREFIX}${monitorKey}`,
        JSON.stringify(clean.ignoredIds)
      );
    }

    if (Object.keys(clean.manualMappings).length === 0) {
      localStorage.removeItem(`${LOCAL_MAPPINGS_PREFIX}${monitorKey}`);
      if (legacyLabel && legacyLabel !== monitorKey) {
        localStorage.removeItem(`${LOCAL_MAPPINGS_PREFIX}${legacyLabel}`);
      }
    } else {
      const serialized = JSON.stringify(clean.manualMappings);
      localStorage.setItem(`${LOCAL_MAPPINGS_PREFIX}${monitorKey}`, serialized);
      if (legacyLabel && legacyLabel !== monitorKey) {
        localStorage.setItem(`${LOCAL_MAPPINGS_PREFIX}${legacyLabel}`, serialized);
      }
    }
  } catch {
    // ignore storage quota / privacy mode errors
  }
}

function getPrefsDocPath(uid: string, monitorKey: MonitorKey): string {
  return `users/${uid}/monitorPreferences/${monitorKey}`;
}

export function subscribeMonitorPreferences(
  uid: string,
  monitorKey: MonitorKey,
  callbacks: {
    onSnapshotData: (result: { exists: boolean; prefs: MonitorPreferencesState }) => void;
    onError: (err: Error) => void;
  }
): () => void {
  const docPath = getPrefsDocPath(uid, monitorKey);
  let disposed = false;
  let unsubSnapshot: (() => void) | null = null;

  void getFirestoreRuntime()
    .then(({ sdk, db }) => {
      if (disposed) return;
      const docRef = sdk.doc(db, 'users', uid, 'monitorPreferences', monitorKey);
      unsubSnapshot = sdk.onSnapshot(
        docRef,
        (snap) => {
          if (disposed) return;
          if (!snap.exists()) {
            callbacks.onSnapshotData({
              exists: false,
              prefs: { ignoredIds: [], manualMappings: {} },
            });
            return;
          }
          const data = snap.data();
          callbacks.onSnapshotData({
            exists: true,
            prefs: sanitizeMonitorPreferences({
              ignoredIds: data?.ignoredIds,
              manualMappings: data?.manualMappings,
            }),
          });
        },
        (error) => {
          if (disposed) return;
          try {
            handleFirestoreError(error, OperationType.GET, docPath);
          } catch (wrapped) {
            callbacks.onError(wrapped instanceof Error ? wrapped : new Error(String(wrapped)));
          }
        }
      );
    })
    .catch((error) => {
      if (disposed) return;
      callbacks.onError(error instanceof Error ? error : new Error(String(error)));
    });

  return () => {
    disposed = true;
    if (unsubSnapshot) {
      unsubSnapshot();
      unsubSnapshot = null;
    }
  };
}

export async function saveMonitorPreferencesToFirestore(
  uid: string,
  monitorKey: MonitorKey,
  prefs: MonitorPreferencesState
): Promise<void> {
  const clean = sanitizeMonitorPreferences(prefs);
  const docPath = getPrefsDocPath(uid, monitorKey);
  let opType: OperationType = OperationType.WRITE;

  try {
    const { sdk, db } = await getFirestoreRuntime();
    const docRef = sdk.doc(db, 'users', uid, 'monitorPreferences', monitorKey);
    await sdk.runTransaction(db, async (tx) => {
      const snap = await tx.get(docRef);
      if (snap.exists()) {
        opType = OperationType.UPDATE;
        tx.update(docRef, {
          ignoredIds: clean.ignoredIds,
          manualMappings: clean.manualMappings,
          updatedAt: sdk.serverTimestamp(),
        });
      } else {
        opType = OperationType.CREATE;
        tx.set(docRef, {
          userId: uid,
          monitorKey,
          ignoredIds: clean.ignoredIds,
          manualMappings: clean.manualMappings,
          createdAt: sdk.serverTimestamp(),
          updatedAt: sdk.serverTimestamp(),
        });
      }
    });
  } catch (error) {
    handleFirestoreError(error, opType, docPath);
  }
}

export async function seedMonitorPreferencesIfMissing(
  uid: string,
  monitorKey: MonitorKey,
  seedPrefs: MonitorPreferencesState
): Promise<boolean> {
  const clean = sanitizeMonitorPreferences(seedPrefs);
  const docPath = getPrefsDocPath(uid, monitorKey);
  let seeded = false;

  try {
    const { sdk, db } = await getFirestoreRuntime();
    const docRef = sdk.doc(db, 'users', uid, 'monitorPreferences', monitorKey);
    await sdk.runTransaction(db, async (tx) => {
      const snap = await tx.get(docRef);
      if (snap.exists()) {
        return;
      }
      tx.set(docRef, {
        userId: uid,
        monitorKey,
        ignoredIds: clean.ignoredIds,
        manualMappings: clean.manualMappings,
        createdAt: sdk.serverTimestamp(),
        updatedAt: sdk.serverTimestamp(),
      });
      seeded = true;
    });
    return seeded;
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, docPath);
  }
}
