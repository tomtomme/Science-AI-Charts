import React, { useMemo, useState, useRef, useCallback, useEffect, memo } from 'react';
import { ArrowLeftRight } from 'lucide-react';
import { ModelRecord } from '../../types';
import { Tooltip } from '../Tooltip';
import {
  CORRELATION_DIMENSIONS,
  CorrelationDataSource,
  calculatePearson,
  calculateSpearman,
  formatCorrelationDecimal,
  evaluateCorrelationDimensionAtStep,
} from '../../utils/correlationUtils';
import { SampleSizeDeltaBadge } from '../UnifiedImputationSlider';
import {
  Row2LabelContext,
  getResolvedDimensionName,
  getResolvedDimensionShortLabel,
  HEATMAP_STEP_COUNT,
  HEATMAP_PALETTE_INDICES,
  getHeatmapColorFromUnit,
  getHeatmapCellColors,
  roundHeatmapTenths,
} from './correlationHelpers';

export interface CorrelationHeatmapProps {
  allModels: ModelRecord[];
  scope: 'all' | 'frontier';
  dataSource: CorrelationDataSource;
  imputationStep?: number;
  frontierPointIds: Set<string>;
  metric: 'pearson' | 'spearman';
  onToggleMetric: () => void;
  onSelectPairForOtherPlot?: (xIdx: number, yIdx: number) => void;
  lang: 'de' | 'en';
  row2Labels: Row2LabelContext;
  headerToggle?: React.ReactNode;
}

