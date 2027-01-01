import type { FirebaseApp } from 'firebase/app';
import type { Auth, GoogleAuthProvider, User } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

export const WORKSPACE_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/spreadsheets.readonly',
] as const;

const SESSION_HINT_KEY = 'science_iq_has_firebase_session';

interface FirebaseAuthRuntime {
  app: FirebaseApp;
  auth: Auth;
  provider: GoogleAuthProvider;
  authSdk: typeof import('firebase/auth');
}

let runtimePromise: Promise<FirebaseAuthRuntime> | null = null;
let loadedRuntime: FirebaseAuthRuntime | null = null;

// Flag indicating active popup sign-in flow
let isSigningIn = false;
// Strictly in-memory OAuth access token cache (never stored in localStorage/sessionStorage)
let cachedAccessToken: string | null = null;

function hasStoredFirebaseSessionHint(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (window.localStorage.getItem(SESSION_HINT_KEY) === '1') return true;
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith('firebase:authUser:')) return true;
    }
  } catch {
    // Ignore storage access errors
  }
  return false;
}

function setStoredFirebaseSessionHint(active: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    if (active) {
      window.localStorage.setItem(SESSION_HINT_KEY, '1');
    } else {
      window.localStorage.removeItem(SESSION_HINT_KEY);
    }
  } catch {
    // Ignore storage access errors
  }
}

/**
 * Lazily loads `firebase/app` and `firebase/auth` on demand so anonymous visitors
 * never download the ~409 KB Firebase Auth SDK during initial page load.
 */
async function getFirebaseAuthRuntime(): Promise<FirebaseAuthRuntime> {
  if (loadedRuntime) return loadedRuntime;
  if (!runtimePromise) {
    runtimePromise = Promise.all([
      import('firebase/app'),
      import('firebase/auth'),
    ]).then(([appSdk, authSdk]) => {
      const app: FirebaseApp =
        appSdk.getApps().length > 0
          ? appSdk.getApp()
          : appSdk.initializeApp(firebaseConfig);
      const auth = authSdk.getAuth(app);
      const provider = new authSdk.GoogleAuthProvider();
      for (const scope of WORKSPACE_SCOPES) {
        provider.addScope(scope);
      }
      provider.setCustomParameters({ prompt: 'select_account' });
      const runtime: FirebaseAuthRuntime = { app, auth, provider, authSdk };
      loadedRuntime = runtime;
      return runtime;
    }).catch((err) => {
      runtimePromise = null;
      throw err;
    });
  }
  return runtimePromise;
}

export async function getFirebaseApp(): Promise<FirebaseApp> {
  const { app } = await getFirebaseAuthRuntime();
  return app;
}

export function getCurrentFirebaseUser(): User | null {
  return loadedRuntime?.auth.currentUser ?? null;
}

export const initGoogleAuth = (
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: (user: User | null) => void
): (() => void) => {
  // Anonymous visitor without a prior Firebase session: skip loading Firebase Auth SDK entirely
  if (!hasStoredFirebaseSessionHint() && !loadedRuntime) {
    return () => {};
  }

  let disposed = false;
  let unsubscribeInner: (() => void) | null = null;

  void getFirebaseAuthRuntime()
    .then(({ auth, authSdk }) => {
      if (disposed) return;
      unsubscribeInner = authSdk.onAuthStateChanged(auth, (user: User | null) => {
        if (!user) {
          setStoredFirebaseSessionHint(false);
        }
        if (user && cachedAccessToken) {
          onAuthSuccess?.(user, cachedAccessToken);
        } else if (!isSigningIn) {
          cachedAccessToken = null;
          onAuthFailure?.(user);
        }
      });
    })
    .catch((err) => {
      console.warn('Lazy Firebase Auth init skipped:', err);
    });

  return () => {
    disposed = true;
    unsubscribeInner?.();
  };
};

let popupResolverWarmPromise: Promise<void> | null = null;
let popupResolverWarmed = false;
let lastPreloadFailureAt = 0;
const PRELOAD_RETRY_COOLDOWN_MS = 10_000;

export function isGoogleAuthReady(): boolean {
  return Boolean(loadedRuntime && popupResolverWarmed);
}

/**
 * Preloads the Firebase Auth SDK and proactively initializes Firebase's hidden popup
 * redirect iframe (`_popupRedirectResolver._initialize`).
 *
 * Firebase only runs proactive iframe initialization on Safari/iOS/mobile, NOT on Firefox
 * desktop. If `signInWithPopup` has to dynamically import Firebase Auth or load the hidden
 * auth iframe *after* the user clicks the button, Firefox expires the transient user-gesture
 * activation and blocks `window.open()` with `auth/popup-blocked`.
 */
export async function preloadGoogleAuth(): Promise<void> {
  if (loadedRuntime && popupResolverWarmed) return;
  if (lastPreloadFailureAt > 0 && Date.now() - lastPreloadFailureAt < PRELOAD_RETRY_COOLDOWN_MS) {
    return;
  }
  if (!popupResolverWarmPromise) {
    popupResolverWarmPromise = (async () => {
      const { auth } = await getFirebaseAuthRuntime();
      await auth.authStateReady();
      const resolver = (
        auth as unknown as {
          _popupRedirectResolver?: { _initialize?: (authInstance: Auth) => Promise<unknown> };
        }
      )._popupRedirectResolver;
      if (resolver && typeof resolver._initialize === 'function') {
        try {
          await resolver._initialize(auth);
          popupResolverWarmed = true;
          lastPreloadFailureAt = 0;
        } catch {
          // One quiet retry handles cold TLS/DNS hiccups that trip Firebase's 5s initial iframe ping
          await new Promise((resolve) => setTimeout(resolve, 1200));
          try {
            await resolver._initialize(auth);
            popupResolverWarmed = true;
            lastPreloadFailureAt = 0;
          } catch {
            popupResolverWarmed = false;
            lastPreloadFailureAt = Date.now();
          }
        }
      } else {
        popupResolverWarmed = true;
        lastPreloadFailureAt = 0;
      }
    })()
      .catch((err) => {
        popupResolverWarmed = false;
        lastPreloadFailureAt = Date.now();
        throw err;
      })
      .finally(() => {
        popupResolverWarmPromise = null;
      });
  }
  await popupResolverWarmPromise;
}

export const googleSignIn = async (): Promise<{ user: User; accessToken: string } | null> => {
  try {
    isSigningIn = true;
    // CRITICAL: When preloaded, avoid any `await` before calling `signInWithPopup` so
    // browsers (especially Firefox & Safari) preserve the synchronous click user gesture.
    const runtime = loadedRuntime ?? (await getFirebaseAuthRuntime());
    const result = await runtime.authSdk.signInWithPopup(runtime.auth, runtime.provider);
    const credential = runtime.authSdk.GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Failed to obtain Google Workspace OAuth access token from sign-in.');
    }

    cachedAccessToken = credential.accessToken;
    setStoredFirebaseSessionHint(true);
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
};

export const clearAccessToken = (): void => {
  cachedAccessToken = null;
};

export const getFirebaseIdToken = async (forceRefresh = false): Promise<string | null> => {
  const user = loadedRuntime?.auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken(forceRefresh);
  } catch {
    return null;
  }
};

export const googleSignOut = async (): Promise<void> => {
  cachedAccessToken = null;
  setStoredFirebaseSessionHint(false);
  if (!loadedRuntime) return;
  await loadedRuntime.authSdk.signOut(loadedRuntime.auth);
};
