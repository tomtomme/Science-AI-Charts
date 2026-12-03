import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { Language } from '../utils/i18n';

export const CHUNK_RELOAD_GUARD_KEY = 'science_iq_chunk_reload_at';

interface AppErrorBoundaryProps {
  lang: Language;
  variant?: 'root' | 'inline' | 'modal';
  onReset?: () => void;
  children: React.ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
  isChunkError: boolean;
}

export class AppErrorBoundary extends React.Component<
  AppErrorBoundaryProps,
  AppErrorBoundaryState
> {
  state: AppErrorBoundaryState = { hasError: false, isChunkError: false };

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    const msg = error?.message || '';
    const isChunkError =
      /Failed to fetch dynamically imported module|Importing a module script failed|Loading chunk|ChunkLoadError/i.test(
        msg
      );
    return { hasError: true, isChunkError };
  }

  componentDidCatch(error: Error): void {
    console.warn('UI boundary caught error:', error);
    const msg = error?.message || '';
    const isStaleReactGraph =
      /resolveDispatcher|Invalid hook call|useMemo|useState|useEffect|useContext|useRef/i.test(
        msg
      );
    if (isStaleReactGraph && typeof window !== 'undefined') {
      try {
        const lastReload = Number(window.sessionStorage.getItem(CHUNK_RELOAD_GUARD_KEY) || '0');
        if (!Number.isFinite(lastReload) || Date.now() - lastReload > 15_000) {
          window.sessionStorage.setItem(CHUNK_RELOAD_GUARD_KEY, String(Date.now()));
          window.location.reload();
        }
      } catch {
        // Ignore sessionStorage errors and show recovery UI
      }
    }
  }

  private handleRetry = () => {
    this.setState({ hasError: false, isChunkError: false });
    this.props.onReset?.();
  };

  render(): React.ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const isDe = this.props.lang === 'de';
    const variant = this.props.variant ?? 'inline';
    const title = this.state.isChunkError
      ? isDe
        ? 'Ansicht konnte nicht geladen werden'
        : 'Could not load view'
      : isDe
      ? 'Unerwarteter Darstellungsfehler'
      : 'Unexpected display error';

    const description = this.state.isChunkError
      ? isDe
        ? 'Die Anwendung wurde vermutlich gerade aktualisiert oder die Verbindung war kurz unterbrochen.'
        : 'The application was likely updated or the connection was briefly interrupted.'
      : isDe
      ? 'In diesem Bereich ist ein unerwarteter Fehler aufgetreten. Du kannst ihn direkt zurücksetzen oder die Seite neu laden.'
      : 'An unexpected error occurred in this section. You can retry directly or reload the page.';

    const card = (
      <div
        role="alert"
        className="max-w-md w-full rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 shadow-xl space-y-3 text-center"
      >
        <div className="mx-auto w-9 h-9 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-400 flex items-center justify-center">
          <AlertTriangle className="w-4 h-4" />
        </div>
        <p className="text-sm font-semibold text-slate-900 dark:text-white">{title}</p>
        <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">{description}</p>
        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={this.handleRetry}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
          >
            {this.props.onReset
              ? isDe
                ? variant === 'modal'
                  ? 'Schließen'
                  : 'Zurücksetzen'
                : variant === 'modal'
                ? 'Close'
                : 'Reset view'
              : isDe
              ? 'Erneut versuchen'
              : 'Try again'}
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold cursor-pointer"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>{isDe ? 'Neu laden' : 'Reload'}</span>
          </button>
        </div>
      </div>
    );

    if (variant === 'modal') {
      return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4">
          {card}
        </div>
      );
    }

    if (variant === 'root') {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-100 dark:bg-slate-950 p-4">
          {card}
        </div>
      );
    }

    return (
      <div className="w-full py-12 px-4 flex items-center justify-center">{card}</div>
    );
  }
}
