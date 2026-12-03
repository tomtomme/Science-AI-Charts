import { useEffect } from 'react';

let openModalCount = 0;
let savedBodyOverflow: string | null = null;

/**
 * Shared accessibility & UX hook for modal dialogs:
 * - Closes on Escape (unless disabled, e.g., while saving)
 * - Locks background page scroll with nesting-safe reference counting
 */
export function useModalDialog(
  isOpen: boolean,
  onClose: () => void,
  options?: { disableEscape?: boolean }
) {
  const disableEscape = Boolean(options?.disableEscape);

  useEffect(() => {
    if (!isOpen) return;

    if (typeof document !== 'undefined') {
      if (openModalCount === 0) {
        savedBodyOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
      }
      openModalCount += 1;
    }

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !disableEscape) {
        e.stopPropagation();
        onClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      if (typeof document !== 'undefined') {
        openModalCount = Math.max(0, openModalCount - 1);
        if (openModalCount === 0) {
          document.body.style.overflow = savedBodyOverflow ?? '';
          savedBodyOverflow = null;
        }
      }
    };
  }, [isOpen, onClose, disableEscape]);
}
