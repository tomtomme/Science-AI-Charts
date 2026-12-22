import React, { useMemo, useState, useRef, useEffect, useCallback, useDeferredValue, memo } from 'react';
import { ExternalLink, TrendingUp, Calendar, Building2, Plus, Minus, Sparkles, Layers, EyeOff, ArrowLeftRight, Pin, X } from 'lucide-react';
import { ModelEra, ModelRecord, ModelScope, ReasoningFilter, RegressionType, ScoreMode, TimelineDataPoint, Row33Metadata, WeightsFilter } from '../types';
import { BENCHMARK_COMPONENTS, FINAL_SCORE_TOOLTIP_DESCRIPTION, RETIRED_TIMELINE_BENCHMARKS, formatSourceLinkHost, getBenchmarkCategoryLabel, getCompositeScoreLabel, resolveBenchmarkSourceMeta } from '../data/benchmarks';
import { calculateMultiLevelRegression, calculateRegression, extractFrontierPoints, isMultiLevelSupported } from '../utils/mathRegression';
import { DEFAULT_TIMELINE_LAB_LEVELS, TIMELINE_MAIN_LAB_LEVELS, TimelineLabLevel } from '../data/labLevels';
import { type CorrelationDataSource, calculatePearson, calculateSpearman, formatCorrelationDecimal, countActiveRawSubBenchmarks, computePartialRawComposite } from '../utils/correlationUtils';
import { parseIsoDateToUtcMs, getPreferredScrollBehavior } from '../utils/dateUtils';
import { toSafeHttpUrl } from '../utils/urlSafety';
import { Tooltip } from './Tooltip';
import { RegressionModelControls } from './RegressionModelControls';
import { ModelAttributeFilterControls } from './ModelAttributeFilterControls';
import { ModelEraFilterControls } from './ModelEraFilterControls';
import { SampleSizeDeltaBadge, UnifiedImputationSlider } from './UnifiedImputationSlider';
import { ChartExportMenu } from './ChartExportMenu';
import { TRANSLATIONS } from '../utils/i18n';
import {
  TIMELINE_REGRESSION_OPTIONS,
  DEFAULT_TIMELINE_REGRESSION_INDEX,
  type RegressionOption,
} from '../data/regressionOptions';
import {
  CONTROL_SHELL_CLASS,
  PLOT_ACTION_BTN_BASE,
  PLOT_ACTION_BTN_IDLE,
  SEGMENT_BTN_BASE,
  STANDALONE_BTN_BASE,
  STANDALONE_BTN_IDLE,
  STEPPER_BTN_CLASS,
  STEPPER_ICON_CLASS,
  STEPPER_VALUE_CLASS,
} from './controlBarStyles';

export { TIMELINE_REGRESSION_OPTIONS, DEFAULT_TIMELINE_REGRESSION_INDEX };
export type { RegressionOption };

interface TimelineScatterplotProps {
  models: ModelRecord[];
  allModels: ModelRecord[];
  scoreMode: ScoreMode;
  onScoreModeChange: (mode: ScoreMode) => void;
  selectedCategoryIndex: number; // 0 = All (Final Score), 1..8 = active, 9..12 = retired
  onCategoryIndexChange: (index: number) => void;
  categoryNames?: string[];
  isPreTranslatedCategoryNames?: boolean;
  retiredCategoryNames?: string[];
  isPreTranslatedRetiredCategoryNames?: boolean;
  compositeScoreNames?: string[];
  isPreTranslatedCompositeScoreNames?: boolean;
  onScrollToParagraph?: (targetId: string) => void;
  onScrollToFinalScores?: () => void;
  lang: 'de' | 'en';
  // Controlled props when header controls are elevated
  timelineScope?: 'all' | 'frontier';
  onTimelineScopeChange?: (scope: 'all' | 'frontier') => void;
  regressionIndex?: number;
  onRegressionIndexChange?: (idx: number | ((prev: number) => number)) => void;
  polyDegree?: number;
  onPolyDegreeChange?: (deg: number) => void;
  loessSpan?: number;
  onLoessSpanChange?: (span: number) => void;
  multiLevelEnabled?: boolean;
  onMultiLevelEnabledChange?: (val: boolean | ((prev: boolean) => boolean)) => void;
  selectedLabLevels?: string[];
  onSelectedLabLevelsChange?: (labs: string[] | ((prev: string[]) => string[])) => void;
  dataSource?: CorrelationDataSource;
  onDataSourceChange?: (source: CorrelationDataSource) => void;
  imputationStep?: number;
  onImputationStepChange?: (step: number) => void;
  onOpenImputationMethodology?: () => void;
  hideHeaderControls?: boolean;
  showAdvanced?: boolean;
  row33Meta?: Row33Metadata;
  isAllWeightsZero?: boolean;
  modelScope?: ModelScope;
  onToggleModelEra?: (era: ModelEra) => void;
  eraCounts?: { past: number; present: number; future: number };
  isScopeCustomized?: boolean;
  onResetScope?: () => void;
  reasoningFilter?: ReasoningFilter;
  onReasoningFilterChange?: (next: ReasoningFilter) => void;
  weightsFilter?: WeightsFilter;
  onWeightsFilterChange?: (next: WeightsFilter) => void;
  onNavigateToGlossaryTerm?: (termId?: string) => void;
}

const REGRESSION_OPTIONS = TIMELINE_REGRESSION_OPTIONS;

interface RenderedTimelineDot {
  point: TimelineDataPoint;
  cx: number;
  cy: number;
  isFrontier: boolean;
  isDimmed: boolean;
  dotColor: string;
}

interface TimelineSvgBaseProps {
  svgWidth: number;
  svgHeight: number;
  margin: { top: number; right: number; bottom: number; left: number };
  innerWidth: number;
  innerHeight: number;
  minTime: number;
  maxTime: number;
  minScore: number;
  maxScore: number;
  yTicks: number[];
  xTicks: Array<{ time: number; label: string }>;
  lang: 'de' | 'en';
  yAxisLabel: string;
  activeRegressionId: RegressionType;
  activeRegressionColor: string;
  isMultiLevelActive: boolean;
  hoveredLabId: string | null;
  onHoverLabId: (id: string | null) => void;
  multiLevelSvgCurves: Array<{
    levelId: string;
    color: string;
    path: string;
    bandPath: string;
  }>;
  confidenceBandPath: string;
  regressionPath: string;
  timelineScope: 'all' | 'frontier';
  renderedDots: RenderedTimelineDot[];
  onDotMouseEnter: (e: React.MouseEvent, dot: RenderedTimelineDot) => void;
  onDotMouseLeave: () => void;
  onDotPointerDown: (e: React.PointerEvent) => void;
  onDotClick: (e: React.MouseEvent, dot: RenderedTimelineDot) => void;
}

const TimelineSvgBase = memo<TimelineSvgBaseProps>(function TimelineSvgBase({
  svgWidth,
  svgHeight,
  margin,
  innerWidth,
  innerHeight,
  minTime,
  maxTime,
  minScore,
  maxScore,
  yTicks,
  xTicks,
  lang,
  yAxisLabel,
  activeRegressionId,
  activeRegressionColor,
  isMultiLevelActive,
  hoveredLabId,
  onHoverLabId,
  multiLevelSvgCurves,
  confidenceBandPath,
  regressionPath,
  timelineScope,
  renderedDots,
  onDotMouseEnter,
  onDotMouseLeave,
  onDotPointerDown,
  onDotClick,
}) {
  const scaleX = (t: number) =>
    margin.left + ((t - minTime) / (maxTime - minTime || 1)) * innerWidth;
  const scaleY = (s: number) =>
    margin.top + innerHeight - ((s - minScore) / (maxScore - minScore || 1)) * innerHeight;

  return (
    <>
      <defs>
        <linearGradient id="regressionGlow" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={activeRegressionColor} stopOpacity="0.85" />
          <stop offset="100%" stopColor="#f43f5e" stopOpacity="1" />
        </linearGradient>
        <linearGradient id="confidenceBandGrad" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stopColor={activeRegressionColor} stopOpacity="0.18" />
          <stop offset="100%" stopColor="#f43f5e" stopOpacity="0.22" />
        </linearGradient>
        <linearGradient id="futureSilverDotGrad" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stopColor="#F8FAFC" />
          <stop offset="50%" stopColor="#E2E8F0" />
          <stop offset="100%" stopColor="#C4B5FD" />
        </linearGradient>
      </defs>

      {/* Background Grid Lines (Horizontal / Scores) */}
      {yTicks.map((tick) => {
        const y = scaleY(tick);
        return (
          <g key={`y-${tick}`}>
            <line
              x1={margin.left}
              y1={y}
              x2={svgWidth - margin.right}
              y2={y}
              stroke="currentColor"
              className="text-slate-300/80 dark:text-slate-800/80"
              strokeWidth="1"
              strokeDasharray="4 4"
            />
            <text
              x={margin.left - 12}
              y={y + 5}
              textAnchor="end"
              fontSize="15"
              fontFamily="var(--font-mono)"
              className="font-mono font-semibold fill-slate-700 dark:fill-slate-300"
            >
              {tick}
            </text>
          </g>
        );
      })}

      {/* Background Grid Lines (Vertical / Dates) */}
      {xTicks.map((tick) => {
        const x = scaleX(tick.time);
        return (
          <g key={`x-${tick.time}`}>
            <line
              x1={x}
              y1={margin.top}
              x2={x}
              y2={svgHeight - margin.bottom}
              stroke="currentColor"
              className="text-slate-300/80 dark:text-slate-800/80"
              strokeWidth="1"
              strokeDasharray="4 4"
            />
            <text
              x={x}
              y={svgHeight - margin.bottom + 26}
              textAnchor="middle"
              fontSize="15"
              fontFamily="var(--font-mono)"
              className="font-mono font-semibold fill-slate-700 dark:fill-slate-300"
            >
              {tick.label}
            </text>
          </g>
        );
      })}

      {/* Axes Lines */}
      <line
        x1={margin.left}
        y1={svgHeight - margin.bottom}
        x2={svgWidth - margin.right}
        y2={svgHeight - margin.bottom}
        stroke="currentColor"
        className="text-slate-500 dark:text-slate-600"
        strokeWidth="2"
      />
      <line
        x1={margin.left}
        y1={margin.top}
        x2={margin.left}
        y2={svgHeight - margin.bottom}
        stroke="currentColor"
        className="text-slate-500 dark:text-slate-600"
        strokeWidth="2"
      />

      {/* Axis Labels */}
      <text
        x={margin.left + innerWidth / 2}
        y={svgHeight - 16}
        textAnchor="middle"
        fontSize="15"
        fontFamily="var(--font-sans)"
        className="font-sans font-bold fill-black dark:fill-white uppercase tracking-wider"
      >
        {lang === 'de' ? 'Veröffentlichungsdatum' : 'Release Date'}
      </text>
      <text
        transform={`rotate(-90 ${margin.left - 56} ${margin.top + innerHeight / 2})`}
        x={margin.left - 56}
        y={margin.top + innerHeight / 2}
        textAnchor="middle"
        fontSize="15"
        fontFamily="var(--font-sans)"
        className="font-sans font-bold fill-black dark:fill-white tracking-wider"
      >
        {yAxisLabel}
      </text>

      {/* 95% Confidence Band(s) & Fitted Regression Curve(s) */}
      {isMultiLevelActive ? (
        <>
          {multiLevelSvgCurves.map((curve) => {
            const isDimmedCurve = hoveredLabId !== null && hoveredLabId !== curve.levelId;
            const isHighlightedCurve = hoveredLabId === curve.levelId;
            return (
              <g
                key={`ml-curve-${curve.levelId}`}
                style={{ opacity: isDimmedCurve ? 0.2 : 1, transition: 'opacity 0.15s' }}
              >
                {curve.bandPath && activeRegressionId !== 'frontier' && (
                  <path
                    d={curve.bandPath}
                    fill={curve.color}
                    fillOpacity={isHighlightedCurve ? 0.2 : 0.1}
                    stroke={curve.color}
                    strokeWidth="0.7"
                    strokeDasharray="3 3"
                    strokeOpacity={isHighlightedCurve ? 0.55 : 0.28}
                    className="pointer-events-none"
                  />
                )}
                {curve.path && (
                  <path
                    d={curve.path}
                    fill="none"
                    stroke={curve.color}
                    strokeWidth={isHighlightedCurve ? '4.2' : '3'}
                    strokeLinecap="round"
                    className="cursor-pointer"
                    onMouseEnter={() => onHoverLabId(curve.levelId)}
                    onMouseLeave={() => onHoverLabId(null)}
                  />
                )}
              </g>
            );
          })}
        </>
      ) : (
        <>
          {confidenceBandPath && activeRegressionId !== 'frontier' && (
            <path
              d={confidenceBandPath}
              fill="url(#confidenceBandGrad)"
              stroke={activeRegressionColor}
              strokeWidth="0.8"
              strokeDasharray="3 3"
              strokeOpacity="0.4"
              className="pointer-events-none"
            />
          )}

          {regressionPath && (
            <path
              d={regressionPath}
              fill="none"
              stroke="url(#regressionGlow)"
              strokeWidth="3.5"
              strokeLinecap="round"
            />
          )}
        </>
      )}

      {/* Static Scatter Data Points (no per-dot feDropShadow filter, no hoveredPoint dependency) */}
      {renderedDots.map((dot) => (
        <g
          key={dot.point.id}
          className="cursor-pointer"
          style={dot.isDimmed ? { opacity: 0.22 } : undefined}
          onMouseEnter={(e) => onDotMouseEnter(e, dot)}
          onMouseLeave={onDotMouseLeave}
          onPointerDown={onDotPointerDown}
          onClick={(e) => onDotClick(e, dot)}
        >
          {/* Invisible larger hit target for smooth and forgiving hover */}
          <circle cx={dot.cx} cy={dot.cy} r={15} fill="transparent" />

          {dot.point.isFuture ? (
            <g className="animate-future-silver-glow" pointerEvents="none">
              <circle
                cx={dot.cx}
                cy={dot.cy}
                r={9}
                fill="none"
                stroke="url(#futureSilverDotGrad)"
                strokeWidth={1.6}
                strokeDasharray="3,2"
              />
              <polygon
                points={`${dot.cx},${dot.cy - 6.5} ${dot.cx + 6.5},${dot.cy} ${dot.cx},${dot.cy + 6.5} ${dot.cx - 6.5},${dot.cy}`}
                fill={dot.dotColor}
                fillOpacity={0.85}
                stroke="url(#futureSilverDotGrad)"
                strokeWidth={1.8}
              />
              <circle cx={dot.cx} cy={dot.cy} r={1.6} fill="#FFFFFF" />
            </g>
          ) : (
            <>
              {/* Outer Golden Accent Ring for SOTA Frontier Breakthrough Models */}
              {dot.isFrontier && (
                <circle
                  cx={dot.cx}
                  cy={dot.cy}
                  r={7.5}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={1.5}
                  strokeDasharray={timelineScope === 'frontier' ? undefined : '2,2'}
                  pointerEvents="none"
                />
              )}

              {/* Main Scatter Dot */}
              <circle
                cx={dot.cx}
                cy={dot.cy}
                r={dot.isFrontier ? 5 : 4.5}
                fill={dot.dotColor}
                stroke="#ffffff"
                strokeWidth={1.2}
                pointerEvents="none"
              />
            </>
          )}
        </g>
      ))}
    </>
  );
});

