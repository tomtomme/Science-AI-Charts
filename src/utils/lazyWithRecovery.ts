import React from 'react';
import { CHUNK_RELOAD_GUARD_KEY } from '../components/AppErrorBoundary';

function collectViteReactDepHashes(): Set<string> {
  const hashes = new Set<string>();
  if (!import.meta.env.DEV || typeof performance === 'undefined' || !performance.getEntriesByType) {
    return hashes;
  }
  try {
    const entries = performance.getEntriesByType('resource');
    for (const entry of entries) {
      const name = entry.name || '';
      if (!name.includes('/node_modules/.vite/deps/react')) continue;
      const match = name.match(/[?&]v=([a-zA-Z0-9_-]+)/);
      if (match?.[1]) {
        hashes.add(match[1]);
      }
    }
  } catch {
    // Ignore Performance API restrictions
  }
  return hashes;
}

// Snapshot the initial Vite React pre-bundle hash at app boot so it survives
// even if long-lived sessions evict early entries from the Resource Timing buffer.
const INITIAL_VITE_REACT_HASH: string | null = (() => {
  const initial = collectViteReactDepHashes();
  for (const h of initial) return h;
  return null;
})();

function hasViteReactHashMismatch(): boolean {
  if (!import.meta.env.DEV) return false;
  const hashes = collectViteReactDepHashes();
  if (INITIAL_VITE_REACT_HASH) {
    hashes.add(INITIAL_VITE_REACT_HASH);
  }
  return hashes.size > 1;
}

function triggerGuardedReload(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const lastReload = Number(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || '0');
    if (!Number.isFinite(lastReload) || Date.now() - lastReload > 15_000) {
      window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
      window.location.reload();
      return true;
    }
  } catch {
    // Ignore sessionStorage errors
  }
  return false;
}

/**
 * Wraps React.lazy dynamic imports so stale module graphs recover cleanly:
 * - In Vite dev mode (especially with HMR disabled), if the dev server restarted
 *   and re-optimized React with a new `?v=` hash before a lazy chunk loaded,
 *   the page reloads cleanly BEFORE rendering instead of throwing "Invalid hook call".
 * - In production (e.g. GitHub Pages), if a fresh deployment invalidated older
 *   hashed chunk URLs while a tab was open, the page reloads once automatically.
 */
export function lazyWithRecovery<T extends React.ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): React.LazyExoticComponent<T> {
  return React.lazy(async () => {
    try {
      const mod = await importer();
      if (hasViteReactHashMismatch() && triggerGuardedReload()) {
        return new Promise<{ default: T }>(() => {});
      }
      return mod;
    } catch (err) {
      if (triggerGuardedReload()) {
        return new Promise<{ default: T }>(() => {});
      }
      throw err;
    }
  });
}
