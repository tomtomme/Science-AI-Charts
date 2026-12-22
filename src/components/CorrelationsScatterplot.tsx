import React, { useMemo, useState, useCallback, useRef, useEffect, memo } from 'react';
import { Grid3X3 } from 'lucide-react';
import { ModelEra, ModelRecord, ModelScope, ReasoningFilter, WeightsFilter } from '../types';
import { extractFrontierPoints } from '../utils/mathRegression';
import { getPreferredScrollBehavior, parseIsoDateToUtcMs } from '../utils/dateUtils';
import { Tooltip } from './Tooltip';
import { RegressionModelControls } from './RegressionModelControls';
import { ModelAttributeFilterControls } from './ModelAttributeFilterControls';
import { ModelEraFilterControls } from './ModelEraFilterControls';
import {
  CORRELATION_REGRESSION_OPTIONS,
  DEFAULT_CORRELATION_REGRESSION_INDEX,
  type CorrelationRegressionOption,
} from '../data/regressionOptions';
import { Row2LabelContext } from './correlations/correlationHelpers';
import { SingleCorrelationPlot } from './correlations/SingleCorrelationPlot';
import { CorrelationHeatmap } from './correlations/CorrelationHeatmap';
import { UnifiedImputationSlider } from './UnifiedImputationSlider';
import type { CorrelationDataSource } from '../utils/correlationUtils';
import { PLOT_ACTION_BTN_BASE, PLOT_ACTION_BTN_IDLE } from './controlBarStyles';

export { CORRELATION_REGRESSION_OPTIONS, DEFAULT_CORRELATION_REGRESSION_INDEX };
export type { CorrelationRegressionOption };

