import React, { useState, useRef, useEffect, useLayoutEffect, useCallback, memo } from 'react';
import { createPortal } from 'react-dom';

export interface TooltipProps {
  children: React.ReactNode;
  content: React.ReactNode;
  title?: React.ReactNode;
  badge?: React.ReactNode;
  position?: 'top' | 'bottom';
  align?: 'left' | 'center' | 'right';
  width?: string;
  delay?: number; // open delay in ms (default: 80ms)
  closeDelay?: number; // grace period in ms before closing (default: 300ms)
  disabled?: boolean;
  className?: string;
  popupClassName?: string;
}

/**
 * Unified accessible tooltip & popover component with:
 * 1. React Portal into document.body to ensure popups are NEVER clipped by parent overflow-hidden or overflow-x-auto.
 * 2. Collision-aware positioning measured in useLayoutEffect so the popup never flickers or overlaps the cursor.
 * 3. Exact 12px vertical clearance and hover bridge matching the gap without overlapping the trigger element.
 */
export const Tooltip: React.FC<TooltipProps> = memo(({
  children,
  content,
  title,
  badge,
  position = 'bottom',
  align = 'center',
  width = 'w-64',
  delay = 80,
  closeDelay = 300,
  disabled = false,
  className = '',
  popupClassName = '',
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const popupRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const pointerOnTriggerRef = useRef(false);
  const pointerOnPopupRef = useRef(false);
  const focusWithinRef = useRef(false);
  const lastPointerTypeRef = useRef<string>('mouse');

  const [coords, setCoords] = useState<{
    top: number;
    left: number;
    actualPosition: 'top' | 'bottom';
    arrowLeft: number;
    maxHeight: number;
  } | null>(null);

  const updatePosition = useCallback(() => {
    if (!triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    const viewportW = window.innerWidth;
    const viewportH = window.innerHeight;
    const gap = 10;
    const margin = 12;
    const spaceBelow = Math.max(0, viewportH - rect.bottom - gap - margin);
    const spaceAbove = Math.max(0, rect.top - gap - margin);

    const naturalHeight = contentRef.current
      ? contentRef.current.scrollHeight + 2
      : popupRef.current?.offsetHeight || 200;

    let actualPosition: 'top' | 'bottom' = position;
    if (position === 'bottom' && spaceBelow < naturalHeight && spaceAbove > spaceBelow) {
      actualPosition = 'top';
    } else if (position === 'top' && spaceAbove < naturalHeight && spaceBelow > spaceAbove) {
      actualPosition = 'bottom';
    }

    // Strictly cap height to available space on the chosen side so the popup NEVER covers the trigger
    const availableSpace = actualPosition === 'bottom' ? spaceBelow : spaceAbove;
    const maxHeight = Math.max(88, Math.floor(availableSpace));
    const effectiveHeight = Math.min(naturalHeight, maxHeight);

    let top = 0;
    if (actualPosition === 'bottom') {
      top = rect.bottom + gap;
    } else {
      top = Math.max(margin, rect.top - gap - effectiveHeight);
    }

    const measuredWidth = Math.min(
      popupRef.current?.offsetWidth ||
        (width.includes('w-96') ? 384 : width.includes('350') ? 350 : 320),
      Math.round(viewportW * 0.92)
    );

    // Compute unclamped popup left edge based on alignment
    let popupLeft = rect.left + rect.width / 2 - measuredWidth / 2;
    if (align === 'left') {
      popupLeft = rect.left;
    } else if (align === 'right') {
      popupLeft = rect.right - measuredWidth;
    }

    // Clamp popup horizontally inside viewport with 12px margin
    const maxPopupLeft = Math.max(margin, viewportW - measuredWidth - margin);
    popupLeft = Math.max(margin, Math.min(maxPopupLeft, popupLeft));

    // Point arrow accurately toward the trigger center even when popup is clamped
    const triggerCenterX = rect.left + rect.width / 2;
    const arrowLeft = Math.max(14, Math.min(measuredWidth - 14, triggerCenterX - popupLeft));

    setCoords((prev) => {
      const nextTop = Math.round(top);
      const nextLeft = Math.round(popupLeft);
      const nextArrowLeft = Math.round(arrowLeft);
      if (
        prev &&
        prev.top === nextTop &&
        prev.left === nextLeft &&
        prev.actualPosition === actualPosition &&
        prev.arrowLeft === nextArrowLeft &&
        prev.maxHeight === maxHeight
      ) {
        return prev;
      }
      return {
        top: nextTop,
        left: nextLeft,
        actualPosition,
        arrowLeft: nextArrowLeft,
        maxHeight,
      };
    });
  }, [position, align, width]);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const closeImmediately = useCallback(() => {
    clearTimers();
    pointerOnTriggerRef.current = false;
    pointerOnPopupRef.current = false;
    focusWithinRef.current = false;
    setIsOpen(false);
  }, [clearTimers]);

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updatePosition();
  }, [isOpen, updatePosition, content, title, badge]);

  const scheduleClose = useCallback(() => {
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      if (!pointerOnTriggerRef.current && !pointerOnPopupRef.current && !focusWithinRef.current) {
        setIsOpen(false);
      }
      closeTimerRef.current = null;
    }, closeDelay);
  }, [closeDelay]);

  useEffect(() => {
    if (!isOpen) return;
    const handleScrollOrResize = () => {
      updatePosition();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeImmediately();
      }
    };
    const handleOutsidePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (triggerRef.current?.contains(target) || popupRef.current?.contains(target))
      ) {
        return;
      }
      closeImmediately();
    };
    const isPointerInsideTriggerOrPopup = (clientX: number, clientY: number): boolean => {
      const tRect = triggerRef.current?.getBoundingClientRect();
      const pRect = popupRef.current?.getBoundingClientRect();
      const pad = 4;
      const inTrigger =
        Boolean(tRect) &&
        clientX >= tRect!.left - pad &&
        clientX <= tRect!.right + pad &&
        clientY >= tRect!.top - pad &&
        clientY <= tRect!.bottom + pad;
      if (inTrigger) return true;
      const inPopup =
        Boolean(pRect) &&
        clientX >= pRect!.left - pad &&
        clientX <= pRect!.right + pad &&
        clientY >= pRect!.top - pad &&
        clientY <= pRect!.bottom + pad;
      if (inPopup) return true;
      // Also allow the 10px hover bridge band directly between trigger and popup
      if (tRect && pRect) {
        const minX = Math.min(tRect.left, pRect.left) - pad;
        const maxX = Math.max(tRect.right, pRect.right) + pad;
        const topY = Math.min(tRect.bottom, pRect.bottom);
        const botY = Math.max(tRect.top, pRect.top);
        if (
          botY >= topY &&
          botY - topY <= 24 &&
          clientX >= minX &&
          clientX <= maxX &&
          clientY >= topY - pad &&
          clientY <= botY + pad
        ) {
          return true;
        }
      }
      return false;
    };
    const handleGlobalPointerMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' || e.buttons !== 0) return;
      if (focusWithinRef.current) return;
      if (!isPointerInsideTriggerOrPopup(e.clientX, e.clientY)) {
        pointerOnTriggerRef.current = false;
        pointerOnPopupRef.current = false;
        if (closeTimerRef.current === null) {
          scheduleClose();
        }
      }
    };
    window.addEventListener('scroll', handleScrollOrResize, true);
    window.addEventListener('resize', handleScrollOrResize);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('pointermove', handleGlobalPointerMove, true);
    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    return () => {
      window.removeEventListener('scroll', handleScrollOrResize, true);
      window.removeEventListener('resize', handleScrollOrResize);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('pointermove', handleGlobalPointerMove, true);
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    };
  }, [isOpen, updatePosition, closeImmediately, scheduleClose]);

  const isKeyboardFocusVisible = (el: EventTarget | null): boolean => {
    if (!(el instanceof HTMLElement)) return false;
    try {
      return el.matches(':focus-visible');
    } catch {
      return false;
    }
  };

  const handlePointerEnter = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.pointerType !== 'mouse') return;
    lastPointerTypeRef.current = 'mouse';
    pointerOnTriggerRef.current = true;
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (!isOpen && openTimerRef.current === null) {
      openTimerRef.current = window.setTimeout(() => {
        updatePosition();
        setIsOpen(true);
        openTimerRef.current = null;
      }, delay);
    }
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    pointerOnTriggerRef.current = false;
    // Clicking/dragging a mouse control inside the trigger (e.g. ScoreSlider range or +/- buttons)
    // must never pin the tooltip open after the mouse leaves.
    if (!isKeyboardFocusVisible(document.activeElement)) {
      focusWithinRef.current = false;
    }
    if (openTimerRef.current !== null) {
      clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    scheduleClose();
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    lastPointerTypeRef.current = e.pointerType;
    if (disabled) return;
    if (e.pointerType === 'mouse') {
      focusWithinRef.current = false;
      return;
    }
    if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
    const target = e.target as HTMLElement | null;
    const isInteractive = Boolean(
      target?.closest('button, a, input, select, textarea, [role="button"]')
    );
    if (isInteractive) {
      // Never pop open the tooltip when operating slider/buttons on touch devices
      if (openTimerRef.current !== null) {
        clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
      return;
    }
    clearTimers();
    if (isOpen) {
      closeImmediately();
    } else {
      updatePosition();
      setIsOpen(true);
    }
  };

  const handleFocus = (e: React.FocusEvent) => {
    if (disabled) return;
    // Never pin open from touch taps or mouse clicks; only genuine keyboard navigation (:focus-visible).
    if (lastPointerTypeRef.current === 'touch' || !isKeyboardFocusVisible(e.target)) {
      return;
    }
    focusWithinRef.current = true;
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (!isOpen) {
      updatePosition();
      setIsOpen(true);
    }
  };

  const handleBlur = (e: React.FocusEvent) => {
    const nextTarget = e.relatedTarget as Node | null;
    if (
      nextTarget &&
      (triggerRef.current?.contains(nextTarget) || popupRef.current?.contains(nextTarget))
    ) {
      return;
    }
    focusWithinRef.current = false;
    scheduleClose();
  };

  const handleTooltipPointerEnter = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    pointerOnPopupRef.current = true;
    if (closeTimerRef.current !== null) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const handleTooltipPointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    pointerOnPopupRef.current = false;
    scheduleClose();
  };

  const actualPosition = coords?.actualPosition || position;

  return (
    <div
      ref={triggerRef}
      className={`relative inline-flex items-center ${className}`}
      onPointerDown={handlePointerDown}
      onPointerEnter={handlePointerEnter}
      onPointerMove={(e) => {
        if (e.pointerType === 'mouse' && !pointerOnTriggerRef.current) {
          handlePointerEnter(e);
        }
      }}
      onPointerLeave={handlePointerLeave}
      onFocus={handleFocus}
      onBlur={handleBlur}
    >
      {children}

      {isOpen && !disabled && coords && typeof document !== 'undefined' &&
        createPortal(
          <div
            ref={popupRef}
            role="tooltip"
            onPointerEnter={handleTooltipPointerEnter}
            onPointerLeave={handleTooltipPointerLeave}
            onFocus={handleFocus}
            onBlur={handleBlur}
            style={{
              position: 'fixed',
              top: `${coords.top}px`,
              left: `${coords.left}px`,
              zIndex: 9999,
            }}
            className={`fixed ${width} max-w-[92vw] rounded-xl bg-slate-900/[0.97] dark:bg-slate-950/[0.97] text-slate-100 border border-slate-700/80 shadow-2xl text-left text-xs whitespace-normal break-words pointer-events-auto transition-opacity duration-100 ${popupClassName}`}
          >
            {/* Hover bridge strictly matching the 10px gap between trigger and popover */}
            {actualPosition === 'bottom' ? (
              <div className="absolute -top-2.5 left-0 right-0 h-2.5 bg-transparent pointer-events-auto" />
            ) : (
              <div className="absolute -bottom-2.5 left-0 right-0 h-2.5 bg-transparent pointer-events-auto" />
            )}

            {/* Pointer indicator arrow dynamically anchored to trigger center */}
            {actualPosition === 'bottom' ? (
              <div
                style={{ left: `${coords.arrowLeft}px` }}
                className="absolute -top-1.5 -translate-x-1/2 w-3 h-3 rotate-45 bg-slate-900 dark:bg-slate-950 border-t border-l border-slate-700/80 pointer-events-none"
              />
            ) : (
              <div
                style={{ left: `${coords.arrowLeft}px` }}
                className="absolute -bottom-1.5 -translate-x-1/2 w-3 h-3 rotate-45 bg-slate-900 dark:bg-slate-950 border-b border-r border-slate-700/80 pointer-events-none"
              />
            )}

            <div
              ref={contentRef}
              style={{ maxHeight: `${coords.maxHeight}px` }}
              className="p-3 overflow-y-auto scrollbar-thin"
            >
              {/* Optional Title Bar with Badge */}
              {(title || badge) && (
                <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 mb-1.5 pb-1 border-b border-slate-800">
                  {title && <div className="font-bold text-sm text-slate-100 whitespace-normal break-words">{title}</div>}
                  {badge && (
                    <div className="ml-auto max-w-full">
                      {React.isValidElement(badge) ? (
                        badge
                      ) : (
                        <span className="text-xs font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 inline-block whitespace-normal break-words">
                          {badge}
                        </span>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Body Content */}
              <div className="text-xs font-normal leading-relaxed text-slate-300 whitespace-normal break-words">
                {content}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
});
