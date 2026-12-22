import React, { useMemo, useState, useRef, useCallback, useDeferredValue, useEffect, memo } from 'react';
import { ExternalLink, ArrowLeftRight, Sparkles, ChevronDown, EyeOff } from 'lucide-react';
import { ModelRecord, TimelineDataPoint } from '../../types';
import { calculateRegression } from '../../utils/mathRegression';
import { Tooltip } from '../Tooltip';
import {
  CORRELATION_DIMENSIONS,
  CorrelationDataSource,
  calculatePearson,
  calculateSpearman,
  formatCorrelationDecimal,
  CorrelationDimension,
  CorrelationPoint,
  countActiveRawSubBenchmarks,
  evaluateCorrelationDimensionAtStep,
} from '../../utils/correlationUtils';
import { type CorrelationRegressionOption } from '../../data/regressionOptions';
import { SampleSizeDeltaBadge } from '../UnifiedImputationSlider';
import { AxisDimensionDropdown } from './AxisDimensionDropdown';
import { ChartExportMenu } from '../ChartExportMenu';
import {
  Row2LabelContext,
  getResolvedDimensionName,
  getResolvedDimensionShortLabel,
  getOptimalTooltipPosition,
} from './correlationHelpers';
import { PLOT_ACTION_BTN_BASE, PLOT_ACTION_BTN_IDLE } from '../controlBarStyles';

export interface SingleCorrelationPlotProps {
  allModels: ModelRecord[];
  scope: 'all' | 'frontier';
  dataSource: CorrelationDataSource;
  imputationStep?: number;
  frontierPointIds: Set<string>;
  metric: 'pearson' | 'spearman';
  onToggleMetric: () => void;
  activeRegression: CorrelationRegressionOption;
  polyDegree: number;
  loessSpan: number;
  xAxisDimIndex: number;
  yAxisDimIndex: number;
  onXAxisDimChange: (idx: number) => void;
  onYAxisDimChange: (idx: number) => void;
  onSwapAxes: () => void;
  lang: 'de' | 'en';
  row2Labels: Row2LabelContext;
  onScrollToParagraph?: (targetId: string) => void;
  headerToggle?: React.ReactNode;
}

interface RenderedCorrDot {
  point: CorrelationPoint;
  cx: number;
  cy: number;
  isFrontier: boolean;
}

interface CorrelationSvgBaseProps {
  svgWidth: number;
  svgHeight: number;
  margin: { top: number; right: number; bottom: number; left: number };
  innerWidth: number;
  innerHeight: number;
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
  xTicks: number[];
  yTicks: number[];
  activeRegressionId: string;
  activeRegressionColor: string;
  confidenceBandPath: string;
  regressionPath: string;
  xDimColor: string;
  scope: 'all' | 'frontier';
  renderedDots: RenderedCorrDot[];
  onDotMouseEnter: (dot: RenderedCorrDot) => void;
  onDotMouseLeave: () => void;
  onDotClick: (e: React.MouseEvent, dot: RenderedCorrDot) => void;
}

