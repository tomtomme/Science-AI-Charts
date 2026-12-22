/**
 * Shared visual tokens for central control-bar buttons, segmented switches, and steppers
 * across all tabs (Rangliste, Vergleich, Zeitreihe, Analyse, Ökosystem).
 *
 * Design principles:
 * - Mobile (< 560px): balanced 36px outer height with 28px inner tactile buttons and uniform
 *   12px (text-xs) labels for comfortable thumb taps without oversized empty padding.
 * - Compact landscape/tablet (560px–1279px): compact 32px outer height with 24px inner controls
 *   and 11px labels to preserve single-row density.
 * - Desktop (>= 1280px): 32px outer height with 24px inner controls and 12px (text-xs) labels.
 * - Consistent surface, border, contrast, and tactile −/+ stepper keycap styling in both
 *   light and dark modes.
 */

/** Outer container for grouped controls (steppers, segmented toggles, price switcher). */
export const CONTROL_SHELL_CLASS =
  'bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg p-1 min-[560px]:p-0.5 min-h-[36px] min-[560px]:min-h-[32px] font-mono text-xs min-[560px]:text-[11px] xl:text-xs shadow-2xs';

/** Tactile − / + stepper button with consistent height, border, contrast & disabled state. */
export const STEPPER_BTN_CLASS =
  'w-7 h-7 min-[560px]:w-6 min-[560px]:h-6 flex items-center justify-center rounded-md bg-white dark:bg-slate-700/85 hover:bg-slate-50 dark:hover:bg-slate-600 active:scale-95 border border-slate-300/80 dark:border-slate-600/80 text-slate-800 dark:text-slate-100 shadow-2xs disabled:opacity-35 disabled:cursor-not-allowed disabled:hover:bg-white dark:disabled:hover:bg-slate-700/85 cursor-pointer shrink-0 transition-all';

/** Icon size inside − / + stepper buttons. */
export const STEPPER_ICON_CLASS = 'w-3.5 h-3.5 min-[560px]:w-3 min-[560px]:h-3';

/** Center active value badge inside a stepper (matches stepper button height). */
export const STEPPER_VALUE_CLASS =
  'h-7 min-[560px]:h-6 px-2.5 min-[560px]:px-2 rounded-md text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold inline-flex items-center justify-center whitespace-nowrap tabular-nums';

/** Secondary icon action button inside a stepper shell (e.g. Σ methodology info). */
export const STEPPER_INFO_BTN_CLASS =
  'w-7 h-7 min-[560px]:w-6 min-[560px]:h-6 flex items-center justify-center rounded-md bg-indigo-50 dark:bg-indigo-950/80 hover:bg-indigo-100 dark:hover:bg-indigo-900/80 active:scale-95 border border-indigo-200/90 dark:border-indigo-700/75 text-indigo-700 dark:text-indigo-300 shadow-2xs cursor-pointer shrink-0 transition-all';

/** Inner button inside a segmented control shell (e.g. Balken/Spinnennetz, Alle/Pioniere). */
export const SEGMENT_BTN_BASE =
  'inline-flex items-center justify-center gap-1.5 h-7 min-[560px]:h-6 px-2.5 min-[560px]:px-2 rounded-md text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold transition-all cursor-pointer whitespace-nowrap shrink-0';

/** Standalone action/toggle button in central control bars (Filter, Original-Tabelle, A↔B, Mehrebenen). */
export const STANDALONE_BTN_BASE =
  'inline-flex items-center justify-center gap-1.5 px-3 min-[560px]:px-2 xl:px-2.5 min-h-[36px] min-[560px]:min-h-[32px] py-1 rounded-lg text-xs min-[560px]:text-[11px] xl:text-xs font-mono font-bold border transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-2xs';

/** Idle surface & border for standalone central control buttons (matches CONTROL_SHELL_CLASS). */
export const STANDALONE_BTN_IDLE =
  'bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200/90 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border-slate-200 dark:border-slate-700/80';

/** Active blue state for standalone filter/toggle buttons. */
export const STANDALONE_BTN_ACTIVE_BLUE =
  'bg-blue-600 text-white border-blue-500 ring-2 ring-blue-500/20';

/** Compact chart-header action buttons (Heatmap, X ⇄ Y, r ⇄ Rho, Mehrebenen in diagram header). */
export const PLOT_ACTION_BTN_BASE =
  'inline-flex items-center justify-center gap-1 px-2 min-h-[30px] sm:min-h-[26px] py-1 sm:py-0.5 rounded-lg border text-xs sm:text-[11px] xl:text-xs font-mono font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 shadow-2xs';

/** Idle surface for chart-header action buttons. */
export const PLOT_ACTION_BTN_IDLE =
  'bg-slate-100 dark:bg-slate-800/90 border-slate-200 dark:border-slate-700/80 text-slate-800 dark:text-slate-100 hover:bg-slate-200/80 dark:hover:bg-slate-700 hover:border-blue-400/80 dark:hover:border-blue-500/70';