export const CorrelationHeatmap: React.FC<CorrelationHeatmapProps> = memo(({
  allModels,
  scope,
  dataSource,
  imputationStep: propImputationStep,
  frontierPointIds,
  metric,
  onToggleMetric,
  onSelectPairForOtherPlot,
  lang,
  row2Labels,
  headerToggle,
}) => {
  const imputationStep = propImputationStep ?? (dataSource === 'raw' ? 0 : 9);
  const [hoveredCell, setHoveredCell] = useState<{
    rowIdx: number;
    colIdx: number;
  } | null>(null);
  const [loadedPairNotice, setLoadedPairNotice] = useState<string | null>(null);

  const matrixWrapRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLDivElement>(null);
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const rafRef = useRef<number | null>(null);
  const noticeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const applyTooltipPosition = useCallback((x: number, y: number) => {
    const el = tooltipRef.current;
    if (!el) return;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const nearLeft = x < 120;
    const nearRight = x > vw - 120;
    const nearTop = y < 140;
    const tx = nearLeft ? '0%' : nearRight ? '-100%' : '-50%';
    const ty = nearTop ? '0%' : '-100%';
    const leftPos = nearLeft
      ? Math.max(12, x - 12)
      : nearRight
        ? Math.min(vw - 12, x + 12)
        : x;
    const topPos = nearTop ? y + 18 : y - 14;
    el.style.left = `${leftPos}px`;
    el.style.top = `${topPos}px`;
    el.style.transform = `translate3d(${tx}, ${ty}, 0)`;
  }, []);

  const scheduleTooltipPosition = useCallback(
    (x: number, y: number) => {
      pointerRef.current = { x, y };
      if (rafRef.current !== null) return;
      rafRef.current = requestAnimationFrame(() => {
        rafRef.current = null;
        applyTooltipPosition(pointerRef.current.x, pointerRef.current.y);
      });
    },
    [applyTooltipPosition]
  );

  useEffect(() => {
    if (hoveredCell) {
      applyTooltipPosition(pointerRef.current.x, pointerRef.current.y);
    }
  }, [hoveredCell, applyTooltipPosition]);

  useEffect(() => {
    if (!hoveredCell) return;
    const handleOutsidePointer = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && matrixWrapRef.current?.contains(target)) return;
      setHoveredCell(null);
    };
    document.addEventListener('pointerdown', handleOutsidePointer, true);
    return () => document.removeEventListener('pointerdown', handleOutsidePointer, true);
  }, [hoveredCell]);

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
    };
  }, []);

  // Ground pairwise correlation heatmap strictly in released empirical models
  // (fall back to all only if the user exclusively selected Future models).
  const scopedModels = useMemo(() => {
    const released = allModels.filter((m) => !m.isFuture);
    const pool = released.length > 0 ? released : allModels;
    if (scope === 'frontier') {
      return pool.filter((m) => frontierPointIds.has(m.id));
    }
    return pool;
  }, [allModels, scope, frontierPointIds]);

  const heatmapDims = useMemo(() => CORRELATION_DIMENSIONS.slice(1), []);
  const activeDimCount = 9;
  const retiredDimCount = Math.max(1, heatmapDims.length - activeDimCount);
  const gridTemplateColumns = `132px repeat(${activeDimCount}, minmax(0, 1fr)) 4px repeat(${retiredDimCount}, minmax(0, 1fr))`;

  // Precompute eligible model count across all maxImputed steps (0..9) for models contributing at least 1 active benchmark pair
  const countsByStep = useMemo(() => {
    const map: Record<number, number> = {};
    for (let k = 0; k <= 9; k++) {
      let c = 0;
      for (const m of scopedModels) {
        let validDims = 0;
        for (let d = 0; d < heatmapDims.length; d++) {
          const v = evaluateCorrelationDimensionAtStep(heatmapDims[d], m, k);
          if (typeof v === 'number' && !isNaN(v)) {
            validDims++;
            if (validDims >= 2) break;
          }
        }
        if (validDims >= 2) c++;
      }
      map[k] = c;
    }
    return map;
  }, [scopedModels, heatmapDims]);

  const activeEligibleCount = countsByStep[imputationStep] ?? 0;

  const matrix = useMemo(() => {
    return heatmapDims.map((rowDim, rIdx) =>
      heatmapDims.map((colDim, cIdx) => {
        const pairs: Array<{ x: number; y: number }> = [];
        for (const m of scopedModels) {
          const vx = evaluateCorrelationDimensionAtStep(colDim, m, imputationStep);
          const vy = evaluateCorrelationDimensionAtStep(rowDim, m, imputationStep);
          if (typeof vx === 'number' && !isNaN(vx) && typeof vy === 'number' && !isNaN(vy)) {
            pairs.push({ x: vx, y: vy });
          }
        }
        const n = pairs.length;
        if (rIdx === cIdx) {
          return {
            n,
            pearson: n >= 1 ? 1 : null,
            spearman: n >= 1 ? 1 : null,
            pearsonRes: calculatePearson(pairs),
            spearmanRes: calculateSpearman(pairs),
          };
        }
        if (n < 3) {
          return {
            n,
            pearson: null,
            spearman: null,
            pearsonRes: null,
            spearmanRes: null,
          };
        }
        const pearsonRes = calculatePearson(pairs);
        const spearmanRes = calculateSpearman(pairs);
        return {
          n,
          pearson: pearsonRes.value,
          spearman: spearmanRes.value,
          pearsonRes,
          spearmanRes,
        };
      })
    );
  }, [scopedModels, heatmapDims, imputationStep]);

  const hoveredData = hoveredCell ? matrix[hoveredCell.rowIdx]?.[hoveredCell.colIdx] : null;
  const hoveredRowDim = hoveredCell ? heatmapDims[hoveredCell.rowIdx] : null;
  const hoveredColDim = hoveredCell ? heatmapDims[hoveredCell.colIdx] : null;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-visible flex flex-col">
      {/* Header matching SingleCorrelationPlot */}
      <div className="flex flex-wrap items-center justify-between gap-1 sm:gap-2 px-2 sm:px-3.5 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 rounded-t-2xl">
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {headerToggle}
          <SampleSizeDeltaBadge
            step={imputationStep}
            currentCount={activeEligibleCount}
            countsByStep={countsByStep}
            lang={lang}
            align="left"
            scopeSuffix={scope === 'frontier' ? (lang === 'de' ? ', nur Pioniere' : ', pioneers only') : ''}
          />
        </div>

        {/* Right group: R / Rho Switch + Diverging Color Scale Legend */}
        <div className="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs font-mono shrink-0">
          <Tooltip
            content={
              metric === 'pearson'
                ? lang === 'de'
                  ? 'Aktiv: Pearson r (linear). Klicken für Spearmans Rho.'
                  : 'Active: Pearson r (linear). Click for Spearman Rho.'
                : lang === 'de'
                  ? 'Aktiv: Spearmans Rho (Rangfolge). Klicken für Pearson r.'
                  : 'Active: Spearman Rho (rank). Click for Pearson r.'
            }
            align="right"
            width="w-60"
          >
            <button
              type="button"
              onClick={onToggleMetric}
              className="flex items-center gap-0.5 sm:gap-1 px-1.5 sm:px-2 py-0.5 rounded-md bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:text-blue-600 dark:hover:text-blue-400 hover:border-blue-400 transition-all cursor-pointer text-[11px] sm:text-xs font-mono shadow-2xs whitespace-nowrap shrink-0"
            >
              <ArrowLeftRight className="hidden sm:inline w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className={metric === 'pearson' ? 'font-bold text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-400'}>
                r
              </span>
              <span className="text-slate-500 dark:text-slate-500">⇄</span>
              <span className={metric === 'spearman' ? 'font-bold text-rose-700 dark:text-rose-400' : 'text-slate-600 dark:text-slate-400'}>
                Rho
              </span>
            </button>
          </Tooltip>

          <div className="flex items-center gap-1 sm:gap-1.5 bg-white dark:bg-slate-950 px-1 sm:px-2 py-0.5 rounded-lg border border-slate-200 dark:border-slate-800 whitespace-nowrap shrink-0">
            <span className="text-[11px] sm:text-xs font-bold text-red-700 dark:text-red-400">
              {lang === 'de' ? '-0,2' : '-0.2'}
            </span>
            <div
              className="w-12 min-[390px]:w-16 sm:w-24 h-2.5 rounded-xs border border-slate-300/80 dark:border-slate-600 overflow-hidden flex shrink-0"
              title={
                lang === 'de'
                  ? 'Kontrastmaximierte 13-stufige Farbskala (-0,2 bis +1,0 in 0,1-Schritten)'
                  : 'Contrast-maximized 13-step color scale (-0.2 to +1.0 in 0.1 steps)'
              }
            >
              {HEATMAP_PALETTE_INDICES.map((idx) => (
                <span
                  key={idx}
                  className="flex-1 h-full"
                  style={{ backgroundColor: getHeatmapColorFromUnit(idx / (HEATMAP_STEP_COUNT - 1)).bg }}
                />
              ))}
            </div>
            <span className="text-[11px] sm:text-xs font-bold text-slate-950 dark:text-white">+1</span>
          </div>
        </div>
      </div>

      {/* Matrix Container */}
      <div
        ref={matrixWrapRef}
        className="relative p-3 pt-2 bg-white dark:bg-slate-900 rounded-b-2xl select-none flex-1 flex flex-col justify-between"
      >
        <div className="sm:hidden flex items-center justify-end gap-1 pb-1 text-xs font-mono text-slate-500 dark:text-slate-400">
          <span>{lang === 'de' ? '← Matrix wischen →' : '← Swipe matrix →'}</span>
        </div>
        <div className="w-full overflow-x-auto flex-1 flex flex-col justify-center">
          <div className="min-w-[530px] w-full pr-6">
            {/* Rotated Column Headers */}
            <div
              className="grid items-end gap-[2px] mb-1"
              style={{
                gridTemplateColumns,
              }}
            >
              <div className="h-[92px]" />
              {heatmapDims.map((colDim, cIdx) => {
                const isColHovered = hoveredCell?.colIdx === cIdx;
                return (
                  <React.Fragment key={colDim.id}>
                    {cIdx === activeDimCount && <div />}
                    <div className="relative h-[92px] flex items-end justify-center">
                      <div
                        className={`absolute bottom-1 left-1/2 -rotate-45 origin-bottom-left whitespace-nowrap flex items-center gap-1 text-xs font-sans transition-colors ${
                          isColHovered
                            ? 'text-blue-700 dark:text-white font-bold'
                            : 'text-black dark:text-slate-100 font-semibold'
                        }`}
                      >
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: colDim.color }}
                        />
                        <span>{getResolvedDimensionShortLabel(colDim, lang, row2Labels)}</span>
                      </div>
                    </div>
                  </React.Fragment>
                );
              })}
            </div>

            {/* Matrix Rows (9 active categories + 1 retired category) */}
            <div className="space-y-[2px]">
              {heatmapDims.map((rowDim, rIdx) => {
                const isRowHovered = hoveredCell?.rowIdx === rIdx;
                const rowDimFull = getResolvedDimensionName(rowDim, lang, row2Labels);
                return (
                  <React.Fragment key={rowDim.id}>
                    {rIdx === activeDimCount && (
                      <div className="h-[4px]" />
                    )}
                    <div
                      className="grid items-center gap-[2px]"
                      style={{
                        gridTemplateColumns,
                      }}
                    >
                      {/* Row Header Label */}
                      <div
                        className={`pr-1.5 flex items-center justify-end gap-1 text-xs font-sans truncate transition-colors ${
                          isRowHovered
                            ? 'text-blue-700 dark:text-white font-bold'
                            : 'text-black dark:text-slate-100 font-semibold'
                        }`}
                        title={rowDimFull}
                      >
                        <span className="truncate">{getResolvedDimensionShortLabel(rowDim, lang, row2Labels)}</span>
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: rowDim.color }}
                        />
                      </div>

                      {/* Score Cells (Diagonal omitted) */}
                      {heatmapDims.map((colDim, cIdx) => {
                        const isDiag = rIdx === cIdx;
                        const cell = matrix[rIdx][cIdx];
                        const val = metric === 'pearson' ? cell.pearson : cell.spearman;
                        const formattedVal =
                          val !== null
                            ? lang === 'de'
                              ? roundHeatmapTenths(val).toFixed(1).replace('.', ',')
                              : roundHeatmapTenths(val).toFixed(1)
                            : '—';
                        const colDimFull = getResolvedDimensionName(colDim, lang, row2Labels);
                        const { bg, text } = getHeatmapCellColors(val);
                        const isHovered = hoveredCell?.rowIdx === rIdx && hoveredCell?.colIdx === cIdx;

                        return (
                          <React.Fragment key={`${rowDim.id}-${colDim.id}`}>
                            {cIdx === activeDimCount && <div />}
                            {isDiag ? (
                              <div className="aspect-square w-full" aria-hidden="true" />
                            ) : (
                              <button
                                type="button"
                                aria-label={
                                  lang === 'de'
                                    ? `${rowDimFull} gegen ${colDimFull}: ${metric === 'pearson' ? 'Pearson r' : 'Spearman Rho'} ${formattedVal}`
                                    : `${rowDimFull} vs ${colDimFull}: ${metric === 'pearson' ? 'Pearson r' : 'Spearman Rho'} ${formattedVal}`
                                }
                                onClick={() => {
                                  setHoveredCell(null);
                                  if (onSelectPairForOtherPlot) {
                                    onSelectPairForOtherPlot(colDim.index, rowDim.index);
                                    const xShort = getResolvedDimensionShortLabel(colDim, lang, row2Labels);
                                    const yShort = getResolvedDimensionShortLabel(rowDim, lang, row2Labels);
                                    setLoadedPairNotice(`${xShort} × ${yShort}`);
                                    if (noticeTimerRef.current) clearTimeout(noticeTimerRef.current);
                                    noticeTimerRef.current = setTimeout(() => {
                                      setLoadedPairNotice(null);
                                    }, 2500);
                                  }
                                }}
                                onMouseEnter={(e) => {
                                  pointerRef.current = { x: e.clientX, y: e.clientY };
                                  setHoveredCell({ rowIdx: rIdx, colIdx: cIdx });
                                }}
                                onMouseMove={(e) => {
                                  scheduleTooltipPosition(e.clientX, e.clientY);
                                }}
                                onMouseLeave={() => setHoveredCell(null)}
                                style={{
                                  backgroundColor: bg,
                                  color: text,
                                }}
                                className={`aspect-square w-full flex items-center justify-center rounded-[3px] border border-slate-300/80 dark:border-slate-700/70 cursor-pointer hover:scale-110 hover:z-20 text-[13px] sm:text-sm font-mono font-bold leading-none tabular-nums tracking-tighter transition-transform duration-100 ${
                                  isHovered ? 'ring-2 ring-slate-900 dark:ring-white z-20 scale-110' : ''
                                }`}
                              >
                                {formattedVal}
                              </button>
                            )}
                          </React.Fragment>
                        );
                      })}
                    </div>
                  </React.Fragment>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom Footnote */}
        <div className="mt-2 pt-1.5 border-t border-slate-200 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-slate-700 dark:text-slate-300">
          <span>
            {lang === 'de'
              ? `Basis: ${scopedModels.length} Modelle (${scope === 'frontier' ? 'Pioniere' : 'Alle'}${dataSource === 'raw' ? ' · Rohwerte' : ''})`
              : `Sample: ${scopedModels.length} models (${scope === 'frontier' ? 'Pioneers' : 'All'}${dataSource === 'raw' ? ' · Raw' : ''})`}
          </span>
          {loadedPairNotice ? (
            <span className="text-emerald-700 dark:text-emerald-400 font-semibold">
              {lang === 'de'
                ? `✓ Im Streudiagramm geladen: ${loadedPairNotice}`
                : `✓ Loaded in scatterplot: ${loadedPairNotice}`}
            </span>
          ) : (
            <span>
              {lang === 'de'
                ? 'Klick auf Zelle → Paar im Streudiagramm laden'
                : 'Click cell → load pair in scatterplot'}
            </span>
          )}
        </div>

        {/* Floating Cell Detail Tooltip (ref-positioned via rAF, 0 re-renders on mousemove, no backdrop-blur) */}
        {hoveredCell && hoveredData && hoveredRowDim && hoveredColDim && (
          <div
            ref={tooltipRef}
            className="pointer-events-none fixed z-50 will-change-transform"
          >
            <div className="w-max max-w-[280px] px-3 py-2 rounded-xl shadow-2xl bg-slate-900/[0.97] dark:bg-slate-950/[0.97] text-slate-100 border border-slate-700/80 text-xs font-sans">
              <div className="space-y-1 pb-1.5 mb-1.5 border-b border-slate-800">
                <div className="flex items-center gap-1.5 font-mono text-xs font-semibold">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: hoveredRowDim.color }} />
                  <span className="truncate">{getResolvedDimensionName(hoveredRowDim, lang, row2Labels)}</span>
                </div>
                <div className="flex items-center gap-1.5 font-mono text-xs font-semibold">
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: hoveredColDim.color }} />
                  <span className="truncate">{getResolvedDimensionName(hoveredColDim, lang, row2Labels)}</span>
                </div>
              </div>

              {hoveredData.pearson !== null && hoveredData.spearman !== null ? (
                <div className="space-y-0.5 font-mono text-xs">
                  <div className={`flex items-center justify-between gap-4 ${metric === 'pearson' ? 'text-blue-300 font-bold' : 'text-slate-300'}`}>
                    <span>Pearson r:</span>
                    <span>
                      {formatCorrelationDecimal(hoveredData.pearson, 2, lang)}
                      {hoveredData.pearsonRes && ` (${lang === 'de' ? hoveredData.pearsonRes.strengthDe : hoveredData.pearsonRes.strengthEn})`}
                    </span>
                  </div>
                  <div className={`flex items-center justify-between gap-4 ${metric === 'spearman' ? 'text-rose-300 font-bold' : 'text-slate-300'}`}>
                    <span>Spearman Rho:</span>
                    <span>
                      {formatCorrelationDecimal(hoveredData.spearman, 2, lang)}
                      {hoveredData.spearmanRes && ` (${lang === 'de' ? hoveredData.spearmanRes.strengthDe : hoveredData.spearmanRes.strengthEn})`}
                    </span>
                  </div>
                  <div className="pt-1 mt-1 border-t border-slate-800/80 flex items-center justify-between text-xs text-slate-300">
                    <span>n = {hoveredData.n}</span>
                    {hoveredCell.rowIdx !== hoveredCell.colIdx && (
                      <span className="text-emerald-400">
                        {lang === 'de' ? 'Klick → Streudiagramm' : 'Click → Scatterplot'}
                      </span>
                    )}
                  </div>
                </div>
              ) : (
                <div className="font-mono text-xs text-slate-300">
                  {lang === 'de' ? `Zu wenige Daten (n = ${hoveredData.n})` : `Insufficient data (n = ${hoveredData.n})`}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