const CorrelationSvgBase = memo<CorrelationSvgBaseProps>(function CorrelationSvgBase({
  margin,
  innerWidth,
  innerHeight,
  minX,
  maxX,
  minY,
  maxY,
  xTicks,
  yTicks,
  activeRegressionId,
  activeRegressionColor,
  confidenceBandPath,
  regressionPath,
  xDimColor,
  scope,
  renderedDots,
  onDotMouseEnter,
  onDotMouseLeave,
  onDotClick,
}) {
  const scaleX = (x: number) =>
    margin.left + ((x - minX) / (maxX - minX || 1)) * innerWidth;
  const scaleY = (y: number) =>
    margin.top + innerHeight - ((y - minY) / (maxY - minY || 1)) * innerHeight;

  return (
    <>
      <defs>
        <linearGradient id="corrFutureSilverDotGrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="48%" stopColor="#e2e8f0" />
          <stop offset="100%" stopColor="#94a3b8" />
        </linearGradient>
      </defs>
      {/* X Grid Lines */}
      {xTicks.map((val) => {
        const x = scaleX(val);
        return (
          <g key={`x-grid-${val}`}>
            <line
              x1={x}
              y1={margin.top}
              x2={x}
              y2={margin.top + innerHeight}
              className="stroke-slate-200 dark:stroke-slate-800/80"
              strokeWidth="1"
              strokeDasharray="2,2"
            />
            <text
              x={x}
              y={margin.top + innerHeight + 24}
              textAnchor="middle"
              fontSize="15"
              fontFamily="var(--font-mono)"
              className="fill-slate-700 dark:fill-slate-300 font-mono font-semibold"
            >
              {val}
            </text>
          </g>
        );
      })}

      {/* Y Grid Lines */}
      {yTicks.map((val) => {
        const y = scaleY(val);
        return (
          <g key={`y-grid-${val}`}>
            <line
              x1={margin.left}
              y1={y}
              x2={margin.left + innerWidth}
              y2={y}
              className="stroke-slate-200 dark:stroke-slate-800/80"
              strokeWidth="1"
              strokeDasharray="2,2"
            />
            <text
              x={margin.left - 12}
              y={y + 5}
              textAnchor="end"
              fontSize="15"
              fontFamily="var(--font-mono)"
              className="fill-slate-700 dark:fill-slate-300 font-mono font-semibold"
            >
              {val}
            </text>
          </g>
        );
      })}

      {/* Main X & Y Axis Lines */}
      <line
        x1={margin.left}
        y1={margin.top + innerHeight}
        x2={margin.left + innerWidth}
        y2={margin.top + innerHeight}
        className="stroke-slate-500 dark:stroke-slate-600"
        strokeWidth="1.6"
      />
      <line
        x1={margin.left}
        y1={margin.top}
        x2={margin.left}
        y2={margin.top + innerHeight}
        className="stroke-slate-500 dark:stroke-slate-600"
        strokeWidth="1.6"
      />

      {/* 95% Confidence Band */}
      {confidenceBandPath && activeRegressionId !== 'frontier' && (
        <path
          d={confidenceBandPath}
          fill={activeRegressionColor}
          fillOpacity={0.16}
          stroke={activeRegressionColor}
          strokeWidth="1.2"
          strokeDasharray="3,3"
          strokeOpacity={0.4}
          className="pointer-events-none"
        />
      )}

      {/* Fitted Regression Curve */}
      {regressionPath && (
        <path
          d={regressionPath}
          fill="none"
          stroke={activeRegressionColor}
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={activeRegressionId === 'loess' ? '5,3' : undefined}
        />
      )}

      {/* Static Scatter Points (zero feDropShadow filters, zero hoveredPoint dependency) */}
      {renderedDots.map((dot) => (
        <g
          key={dot.point.id}
          className="cursor-pointer"
          onMouseEnter={() => onDotMouseEnter(dot)}
          onMouseLeave={onDotMouseLeave}
          onClick={(e) => onDotClick(e, dot)}
        >
          <circle cx={dot.cx} cy={dot.cy} r={20} fill="transparent" />

          {dot.point.isFuture ? (
            <g className="animate-future-silver-glow" pointerEvents="none">
              <circle
                cx={dot.cx}
                cy={dot.cy}
                r={11}
                fill="none"
                stroke="#cbd5e1"
                strokeWidth={1.6}
                strokeDasharray="3,2.5"
                opacity={0.95}
              />
              <polygon
                points={`${dot.cx},${dot.cy - 7.5} ${dot.cx + 7.5},${dot.cy} ${dot.cx},${dot.cy + 7.5} ${dot.cx - 7.5},${dot.cy}`}
                fill="url(#corrFutureSilverDotGrad)"
                stroke="#475569"
                strokeWidth={1.5}
              />
              <circle
                cx={dot.cx}
                cy={dot.cy}
                r={2.1}
                fill="#ffffff"
              />
            </g>
          ) : (
            <>
              {dot.isFrontier && (
                <circle
                  cx={dot.cx}
                  cy={dot.cy}
                  r={9.5}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={1.8}
                  strokeDasharray={scope === 'frontier' ? undefined : '2,2'}
                  pointerEvents="none"
                />
              )}

              <circle
                cx={dot.cx}
                cy={dot.cy}
                r={dot.isFrontier ? 6.5 : 5.5}
                fill={dot.isFrontier ? '#d97706' : xDimColor}
                stroke="#ffffff"
                strokeWidth={1.4}
                pointerEvents="none"
              />
            </>
          )}
        </g>
      ))}
    </>
  );
});