export interface CorrelationsScatterplotProps {
  models: ModelRecord[];
  allModels: ModelRecord[];
  onScrollToParagraph?: (targetId: string) => void;
  onScrollToFinalScores?: () => void;
  lang: 'de' | 'en';
  categoryNames?: string[];
  isPreTranslatedCategoryNames?: boolean;
  compositeScoreNames?: string[];
  isPreTranslatedCompositeScoreNames?: boolean;
  retiredCategoryNames?: string[];
  isPreTranslatedRetiredCategoryNames?: boolean;
  // Controlled props when header controls are elevated
  regressionIndex?: number;
  onRegressionIndexChange?: (idx: number | ((prev: number) => number)) => void;
  polyDegree?: number;
  onPolyDegreeChange?: (deg: number) => void;
  loessSpan?: number;
  onLoessSpanChange?: (span: number) => void;
  dataSource?: CorrelationDataSource;
  onDataSourceChange?: (source: CorrelationDataSource) => void;
  imputationStep?: number;
  onImputationStepChange?: (step: number) => void;
  onOpenImputationMethodology?: () => void;
  hideHeaderControls?: boolean;
  showAdvanced?: boolean;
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

export const CorrelationsScatterplot: React.FC<CorrelationsScatterplotProps> = memo(({
  allModels,
  onScrollToParagraph,
  lang,
  categoryNames,
  isPreTranslatedCategoryNames = false,
  compositeScoreNames,
  isPreTranslatedCompositeScoreNames = false,
  retiredCategoryNames,
  isPreTranslatedRetiredCategoryNames = false,
  regressionIndex: controlledRegressionIndex,
  onRegressionIndexChange,
  polyDegree: controlledPolyDegree,
  onPolyDegreeChange,
  loessSpan: controlledLoessSpan,
  onLoessSpanChange,
  dataSource: controlledDataSource,
  onDataSourceChange,
  imputationStep: controlledImputationStep,
  onImputationStepChange,
  onOpenImputationMethodology,
  hideHeaderControls = false,
  showAdvanced = false,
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
  const row2Labels: Row2LabelContext = useMemo(
    () => ({
      categoryNames,
      isPreTranslatedCategoryNames,
      compositeScoreNames,
      isPreTranslatedCompositeScoreNames,
      retiredCategoryNames,
      isPreTranslatedRetiredCategoryNames,
    }),
    [
      categoryNames,
      isPreTranslatedCategoryNames,
      compositeScoreNames,
      isPreTranslatedCompositeScoreNames,
      retiredCategoryNames,
      isPreTranslatedRetiredCategoryNames,
    ]
  );

  // Plot 1 Dimension selection (Default: X = #1 IQ, Y = #2 Non-Hallucination)
  const [plot1XDimIndex, setPlot1XDimIndex] = useState<number>(1);
  const [plot1YDimIndex, setPlot1YDimIndex] = useState<number>(2);

  // Plot 2 Dimension selection (Default: X = #7 Experimenting & Engineering, Y = #2 Non-Hallucination)
  const [plot2XDimIndex, setPlot2XDimIndex] = useState<number>(7);
  const [plot2YDimIndex, setPlot2YDimIndex] = useState<number>(2);

  // Plot 1 & Plot 2 Mode Toggles: Left defaults to Correlation Heatmap, Right defaults to Scatterplot
  const [plot1Mode, setPlot1Mode] = useState<'scatter' | 'heatmap'>('heatmap');
  const [plot1HeatmapMetric, setPlot1HeatmapMetric] = useState<'pearson' | 'spearman'>('spearman');
  const [plot2Mode, setPlot2Mode] = useState<'scatter' | 'heatmap'>('scatter');
  const [plot2HeatmapMetric, setPlot2HeatmapMetric] = useState<'pearson' | 'spearman'>('spearman');

  // Model & Regression State: default to LOESS with Param 50%
  const [internalRegressionIndex, setInternalRegressionIndex] = useState<number>(DEFAULT_CORRELATION_REGRESSION_INDEX);
  const [internalPolyDegree, setInternalPolyDegree] = useState<number>(2); // Default degree 2
  const [internalLoessSpan, setInternalLoessSpan] = useState<number>(50); // Default 50%
  const [internalDataSource, setInternalDataSource] = useState<CorrelationDataSource>('imputed');
  const [internalImputationStep, setInternalImputationStep] = useState<number>(() =>
    controlledDataSource === 'raw' ? 0 : 9
  );

  const regressionIndex = controlledRegressionIndex ?? internalRegressionIndex;
  const setRegressionIndex = onRegressionIndexChange ?? setInternalRegressionIndex;

  const polyDegree = controlledPolyDegree ?? internalPolyDegree;
  const setPolyDegree = onPolyDegreeChange ?? setInternalPolyDegree;

  const loessSpan = controlledLoessSpan ?? internalLoessSpan;
  const setLoessSpan = onLoessSpanChange ?? setInternalLoessSpan;

  const dataSource = controlledDataSource ?? internalDataSource;
  const setDataSource = onDataSourceChange ?? setInternalDataSource;

  const imputationStep = controlledImputationStep ?? internalImputationStep;
  const handleImputationStepChange = useCallback(
    (nextStep: number) => {
      const clamped = Math.max(0, Math.min(9, Math.round(nextStep)));
      if (onImputationStepChange) {
        onImputationStepChange(clamped);
      } else {
        setInternalImputationStep(clamped);
      }
      const nextSource: CorrelationDataSource = clamped === 0 ? 'raw' : 'imputed';
      if (nextSource !== dataSource) {
        setDataSource(nextSource);
      }
    },
    [onImputationStepChange, dataSource, setDataSource]
  );

  const activeRegression = CORRELATION_REGRESSION_OPTIONS[regressionIndex] || CORRELATION_REGRESSION_OPTIONS[0];
  const scope: 'all' | 'frontier' = activeRegression.id === 'frontier' ? 'frontier' : 'all';
  const imputationMode =
    plot1Mode === 'scatter' &&
    plot2Mode === 'scatter' &&
    plot1XDimIndex >= 1 &&
    plot1YDimIndex >= 1 &&
    plot2XDimIndex >= 1 &&
    plot2YDimIndex >= 1
      ? 'single'
      : 'composite';

  // Switch heatmap metric automatically: Spearman ρ for non-linear models (default), Pearson r only for linear model
  const isLinearRegression = activeRegression.id === 'linear';
  const prevIsLinearRef = useRef<boolean>(isLinearRegression);
  useEffect(() => {
    if (prevIsLinearRef.current !== isLinearRegression) {
      prevIsLinearRef.current = isLinearRegression;
      const targetMetric = isLinearRegression ? 'pearson' : 'spearman';
      setPlot1HeatmapMetric(targetMetric);
      setPlot2HeatmapMetric(targetMetric);
    }
  }, [isLinearRegression]);

  const plot1PanelRef = useRef<HTMLDivElement | null>(null);
  const plot2PanelRef = useRef<HTMLDivElement | null>(null);
  const highlightTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [highlightedPlot, setHighlightedPlot] = useState<1 | 2 | null>(null);

  useEffect(() => {
    return () => {
      if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const focusPlotPanel = useCallback((targetPlot: 1 | 2) => {
    setHighlightedPlot(targetPlot);
    if (highlightTimerRef.current) clearTimeout(highlightTimerRef.current);
    highlightTimerRef.current = setTimeout(() => {
      setHighlightedPlot(null);
    }, 1500);

    if (typeof window === 'undefined') return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const targetEl = targetPlot === 1 ? plot1PanelRef.current : plot2PanelRef.current;
        if (!targetEl) return;
        const rect = targetEl.getBoundingClientRect();
        const isStackedMobile = window.innerWidth < 1024;
        const isMostlyOffscreen =
          rect.top < 0 || rect.top > window.innerHeight * 0.72 || rect.bottom > window.innerHeight + 60;
        if (isStackedMobile || isMostlyOffscreen) {
          targetEl.scrollIntoView({
            behavior: getPreferredScrollBehavior(),
            block: 'start',
          });
        }
      });
    });
  }, []);

  // Identify genuine historical SOTA breakthrough models (empirical released models only)
  const frontierPointIds = useMemo(() => {
    const eligible = allModels
      .filter((m) => {
        if (m.isFuture) return false;
        const sc = m.scoreNewReported ?? m.scoreNew;
        return typeof sc === 'number' && sc > 0;
      })
      .map((m) => ({
        id: m.id,
        name: m.name,
        displayName: m.displayName,
        company: m.creatorClean || m.companyName || 'LLM Lab',
        releaseDate: m.releaseDate,
        timestamp: parseIsoDateToUtcMs(m.releaseDate),
        score: (m.scoreNewReported ?? m.scoreNew) as number,
        flag: m.flag,
        isPaid: m.isPaid,
      }))
      .filter((p) => Number.isFinite(p.timestamp));
    const sota = extractFrontierPoints(eligible);
    return new Set(sota.map((p) => p.id));
  }, [allModels]);

  // Stable swap & mode handlers so Plot 1 & Plot 2 do not invalidate each other's React.memo
  const handleSwapPlot1 = useCallback(() => {
    setPlot1XDimIndex(plot1YDimIndex);
    setPlot1YDimIndex(plot1XDimIndex);
  }, [plot1XDimIndex, plot1YDimIndex]);

  const handleSwapPlot2 = useCallback(() => {
    setPlot2XDimIndex(plot2YDimIndex);
    setPlot2YDimIndex(plot2XDimIndex);
  }, [plot2XDimIndex, plot2YDimIndex]);

  const handleTogglePlot1Mode = useCallback(() => {
    setPlot1Mode((m) => (m === 'scatter' ? 'heatmap' : 'scatter'));
  }, []);
  const handleTogglePlot1Metric = useCallback(() => {
    setPlot1HeatmapMetric((prev) => (prev === 'pearson' ? 'spearman' : 'pearson'));
  }, []);
  const handleSelectPairForPlot2 = useCallback(
    (xIdx: number, yIdx: number) => {
      setPlot2XDimIndex(xIdx);
      setPlot2YDimIndex(yIdx);
      setPlot2Mode('scatter');
      focusPlotPanel(2);
    },
    [focusPlotPanel]
  );

  const handleTogglePlot2Mode = useCallback(() => {
    setPlot2Mode((m) => (m === 'scatter' ? 'heatmap' : 'scatter'));
  }, []);
  const handleTogglePlot2Metric = useCallback(() => {
    setPlot2HeatmapMetric((prev) => (prev === 'pearson' ? 'spearman' : 'pearson'));
  }, []);
  const handleSelectPairForPlot1 = useCallback(
    (xIdx: number, yIdx: number) => {
      setPlot1XDimIndex(xIdx);
      setPlot1YDimIndex(yIdx);
      setPlot1Mode('scatter');
      focusPlotPanel(1);
    },
    [focusPlotPanel]
  );

  const renderPlotPanel = ({
    mode,
    onToggleMode,
    heatmapMetric,
    onToggleHeatmapMetric,
    xAxisDimIndex,
    yAxisDimIndex,
    onXAxisDimChange,
    onYAxisDimChange,
    onSwapAxes,
    onSelectPairForOtherPlot,
  }: {
    mode: 'scatter' | 'heatmap';
    onToggleMode: () => void;
    heatmapMetric: 'pearson' | 'spearman';
    onToggleHeatmapMetric: () => void;
    xAxisDimIndex: number;
    yAxisDimIndex: number;
    onXAxisDimChange: (idx: number) => void;
    onYAxisDimChange: (idx: number) => void;
    onSwapAxes: () => void;
    onSelectPairForOtherPlot: (xIdx: number, yIdx: number) => void;
  }) => {
    const heatmapToggleButton = (
      <Tooltip
        content={
          mode === 'heatmap'
            ? lang === 'de'
              ? 'Zurück zum Streudiagramm wechseln'
              : 'Switch back to scatterplot'
            : lang === 'de'
              ? 'Alle Punktzahl-Korrelationen als Heatmap anzeigen'
              : 'Show all score correlations as a heatmap'
        }
        align="left"
        width="w-60"
      >
        <button
          type="button"
          onClick={onToggleMode}
          className={`${PLOT_ACTION_BTN_BASE} ${
            mode === 'heatmap'
              ? 'bg-blue-600 dark:bg-blue-500 border-blue-600 dark:border-blue-500 text-white hover:bg-blue-700'
              : PLOT_ACTION_BTN_IDLE
          }`}
        >
          <Grid3X3 className={`w-3.5 h-3.5 sm:w-3 sm:h-3 shrink-0 ${mode === 'heatmap' ? 'text-white' : 'text-blue-600 dark:text-blue-400'}`} />
          <span>Heatmap</span>
        </button>
      </Tooltip>
    );

    if (mode === 'heatmap') {
      return (
        <CorrelationHeatmap
          allModels={allModels}
          scope={scope}
          dataSource={dataSource}
          imputationStep={imputationStep}
          frontierPointIds={frontierPointIds}
          metric={heatmapMetric}
          onToggleMetric={onToggleHeatmapMetric}
          onSelectPairForOtherPlot={onSelectPairForOtherPlot}
          lang={lang}
          row2Labels={row2Labels}
          headerToggle={heatmapToggleButton}
        />
      );
    }

    return (
      <SingleCorrelationPlot
        allModels={allModels}
        scope={scope}
        dataSource={dataSource}
        imputationStep={imputationStep}
        frontierPointIds={frontierPointIds}
        metric={heatmapMetric}
        onToggleMetric={onToggleHeatmapMetric}
        activeRegression={activeRegression}
        polyDegree={polyDegree}
        loessSpan={loessSpan}
        xAxisDimIndex={xAxisDimIndex}
        yAxisDimIndex={yAxisDimIndex}
        onXAxisDimChange={onXAxisDimChange}
        onYAxisDimChange={onYAxisDimChange}
        onSwapAxes={onSwapAxes}
        lang={lang}
        row2Labels={row2Labels}
        onScrollToParagraph={onScrollToParagraph}
        headerToggle={heatmapToggleButton}
      />
    );
  };

  return (
    <div className="space-y-3">
      {/* Compact Controls Bar: Data source & regression model controls (rendered if not placed in header) */}
      {!hideHeaderControls && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-2 sm:px-4 sm:py-2.5 shadow-sm flex flex-wrap items-center justify-end gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <UnifiedImputationSlider
              step={imputationStep}
              onChange={handleImputationStepChange}
              lang={lang}
              mode={imputationMode}
              onOpenImputationMethodology={onOpenImputationMethodology}
              tooltipAlign="left"
            />
            <RegressionModelControls
              lang={lang}
              options={CORRELATION_REGRESSION_OPTIONS}
              regressionIndex={regressionIndex}
              onRegressionIndexChange={setRegressionIndex}
              polyDegree={polyDegree}
              onPolyDegreeChange={setPolyDegree}
              loessSpan={loessSpan}
              onLoessSpanChange={setLoessSpan}
              iconColorClass="text-rose-500"
              sliderAccentClass="accent-rose-500"
            />
          </div>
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
              step={imputationStep}
              onChange={handleImputationStepChange}
              lang={lang}
              mode={imputationMode}
              onOpenImputationMethodology={onOpenImputationMethodology}
              tooltipAlign="left"
              compact={true}
            />

            <RegressionModelControls
              lang={lang}
              options={CORRELATION_REGRESSION_OPTIONS}
              regressionIndex={regressionIndex}
              onRegressionIndexChange={setRegressionIndex}
              polyDegree={polyDegree}
              onPolyDegreeChange={setPolyDegree}
              loessSpan={loessSpan}
              onLoessSpanChange={setLoessSpan}
              iconColorClass="text-rose-500"
              sliderAccentClass="accent-rose-500"
            />
          </div>

          <div className="flex items-center gap-2.5 text-xs font-mono text-slate-600 dark:text-slate-400 ml-auto shrink-0">
            <span className="tabular-nums">
              {allModels.length} {lang === 'de' ? 'Modelle' : 'models'}
            </span>
            {(isScopeCustomized ||
              reasoningFilter !== 'all' ||
              weightsFilter !== 'all' ||
              imputationStep !== 9 ||
              regressionIndex !== DEFAULT_CORRELATION_REGRESSION_INDEX ||
              (activeRegression.id === 'polynomial' && polyDegree !== 2) ||
              (activeRegression.id === 'loess' && loessSpan !== 50)) && (
              <button
                type="button"
                onClick={() => {
                  onResetScope?.();
                  onReasoningFilterChange?.('all');
                  onWeightsFilterChange?.('all');
                  handleImputationStepChange(9);
                  setRegressionIndex(DEFAULT_CORRELATION_REGRESSION_INDEX);
                  setPolyDegree(2);
                  setLoessSpan(50);
                }}
                className="text-blue-600 dark:text-blue-400 hover:underline font-semibold cursor-pointer"
              >
                {lang === 'de' ? 'Zurücksetzen' : 'Reset'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Model Attribute Filters (standalone fallback only when controls are not elevated) */}
      {!hideHeaderControls && onReasoningFilterChange && onWeightsFilterChange && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 py-1.5 shadow-2xs flex flex-wrap items-center justify-between gap-2">
          <ModelAttributeFilterControls
            lang={lang}
            reasoningFilter={reasoningFilter}
            onReasoningFilterChange={onReasoningFilterChange}
            weightsFilter={weightsFilter}
            onWeightsFilterChange={onWeightsFilterChange}
            onNavigateToGlossaryTerm={onNavigateToGlossaryTerm}
            compact={true}
          />
          <div className="flex items-center gap-2 text-xs font-mono text-slate-600 dark:text-slate-400">
            <span className="tabular-nums">
              {allModels.length} {lang === 'de' ? 'Modelle' : 'models'}
            </span>
            {(reasoningFilter !== 'all' || weightsFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  onReasoningFilterChange('all');
                  onWeightsFilterChange('all');
                }}
                className="text-blue-600 dark:text-blue-400 hover:underline font-semibold cursor-pointer"
              >
                {lang === 'de' ? 'Zurücksetzen' : 'Reset'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* 2 CORRELATION PLOTS SIDE-BY-SIDE (Quadratic 1:1 Aspect Ratio) */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div
          ref={plot1PanelRef}
          className={`scroll-mt-24 rounded-2xl transition-shadow duration-300 ${
            highlightedPlot === 1 ? 'ring-2 ring-blue-500/80 ring-offset-2 ring-offset-slate-100 dark:ring-offset-slate-950' : ''
          }`}
        >
          {renderPlotPanel({
            mode: plot1Mode,
            onToggleMode: handleTogglePlot1Mode,
            heatmapMetric: plot1HeatmapMetric,
            onToggleHeatmapMetric: handleTogglePlot1Metric,
            xAxisDimIndex: plot1XDimIndex,
            yAxisDimIndex: plot1YDimIndex,
            onXAxisDimChange: setPlot1XDimIndex,
            onYAxisDimChange: setPlot1YDimIndex,
            onSwapAxes: handleSwapPlot1,
            onSelectPairForOtherPlot: handleSelectPairForPlot2,
          })}
        </div>

        <div
          ref={plot2PanelRef}
          className={`scroll-mt-24 rounded-2xl transition-shadow duration-300 ${
            highlightedPlot === 2 ? 'ring-2 ring-blue-500/80 ring-offset-2 ring-offset-slate-100 dark:ring-offset-slate-950' : ''
          }`}
        >
          {renderPlotPanel({
            mode: plot2Mode,
            onToggleMode: handleTogglePlot2Mode,
            heatmapMetric: plot2HeatmapMetric,
            onToggleHeatmapMetric: handleTogglePlot2Metric,
            xAxisDimIndex: plot2XDimIndex,
            yAxisDimIndex: plot2YDimIndex,
            onXAxisDimChange: setPlot2XDimIndex,
            onYAxisDimChange: setPlot2YDimIndex,
            onSwapAxes: handleSwapPlot2,
            onSelectPairForOtherPlot: handleSelectPairForPlot1,
          })}
        </div>
      </div>
    </div>
  );
});