interface TimelineChartCanvasProps extends Omit<TimelineSvgBaseProps, 'onDotMouseEnter' | 'onDotMouseLeave' | 'onDotPointerDown' | 'onDotClick'> {
  selectedCategoryIndex: number;
  emptyNotice?: string | null;
}

const TimelineChartCanvas = memo<TimelineChartCanvasProps>(function TimelineChartCanvas({
  selectedCategoryIndex,
  emptyNotice,
  ...svgProps
}) {
  const [hoveredDot, setHoveredDot] = useState<RenderedTimelineDot | null>(null);
  const [pinnedDot, setPinnedDot] = useState<RenderedTimelineDot | null>(null);

  const plotBoxRef = useRef<HTMLDivElement>(null);
  const closeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPointerTypeRef = useRef<string>('mouse');

  const clearCloseTimeout = useCallback(() => {
    if (closeTimeoutRef.current) {
      clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
  }, []);

  const handleDotMouseEnter = useCallback(
    (_e: React.MouseEvent, dot: RenderedTimelineDot) => {
      if (lastPointerTypeRef.current === 'touch') return;
      clearCloseTimeout();
      setHoveredDot(dot);
    },
    [clearCloseTimeout]
  );

  const handleDotMouseLeave = useCallback(() => {
    if (lastPointerTypeRef.current === 'touch') return;
    clearCloseTimeout();
    closeTimeoutRef.current = setTimeout(() => {
      setHoveredDot(null);
    }, 150);
  }, [clearCloseTimeout]);

  const handleDotPointerDown = useCallback((e: React.PointerEvent) => {
    lastPointerTypeRef.current = e.pointerType || 'mouse';
  }, []);

  const handleDotClick = useCallback(
    (e: React.MouseEvent, dot: RenderedTimelineDot) => {
      e.stopPropagation();
      clearCloseTimeout();
      setPinnedDot((prev) => (prev?.point.id === dot.point.id ? null : dot));
      setHoveredDot(null);
    },
    [clearCloseTimeout]
  );

  // Drop pinned/hovered dot if active filters remove it from the chart
  useEffect(() => {
    const ids = new Set(svgProps.renderedDots.map((d) => d.point.id));
    setPinnedDot((prev) => (prev && !ids.has(prev.point.id) ? null : prev));
    setHoveredDot((prev) => (prev && !ids.has(prev.point.id) ? null : prev));
  }, [svgProps.renderedDots]);

  useEffect(() => {
    if (!pinnedDot) return;
    const handleOutsidePointer = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (target && plotBoxRef.current?.contains(target)) return;
      setPinnedDot(null);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setPinnedDot(null);
      }
    };
    document.addEventListener('pointerdown', handleOutsidePointer, true);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointer, true);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [pinnedDot]);

  useEffect(() => {
    return () => {
      clearCloseTimeout();
    };
  }, [clearCloseTimeout]);

  const svgRef = useRef<SVGSVGElement | null>(null);
  const isPinned = Boolean(pinnedDot);
  const activeDot = pinnedDot ?? hoveredDot;

  if (emptyNotice) {
    return (
      <div className="p-8 sm:p-12 text-center text-sm text-slate-600 dark:text-slate-400">
        {emptyNotice}
      </div>
    );
  }

  return (
    <div
      ref={plotBoxRef}
      className="p-2 sm:p-4 overflow-visible relative w-full min-w-0"
      onClick={() => {
        if (pinnedDot || hoveredDot) {
          clearCloseTimeout();
          setPinnedDot(null);
          setHoveredDot(null);
        }
      }}
    >
      <div className="flex items-center justify-between sm:justify-end gap-2 pb-1">
        <span className="sm:hidden text-xs font-mono text-slate-500 dark:text-slate-400">
          {svgProps.lang === 'de' ? '← Diagramm wischen →' : '← Swipe chart →'}
        </span>
        <ChartExportMenu
          svgRef={svgRef}
          filenameBase="science-ai-timeline"
          title={svgProps.lang === 'de' ? 'KI für die Wissenschaft – Zeitreihe' : 'AI For Science – Timeline'}
          lang={svgProps.lang}
          compact
        />
      </div>

      <div className="w-full overflow-x-auto overflow-y-hidden custom-scrollbar pb-1.5 sm:pb-0 overscroll-x-contain">
        <div className="w-[780px] sm:w-full">
          <svg
            ref={svgRef}
            role="img"
            aria-label={
              svgProps.lang === 'de'
                ? `Verlaufsdiagramm der KI-Modell-Leistung über Zeit (${svgProps.renderedDots.length} Modelle)`
                : `AI model performance history timeline chart (${svgProps.renderedDots.length} models)`
            }
            viewBox={`0 0 ${svgProps.svgWidth} ${svgProps.svgHeight}`}
            className="block w-full h-auto sm:max-h-[640px] overflow-visible"
          >
          <TimelineSvgBase
            {...svgProps}
            onDotMouseEnter={handleDotMouseEnter}
            onDotMouseLeave={handleDotMouseLeave}
            onDotPointerDown={handleDotPointerDown}
            onDotClick={handleDotClick}
          />

          {/* Lightweight Hover / Pinned Highlight Overlay (only 1 dot re-renders!) */}
          {activeDot && (
            <g className="pointer-events-none">
              {activeDot.isFrontier && (
                <circle
                  cx={activeDot.cx}
                  cy={activeDot.cy}
                  r={11}
                  fill="none"
                  stroke="#f59e0b"
                  strokeWidth={2}
                  strokeDasharray={svgProps.timelineScope === 'frontier' ? undefined : '2,2'}
                />
              )}
              <circle
                cx={activeDot.cx}
                cy={activeDot.cy}
                r={13}
                fill="none"
                stroke={isPinned ? '#3b82f6' : '#f43f5e'}
                strokeWidth="2.5"
                className={isPinned ? undefined : 'animate-pulse'}
              />
              <circle
                cx={activeDot.cx}
                cy={activeDot.cy}
                r={7}
                fill={isPinned ? '#3b82f6' : '#f43f5e'}
                stroke="#ffffff"
                strokeWidth={2}
              />
            </g>
          )}
          </svg>
        </div>
      </div>

      {/* Fixed Top-Left Hover Preview / Click-to-Pin Info Card */}
      {activeDot && (
        <div
          className={`absolute top-10 left-2 sm:top-3 sm:left-3 z-40 w-max min-w-[220px] max-w-[calc(100%-16px)] sm:max-w-[320px] bg-slate-900/[0.97] text-white p-3 rounded-xl shadow-xl border transition-colors ${
            isPinned
              ? 'pointer-events-auto border-blue-400/80 ring-1 ring-blue-500/35'
              : 'pointer-events-none border-slate-700/80'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-start justify-between gap-2 mb-1.5">
            <div className="min-w-0">
              <h4 className="font-bold text-sm text-white flex items-center gap-1.5 leading-tight flex-wrap">
                <span>{activeDot.point.displayName}</span>
                {activeDot.point.flag && <span>{activeDot.point.flag}</span>}
                {activeDot.point.isBlind && (
                  <span
                    className="inline-flex items-center gap-0.5 text-[11px] font-mono px-1 py-0.2 bg-slate-800 text-slate-300 border border-slate-600/80 rounded shrink-0"
                    title={
                      svgProps.lang === 'de'
                        ? 'Kein Bild-Input (MMMU-Pro = 0)'
                        : 'No image input (MMMU-Pro = 0)'
                    }
                  >
                    <EyeOff className="w-2.5 h-2.5" />
                  </span>
                )}
                {activeDot.point.isFuture && (
                  <span className="text-xs font-mono px-1.5 py-0.2 bg-violet-500/20 text-violet-200 border border-violet-400/50 rounded flex items-center gap-0.5">
                    <span>🔮 {svgProps.lang === 'de' ? 'Prognose' : 'Forecast'}</span>
                  </span>
                )}
                {activeDot.isFrontier && !activeDot.point.isFuture && (
                  <span className="text-xs font-mono px-1.5 py-0.2 bg-amber-500/20 text-amber-300 border border-amber-500/40 rounded flex items-center gap-0.5">
                    <Sparkles className="w-2.5 h-2.5 text-amber-300" />
                    <span>{svgProps.lang === 'de' ? 'Pionier' : 'Pioneer'}</span>
                  </span>
                )}
              </h4>
              <div className="text-xs text-slate-400 flex items-center gap-1 mt-0.5">
                <Building2 className="w-3 h-3 text-slate-400 shrink-0" />
                <span className="truncate">{activeDot.point.company}</span>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {activeDot.point.chatUrl && (
                <a
                  href={activeDot.point.chatUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2 py-1 bg-blue-600 hover:bg-blue-500 text-white rounded text-xs font-semibold flex items-center gap-1 shrink-0 transition-colors"
                  onClick={(e) => e.stopPropagation()}
                >
                  <span>
                    {activeDot.point.isFuture
                      ? svgProps.lang === 'de'
                        ? 'Quelle'
                        : 'Source'
                      : 'Chat'}
                  </span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              {isPinned && (
                <button
                  type="button"
                  onClick={() => setPinnedDot(null)}
                  aria-label={svgProps.lang === 'de' ? 'Fixierung lösen' : 'Unpin tooltip'}
                  title={svgProps.lang === 'de' ? 'Schließen (Esc)' : 'Close (Esc)'}
                  className="p-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs pt-2 border-t border-slate-800">
            <div className="bg-slate-800/80 p-1.5 rounded">
              <span className="text-slate-400 block text-xs uppercase font-bold">
                {activeDot.point.isFuture
                  ? svgProps.lang === 'de'
                    ? 'Prognose'
                    : 'Forecast'
                  : selectedCategoryIndex === 0
                  ? svgProps.lang === 'de'
                    ? 'Punktzahl'
                    : 'Score'
                  : svgProps.lang === 'de'
                  ? 'Wert'
                  : 'Value'}
              </span>
              <span
                className={`font-mono text-base font-extrabold block leading-tight ${
                  activeDot.point.isFuture ? 'text-violet-300' : 'text-emerald-400'
                }`}
              >
                {activeDot.point.isFuture ? '~' : ''}
                {svgProps.lang === 'de'
                  ? activeDot.point.score.toFixed(1).replace('.', ',')
                  : activeDot.point.score.toFixed(1)}
              </span>
              {!activeDot.point.isFuture && activeDot.point.isImputed !== undefined && (
                <span
                  className={`mt-1 inline-flex items-center px-1.5 py-0.5 rounded border font-mono text-[10px] font-semibold leading-none whitespace-nowrap ${
                    activeDot.point.isImputed
                      ? 'bg-amber-500/15 text-amber-300 border-amber-500/40'
                      : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40'
                  }`}
                >
                  {typeof activeDot.point.measuredCount === 'number'
                    ? activeDot.point.isImputed
                      ? svgProps.lang === 'de'
                        ? `~ imputiert (${activeDot.point.measuredCount}/9)`
                        : `~ imputed (${activeDot.point.measuredCount}/9)`
                      : svgProps.lang === 'de'
                        ? '✓ gemessen (9/9)'
                        : '✓ measured (9/9)'
                    : activeDot.point.isImputed
                      ? svgProps.lang === 'de'
                        ? '~ imputiert'
                        : '~ imputed'
                      : svgProps.lang === 'de'
                        ? '✓ gemessen'
                        : '✓ measured'}
                </span>
              )}
              {activeDot.point.isFuture && (
                <span className="mt-1 inline-flex items-center px-1.5 py-0.5 rounded border font-mono text-[10px] font-semibold leading-none whitespace-nowrap bg-violet-500/15 text-violet-200 border-violet-400/40">
                  {svgProps.lang === 'de' ? '~ Schätzung' : '~ Estimate'}
                </span>
              )}
            </div>
            <div className="bg-slate-800/80 p-1.5 rounded">
              <span className="text-slate-400 block text-xs uppercase font-bold flex items-center gap-1">
                <Calendar className="w-3 h-3" />
                <span>
                  {activeDot.point.isFuture
                    ? svgProps.lang === 'de'
                      ? 'Erwartet'
                      : 'Est. Date'
                    : svgProps.lang === 'de'
                    ? 'Datum'
                    : 'Date'}
                </span>
              </span>
              <span className="font-mono text-xs font-medium text-slate-200">
                {activeDot.point.isFuture ? '~' : ''}
                {activeDot.point.releaseDate}
              </span>
            </div>
          </div>

          <div className="mt-1.5 pt-1.5 border-t border-slate-800/80 flex items-center gap-1 text-[11px] font-mono text-slate-400">
            <Pin className={`w-3 h-3 shrink-0 ${isPinned ? 'text-blue-400' : 'text-slate-500'}`} />
            <span>
              {isPinned
                ? svgProps.lang === 'de'
                  ? 'Fixiert · Klick ins Leere oder Esc zum Lösen'
                  : 'Pinned · Click canvas or press Esc to unpin'
                : svgProps.lang === 'de'
                ? 'Klick auf Punkt zum Fixieren'
                : 'Click dot to pin'}
            </span>
          </div>
        </div>
      )}
    </div>
  );
});

export const TimelineScatterplot: React.FC<TimelineScatterplotProps> = memo(({
  allModels,
  scoreMode,
  onScoreModeChange,
  selectedCategoryIndex,
  onCategoryIndexChange,
  categoryNames,
  isPreTranslatedCategoryNames = false,
  retiredCategoryNames,
  isPreTranslatedRetiredCategoryNames = false,
  compositeScoreNames,
  isPreTranslatedCompositeScoreNames = false,
  onScrollToParagraph,
  onScrollToFinalScores,
  lang,
  timelineScope: propTimelineScope,
  onTimelineScopeChange,
  regressionIndex: propRegressionIndex,
  onRegressionIndexChange,
  polyDegree: propPolyDegree,
  onPolyDegreeChange,
  loessSpan: propLoessSpan,
  onLoessSpanChange,
  multiLevelEnabled: propMultiLevelEnabled,
  onMultiLevelEnabledChange,
  selectedLabLevels: propSelectedLabLevels,
  onSelectedLabLevelsChange,
  dataSource: propDataSource,
  onDataSourceChange,
  imputationStep: propImputationStep,
  onImputationStepChange,
  onOpenImputationMethodology,
  hideHeaderControls = false,
  showAdvanced = false,
  row33Meta,
  isAllWeightsZero = false,
  modelScope,
  onToggleModelEra,
  eraCounts,
  isScopeCustomized = false,
  onResetScope,
  reasoningFilter = 'all',
  onReasoningFilterChange,
  weightsFilter = 'all',
  onWeightsFilterChange,
  onNavigateToGlossaryTerm,
}) => {
  // Regression Model state with controlled/internal fallbacks
  const [internalRegressionIndex, setInternalRegressionIndex] = useState<number>(DEFAULT_TIMELINE_REGRESSION_INDEX);
  const [internalPolyDegree, setInternalPolyDegree] = useState<number>(2); // Default: degree 2
  const [internalLoessSpan, setInternalLoessSpan] = useState<number>(50); // Default: 50% smoothing span
  const [internalTimelineScope, setInternalTimelineScope] = useState<'all' | 'frontier'>('all');
  const [internalMultiLevel, setInternalMultiLevel] = useState<boolean>(true);
  const [internalSelectedLabLevels, setInternalSelectedLabLevels] = useState<string[]>(DEFAULT_TIMELINE_LAB_LEVELS);
  const [internalDataSource, setInternalDataSource] = useState<CorrelationDataSource>('imputed');
  const [hoveredLabId, setHoveredLabId] = useState<string | null>(null);

  const regressionIndex = propRegressionIndex !== undefined ? propRegressionIndex : internalRegressionIndex;
  const setRegressionIndex = onRegressionIndexChange || setInternalRegressionIndex;

  const polyDegree = propPolyDegree !== undefined ? propPolyDegree : internalPolyDegree;
  const setPolyDegree = onPolyDegreeChange || setInternalPolyDegree;

  const loessSpan = propLoessSpan !== undefined ? propLoessSpan : internalLoessSpan;
  const setLoessSpan = onLoessSpanChange || setInternalLoessSpan;

  const timelineScope = propTimelineScope !== undefined ? propTimelineScope : internalTimelineScope;
  const setTimelineScope = onTimelineScopeChange || setInternalTimelineScope;

  const multiLevelEnabled = propMultiLevelEnabled !== undefined ? propMultiLevelEnabled : internalMultiLevel;
  const setMultiLevelEnabled = onMultiLevelEnabledChange || setInternalMultiLevel;

  const selectedLabLevels = propSelectedLabLevels !== undefined ? propSelectedLabLevels : internalSelectedLabLevels;
  const setSelectedLabLevels = onSelectedLabLevelsChange || setInternalSelectedLabLevels;

  const dataSource = propDataSource ?? internalDataSource;
  const setDataSource = onDataSourceChange ?? setInternalDataSource;

  // Unified Imputation & Raw Stepper (maxImputed in 0..9):
  // 0    : 0 imputed (strictly raw measured values — 9/9 measured for Final Score, raw measurement for single benchmarks; Future excluded)
  // 1..9 : Up to k of 9 benchmarks imputed (equivalent to >= (9 - k)/9 measured raw; Future included)
  const [internalImputationSliderStep, setInternalImputationSliderStep] = useState<number>(() =>
    dataSource === 'raw' ? 0 : 9
  );
  const imputationSliderStep =
    propImputationStep !== undefined ? propImputationStep : internalImputationSliderStep;

  const handleImputationSliderChange = useCallback(
    (nextStep: number) => {
      const clamped = Math.max(0, Math.min(9, Math.round(nextStep)));
      if (onImputationStepChange) {
        onImputationStepChange(clamped);
      } else {
        setInternalImputationSliderStep(clamped);
        const targetSource: CorrelationDataSource = clamped === 0 ? 'raw' : 'imputed';
        if (targetSource !== dataSource) {
          setDataSource(targetSource);
        }
      }
    },
    [onImputationStepChange, dataSource, setDataSource]
  );

  const activeRegression = REGRESSION_OPTIONS[regressionIndex] || REGRESSION_OPTIONS[0];
  const isMultiLevelFeasible = isMultiLevelSupported(activeRegression.id);
  const isMultiLevelActive = multiLevelEnabled && isMultiLevelFeasible;

  // Defer heavy regression inputs so slider dragging remains 60 FPS on slow CPUs
  const deferredRegressionId = useDeferredValue(activeRegression.id);
  const deferredPolyDegree = useDeferredValue(polyDegree);
  const deferredLoessSpan = useDeferredValue(loessSpan);

  const containerRef = useRef<HTMLDivElement>(null);

  // Active benchmark component if category index is 1..9 (active) or 10 (retired: SimpleBench)
  const activeComponent = useMemo(() => {
    if (selectedCategoryIndex >= 1 && selectedCategoryIndex <= BENCHMARK_COMPONENTS.length) {
      return BENCHMARK_COMPONENTS[selectedCategoryIndex - 1];
    }
    const retiredStart = BENCHMARK_COMPONENTS.length + 1;
    if (
      selectedCategoryIndex >= retiredStart &&
      selectedCategoryIndex < retiredStart + RETIRED_TIMELINE_BENCHMARKS.length
    ) {
      return RETIRED_TIMELINE_BENCHMARKS[selectedCategoryIndex - retiredStart];
    }
    return null;
  }, [selectedCategoryIndex]);

  // Evaluate a model's score for any maxImputed step (0..9)
  const evaluateModelAtStep = useCallback(
    (
      m: ModelRecord,
      maxImputed: number
    ): {
      score: number;
      dateStr: string;
      timestamp: number;
      isImputed?: boolean;
      measuredCount?: number;
    } | null => {
      const dateStr = m.releaseDate || (m.isFuture ? '' : '2024-01-01');
      if (!dateStr) return null;
      const timestamp = parseIsoDateToUtcMs(dateStr);
      if (!Number.isFinite(timestamp)) return null;

      if (activeComponent?.id === 'visionPlotOld' && timestamp < Date.UTC(2022, 10, 30)) {
        return null;
      }

      const k = Math.max(0, Math.min(9, Math.round(maxImputed)));
      const rawMeasuredCount = countActiveRawSubBenchmarks(m);
      const hasRawCoverage = Boolean(m.unimputedScores);
      let score: number | null = null;
      let isImputed: boolean | undefined;
      let measuredCount: number | undefined;

      if (m.isFuture) {
        // Future forecast models are always shown whenever Future era is selected, regardless of imputation step
        if (selectedCategoryIndex === 0) {
          score = m.scoreNew ?? m.scoreNewReported;
          isImputed = true;
        } else if (activeComponent) {
          const impVal = m.rawScores?.[activeComponent.key];
          score = typeof impVal === 'number' && !isNaN(impVal) ? activeComponent.transform(impVal) : null;
          isImputed = true;
        }
      } else if (selectedCategoryIndex === 0) {
        if (k === 0) {
          // Strict 0 imputed = all 9/9 active benchmarks measured raw
          score = computePartialRawComposite(m, 9);
          isImputed = false;
          measuredCount = 9;
        } else {
          // Up to k of 9 benchmarks imputed (equivalent to >= 9 - k measured raw)
          const minMeasuredRequired = 9 - k;
          if (rawMeasuredCount < minMeasuredRequired) return null;
          score = m.scoreNew ?? m.scoreNewReported;
          if (hasRawCoverage) {
            isImputed = rawMeasuredCount < 9;
            measuredCount = rawMeasuredCount;
          }
        }
      } else if (activeComponent) {
        const rawSubVal = m.unimputedScores?.[activeComponent.key];
        const hasRawSubVal = typeof rawSubVal === 'number' && !isNaN(rawSubVal);

        if (hasRawSubVal) {
          // Directly measured raw value is always included at every step 0..9
          score = activeComponent.transform(rawSubVal!);
          isImputed = false;
        } else if (k > 0) {
          // Imputed sub-benchmark value allowed if at least (9 - k) active benchmarks measured raw
          const minMeasuredRequired = 9 - k;
          if (rawMeasuredCount < minMeasuredRequired) return null;
          const impVal = m.rawScores?.[activeComponent.key];
          score = typeof impVal === 'number' && !isNaN(impVal) ? activeComponent.transform(impVal) : null;
          if (hasRawCoverage) {
            isImputed = true;
          }
        }
      }

      if (score === null || isNaN(score) || (selectedCategoryIndex === 0 ? score <= 0 : score < 0)) {
        return null;
      }

      return { score, dateStr, timestamp, isImputed, measuredCount };
    },
    [selectedCategoryIndex, activeComponent]
  );

  // Precompute sample size n for every maxImputed step (0..9) for exact step & cumulative deltas
  const countsByStep = useMemo(() => {
    const map: Record<number, number> = {};
    for (let k = 0; k <= 9; k++) {
      let c = 0;
      for (const m of allModels) {
        if (evaluateModelAtStep(m, k) !== null) {
          c++;
        }
      }
      map[k] = c;
    }
    return map;
  }, [allModels, evaluateModelAtStep]);

  // Prepare scatter data points from all models in the database at the active imputationSliderStep
  const scatterPoints: TimelineDataPoint[] = useMemo(() => {
    const list: TimelineDataPoint[] = [];
    for (const m of allModels) {
      const evaluated = evaluateModelAtStep(m, imputationSliderStep);
      if (!evaluated) continue;

      list.push({
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        company: m.creatorClean || m.companyName || 'LLM Lab',
        companyName: m.companyName,
        releaseDate: evaluated.dateStr,
        timestamp: evaluated.timestamp,
        score: evaluated.score,
        chatUrl: m.chatLink || m.modelUrl,
        isPaid: m.isPaid,
        isBlind: Boolean(m.isBlind || m.rawScores?.visionPlotOld === 0),
        flag: m.flag,
        isFuture: Boolean(m.isFuture),
        expectedRelease: m.expectedRelease,
        isImputed: evaluated.isImputed,
        measuredCount: evaluated.measuredCount,
      });
    }
    return list.sort((a, b) => a.timestamp - b.timestamp);
  }, [allModels, evaluateModelAtStep, imputationSliderStep]);

  // Keep historical regression curves & Pareto frontier strictly grounded in released empirical models
  // (fall back to all scatterPoints only if the user exclusively selected Future models).
  const empiricalScatterPoints = useMemo(() => {
    const released = scatterPoints.filter((p) => !p.isFuture);
    return released.length > 0 ? released : scatterPoints;
  }, [scatterPoints]);

  // Identify Pareto frontier models (breakthrough models that set a new benchmark high score at release date)
  const frontierPoints = useMemo(() => {
    return extractFrontierPoints(empiricalScatterPoints);
  }, [empiricalScatterPoints]);

  const frontierPointIds = useMemo(() => {
    return new Set(frontierPoints.map((p) => p.id));
  }, [frontierPoints]);

  // Data points passed into regression fitting based on timelineScope toggle
  const regressionDataPoints = useMemo(() => {
    if (timelineScope === 'frontier') {
      return frontierPoints;
    }
    return empiricalScatterPoints;
  }, [empiricalScatterPoints, frontierPoints, timelineScope]);

  // SVG dimensions & scales (1200x624 matches ~1.0x CSS rendering on desktop for 15px axis parity)
  const svgWidth = 1200;
  const svgHeight = 624;
  const margin = { top: 44, right: 44, bottom: 82, left: 84 };
  const innerWidth = svgWidth - margin.left - margin.right;
  const innerHeight = svgHeight - margin.top - margin.bottom;

  const { minTime, maxTime, minScore, maxScore } = useMemo(() => {
    if (scatterPoints.length === 0) {
      const now = Date.now();
      return { minTime: now - 365 * 86400000, maxTime: now, minScore: 0, maxScore: 100 };
    }
    const times = scatterPoints.map((p) => p.timestamp);
    const scores = scatterPoints.map((p) => p.score);

    // Add padding to time bounds
    const minT = Math.min(...times);
    const maxT = Math.max(...times);
    const padT = (maxT - minT) * 0.05 || 86400000 * 30;

    // Add padding to score bounds
    const maxS = Math.max(...scores);
    const minS = Math.min(...scores);
    const topS = Math.min(100, Math.ceil((maxS + 5) / 10) * 10);
    const botS = Math.max(0, Math.floor((minS - 5) / 10) * 10);

    return {
      minTime: minT - padT,
      maxTime: maxT + padT,
      minScore: botS,
      maxScore: Math.max(topS, 60),
    };
  }, [scatterPoints]);

  const scaleX = (t: number) => {
    return margin.left + ((t - minTime) / (maxTime - minTime || 1)) * innerWidth;
  };

  const scaleY = (s: number) => {
    return margin.top + innerHeight - ((s - minScore) / (maxScore - minScore || 1)) * innerHeight;
  };

  // Compute regression curve & R² (deferred for smooth slider interaction)
  const regressionParam =
    deferredRegressionId === 'polynomial'
      ? deferredPolyDegree
      : deferredRegressionId === 'loess'
      ? deferredLoessSpan
      : undefined;

  const regression = useMemo(() => {
    return calculateRegression(regressionDataPoints, deferredRegressionId, 120, regressionParam, lang);
  }, [regressionDataPoints, deferredRegressionId, regressionParam, lang]);

  // Map each point in scatterPoints to its matched main lab level (if any)
  const pointLabMap = useMemo(() => {
    const map = new Map<string, TimelineLabLevel>();
    for (const pt of scatterPoints) {
      const matched = TIMELINE_MAIN_LAB_LEVELS.find((lab) => lab.match(pt));
      if (matched) {
        map.set(pt.id, matched);
      }
    }
    return map;
  }, [scatterPoints]);

  // Point counts per lab in the active regressionDataPoints scope
  const labPointCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const lab of TIMELINE_MAIN_LAB_LEVELS) {
      counts[lab.id] = 0;
    }
    for (const pt of regressionDataPoints) {
      const matched = pointLabMap.get(pt.id);
      if (matched) {
        counts[matched.id] = (counts[matched.id] || 0) + 1;
      }
    }
    return counts;
  }, [regressionDataPoints, pointLabMap]);

  // Multi-level regression calculation across selected LLM lab levels
  const multiLevelResult = useMemo(() => {
    if (!isMultiLevelActive) {
      return { curves: [], overallR2: 0 };
    }
    const groups = TIMELINE_MAIN_LAB_LEVELS.filter((lab) => selectedLabLevels.includes(lab.id)).map((lab) => ({
      id: lab.id,
      label: lab.label,
      color: lab.color,
      data: regressionDataPoints.filter((pt) => pointLabMap.get(pt.id)?.id === lab.id),
    }));
    return calculateMultiLevelRegression(
      regressionDataPoints,
      groups,
      deferredRegressionId,
      90,
      regressionParam ?? (deferredRegressionId === 'loess' ? deferredLoessSpan : 2),
      lang
    );
  }, [isMultiLevelActive, selectedLabLevels, regressionDataPoints, pointLabMap, deferredRegressionId, regressionParam, deferredLoessSpan, lang]);

  // Precompute SVG paths & confidence bands for each multi-level lab curve
  const multiLevelSvgCurves = useMemo(() => {
    return multiLevelResult.curves.map((curve) => {
      const pts = curve.regression.points;
      const path =
        pts.length > 0
          ? pts
              .map((pt, i) => {
                const x = scaleX(pt.x);
                const y = scaleY(pt.y);
                return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
              })
              .join(' ')
          : '';

      const validBand = pts.filter(
        (p) => typeof p.lower === 'number' && typeof p.upper === 'number' && !isNaN(p.x) && !isNaN(p.lower) && !isNaN(p.upper)
      );
      let bandPath = '';
      if (validBand.length > 0) {
        const upperPoints = validBand.map((pt, i) => {
          const x = scaleX(pt.x);
          const y = scaleY(pt.upper!);
          return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
        });
        const lowerPoints = [...validBand].reverse().map((pt) => {
          const x = scaleX(pt.x);
          const y = scaleY(pt.lower!);
          return `L ${x.toFixed(1)} ${y.toFixed(1)}`;
        });
        bandPath = `${upperPoints.join(' ')} ${lowerPoints.join(' ')} Z`;
      }

      return {
        ...curve,
        path,
        bandPath,
      };
    });
  }, [multiLevelResult.curves, minTime, maxTime, minScore, maxScore]);

  // Compute Pearson r & Spearman Rho on timeline data points matching active scope
  const correlationPoints = useMemo(() => {
    return regressionDataPoints.map((pt) => ({ x: pt.timestamp, y: pt.score }));
  }, [regressionDataPoints]);

  const pearsonResult = useMemo(() => calculatePearson(correlationPoints), [correlationPoints]);
  const spearmanResult = useMemo(() => calculateSpearman(correlationPoints), [correlationPoints]);
  const isLinearModel = activeRegression.id === 'linear';
  const [correlationMetric, setCorrelationMetric] = useState<'pearson' | 'spearman'>(
    isLinearModel ? 'pearson' : 'spearman'
  );
  const prevIsLinearRef = useRef<boolean>(isLinearModel);
  useEffect(() => {
    if (prevIsLinearRef.current !== isLinearModel) {
      prevIsLinearRef.current = isLinearModel;
      setCorrelationMetric(isLinearModel ? 'pearson' : 'spearman');
    }
  }, [isLinearModel]);
  const handleToggleCorrelationMetric = useCallback(() => {
    setCorrelationMetric((prev) => (prev === 'pearson' ? 'spearman' : 'pearson'));
  }, []);
  const activeMetricResult = correlationMetric === 'pearson' ? pearsonResult : spearmanResult;

  // Format SVG Path for regression line
  const regressionPath = useMemo(() => {
    if (regression.points.length === 0) return '';
    return regression.points
      .map((pt, i) => {
        const x = scaleX(pt.x);
        const y = scaleY(pt.y);
        return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
      })
      .join(' ');
  }, [regression, minTime, maxTime, minScore, maxScore]);

  // Format SVG Path for 95% Confidence Band
  const confidenceBandPath = useMemo(() => {
    if (!regression.points || regression.points.length === 0) return '';
    const valid = regression.points.filter(
      (p) => typeof p.lower === 'number' && typeof p.upper === 'number' && !isNaN(p.x) && !isNaN(p.lower) && !isNaN(p.upper)
    );
    if (valid.length === 0) return '';

    // Upper boundary forward
    const upperPoints = valid.map((pt, i) => {
      const x = scaleX(pt.x);
      const y = scaleY(pt.upper!);
      return `${i === 0 ? 'M' : 'L'} ${x.toFixed(1)} ${y.toFixed(1)}`;
    });

    // Lower boundary backward
    const lowerPoints = [...valid].reverse().map((pt) => {
      const x = scaleX(pt.x);
      const y = scaleY(pt.lower!);
      return `L ${x.toFixed(1)} ${y.toFixed(1)}`;
    });

    return `${upperPoints.join(' ')} ${lowerPoints.join(' ')} Z`;
  }, [regression.points, minTime, maxTime, minScore, maxScore]);

  // Precompute static scatter dot geometry and colors so TimelineSvgBase never re-renders on dot hover
  const renderedDots = useMemo<RenderedTimelineDot[]>(() => {
    const selectedLabSet = new Set(selectedLabLevels);
    const timeSpan = maxTime - minTime || 1;
    const scoreSpan = maxScore - minScore || 1;
    return scatterPoints.map((pt) => {
      const cx = margin.left + ((pt.timestamp - minTime) / timeSpan) * innerWidth;
      const cy = margin.top + innerHeight - ((pt.score - minScore) / scoreSpan) * innerHeight;
      const isFrontier = frontierPointIds.has(pt.id);
      const matchedLab = pointLabMap.get(pt.id);
      const isActiveLabDot = Boolean(isMultiLevelActive && matchedLab && selectedLabSet.has(matchedLab.id));
      const isOtherLabDimmed =
        isMultiLevelActive &&
        (!isActiveLabDot || (hoveredLabId !== null && matchedLab?.id !== hoveredLabId));
      const isDimmed = pt.isFuture
        ? isOtherLabDimmed
        : (timelineScope === 'frontier' && !isFrontier) || isOtherLabDimmed;
      const dotColor =
        isActiveLabDot && matchedLab
          ? matchedLab.color
          : pt.isFuture
          ? '#7c3aed'
          : isFrontier
          ? '#d97706'
          : '#3b82f6';
      return { point: pt, cx, cy, isFrontier, isDimmed, dotColor };
    });
  }, [
    scatterPoints,
    minTime,
    maxTime,
    minScore,
    maxScore,
    innerWidth,
    innerHeight,
    frontierPointIds,
    pointLabMap,
    isMultiLevelActive,
    selectedLabLevels,
    hoveredLabId,
    timelineScope,
  ]);

  // Generate adaptive, non-overlapping X-Axis ticks (Months/Quarters/Years)
  const xTicks = useMemo(() => {
    const ticks: Array<{ time: number; label: string }> = [];
    const spanMs = maxTime - minTime;
    if (spanMs <= 0) return ticks;

    const spanMonths = spanMs / (1000 * 60 * 60 * 24 * 30.4375);

    // Calculate maximum allowable ticks such that each label has at least 80px horizontal spacing
    const maxPossibleTicks = Math.max(3, Math.floor(innerWidth / 80));

    // Candidate standard calendar intervals in months (1m, 2m, 3m, 4m, 6m, 12m, 24m, 36m, 48m)
    const standardSteps = [1, 2, 3, 4, 6, 12, 24, 36, 48];
    let stepMonths = 1;
    for (const step of standardSteps) {
      if (spanMonths / step <= maxPossibleTicks) {
        stepMonths = step;
        break;
      }
    }

    const start = new Date(minTime);
    start.setDate(1);
    start.setHours(0, 0, 0, 0);

    // Align start to the chosen calendar step
    if (stepMonths >= 12) {
      start.setMonth(0);
      const yrStep = Math.floor(stepMonths / 12);
      if (yrStep > 1) {
        const year = start.getFullYear();
        start.setFullYear(year - (year % yrStep));
      }
    } else if (stepMonths === 6) {
      start.setMonth(start.getMonth() < 6 ? 0 : 6);
    } else if (stepMonths === 3) {
      start.setMonth(Math.floor(start.getMonth() / 3) * 3);
    } else if (stepMonths === 2) {
      start.setMonth(Math.floor(start.getMonth() / 2) * 2);
    }

    const cur = new Date(start);
    let lastX = -999;

    while (cur.getTime() <= maxTime) {
      const timeVal = cur.getTime();
      if (timeVal >= minTime) {
        const xPos = scaleX(timeVal);

        // Keep labels within inner bounds and ensure minimum 70px spacing
        if (xPos >= margin.left + 5 && xPos <= svgWidth - margin.right - 5) {
          if (xPos - lastX >= 70) {
            let label = '';
            if (stepMonths >= 12) {
              label = cur.getFullYear().toString();
            } else {
              label = cur.toLocaleDateString(lang === 'de' ? 'de-DE' : 'en-US', {
                month: 'short',
                year: '2-digit',
              });
            }
            ticks.push({ time: timeVal, label });
            lastX = xPos;
          }
        }
      }
      cur.setMonth(cur.getMonth() + stepMonths);
    }

    return ticks;
  }, [minTime, maxTime, innerWidth, margin.left, margin.right, svgWidth, lang]);

  // Generate Y-Axis ticks (0, 20, 40, 60, 80, 100)
  const yTicks = useMemo(() => {
    const ticks: number[] = [];
    const step = maxScore - minScore > 60 ? 20 : 10;
    for (let s = minScore; s <= maxScore; s += step) {
      ticks.push(s);
    }
    return ticks;
  }, [minScore, maxScore]);

  // Unified Score Slider Value:
  // 0 = Final Score (scoreMode='new', category=0)
  // 1..9 = Active Benchmark Categories 1..9
  // 10 = Retired Benchmark (SimpleBench)
  const maxUnifiedSliderVal = BENCHMARK_COMPONENTS.length + RETIRED_TIMELINE_BENCHMARKS.length;
  const unifiedSliderValue = useMemo(() => {
    if (selectedCategoryIndex === 0) {
      return 0;
    }
    return Math.min(maxUnifiedSliderVal, selectedCategoryIndex);
  }, [selectedCategoryIndex, maxUnifiedSliderVal]);

  const handleUnifiedSliderChange = (newVal: number) => {
    if (newVal === 0) {
      onScoreModeChange('new');
      onCategoryIndexChange(0);
    } else {
      onScoreModeChange('new');
      onCategoryIndexChange(newVal);
    }
  };

  const handleUnifiedStep = (step: number) => {
    const nextVal = Math.max(0, Math.min(maxUnifiedSliderVal, unifiedSliderValue + step));
    handleUnifiedSliderChange(nextVal);
  };

  const t = TRANSLATIONS[lang];

  const handleScroll = (targetId: string) => {
    if (onScrollToParagraph) {
      onScrollToParagraph(targetId);
      return;
    }
    if (onScrollToFinalScores) {
      onScrollToFinalScores();
      return;
    }
    const container = document.getElementById('csv-notes-section');
    if (container) {
      container.scrollIntoView({ behavior: getPreferredScrollBehavior(), block: 'start' });
    }
    const doScrollToTarget = () => {
      const el = document.getElementById(targetId) || document.getElementById('note-col-simplebench') || document.getElementById('note-col-k') || document.getElementById('final-scores-section');
      const box = document.getElementById('section1-scroll-box');
      if (el) {
        if (box) {
          const targetTop = el.offsetTop - box.offsetTop;
          box.scrollTo({ top: Math.max(0, targetTop - 12), behavior: getPreferredScrollBehavior() });
        }
        el.scrollIntoView({ behavior: getPreferredScrollBehavior(), block: 'center' });
        el.classList.add('ring-2', 'ring-emerald-500', 'bg-emerald-500/15', 'rounded-lg', 'transition-all');
        setTimeout(() => {
          el.classList.remove('ring-2', 'ring-emerald-500', 'bg-emerald-500/15');
        }, 3000);
      }
    };
    setTimeout(doScrollToTarget, 200);
    setTimeout(doScrollToTarget, 500);
  };

  const activeCategoryName = activeComponent
    ? selectedCategoryIndex > BENCHMARK_COMPONENTS.length
      ? getBenchmarkCategoryLabel(
          retiredCategoryNames?.[selectedCategoryIndex - BENCHMARK_COMPONENTS.length - 1],
          lang,
          activeComponent,
          isPreTranslatedRetiredCategoryNames
        )
      : getBenchmarkCategoryLabel(
          categoryNames?.[selectedCategoryIndex - 1],
          lang,
          activeComponent,
          isPreTranslatedCategoryNames
        )
    : null;

  const newScoreLabel = getCompositeScoreLabel(
    0,
    compositeScoreNames?.[0],
    lang,
    t.scoreModeNew,
    isPreTranslatedCompositeScoreNames
  );

  // Bilingual Y-Axis label matching the score slider labels without superfluous points suffix
  const yAxisLabel = useMemo(() => {
    if (selectedCategoryIndex === 0) {
      return newScoreLabel;
    }
    if (activeCategoryName) {
      return activeCategoryName;
    }
    return t.score;
  }, [selectedCategoryIndex, t.score, newScoreLabel, activeCategoryName]);

  // Scroll targets for Final Score + all 9 active benchmark categories + retired benchmark
  const scoreScrollTargets = useMemo(() => {
    if (unifiedSliderValue === 0) return { targetId: 'note-col-m' };

    const catIdx = unifiedSliderValue; // 1..9 active, 10 retired
    if (catIdx <= BENCHMARK_COMPONENTS.length) {
      const colTargets = [
        'note-col-d',
        'note-col-e',
        'note-col-f',
        'note-col-g',
        'note-col-h',
        'note-col-i',
        'note-col-j',
        'note-col-k',
        'note-col-mmmu',
      ];
      return {
        targetId: colTargets[catIdx - 1] || 'final-scores-section',
      };
    }
    const retiredTargets = ['note-col-simplebench'];
    return {
      targetId: retiredTargets[catIdx - BENCHMARK_COMPONENTS.length - 1] || 'note-col-simplebench',
    };
  }, [unifiedSliderValue]);

  const renderSyncedBadge = (text: string, sourceUrl?: string) => {
    if (!text) return null;
    const isInternal = Boolean(sourceUrl?.startsWith('#'));
    const safeUrl = isInternal ? sourceUrl : toSafeHttpUrl(sourceUrl);
    if (safeUrl) {
      return (
        <a
          href={safeUrl}
          target={isInternal ? '_self' : '_blank'}
          rel={isInternal ? undefined : 'noopener noreferrer'}
          onClick={(e) => {
            e.stopPropagation();
            if (isInternal) {
              const el = document.getElementById(safeUrl.slice(1));
              if (el) el.scrollIntoView({ behavior: getPreferredScrollBehavior(), block: 'center' });
            }
          }}
          className="inline-flex items-center gap-1 text-xs font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700 hover:border-emerald-500/80 hover:text-emerald-300 transition-colors cursor-pointer whitespace-normal break-words text-left leading-tight"
          title={
            isInternal
              ? lang === 'de'
                ? 'Zur Erklärung springen'
                : 'Jump to explanation'
              : `${lang === 'de' ? 'Quelle öffnen' : 'Open source'}: ${safeUrl}`
          }
        >
          <span>{text}</span>
          {!isInternal && <ExternalLink className="w-2.5 h-2.5 opacity-80 shrink-0" />}
        </a>
      );
    }
    return (
      <span className="text-xs font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700 inline-block whitespace-normal break-words leading-tight">
        {text}
      </span>
    );
  };

  // Unified tooltip data for the score slider
  const activeScoreTooltip = useMemo(() => {
    if (unifiedSliderValue === 0) {
      const item = row33Meta?.scoreNewColM;
      const externalUrl = toSafeHttpUrl(item?.sourceUrl);
      return {
        title: newScoreLabel,
        badge: renderSyncedBadge(
          item?.text || (lang === 'de' ? '9 Benchmarks' : '9 Benchmarks'),
          externalUrl || item?.sourceUrl || '#note-col-m'
        ),
        sourceUrl: externalUrl,
        sourceLabel: externalUrl ? formatSourceLinkHost(externalUrl, item?.text) : undefined,
        desc:
          lang === 'de'
            ? FINAL_SCORE_TOOLTIP_DESCRIPTION.de
            : FINAL_SCORE_TOOLTIP_DESCRIPTION.en,
      };
    }
    if (activeComponent) {
      const name = activeCategoryName || (lang === 'de' ? activeComponent.nameDe : activeComponent.nameEn);
      const sourceMeta = resolveBenchmarkSourceMeta(activeComponent, row33Meta);

      return {
        title: name,
        badge: renderSyncedBadge(sourceMeta.label, sourceMeta.url),
        sourceUrl: sourceMeta.url,
        sourceLabel: sourceMeta.url ? formatSourceLinkHost(sourceMeta.url, sourceMeta.label) : undefined,
        desc: lang === 'de' ? activeComponent.descriptionDe : activeComponent.descriptionEn,
      };
    }
    return null;
  }, [unifiedSliderValue, activeComponent, activeCategoryName, lang, newScoreLabel, row33Meta]);

  return (
    <div className="w-full space-y-3.5">
      {/* Controls Container (rendered only if not elevated to header) */}
      {!hideHeaderControls && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 sm:p-3 shadow-2xs flex flex-col gap-2.5">
        {/* Row 1: Score Slider + Regression Model Slider + Contextual Param Input */}
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          {/* Merged Score Slider (Identical styling to bar chart tab) */}
          {activeScoreTooltip ? (
            <Tooltip
              title={activeScoreTooltip.title}
              badge={activeScoreTooltip.badge}
              position="bottom"
              align="center"
              width="w-[380px]"
              content={
                <div className="space-y-1.5">
                  <p className="leading-snug">{activeScoreTooltip.desc}</p>
                  <div className="w-full pt-1.5 border-t border-slate-700/60 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-xs">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleScroll(scoreScrollTargets.targetId);
                      }}
                      className="text-slate-200 hover:text-emerald-300 flex items-center gap-1.5 cursor-pointer text-left transition-colors group shrink-0"
                    >
                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0 group-hover:scale-125 transition-transform" />
                      <span className="group-hover:underline font-medium">
                        {lang === 'de'
                          ? 'Zur Erklärung springen'
                          : 'Jump to explanation'}
                      </span>
                    </button>
                    {activeScoreTooltip.sourceUrl && (
                      <a
                        href={activeScoreTooltip.sourceUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => e.stopPropagation()}
                        title={`${lang === 'de' ? 'Quelle öffnen' : 'Open source'}: ${activeScoreTooltip.sourceUrl}`}
                        className="inline-flex items-center gap-1 text-emerald-300 hover:text-emerald-200 hover:underline font-medium transition-colors max-w-full min-w-0"
                      >
                        <span className="truncate">
                          {activeScoreTooltip.sourceLabel || (lang === 'de' ? 'Quelle' : 'Source')}
                        </span>
                        <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                      </a>
                    )}
                  </div>
                </div>
              }
            >
              <div
                className={`relative flex items-center gap-1.5 min-[560px]:gap-1 ${CONTROL_SHELL_CLASS} shrink-0 cursor-pointer`}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleUnifiedStep(-1);
                  }}
                  disabled={unifiedSliderValue <= 0}
                  className={STEPPER_BTN_CLASS}
                  title="-1"
                >
                  <Minus className={STEPPER_ICON_CLASS} />
                </button>

                {/* Feste Box für das Badge: Final Score oder Kategorie 1..9 / 10 (klickbar als Sprungmarke) */}
                <div className="w-[140px] sm:w-[170px] shrink-0 overflow-hidden flex items-center">
                  {unifiedSliderValue === 0 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleScroll('note-col-m');
                      }}
                      className={`${STEPPER_VALUE_CLASS} bg-emerald-600 text-white shadow-2xs truncate w-full cursor-pointer hover:bg-emerald-500 transition-colors`}
                    >
                      <span className="truncate">{newScoreLabel}</span>
                    </button>
                  )}
                  {unifiedSliderValue >= 1 && activeComponent && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleScroll(scoreScrollTargets.targetId);
                      }}
                      className={`${STEPPER_VALUE_CLASS} text-white shadow-2xs truncate w-full cursor-pointer hover:opacity-90 transition-opacity`}
                      style={{ backgroundColor: activeComponent.color }}
                    >
                      <span className="truncate">
                        {activeCategoryName || (lang === 'de' ? activeComponent.nameDe : activeComponent.nameEn)}
                      </span>
                    </button>
                  )}
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    handleUnifiedStep(1);
                  }}
                  disabled={unifiedSliderValue >= maxUnifiedSliderVal}
                  className={STEPPER_BTN_CLASS}
                  title="+1"
                >
                  <Plus className={STEPPER_ICON_CLASS} />
                </button>
              </div>
            </Tooltip>
          ) : (
            <div
              className={`relative flex items-center gap-1.5 min-[560px]:gap-1 ${CONTROL_SHELL_CLASS} shrink-0`}
            >
              <button
                type="button"
                onClick={() => handleUnifiedStep(-1)}
                disabled={unifiedSliderValue <= 0}
                className={STEPPER_BTN_CLASS}
                title="-1"
              >
                <Minus className={STEPPER_ICON_CLASS} />
              </button>
              <span className={`${STEPPER_VALUE_CLASS} text-slate-700 dark:text-slate-200 truncate max-w-[140px]`}>
                {yAxisLabel}
              </span>
              <button
                type="button"
                onClick={() => handleUnifiedStep(1)}
                disabled={unifiedSliderValue >= maxUnifiedSliderVal}
                className={STEPPER_BTN_CLASS}
                title="+1"
              >
                <Plus className={STEPPER_ICON_CLASS} />
              </button>
            </div>
          )}

          {/* Right Group: When hideHeaderControls is true, show Pearson & Spearman badges directly here on Row 1. Otherwise show Regression Model Slider + Param */}
          {hideHeaderControls ? (
            !isMultiLevelActive ? (
              <div className="flex flex-wrap items-center gap-1.5 text-xs sm:ml-auto">
                {/* Pearson r Badge */}
                <Tooltip
                  title="Pearson r"
                  badge="Linear"
                  align="center"
                  width="w-64"
                  content={
                    lang === 'de'
                      ? 'Pearson-Korrelationskoeffizient r misst den linearen Zusammenhang über die Zeit.'
                      : 'Pearson correlation coefficient r measures the linear relationship over time.'
                  }
                >
                  <div
                    className={`flex items-baseline gap-1 px-2 py-0.5 rounded-lg border transition-all ${
                      isLinearModel
                        ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-400 dark:border-blue-700 ring-2 ring-blue-500/20'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <span className="text-xs font-bold text-slate-500 uppercase">r:</span>
                    <span className="text-xs font-extrabold tabular-nums" style={{ color: pearsonResult.color }}>
                      {formatCorrelationDecimal(pearsonResult.value, 1, lang)}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 hidden xl:inline">
                      ({lang === 'de' ? pearsonResult.strengthDe : pearsonResult.strengthEn})
                    </span>
                  </div>
                </Tooltip>

                {/* Spearmans Rho Badge */}
                <Tooltip
                  title="Spearman Rho"
                  badge={lang === 'de' ? 'Rangfolge' : 'Rank'}
                  align="center"
                  width="w-64"
                  content={
                    lang === 'de'
                      ? 'Spearmans Rho misst den monotonen Rangzusammenhang über die Zeit, unempfindlicher gegenüber Ausreißern.'
                      : 'Spearman rank correlation measures monotonic rank relationship over time, more robust against outliers.'
                  }
                >
                  <div
                    className={`flex items-baseline gap-1 px-2 py-0.5 rounded-lg border transition-all ${
                      !isLinearModel
                        ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-400 dark:border-rose-700 ring-2 ring-rose-500/20'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800'
                    }`}
                  >
                    <span className="text-xs font-bold text-slate-500 uppercase">Rho:</span>
                    <span className="text-xs font-extrabold tabular-nums" style={{ color: spearmanResult.color }}>
                      {formatCorrelationDecimal(spearmanResult.value, 1, lang)}
                    </span>
                    <span className="text-xs text-slate-500 dark:text-slate-400 hidden xl:inline">
                      ({lang === 'de' ? spearmanResult.strengthDe : spearmanResult.strengthEn})
                    </span>
                  </div>
                </Tooltip>
              </div>
            ) : null
          ) : (
            <div className="flex flex-wrap items-center gap-2 shrink-0 sm:ml-auto">
              <UnifiedImputationSlider
                step={imputationSliderStep}
                onChange={handleImputationSliderChange}
                lang={lang}
                mode={selectedCategoryIndex === 0 ? 'composite' : 'single'}
                onOpenImputationMethodology={onOpenImputationMethodology}
                tooltipAlign="left"
              />

              <RegressionModelControls
                lang={lang}
                options={REGRESSION_OPTIONS}
                regressionIndex={regressionIndex}
                onRegressionIndexChange={setRegressionIndex}
                polyDegree={polyDegree}
                onPolyDegreeChange={setPolyDegree}
                loessSpan={loessSpan}
                onLoessSpanChange={setLoessSpan}
                iconColorClass="text-blue-500"
                sliderAccentClass="accent-blue-600"
                formula={regression.formula}
              />

              {/* Multi-Level Model Switch */}
              <Tooltip
                title={lang === 'de' ? 'Mehrebenen-Modell' : 'Multi-level model'}
                badge={
                  !isMultiLevelFeasible
                    ? lang === 'de'
                      ? 'Nicht verfügbar'
                      : 'Unavailable'
                    : isMultiLevelActive
                    ? lang === 'de'
                      ? 'Aktiv'
                      : 'Active'
                    : lang === 'de'
                    ? 'Aus'
                    : 'Off'
                }
                align="right"
                width="w-72"
                content={
                  isMultiLevelFeasible
                    ? lang === 'de'
                      ? 'Schätzt pro KI-Labor eine eigene Trendkurve (teilweise gepoolte Schätzung für Regression/LOESS bzw. Labor-Hüllkurve für Pioniere).'
                      : 'Fits separate per-lab trajectory curves (partial pooling for regression/LOESS, per-lab frontier envelopes for Pioneers).'
                    : lang === 'de'
                    ? 'Mehrebenen-Ansicht ist für dieses Modell nicht verfügbar.'
                    : 'Multi-level view is not available for this model.'
                }
              >
                <button
                  type="button"
                  disabled={!isMultiLevelFeasible}
                  aria-pressed={isMultiLevelActive}
                  onClick={() => isMultiLevelFeasible && setMultiLevelEnabled((prev) => !prev)}
                  className={`${STANDALONE_BTN_BASE} ${
                    !isMultiLevelFeasible
                      ? 'opacity-40 cursor-not-allowed bg-slate-100 dark:bg-slate-800/90 border-slate-200 dark:border-slate-700/80 text-slate-400 dark:text-slate-500'
                      : isMultiLevelActive
                      ? 'bg-indigo-600 text-white border-indigo-500 ring-2 ring-indigo-500/20'
                      : STANDALONE_BTN_IDLE
                  }`}
                >
                  <Layers className="w-4 h-4 min-[560px]:w-3.5 min-[560px]:h-3.5 shrink-0" />
                  <span>
                    {lang === 'de' ? 'Mehrebenen' : 'Multi-level'}
                    {isMultiLevelActive
                      ? ` · R² ${(multiLevelResult.overallR2 * 100).toFixed(0)}%`
                      : ''}
                  </span>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      !isMultiLevelFeasible
                        ? 'bg-slate-400'
                        : isMultiLevelActive
                        ? 'bg-emerald-300'
                        : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  />
                </button>
              </Tooltip>
            </div>
          )}
        </div>

        {/* Row 2: Model Scope Toggle (All Models vs Pioneers) + Pearson r & Spearman Rho Correlation Display */}
        {!hideHeaderControls && (
          <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-100 dark:border-slate-800/80">
            {/* Scope Segmented Control */}
            <div className="flex items-center gap-1.5 w-full min-[560px]:w-auto">
              <span className="text-xs font-mono font-semibold text-slate-600 dark:text-slate-400 shrink-0">
                {lang === 'de' ? 'Datenbasis:' : 'Scope:'}
              </span>
              <div className={`${CONTROL_SHELL_CLASS} flex items-center gap-1 min-[560px]:gap-0.5 flex-1 min-[560px]:flex-none`}>
                <button
                  type="button"
                  aria-pressed={timelineScope === 'all'}
                  onClick={() => setTimelineScope('all')}
                  className={`${SEGMENT_BTN_BASE} flex-1 min-[560px]:flex-none ${
                    timelineScope === 'all'
                      ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de' ? 'Alle Modelle' : 'All Models'} ({scatterPoints.length})
                </button>
                <button
                  type="button"
                  aria-pressed={timelineScope === 'frontier'}
                  onClick={() => setTimelineScope('frontier')}
                  className={`${SEGMENT_BTN_BASE} flex-1 min-[560px]:flex-none ${
                    timelineScope === 'frontier'
                      ? 'bg-amber-500 text-white shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-amber-700 dark:hover:text-amber-400'
                  }`}
                  title={
                    lang === 'de'
                      ? 'Nur Modelle, die zum Veröffentlichungszeitpunkt einen neuen Rekordwert erzielten (Pioniere)'
                      : 'Only models setting a new record score at release date (pioneers)'
                  }
                >
                  <Sparkles className={`w-3.5 h-3.5 min-[560px]:w-3 min-[560px]:h-3 ${timelineScope === 'frontier' ? 'text-white' : 'text-amber-500'}`} />
                  <span>{lang === 'de' ? 'Pioniere' : 'Pioneers'}</span>
                  <span className="text-xs opacity-90">({frontierPointIds.size})</span>
                </button>
              </div>
            </div>

            {/* Side-by-Side R/Rho Switch + Active Correlation Badge (hidden when Multi-level is active) */}
            {!isMultiLevelActive && (
              <div className="flex flex-wrap items-center gap-1.5 text-xs sm:ml-auto">
                <Tooltip
                  content={
                    correlationMetric === 'pearson'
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
                    onClick={handleToggleCorrelationMetric}
                    className={`${PLOT_ACTION_BTN_BASE} ${PLOT_ACTION_BTN_IDLE}`}
                  >
                    <ArrowLeftRight className="hidden sm:inline w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className={correlationMetric === 'pearson' ? 'font-bold text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-400'}>
                      r
                    </span>
                    <span className="text-slate-500 dark:text-slate-500">⇄</span>
                    <span className={correlationMetric === 'spearman' ? 'font-bold text-rose-700 dark:text-rose-400' : 'text-slate-600 dark:text-slate-400'}>
                      Rho
                    </span>
                  </button>
                </Tooltip>

                <Tooltip
                  title={correlationMetric === 'pearson' ? 'Pearson r' : 'Spearman Rho'}
                  badge={correlationMetric === 'pearson' ? 'Linear' : lang === 'de' ? 'Rangfolge' : 'Rank'}
                  align="right"
                  width="w-64"
                  content={
                    correlationMetric === 'pearson'
                      ? lang === 'de'
                        ? 'Pearson-Korrelationskoeffizient r misst den linearen Zusammenhang über die Zeit.'
                        : 'Pearson correlation coefficient r measures the linear relationship over time.'
                      : lang === 'de'
                        ? 'Spearmans Rho misst den monotonen Rangzusammenhang über die Zeit, unempfindlicher gegenüber Ausreißern.'
                        : 'Spearman rank correlation measures monotonic rank relationship over time, more robust against outliers.'
                  }
                >
                  <div
                    className={`flex items-baseline gap-1 px-2 py-0.5 rounded-lg border font-mono transition-all whitespace-nowrap ${
                      correlationMetric === 'pearson'
                        ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-400 dark:border-blue-700 ring-2 ring-blue-500/20'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-400 dark:border-rose-700 ring-2 ring-rose-500/20'
                    }`}
                  >
                    <span className="text-xs font-extrabold tabular-nums" style={{ color: activeMetricResult.color }}>
                      {correlationPoints.length >= 3 ? formatCorrelationDecimal(activeMetricResult.value, 1, lang) : '—'}
                    </span>
                    <span className="text-xs text-slate-600 dark:text-slate-300 hidden sm:inline">
                      ({lang === 'de' ? activeMetricResult.strengthDe : activeMetricResult.strengthEn})
                    </span>
                  </div>
                </Tooltip>
              </div>
            )}
          </div>
        )}
      </div>
      )}

      {/* Collapsible Advanced Drawer (Era, Reasoning, Weights, Imputation & Regression Model) */}
      {hideHeaderControls && showAdvanced && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2 sm:p-2.5 xl:px-3 xl:py-2 shadow-2xs flex flex-wrap items-center justify-between gap-2 w-full min-w-0">
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 w-full sm:w-auto min-w-0">
            {modelScope && onToggleModelEra && eraCounts && (
              <ModelEraFilterControls
                lang={lang}
                modelScope={modelScope}
                onToggleModelEra={onToggleModelEra}
                eraCounts={eraCounts}
                compact={true}
              />
            )}

            {onReasoningFilterChange && onWeightsFilterChange && (
              <ModelAttributeFilterControls
                lang={lang}
                reasoningFilter={reasoningFilter}
                onReasoningFilterChange={onReasoningFilterChange}
                weightsFilter={weightsFilter}
                onWeightsFilterChange={onWeightsFilterChange}
                onNavigateToGlossaryTerm={onNavigateToGlossaryTerm}
                compact={true}
              />
            )}

            <UnifiedImputationSlider
              step={imputationSliderStep}
              onChange={handleImputationSliderChange}
              lang={lang}
              mode={selectedCategoryIndex === 0 ? 'composite' : 'single'}
              onOpenImputationMethodology={onOpenImputationMethodology}
              tooltipAlign="left"
              compact={true}
            />

            <RegressionModelControls
              lang={lang}
              options={REGRESSION_OPTIONS}
              regressionIndex={regressionIndex}
              onRegressionIndexChange={setRegressionIndex}
              polyDegree={polyDegree}
              onPolyDegreeChange={setPolyDegree}
              loessSpan={loessSpan}
              onLoessSpanChange={setLoessSpan}
              iconColorClass="text-blue-500"
              sliderAccentClass="accent-blue-600"
              formula={regression.formula}
            />
          </div>

          {(isScopeCustomized ||
            reasoningFilter !== 'all' ||
            weightsFilter !== 'all' ||
            imputationSliderStep !== 9 ||
            regressionIndex !== DEFAULT_TIMELINE_REGRESSION_INDEX ||
            (activeRegression.id === 'polynomial' && polyDegree !== 2) ||
            (activeRegression.id === 'loess' && loessSpan !== 50)) && (
            <button
              type="button"
              onClick={() => {
                onResetScope?.();
                onReasoningFilterChange?.('all');
                onWeightsFilterChange?.('all');
                handleImputationSliderChange(9);
                setRegressionIndex(DEFAULT_TIMELINE_REGRESSION_INDEX);
                setPolyDegree(2);
                setLoessSpan(50);
              }}
              className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0 ml-auto"
            >
              {lang === 'de' ? 'Zurücksetzen' : 'Reset'}
            </button>
          )}
        </div>
      )}

      {/* Scatterplot Canvas Container */}
      <div
        ref={containerRef}
        className="relative bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-sm overflow-visible select-none flex flex-col"
      >
        {/* Diagram Header Bar: n= badge on the left, Correlation + Multi-level on the right */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 sm:gap-2 px-2.5 py-2 sm:px-4 bg-slate-50/70 dark:bg-slate-900/70 border-b border-slate-200 dark:border-slate-800 rounded-t-2xl">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
            <SampleSizeDeltaBadge
              step={imputationSliderStep}
              currentCount={renderedDots.length}
              countsByStep={countsByStep}
              lang={lang}
              mode={selectedCategoryIndex === 0 ? 'composite' : 'single'}
              align="left"
            />

            {!hideHeaderControls && timelineScope === 'frontier' && (
              <span className="inline-flex items-center gap-1 text-xs font-mono font-bold px-2 py-0.5 rounded bg-amber-500 text-white shadow-2xs">
                <Sparkles className="w-3 h-3 text-white" />
                <span>{lang === 'de' ? 'Pioniere' : 'Pioneers'}</span>
              </span>
            )}
          </div>

          {/* Right Group: R/Rho Switch + Active Correlation / R² badge on the left, Multi-level Switch pinned rightmost */}
          <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-2 text-xs ml-auto">
            {!isMultiLevelActive ? (
              <>
                <Tooltip
                  content={
                    correlationMetric === 'pearson'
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
                    onClick={handleToggleCorrelationMetric}
                    className={`${PLOT_ACTION_BTN_BASE} ${PLOT_ACTION_BTN_IDLE}`}
                  >
                    <ArrowLeftRight className="hidden sm:inline w-3 h-3 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className={correlationMetric === 'pearson' ? 'font-bold text-blue-700 dark:text-blue-400' : 'text-slate-600 dark:text-slate-400'}>
                      r
                    </span>
                    <span className="text-slate-500 dark:text-slate-500">⇄</span>
                    <span className={correlationMetric === 'spearman' ? 'font-bold text-rose-700 dark:text-rose-400' : 'text-slate-600 dark:text-slate-400'}>
                      Rho
                    </span>
                  </button>
                </Tooltip>

                <Tooltip
                  title={correlationMetric === 'pearson' ? 'Pearson r' : 'Spearman Rho'}
                  badge={correlationMetric === 'pearson' ? 'Linear' : lang === 'de' ? 'Rangfolge' : 'Rank'}
                  align="right"
                  width="w-64"
                  content={
                    correlationMetric === 'pearson'
                      ? lang === 'de'
                        ? 'Pearson-Korrelationskoeffizient r misst den linearen Zusammenhang über die Zeit.'
                        : 'Pearson correlation coefficient r measures the linear relationship over time.'
                      : lang === 'de'
                        ? 'Spearmans Rho misst den monotonen Rangzusammenhang über die Zeit, unempfindlicher gegenüber Ausreißern.'
                        : 'Spearman rank correlation measures monotonic rank relationship over time, more robust against outliers.'
                  }
                >
                  <div
                    className={`flex items-baseline gap-1 px-2 py-0.5 rounded-lg border font-mono transition-all whitespace-nowrap ${
                      correlationMetric === 'pearson'
                        ? 'bg-blue-50 dark:bg-blue-950/40 border-blue-400 dark:border-blue-700 ring-2 ring-blue-500/20'
                        : 'bg-rose-50 dark:bg-rose-950/40 border-rose-400 dark:border-rose-700 ring-2 ring-rose-500/20'
                    }`}
                  >
                    <span className="text-xs font-extrabold tabular-nums" style={{ color: activeMetricResult.color }}>
                      {correlationPoints.length >= 3 ? formatCorrelationDecimal(activeMetricResult.value, 1, lang) : '—'}
                    </span>
                    <span className="text-xs text-slate-600 dark:text-slate-300 hidden sm:inline">
                      ({lang === 'de' ? activeMetricResult.strengthDe : activeMetricResult.strengthEn})
                    </span>
                  </div>
                </Tooltip>
              </>
            ) : (
              hideHeaderControls && (
                <Tooltip
                  title={lang === 'de' ? 'Mehrebenen-Bestimmtheitsmaß R²' : 'Multi-level R²'}
                  badge={lang === 'de' ? 'Erklärte Varianz' : 'Explained variance'}
                  align="center"
                  width="w-64"
                  content={
                    lang === 'de'
                      ? 'Anteil der Gesamtvarianz, der durch die laborspezifischen Trendkurven erklärt wird.'
                      : 'Share of total variance explained by the per-lab trajectory curves.'
                  }
                >
                  <div className="flex items-baseline gap-1 px-2 py-0.5 rounded-lg border font-mono bg-indigo-50 dark:bg-indigo-950/40 border-indigo-400 dark:border-indigo-700 ring-2 ring-indigo-500/20">
                    <span className="text-xs font-bold text-slate-700 dark:text-slate-300">R²:</span>
                    <span className="text-xs font-extrabold tabular-nums text-indigo-700 dark:text-indigo-300">
                      {(multiLevelResult.overallR2 * 100).toFixed(0)}%
                    </span>
                  </div>
                </Tooltip>
              )
            )}

            {hideHeaderControls && (
              /* Multi-Level Model Switch (always pinned rightmost so it never jumps on toggle) */
              <Tooltip
                title={lang === 'de' ? 'Mehrebenen-Modell' : 'Multi-level model'}
                badge={
                  !isMultiLevelFeasible
                    ? lang === 'de'
                      ? 'Nicht verfügbar'
                      : 'Unavailable'
                    : isMultiLevelActive
                    ? lang === 'de'
                      ? 'Aktiv'
                      : 'Active'
                    : lang === 'de'
                    ? 'Aus'
                    : 'Off'
                }
                position="bottom"
                align="right"
                width="w-72"
                content={
                  isMultiLevelFeasible
                    ? lang === 'de'
                      ? 'Schätzt pro KI-Labor eine eigene Trendkurve (teilweise gepoolte Schätzung für Regression/LOESS bzw. Labor-Hüllkurve für Pioniere).'
                      : 'Fits separate per-lab trajectory curves (partial pooling for regression/LOESS, per-lab frontier envelopes for Pioneers).'
                    : lang === 'de'
                    ? 'Mehrebenen-Ansicht ist für dieses Modell nicht verfügbar.'
                    : 'Multi-level view is not available for this model.'
                }
              >
                <button
                  type="button"
                  disabled={!isMultiLevelFeasible}
                  aria-pressed={isMultiLevelActive}
                  onClick={() => isMultiLevelFeasible && setMultiLevelEnabled((prev) => !prev)}
                  className={`${PLOT_ACTION_BTN_BASE} ${
                    !isMultiLevelFeasible
                      ? 'opacity-40 cursor-not-allowed bg-slate-100 dark:bg-slate-800/90 border-slate-200 dark:border-slate-700/80 text-slate-400 dark:text-slate-500'
                      : isMultiLevelActive
                      ? 'bg-indigo-600 text-white border-indigo-500 ring-2 ring-indigo-500/20'
                      : PLOT_ACTION_BTN_IDLE
                  }`}
                >
                  <Layers className="w-3.5 h-3.5 shrink-0" />
                  <span>{lang === 'de' ? 'Mehrebenen' : 'Multi-level'}</span>
                  <span
                    className={`w-2 h-2 rounded-full shrink-0 ${
                      !isMultiLevelFeasible
                        ? 'bg-slate-400'
                        : isMultiLevelActive
                        ? 'bg-emerald-300'
                        : 'bg-slate-300 dark:bg-slate-600'
                    }`}
                  />
                </button>
              </Tooltip>
            )}
          </div>
        </div>

        {/* Model Attribute Filters (standalone fallback only when controls are not elevated to Advanced drawer) */}
        {!hideHeaderControls && onReasoningFilterChange && onWeightsFilterChange && (
          <div className="px-2.5 sm:px-4 py-1.5 bg-slate-50/40 dark:bg-slate-950/30 border-b border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center justify-between gap-2">
            <ModelAttributeFilterControls
              lang={lang}
              reasoningFilter={reasoningFilter}
              onReasoningFilterChange={onReasoningFilterChange}
              weightsFilter={weightsFilter}
              onWeightsFilterChange={onWeightsFilterChange}
              onNavigateToGlossaryTerm={onNavigateToGlossaryTerm}
              compact={true}
            />
            {(reasoningFilter !== 'all' || weightsFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  onReasoningFilterChange('all');
                  onWeightsFilterChange('all');
                }}
                className="text-xs font-mono font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer shrink-0"
              >
                {lang === 'de' ? 'Attribute zurücksetzen' : 'Reset attributes'}
              </button>
            )}
          </div>
        )}

        {/* Multi-Level Lab Company Selector Pills (active when Multi-level is ON) */}
        {isMultiLevelActive && (
          <div className="px-3 sm:px-4 py-2 bg-slate-50/40 dark:bg-slate-950/30 border-b border-slate-100 dark:border-slate-800/80 flex flex-wrap items-center gap-1.5">
            <span
              className="text-slate-700 dark:text-slate-300 flex items-center shrink-0"
              title={lang === 'de' ? 'Ebenen (Familien)' : 'Levels (Families)'}
              aria-label={lang === 'de' ? 'Ebenen (Familien)' : 'Levels (Families)'}
            >
              <Layers className="w-3.5 h-3.5 text-indigo-500" />
            </span>

            {/* 'All' / Reset Pills */}
            <button
              type="button"
              onClick={() => {
                const allIds = TIMELINE_MAIN_LAB_LEVELS.map((l) => l.id);
                if (selectedLabLevels.length === allIds.length) {
                  setSelectedLabLevels(DEFAULT_TIMELINE_LAB_LEVELS);
                } else {
                  setSelectedLabLevels(allIds);
                }
              }}
              className={`text-xs px-2.5 py-0.5 rounded font-mono transition-colors cursor-pointer ${
                selectedLabLevels.length === TIMELINE_MAIN_LAB_LEVELS.length
                  ? 'bg-slate-800 dark:bg-slate-200 text-white dark:text-slate-900 font-bold shadow-2xs'
                  : 'bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
              }`}
            >
              {t.all}
            </button>

            {!(
              selectedLabLevels.length === DEFAULT_TIMELINE_LAB_LEVELS.length &&
              DEFAULT_TIMELINE_LAB_LEVELS.every((id) => selectedLabLevels.includes(id))
            ) && (
              <button
                type="button"
                onClick={() => setSelectedLabLevels(DEFAULT_TIMELINE_LAB_LEVELS)}
                className="text-xs px-2 py-0.5 rounded font-mono bg-slate-100 dark:bg-slate-800/80 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700 transition-colors cursor-pointer"
                title={
                  lang === 'de'
                    ? 'Zurücksetzen auf ChatGPT, Claude, Gemini'
                    : 'Reset to ChatGPT, Claude, Gemini'
                }
              >
                {lang === 'de' ? 'Standard (3)' : 'Default (3)'}
              </button>
            )}

            {TIMELINE_MAIN_LAB_LEVELS.map((lab) => {
              const isSelected = selectedLabLevels.includes(lab.id);
              const cnt = labPointCounts[lab.id] || 0;
              return (
                <button
                  key={lab.id}
                  type="button"
                  onClick={() => {
                    setSelectedLabLevels((prev) =>
                      prev.includes(lab.id) ? prev.filter((id) => id !== lab.id) : [...prev, lab.id]
                    );
                  }}
                  onMouseEnter={() => isSelected && setHoveredLabId(lab.id)}
                  onMouseLeave={() => setHoveredLabId(null)}
                  aria-pressed={isSelected}
                  title={`${lab.label} (${lab.companyLabel}) · ${cnt} ${lang === 'de' ? 'Modelle' : 'models'}`}
                  className={`text-xs px-2.5 py-0.5 rounded font-mono transition-all cursor-pointer inline-flex items-center gap-1.5 border ${
                    isSelected
                      ? 'text-white font-bold shadow-2xs'
                      : 'bg-slate-100 dark:bg-slate-800/80 border-transparent text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700'
                  } ${
                    isSelected && hoveredLabId && hoveredLabId !== lab.id ? 'opacity-60' : 'opacity-100'
                  }`}
                  style={
                    isSelected
                      ? { backgroundColor: lab.color, borderColor: lab.color }
                      : undefined
                  }
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: isSelected ? '#ffffff' : lab.color }}
                  />
                  <span>{lab.label}</span>
                  <span className={`text-xs ${isSelected ? 'opacity-90' : 'text-slate-600 dark:text-slate-400'}`}>
                    {cnt}
                  </span>
                </button>
              );
            })}

            {multiLevelSvgCurves.length === 0 && (
              <span className="text-xs font-mono text-slate-600 dark:text-slate-400 ml-1">
                {lang === 'de'
                  ? '· Bitte mindestens eine Modellfamilie wählen.'
                  : '· Select at least one model family.'}
              </span>
            )}
          </div>
        )}

        {/* Isolated SVG Scatterplot + Hover Overlay Canvas */}
        <TimelineChartCanvas
          svgWidth={svgWidth}
          svgHeight={svgHeight}
          margin={margin}
          innerWidth={innerWidth}
          innerHeight={innerHeight}
          minTime={minTime}
          maxTime={maxTime}
          minScore={minScore}
          maxScore={maxScore}
          yTicks={yTicks}
          xTicks={xTicks}
          lang={lang}
          yAxisLabel={yAxisLabel}
          activeRegressionId={activeRegression.id}
          activeRegressionColor={activeRegression.color}
          isMultiLevelActive={isMultiLevelActive}
          hoveredLabId={hoveredLabId}
          onHoverLabId={setHoveredLabId}
          multiLevelSvgCurves={multiLevelSvgCurves}
          confidenceBandPath={confidenceBandPath}
          regressionPath={regressionPath}
          timelineScope={timelineScope}
          renderedDots={renderedDots}
          selectedCategoryIndex={selectedCategoryIndex}
          emptyNotice={
            scatterPoints.length === 0
              ? isAllWeightsZero && selectedCategoryIndex === 0 && scoreMode === 'new'
                ? lang === 'de'
                  ? 'Alle 8 Benchmark-Gewichte stehen aktuell auf 0 % — bitte mindestens ein Kriterium unter „Gewichtung“ erhöhen.'
                  : 'All 8 benchmark weights are currently set to 0% — please increase at least one criterion in "Weighting".'
                : lang === 'de'
                ? 'Keine Modelldaten für diese Auswahl verfügbar.'
                : 'No model data available for this selection.'
              : null
          }
        />
      </div>
    </div>
  );
});
