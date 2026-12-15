import React, { useEffect, useRef } from 'react';

let openModalCount = 0;
let savedBodyOverflow: string | null = null;
const activeModalStack: symbol[] = [];

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((el) => {
    if (el.hasAttribute('disabled')) return false;
    if (el.getAttribute('aria-hidden') === 'true') return false;
    return el.offsetParent !== null || el.getClientRects().length > 0;
  });
}

/**
 * Shared accessibility & UX hook for modal dialogs:
 * - Closes topmost modal on Escape (unless disabled, e.g., while saving)
 * - Locks background page scroll with nesting-safe reference counting
 * - Moves initial focus into the dialog, traps Tab focus inside it, and restores focus on close
 */
export function useModalDialog(
  isOpen: boolean,
  onClose: () => void,
  options?: {
    disableEscape?: boolean;
    containerRef?: React.RefObject<HTMLElement | null>;
  }
) {
  const disableEscape = Boolean(options?.disableEscape);
  const containerRef = options?.containerRef;
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (!isOpen) return;

    const modalId = Symbol('modal-dialog');
    activeModalStack.push(modalId);

    const previousActiveElement =
      typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    if (typeof document !== 'undefined') {
      if (openModalCount === 0) {
        savedBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
      }
      openModalCount += 1;
    }

    const rafId =
      typeof window !== 'undefined'
        ? window.requestAnimationFrame(() => {
            const container = containerRef?.current;
            if (!container) return;
            if (
              document.activeElement instanceof Node &&
              container.contains(document.activeElement)
            ) {
              return;
            }
            const focusables = getFocusableElements(container);
            if (focusables.length > 0) {
              focusables[0].focus({ preventScroll: true });
            } else {
              if (!container.hasAttribute('tabindex')) {
                container.setAttribute('tabindex', '-1');
              }
              container.focus({ preventScroll: true });
            }
          })
        : null;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Only let the topmost open modal handle Escape and Tab focus trapping
      if (activeModalStack[activeModalStack.length - 1] !== modalId) {
        return;
      }

      if (e.key === 'Escape' && !disableEscape) {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (e.key === 'Tab') {
        const container = containerRef?.current;
        if (!container) return;
        const focusables = getFocusableElements(container);
        if (focusables.length === 0) {
          e.preventDefault();
          container.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        const active = document.activeElement;

        if (e.shiftKey) {
          if (active === first || !container.contains(active)) {
            e.preventDefault();
            last.focus();
          }
        } else if (active === last || !container.contains(active)) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      if (rafId !== null && typeof window !== 'undefined') {
        window.cancelAnimationFrame(rafId);
      }
      window.removeEventListener('keydown', handleKeyDown, true);
      const stackIdx = activeModalStack.lastIndexOf(modalId);
      if (stackIdx !== -1) {
        activeModalStack.splice(stackIdx, 1);
      }
      if (typeof document !== 'undefined') {
        openModalCount = Math.max(0, openModalCount - 1);
        if (openModalCount === 0) {
          document.body.style.overflow = savedBodyOverflow ?? '';
          savedBodyOverflow = null;
        }
        if (previousActiveElement && previousActiveElement.isConnected) {
          try {
            previousActiveElement.focus({ preventScroll: true });
          } catch {
            // Ignore focus errors if trigger became non-focusable
          }
        }
      }
    };
  }, [isOpen, disableEscape, containerRef]);
}