export const SingleCorrelationPlot: React.FC<SingleCorrelationPlotProps> = memo(({
  allModels,
  scope,
  dataSource,
  imputationStep: propImputationStep,
  frontierPointIds,
  metric,
  onToggleMetric,
  activeRegression,
  polyDegree,
  loessSpan,
  xAxisDimIndex,
  yAxisDimIndex,
  onXAxisDimChange,
  onYAxisDimChange,
  onSwapAxes,
  lang,
  row2Labels,
  onScrollToParagraph,
  headerToggle,
}) => {
  const imputationStep = propImputationStep ?? (dataSource === 'raw' ? 0 : 9);
  const xDim: CorrelationDimension = CORRELATION_DIMENSIONS[xAxisDimIndex] || CORRELATION_DIMENSIONS[0];
  const yDim: CorrelationDimension = CORRELATION_DIMENSIONS[yAxisDimIndex] || CORRELATION_DIMENSIONS[1];
  const xDimLabel = getResolvedDimensionName(xDim, lang, row2Labels);
  const yDimLabel = getResolvedDimensionName(yDim, lang, row2Labels);
  const xDimShort = getResolvedDimensionShortLabel(xDim, lang, row2Labels);
  const yDimShort = getResolvedDimensionShortLabel(yDim, lang, row2Labels);

  const [openAxisMenu, setOpenAxisMenu] = useState<'x' | 'y' | null>(null);

  const [hoveredPoint, setHoveredPoint] = useState<{
    dot: RenderedCorrDot;
    pos: { left: number; top: number };
  } | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const closeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseTimeout = useCallback(() => {
    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => clearCloseTimeout();
  }, [clearCloseTimeout]);

  // Extract correlation points for this plot at the active unified imputationStep
  const allCorrelationPoints = useMemo(() => {
    const list: CorrelationPoint[] = [];
    for (const m of allModels) {
      const xVal = evaluateCorrelationDimensionAtStep(xDim, m, imputationStep);
      const yVal = evaluateCorrelationDimensionAtStep(yDim, m, imputationStep);
      if (typeof xVal !== 'number' || typeof yVal !== 'number' || isNaN(xVal) || isNaN(yVal)) {
        continue;
      }
      const hasRawCoverage = Boolean(m.unimputedScores);
      const rawMeasuredCount = countActiveRawSubBenchmarks(m);
      const isDimImputed = (dim: CorrelationDimension): boolean | undefined => {
        if (m.isFuture) return true;
        if (!hasRawCoverage) return undefined;
        if (dim.index === 0) return rawMeasuredCount < 9;
        const rawVal = dim.getValue(m, 'raw');
        return !(typeof rawVal === 'number' && !isNaN(rawVal));
      };
      list.push({
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        company: m.creatorClean || m.companyName || 'LLM Lab',
        releaseDate: m.releaseDate || (m.isFuture ? '' : '2024-01-01'),
        x: xVal,
        y: yVal,
        flag: m.flag,
        chatUrl: m.chatLink || m.modelUrl,
        isPaid: m.isPaid,
        isBlind: Boolean(m.isBlind || m.rawScores?.visionPlotOld === 0),
        isFuture: Boolean(m.isFuture),
        expectedRelease: m.expectedRelease,
        xIsImputed: isDimImputed(xDim),
        yIsImputed: isDimImputed(yDim),
        measuredCount: !m.isFuture && hasRawCoverage ? rawMeasuredCount : undefined,
      });
    }
    return list.sort((a, b) => a.x - b.x);
  }, [allModels, xDim, yDim, imputationStep]);

  // Precompute plotted n across all maxImputed steps (0..9) for live step-delta display
  const countsByStep = useMemo(() => {
    const map: Record<number, number> = {};
    const scoped = scope === 'frontier' ? allModels.filter((m) => frontierPointIds.has(m.id)) : allModels;
    for (let k = 0; k <= 9; k++) {
      let c = 0;
      for (const m of scoped) {
        const xv = evaluateCorrelationDimensionAtStep(xDim, m, k);
        const yv = evaluateCorrelationDimensionAtStep(yDim, m, k);
        if (typeof xv === 'number' && !isNaN(xv) && typeof yv === 'number' && !isNaN(yv)) {
          c++;
        }
      }
      map[k] = c;
    }
    return map;
  }, [allModels, scope, frontierPointIds, xDim, yDim]);

  const activePoints = useMemo(() => {
    if (scope === 'frontier') {
      return allCorrelationPoints.filter((p) => frontierPointIds.has(p.id));
    }
    return allCorrelationPoints;
  }, [allCorrelationPoints, scope, frontierPointIds]);

  // Ground Pearson r, Spearman Rho & regression curves strictly in released empirical models
  // (fall back to all activePoints only if the user exclusively selected Future models).
  const empiricalActivePoints = useMemo(() => {
    const released = activePoints.filter((p) => !p.isFuture);
    return released.length > 0 ? released : activePoints;
  }, [activePoints]);

  const pearsonResult = useMemo(() => calculatePearson(empiricalActivePoints), [empiricalActivePoints]);
  const spearmanResult = useMemo(() => calculateSpearman(empiricalActivePoints), [empiricalActivePoints]);

  // Quadratic 1:1 aspect ratio: 780 x 780 matches desktop column width (~780px) at ~1.0x for 15px axis parity
  const svgWidth = 780;
  const svgHeight = 780;
  const margin = { top: 58, right: 54, bottom: 74, left: 74 };
  const innerWidth = svgWidth - margin.left - margin.right; // 652
  const innerHeight = svgHeight - margin.top - margin.bottom; // 652

  const { minX, maxX, minY, maxY } = useMemo(() => {
    if (activePoints.length === 0) {
      return { minX: 0, maxX: 100, minY: 0, maxY: 100 };
    }
    const xVals = activePoints.map((p) => p.x);
    const yVals = activePoints.map((p) => p.y);

    const minXVal = Math.min(...xVals);
    const maxXVal = Math.max(...xVals);
    const minYVal = Math.min(...yVals);
    const maxYVal = Math.max(...yVals);

    const padX = (maxXVal - minXVal) * 0.08 || 5;
    const padY = (maxYVal - minYVal) * 0.08 || 5;

    return {
      minX: Math.floor((minXVal - padX) / 5) * 5,
      maxX: Math.ceil((maxXVal + padX) / 5) * 5,
      minY: Math.floor((minYVal - padY) / 5) * 5,
      maxY: Math.ceil((maxYVal + padY) / 5) * 5,
    };
  }, [activePoints]);

  const scaleX = (x: number) => {
    return margin.left + ((x - minX) / (maxX - minX || 1)) * innerWidth;
  };

  const scaleY = (y: number) => {
    return margin.top + innerHeight - ((y - minY) / (maxY - minY || 1)) * innerHeight;
  };

  const xTicks = useMemo(() => {
    const ticks: number[] = [];
    const span = maxX - minX;
    const step = span > 80 ? 20 : span > 40 ? 10 : 5;
    const start = Math.ceil(minX / step) * step;
    for (let v = start; v <= maxX; v += step) {
      ticks.push(v);
    }
    return ticks;
  }, [minX, maxX]);

  const yTicks = useMemo(() => {
    const ticks: number[] = [];
    const span = maxY - minY;
    const step = span > 80 ? 20 : span > 40 ? 10 : 5;
    const start = Math.ceil(minY / step) * step;
    for (let v = start; v <= maxY; v += step) {
      ticks.push(v);
    }
    return ticks;
  }, [minY, maxY]);

  const deferredRegressionId = useDeferredValue(activeRegression.id);
  const deferredPolyDegree = useDeferredValue(polyDegree);
  const deferredLoessSpan = useDeferredValue(loessSpan);

  const regressionParam = useMemo(() => {
    if (deferredRegressionId === 'polynomial') return deferredPolyDegree;
    if (deferredRegressionId === 'loess') return deferredLoessSpan;
    return undefined;
  }, [deferredRegressionId, deferredPolyDegree, deferredLoessSpan]);

  const regressionInput: TimelineDataPoint[] = useMemo(() => {
    return empiricalActivePoints.map((p) => ({
      id: p.id,
      name: p.name,
      displayName: p.displayName,
      company: p.company,
      releaseDate: p.releaseDate,
      timestamp: p.x,
      score: p.y,
      flag: p.flag,
      chatUrl: p.chatUrl,
      isPaid: p.isPaid,
    }));
  }, [empiricalActivePoints]);

  const regression = useMemo(() => {
    return calculateRegression(regressionInput, deferredRegressionId, 50, regressionParam, lang);
  }, [regressionInput, deferredRegressionId, regressionParam, lang]);

  const regressionPath = useMemo(() => {
    if (!regression.points || regression.points.length === 0) return '';
    const valid = regression.points.filter((p) => !isNaN(p.x) && !isNaN(p.y));
    if (valid.length === 0) return '';

    return valid
      .map((pt, i) => {
        const sx = scaleX(pt.x);
        const sy = scaleY(pt.y);
        return `${i === 0 ? 'M' : 'L'} ${sx.toFixed(1)} ${sy.toFixed(1)}`;
      })
      .join(' ');
  }, [regression.points, minX, maxX, minY, maxY]);

  // Format SVG Path for 95% Confidence Band
  const confidenceBandPath = useMemo(() => {
    if (!regression.points || regression.points.length === 0) return '';
    const valid = regression.points.filter(
      (p) => typeof p.lower === 'number' && typeof p.upper === 'number' && !isNaN(p.x) && !isNaN(p.lower) && !isNaN(p.upper)
    );
    if (valid.length === 0) return '';

    const upperPoints = valid.map((pt, i) => {
      const sx = scaleX(pt.x);
      const sy = scaleY(pt.upper!);
      return `${i === 0 ? 'M' : 'L'} ${sx.toFixed(1)} ${sy.toFixed(1)}`;
    });

    const lowerPoints = [...valid].reverse().map((pt) => {
      const sx = scaleX(pt.x);
      const sy = scaleY(pt.lower!);
      return `L ${sx.toFixed(1)} ${sy.toFixed(1)}`;
    });

    return `${upperPoints.join(' ')} ${lowerPoints.join(' ')} Z`;
  }, [regression.points, minX, maxX, minY, maxY]);

  const renderedDots = useMemo<RenderedCorrDot[]>(() => {
    const xSpan = maxX - minX || 1;
    const ySpan = maxY - minY || 1;
    return activePoints.map((pt) => ({
      point: pt,
      cx: margin.left + ((pt.x - minX) / xSpan) * innerWidth,
      cy: margin.top + innerHeight - ((pt.y - minY) / ySpan) * innerHeight,
      isFrontier: frontierPointIds.has(pt.id),
    }));
  }, [activePoints, minX, maxX, minY, maxY, innerWidth, innerHeight, frontierPointIds]);

  const handleDotMouseEnter = useCallback(
    (dot: RenderedCorrDot) => {
      clearCloseTimeout();
      const contRect = containerRef.current?.getBoundingClientRect();
      const svgRect = svgRef.current?.getBoundingClientRect();

      if (!contRect || !svgRect) return;

      const scaleFactorX = svgRect.width / svgWidth;
      const scaleFactorY = svgRect.height / svgHeight;
      const offsetX = svgRect.left - contRect.left;
      const offsetY = svgRect.top - contRect.top;

      const dotScreenX = dot.cx * scaleFactorX + offsetX;
      const dotScreenY = dot.cy * scaleFactorY + offsetY;

      const screenPoints = renderedDots.map((d) => ({
        id: d.point.id,
        x: d.cx * scaleFactorX + offsetX,
        y: d.cy * scaleFactorY + offsetY,
      }));

      const optimalPos = getOptimalTooltipPosition(
        dotScreenX,
        dotScreenY,
        contRect.width,
        contRect.height,
        screenPoints,
        dot.point.id
      );

      setHoveredPoint({
        dot,
        pos: optimalPos,
      });
    },
    [clearCloseTimeout, renderedDots]
  );

  const handleDotClick = useCallback(
    (e: React.MouseEvent, dot: RenderedCorrDot) => {
      e.stopPropagation();
      handleDotMouseEnter(dot);
    },
    [handleDotMouseEnter]
  );

  const handleDotMouseLeave = useCallback(() => {
    clearCloseTimeout();
    closeTimeoutRef.current = setTimeout(() => {
      setHoveredPoint(null);
    }, 1800);
  }, [clearCloseTimeout]);

  const handleTooltipMouseEnter = useCallback(() => clearCloseTimeout(), [clearCloseTimeout]);
  const handleTooltipMouseLeave = useCallback(() => {
    clearCloseTimeout();
    closeTimeoutRef.current = setTimeout(() => {
      setHoveredPoint(null);
    }, 800);
  }, [clearCloseTimeout]);

  useEffect(() => {
    if (!hoveredPoint) return;
    const handleOutside = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && containerRef.current?.contains(target)) return;
      clearCloseTimeout();
      setHoveredPoint(null);
    };
    document.addEventListener('pointerdown', handleOutside, true);
    return () => document.removeEventListener('pointerdown', handleOutside, true);
  }, [hoveredPoint, clearCloseTimeout]);

  const activeMetricResult = metric === 'pearson' ? pearsonResult : spearmanResult;

  return (
    <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-visible flex flex-col">
      {/* Plot Header: Heatmap Toggle (far left), Swap Button, R/Rho Switch + Active Metric Value (right) */}
      <div className="flex flex-wrap items-center justify-between gap-1 sm:gap-2 px-2 sm:px-3.5 py-2 border-b border-slate-100 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-900/40 rounded-t-2xl">
        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          {headerToggle}
          <Tooltip
            content={lang === 'de' ? 'Achsen vertauschen (X ⇄ Y)' : 'Swap axes (X ⇄ Y)'}
            align="left"
            width="w-48"
          >
            <button
              type="button"
              onClick={onSwapAxes}
              className={`${PLOT_ACTION_BTN_BASE} ${PLOT_ACTION_BTN_IDLE}`}
            >
              <ArrowLeftRight className="hidden sm:inline w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
              <span className="sm:hidden">{'X⇄Y'}</span>
              <span className="hidden sm:inline">{'X ⇄ Y'}</span>
            </button>
          </Tooltip>
        </div>

        {/* Right group: Plotted Point Count Badge with live step delta + R / Rho Switch + Active Correlation Value */}
        <div className="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs shrink-0">
          <SampleSizeDeltaBadge
            step={imputationStep}
            currentCount={activePoints.length}
            countsByStep={countsByStep}
            lang={lang}
            mode={xDim.index >= 1 && yDim.index >= 1 ? 'single' : 'composite'}
            align="right"
            scopeSuffix={scope === 'frontier' ? (lang === 'de' ? ', nur Pioniere' : ', pioneers only') : ''}
          />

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
              className={`${PLOT_ACTION_BTN_BASE} ${PLOT_ACTION_BTN_IDLE}`}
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

          <Tooltip
            title={metric === 'pearson' ? 'Pearson r' : 'Spearman Rho'}
            badge={metric === 'pearson' ? 'Linear' : lang === 'de' ? 'Rangfolge' : 'Rank'}
            align="right"
            width="w-64"
            content={
              metric === 'pearson'
                ? lang === 'de'
                  ? 'Pearson-Korrelationskoeffizient r misst den linearen Zusammenhang zwischen den beiden Benchmarks.'
                  : 'Pearson correlation coefficient r measures the linear relationship between both benchmarks.'
                : lang === 'de'
                  ? 'Spearmans Rho misst den monotonen Rangzusammenhang, unempfindlicher gegenüber Ausreißern.'
                  : 'Spearman rank correlation measures monotonic rank relationship, more robust against outliers.'
            }
          >
            <div
              className={`flex items-baseline gap-1 px-1.5 sm:px-2 py-0.5 rounded-lg border font-mono transition-all whitespace-nowrap ${
                metric === 'pearson'
                  ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-400 dark:border-blue-700 ring-2 ring-blue-500/20'
                  : 'bg-rose-50 dark:bg-rose-950/40 border-rose-400 dark:border-rose-700 ring-2 ring-rose-500/20'
              }`}
            >
              <span className="text-[11px] sm:text-xs font-extrabold tabular-nums" style={{ color: activeMetricResult.color }}>
                {empiricalActivePoints.length >= 3 ? formatCorrelationDecimal(activeMetricResult.value, 1, lang) : '—'}
              </span>
              <span className="text-xs text-slate-600 dark:text-slate-300 hidden sm:inline">
                ({lang === 'de' ? activeMetricResult.strengthDe : activeMetricResult.strengthEn})
              </span>
            </div>
          </Tooltip>
        </div>
      </div>

      {/* Mobile Swipe Hint */}
      <div className="flex sm:hidden items-center justify-center py-1 border-b border-slate-100 dark:border-slate-800/80 bg-slate-50/40 dark:bg-slate-900/30">
        <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
          {lang === 'de' ? '← Diagramm wischen →' : '← Swipe chart →'}
        </span>
      </div>

      {/* Scatterplot Canvas Container (Rectangular) */}
      <div
        ref={containerRef}
        onClick={() => {
          if (hoveredPoint) {
            clearCloseTimeout();
            setHoveredPoint(null);
          }
        }}
        className="relative p-3 pt-2 bg-white dark:bg-slate-900 rounded-b-2xl overflow-visible select-none flex-1 flex flex-col justify-center"
      >
        {/* CLICKABLE Y-AXIS TITLE BUTTON (Directly at the Top-Left of the Y-Axis) */}
        <div className="absolute top-2.5 left-3 sm:left-4 z-20 flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setOpenAxisMenu(openAxisMenu === 'y' ? null : 'y');
              setHoveredPoint(null);
            }}
            className="flex items-center gap-1.5 px-2 py-0.5 sm:px-2.5 sm:py-1 rounded-md text-white shadow-xs hover:ring-2 hover:ring-blue-400/50 transition-all cursor-pointer font-sans font-bold text-xs sm:text-sm xl:text-[15px]"
            style={{ backgroundColor: yDim.color }}
            title={
              lang === 'de'
                ? `Y-Achse: ${yDimLabel} (Klicken zum Auswählen der Kategorie)`
                : `Y-Axis: ${yDimLabel} (Click to choose category)`
            }
          >
            <span className="text-xs font-mono uppercase tracking-wide opacity-80">Y:</span>
            <span className="truncate max-w-[130px] sm:max-w-[180px]">
              {yDimLabel}
            </span>
            <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-80" />
          </button>

          {onScrollToParagraph && yDim.targetId && (
            <button
              type="button"
              onClick={() => onScrollToParagraph(yDim.targetId)}
              className="p-1.5 rounded-md bg-white/95 dark:bg-slate-800/95 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors shadow-2xs border border-slate-200/80 dark:border-slate-700 cursor-pointer"
              title={
                lang === 'de'
                  ? `${yDimLabel}: Zur Erläuterung in „Anleitung & Methodik“ springen`
                  : `${yDimLabel}: Jump to explanation in "How to read this"`
              }
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Y-Axis Dropdown Popover */}
          {openAxisMenu === 'y' && (
            <AxisDimensionDropdown
              currentDimIndex={yAxisDimIndex}
              onSelect={(idx) => {
                onYAxisDimChange(idx);
                setOpenAxisMenu(null);
              }}
              onClose={() => setOpenAxisMenu(null)}
              lang={lang}
              row2Labels={row2Labels}
              align="left"
              direction="down"
              onScrollToParagraph={onScrollToParagraph}
            />
          )}
        </div>

        {/* Top-Right PNG / SVG Export Control */}
        <div className="absolute top-2.5 right-2.5 z-20">
          <ChartExportMenu
            svgRef={svgRef}
            filenameBase={`science-ai-analysis-${xDim.id}-vs-${yDim.id}`}
            title={`${xDimLabel} vs. ${yDimLabel}`}
            lang={lang}
            compact
          />
        </div>

        {/* SVG Scatterplot (Quadratic 1:1) — memoized base + single-dot hover overlay */}
        <div
          onScroll={() => {
            if (hoveredPoint) {
              clearCloseTimeout();
              setHoveredPoint(null);
            }
          }}
          className="w-full overflow-x-auto overflow-y-hidden custom-scrollbar pb-2 mb-7 sm:pb-0 sm:mb-0 overscroll-x-contain"
        >
          <div className="w-[640px] sm:w-full">
            <svg
              ref={svgRef}
              role="img"
              aria-label={
                lang === 'de'
                  ? `Streudiagramm: ${xDimLabel} gegen ${yDimLabel} (${renderedDots.length} Modelle)`
                  : `Scatterplot: ${xDimLabel} vs ${yDimLabel} (${renderedDots.length} models)`
              }
              viewBox={`0 0 ${svgWidth} ${svgHeight}`}
              className="block w-full h-auto aspect-square overflow-visible"
            >
          <CorrelationSvgBase
            svgWidth={svgWidth}
            svgHeight={svgHeight}
            margin={margin}
            innerWidth={innerWidth}
            innerHeight={innerHeight}
            minX={minX}
            maxX={maxX}
            minY={minY}
            maxY={maxY}
            xTicks={xTicks}
            yTicks={yTicks}
            activeRegressionId={activeRegression.id}
            activeRegressionColor={activeRegression.color}
            confidenceBandPath={confidenceBandPath}
            regressionPath={regressionPath}
            xDimColor={xDim.color}
            scope={scope}
            renderedDots={renderedDots}
            onDotMouseEnter={handleDotMouseEnter}
            onDotMouseLeave={handleDotMouseLeave}
            onDotClick={handleDotClick}
          />

          {/* Single Active Hover Dot Highlight (re-renders only 1 dot on hover!) */}
          {hoveredPoint && (
            <g className="pointer-events-none">
              {hoveredPoint.dot.isFrontier && (
                <circle
                  cx={hoveredPoint.dot.cx}
                  cy={hoveredPoint.dot.cy}
                  r={13}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={2.4}
                  strokeDasharray={scope === 'frontier' ? undefined : '2,2'}
                />
              )}
              <circle
                cx={hoveredPoint.dot.cx}
                cy={hoveredPoint.dot.cy}
                r={16}
                fill="none"
                stroke="#f43f5e"
                strokeWidth="2.8"
                className="animate-pulse"
              />
              <circle
                cx={hoveredPoint.dot.cx}
                cy={hoveredPoint.dot.cy}
                r={9}
                fill="#f43f5e"
                stroke="#ffffff"
                strokeWidth={2.4}
              />
            </g>
          )}
            </svg>
          </div>
        </div>

        {/* CLICKABLE X-AXIS TITLE BUTTON (Directly at the Bottom Center of the X-Axis) */}
        <div className="absolute bottom-1 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setOpenAxisMenu(openAxisMenu === 'x' ? null : 'x');
              setHoveredPoint(null);
            }}
            className="flex items-center gap-1.5 px-2.5 py-0.5 sm:px-3 sm:py-1 rounded-md text-white shadow-xs hover:ring-2 hover:ring-blue-400/50 transition-all cursor-pointer font-sans font-bold text-xs sm:text-sm xl:text-[15px]"
            style={{ backgroundColor: xDim.color }}
            title={
              lang === 'de'
                ? `X-Achse: ${xDimLabel} (Klicken zum Auswählen der Kategorie)`
                : `X-Axis: ${xDimLabel} (Click to choose category)`
            }
          >
            <span className="text-xs font-mono uppercase tracking-wide opacity-80">X:</span>
            <span className="truncate max-w-[150px] sm:max-w-[220px]">
              {xDimLabel}
            </span>
            <ChevronDown className="w-3.5 h-3.5 shrink-0 opacity-80" />
          </button>

          {onScrollToParagraph && xDim.targetId && (
            <button
              type="button"
              onClick={() => onScrollToParagraph(xDim.targetId)}
              className="p-1.5 rounded-md bg-white/95 dark:bg-slate-800/95 hover:bg-slate-100 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors shadow-2xs border border-slate-200/80 dark:border-slate-700 cursor-pointer"
              title={
                lang === 'de'
                  ? `${xDimLabel}: Zur Erläuterung in „Anleitung & Methodik“ springen`
                  : `${xDimLabel}: Jump to explanation in "How to read this"`
              }
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}

          {/* X-Axis Dropdown Popover */}
          {openAxisMenu === 'x' && (
            <AxisDimensionDropdown
              currentDimIndex={xAxisDimIndex}
              onSelect={(idx) => {
                onXAxisDimChange(idx);
                setOpenAxisMenu(null);
              }}
              onClose={() => setOpenAxisMenu(null)}
              lang={lang}
              row2Labels={row2Labels}
              align="center"
              direction="up"
              onScrollToParagraph={onScrollToParagraph}
            />
          )}
        </div>

        {/* Compact, Collision-Aware Dot Hover Tooltip (no backdrop-blur, no layout transition-all) */}
        {hoveredPoint && (
          <div
            style={{
              left: `${hoveredPoint.pos.left}px`,
              top: `${hoveredPoint.pos.top}px`,
            }}
            className="absolute z-40 bg-slate-900/[0.97] dark:bg-slate-950/[0.97] text-white px-2.5 py-2 rounded-lg shadow-xl border border-slate-700/80 pointer-events-auto w-[240px] max-w-[calc(100%-16px)] select-text"
            onClick={(e) => e.stopPropagation()}
            onMouseEnter={handleTooltipMouseEnter}
            onMouseLeave={handleTooltipMouseLeave}
          >
            {/* Header: Model Name + Flag + SOTA Tag + Chat Link */}
            <div className="flex items-center justify-between gap-1.5 leading-tight">
              <div className="flex items-center gap-1 min-w-0">
                <span
                  className="font-bold text-xs text-white truncate max-w-[130px]"
                  title={hoveredPoint.dot.point.displayName}
                >
                  {hoveredPoint.dot.point.displayName}
                </span>
                {hoveredPoint.dot.point.flag && (
                  <span className="text-xs shrink-0">{hoveredPoint.dot.point.flag}</span>
                )}
                {hoveredPoint.dot.point.isBlind && (
                  <span
                    className="inline-flex items-center px-1 py-0.5 bg-slate-800 text-slate-300 border border-slate-600/80 rounded shrink-0"
                    title={
                      lang === 'de'
                        ? 'Keine Bildeingabe (MMMU-Pro = 0)'
                        : 'No image input (MMMU-Pro = 0)'
                    }
                  >
                    <EyeOff className="w-2.5 h-2.5" />
                  </span>
                )}
                {hoveredPoint.dot.point.isFuture && (
                  <span className="text-xs font-mono px-1 py-0.2 bg-violet-500/25 text-violet-200 border border-violet-400/50 rounded flex items-center gap-0.5 shrink-0">
                    <span>🔮</span>
                    <span>{lang === 'de' ? 'Prognose' : 'Forecast'}</span>
                  </span>
                )}
                {hoveredPoint.dot.isFrontier && !hoveredPoint.dot.point.isFuture && (
                  <span className="text-xs font-mono px-1 py-0.2 bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded flex items-center gap-0.5 shrink-0">
                    <Sparkles className="w-2.5 h-2.5 text-amber-300" />
                    <span>{lang === 'de' ? 'Pionier' : 'Pioneer'}</span>
                  </span>
                )}
              </div>

              {hoveredPoint.dot.point.chatUrl && (
                <a
                  href={hoveredPoint.dot.point.chatUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-1.5 py-0.5 bg-blue-600 hover:bg-blue-500 text-white rounded text-xs font-semibold flex items-center gap-0.5 shrink-0 transition-colors"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span>
                    {hoveredPoint.dot.point.isFuture
                      ? lang === 'de'
                        ? 'Quelle'
                        : 'Source'
                      : 'Chat'}
                  </span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              )}
            </div>

            {/* Metadata Subline: Company · Date · Free/Paid */}
            <div className="flex items-center justify-between text-xs text-slate-400 mt-0.5 truncate">
              <span className="truncate max-w-[125px]" title={hoveredPoint.dot.point.company}>
                {hoveredPoint.dot.point.company}
              </span>
              <span className="shrink-0 text-slate-400 font-mono">
                {hoveredPoint.dot.point.isFuture
                  ? hoveredPoint.dot.point.expectedRelease
                    ? `~${hoveredPoint.dot.point.expectedRelease}`
                    : hoveredPoint.dot.point.releaseDate
                      ? `~${hoveredPoint.dot.point.releaseDate.slice(0, 7)}`
                      : ''
                  : hoveredPoint.dot.point.releaseDate
                    ? hoveredPoint.dot.point.releaseDate.slice(0, 7)
                    : ''}
                {hoveredPoint.dot.point.isPaid ? (lang === 'de' ? ' · Bezahlt' : ' · Paid') : ''}
              </span>
            </div>

            {/* Compact Bivariate Scores with Measured / Imputed status */}
            <div className="grid grid-cols-2 gap-1.5 mt-1.5 pt-1.5 border-t border-slate-800/80">
              <div className="bg-slate-800/80 px-1.5 py-1 rounded flex flex-col gap-0.5 min-w-0">
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="text-xs text-slate-400 font-mono truncate"
                    title={xDimLabel}
                  >
                    X: {xDimShort}
                  </span>
                  <span
                    className="font-mono text-xs font-extrabold shrink-0"
                    style={{ color: hoveredPoint.dot.point.isFuture ? '#c4b5fd' : xDim.color }}
                  >
                    {hoveredPoint.dot.point.isFuture ? '~' : ''}
                    {lang === 'de'
                      ? hoveredPoint.dot.point.x.toFixed(1).replace('.', ',')
                      : hoveredPoint.dot.point.x.toFixed(1)}
                  </span>
                </div>
                {hoveredPoint.dot.point.isFuture ? (
                  <span className="self-start inline-flex items-center px-1 py-0.5 rounded border font-mono text-[10px] font-semibold leading-none bg-violet-500/15 text-violet-200 border-violet-400/40 whitespace-nowrap">
                    {lang === 'de' ? '~ Schätzung' : '~ Estimate'}
                  </span>
                ) : hoveredPoint.dot.point.xIsImputed !== undefined ? (
                  <span
                    className={`self-start inline-flex items-center px-1 py-0.5 rounded border font-mono text-[10px] font-semibold leading-none whitespace-nowrap ${
                      hoveredPoint.dot.point.xIsImputed
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    }`}
                  >
                    {xDim.index === 0 && typeof hoveredPoint.dot.point.measuredCount === 'number'
                      ? hoveredPoint.dot.point.xIsImputed
                        ? lang === 'de'
                          ? `~ imp. (${hoveredPoint.dot.point.measuredCount}/9)`
                          : `~ imp. (${hoveredPoint.dot.point.measuredCount}/9)`
                        : lang === 'de'
                          ? '✓ gem. (9/9)'
                          : '✓ meas. (9/9)'
                      : hoveredPoint.dot.point.xIsImputed
                        ? lang === 'de'
                          ? '~ imputiert'
                          : '~ imputed'
                        : lang === 'de'
                          ? '✓ gemessen'
                          : '✓ measured'}
                  </span>
                ) : null}
              </div>
              <div className="bg-slate-800/80 px-1.5 py-1 rounded flex flex-col gap-0.5 min-w-0">
                <div className="flex items-center justify-between gap-1">
                  <span
                    className="text-xs text-slate-400 font-mono truncate"
                    title={yDimLabel}
                  >
                    Y: {yDimShort}
                  </span>
                  <span
                    className="font-mono text-xs font-extrabold shrink-0"
                    style={{ color: hoveredPoint.dot.point.isFuture ? '#c4b5fd' : yDim.color }}
                  >
                    {hoveredPoint.dot.point.isFuture ? '~' : ''}
                    {lang === 'de'
                      ? hoveredPoint.dot.point.y.toFixed(1).replace('.', ',')
                      : hoveredPoint.dot.point.y.toFixed(1)}
                  </span>
                </div>
                {hoveredPoint.dot.point.isFuture ? (
                  <span className="self-start inline-flex items-center px-1 py-0.5 rounded border font-mono text-[10px] font-semibold leading-none bg-violet-500/15 text-violet-200 border-violet-400/40 whitespace-nowrap">
                    {lang === 'de' ? '~ Schätzung' : '~ Estimate'}
                  </span>
                ) : hoveredPoint.dot.point.yIsImputed !== undefined ? (
                  <span
                    className={`self-start inline-flex items-center px-1 py-0.5 rounded border font-mono text-[10px] font-semibold leading-none whitespace-nowrap ${
                      hoveredPoint.dot.point.yIsImputed
                        ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                    }`}
                  >
                    {yDim.index === 0 && typeof hoveredPoint.dot.point.measuredCount === 'number'
                      ? hoveredPoint.dot.point.yIsImputed
                        ? lang === 'de'
                          ? `~ imp. (${hoveredPoint.dot.point.measuredCount}/9)`
                          : `~ imp. (${hoveredPoint.dot.point.measuredCount}/9)`
                        : lang === 'de'
                          ? '✓ gem. (9/9)'
                          : '✓ meas. (9/9)'
                      : hoveredPoint.dot.point.yIsImputed
                        ? lang === 'de'
                          ? '~ imputiert'
                          : '~ imputed'
                        : lang === 'de'
                          ? '✓ gemessen'
                          : '✓ measured'}
                  </span>
                ) : null}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
});
