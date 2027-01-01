import React, { useState, useEffect, useMemo, useRef, useCallback, memo } from 'react';
import {
  ModelRecord,
  BenchmarkComponent,
  PriceFilter,
  ExplosionMode,
  ScoreMode,
  BenchmarkWeights,
  Row33Metadata,
} from '../types';
import {
  BENCHMARK_COMPONENTS,
  FINAL_SCORE_TOOLTIP_DESCRIPTION,
  RETIRED_TIMELINE_BENCHMARKS,
  formatSourceLinkHost,
  getBenchmarkCategoryLabel,
  resolveBenchmarkLeaderboardMeta,
  resolveBenchmarkSourceMeta,
} from '../data/benchmarks';
import { Language, TRANSLATIONS } from '../utils/i18n';
import { matchesSearchQuery } from '../utils/searchUtils';
import { createModelBreakdown } from '../utils/csvParser';
import { translateStoryline, useStorylineTranslations } from '../utils/storylineHelper';
import { BookOpen, Brain, Calendar, Check, Columns2, ExternalLink, EyeOff, Globe, Lock, LockOpen, Plug, Plus } from 'lucide-react';
import { Tooltip } from './Tooltip';
import { ChartExportMenu } from './ChartExportMenu';
import { ChartSvgDefs } from './chart/ChartSvgDefs';
import { isExplicitApiOrLegacyPriceMarker, roundCurrencyString, roundCurrencyTokensInText } from '../utils/priceFormat';
import { getSubscriptionBookingUrl } from '../data/subscriptionLinks';
import { LabPlanInfo } from '../types/pricingMonitor';
import { DEFAULT_LAB_PLANS } from '../data/pricingPlansFallback';
import { resolveModelStarterPriceRange } from '../utils/labMatrixPricing';
import { formatReleaseDateLocalized, getPreferredScrollBehavior } from '../utils/dateUtils';
import { toSafeHttpUrl } from '../utils/urlSafety';

interface ExplodedBarChartProps {
  models: ModelRecord[];
  activeBenchmarkId: string | null;
  activeCategoryIndex?: number;
  sortBy?: 'score' | 'date';
  scoreMode?: ScoreMode;
  benchmarkWeights?: BenchmarkWeights;
  isCustomWeighted?: boolean;
  explodedViewEnabled?: boolean;
  explosionMode?: ExplosionMode;
  onExplosionModeChange?: (mode: ExplosionMode) => void;
  fullExplosionEnabled?: boolean;
  onFullExplosionToggle?: () => void;
  searchFilter: string;
  selectedFamilies?: string[];
  selectedCompany?: string | null;
  lang: Language;
  onExplosionStateChange?: (isExplodedActive: boolean) => void;
  hoveredCategoryComp?: BenchmarkComponent | null;
  showAverageLine?: boolean;
  onToggleAverageLine?: () => void;
  barAverageMetrics?: {
    avg: number;
    aboveCount: number;
    belowCount: number;
    totalCount: number;
    isCategory: boolean;
  } | null;
  showAdvanced?: boolean;
  onToggleAdvanced?: () => void;
  priceFilter?: PriceFilter;
  onPriceFilterChange?: (filter: PriceFilter) => void;
  pricingPlans?: LabPlanInfo[];
  categoryNames?: string[];
  isPreTranslatedCategoryNames?: boolean;
  retiredCategoryNames?: string[];
  isPreTranslatedRetiredCategoryNames?: boolean;
  row33Meta?: Row33Metadata;
  onScrollToParagraph?: (targetId: string) => void;
  onNavigateToGlossaryTerm?: (termId?: string) => void;
  onSelectCompany?: (company: string) => void;
  compareSelectedIds?: string[] | null;
  onToggleCompareModel?: (modelId: string) => void;
  onOpenCompareView?: () => void;
}

/**
 * Mapping between benchmark component IDs and the corresponding explanation anchor IDs in 'How to read this'
 */
export const BENCHMARK_ANCHOR_MAP: Record<string, string> = {
  actCodeReason: 'note-col-d',
  nonHallucination: 'note-col-e',
  scienceKnowledge: 'note-col-f',
  integrity: 'note-col-g',
  medReasoning: 'note-col-h',
  excelAgent: 'note-col-i',
  trickQuestions: 'note-col-j',
  agenticWork: 'note-col-j',
  experimentingEngineering: 'note-col-j',
  engineering: 'note-col-j',
  experimenting: 'note-col-j',
  gdpx: 'note-col-j',
  econLegal: 'note-col-k',
  visionPlotOld: 'note-col-mmmu',
  trickQuestionsOld: 'note-col-simplebench',
};

interface HoveredSegmentInfo {
  comp: BenchmarkComponent;
  model: ModelRecord;
  points: number;
  raw: number;
}

/**
 * Formats a category score for single-category views.
 * For rescaled benchmarks (MMMU-Pro x²/100 and SimpleBench guessing-adjusted),
 * shows the transformed score alongside the raw percentage for full clarity.
 */
function formatRawCategoryScore(comp: BenchmarkComponent, raw: number, lang: Language): string {
  const transformed = Math.round(comp.transform(raw) * 10) / 10;
  const fmt = (val: number) =>
    Number.isInteger(val)
      ? val.toString()
      : lang === 'de'
      ? val.toFixed(1).replace('.', ',')
      : val.toFixed(1);
  if (comp.id === 'visionPlotOld' || comp.id === 'trickQuestionsOld') {
    const rawRounded = Math.round(raw * 10) / 10;
    if (Math.abs(transformed - rawRounded) >= 0.05) {
      return `${fmt(transformed)}% (${lang === 'de' ? 'Roh' : 'raw'}: ${fmt(rawRounded)}%)`;
    }
  }
  return `${fmt(transformed)}%`;
}

export const ExplodedBarChart: React.FC<ExplodedBarChartProps> = memo(({
  models,
  activeBenchmarkId,
  activeCategoryIndex = 0,
  sortBy = 'score',
  scoreMode = 'new',
  benchmarkWeights,
  isCustomWeighted = false,
  explodedViewEnabled = true,
  explosionMode,
  onExplosionModeChange,
  fullExplosionEnabled,
  onFullExplosionToggle,
  searchFilter,
  selectedFamilies = [],
  selectedCompany = null,
  lang,
  onExplosionStateChange,
  hoveredCategoryComp = null,
  showAverageLine = false,
  onToggleAverageLine,
  barAverageMetrics = null,
  showAdvanced = false,
  onToggleAdvanced,
  priceFilter = 'paid',
  onPriceFilterChange,
  pricingPlans = DEFAULT_LAB_PLANS,
  categoryNames,
  isPreTranslatedCategoryNames = false,
  retiredCategoryNames,
  isPreTranslatedRetiredCategoryNames = false,
  row33Meta,
  onScrollToParagraph,
  onNavigateToGlossaryTerm,
  onSelectCompany,
  compareSelectedIds = null,
  onToggleCompareModel,
  onOpenCompareView,
}) => {
  const t = TRANSLATIONS[lang];
  const dynamicStorylines = useStorylineTranslations();
  const formatDec = useCallback(
    (val: number, decimals = 1) =>
      lang === 'de' ? val.toFixed(decimals).replace('.', ',') : val.toFixed(decimals),
    [lang]
  );

  const isAllWeightsZero = useMemo(
    () =>
      scoreMode === 'new' &&
      isCustomWeighted &&
      Boolean(benchmarkWeights) &&
      Object.values(benchmarkWeights!).every((v) => v <= 0),
    [scoreMode, isCustomWeighted, benchmarkWeights]
  );

  // Explosion state: 'on' (an) | 'hover' (teils) | 'off' (aus)
  const currentExplosionMode: ExplosionMode =
    explosionMode ?? (fullExplosionEnabled ? 'on' : 'hover');

  // Active benchmark component if a single category is selected (1..9 active or 10 retired: SimpleBench)
  const activeComp =
    activeCategoryIndex >= 1 && activeCategoryIndex <= BENCHMARK_COMPONENTS.length
      ? BENCHMARK_COMPONENTS[activeCategoryIndex - 1]
      : activeCategoryIndex > BENCHMARK_COMPONENTS.length &&
        activeCategoryIndex <= BENCHMARK_COMPONENTS.length + RETIRED_TIMELINE_BENCHMARKS.length
      ? RETIRED_TIMELINE_BENCHMARKS[activeCategoryIndex - BENCHMARK_COMPONENTS.length - 1]
      : null;
  const isScienceKnowledge = false; // Spalte F ist nun ein Prozent-Score von 0 bis 100, läuft normal auf Standard-Y-Achse
  // When explosion is 'off', revert details area back to full score info unless a category is explicitly selected on the slider
  const displayedCategoryComp = currentExplosionMode === 'off'
    ? activeComp
    : (hoveredCategoryComp || activeComp);

  // Hovered bar tracked stably by model.id so animated re-sorting preserves hover focus
  const [hoveredModelId, setHoveredModelId] = useState<string | null>(null);
  const hoveredIndex = useMemo(() => {
    if (!hoveredModelId) return null;
    const idx = models.findIndex((m) => m.id === hoveredModelId);
    return idx >= 0 ? idx : null;
  }, [hoveredModelId, models]);
  const [hoveredSegment, setHoveredSegment] = useState<HoveredSegmentInfo | null>(null);


  // Persistent model & segment detail to keep showing the info even after the mouse leaves the bar
  const [persistentModel, setPersistentModel] = useState<ModelRecord | null>(null);
  const [persistentSegment, setPersistentSegment] = useState<HoveredSegmentInfo | null>(null);

  // Floating compact price / availability note & free API tooltip (content in state, x/y in ref + rAF for 0 re-renders on mousemove)
  const [priceTooltip, setPriceTooltip] = useState<{
    title: string;
    text: string;
    link?: string;
  } | null>(null);
  const priceTooltipRef = useRef<HTMLDivElement>(null);
  const pricePointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const priceRafRef = useRef<number | null>(null);
  const lastPointerTypeRef = useRef<'mouse' | 'touch' | 'pen'>('mouse');

  const applyPriceTooltipPosition = useCallback((x: number, y: number) => {
    const el = priceTooltipRef.current;
    if (!el) return;
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
    const nearLeft = x < 120;
    const nearRight = x > vw - 120;
    const nearTop = y < 88;
    const tx = nearLeft ? '0%' : nearRight ? '-100%' : '-50%';
    const ty = nearTop ? '0%' : '-100%';
    const leftPos = nearLeft
      ? Math.max(12, x - 12)
      : nearRight
        ? Math.min(vw - 12, x + 12)
        : x;
    const topPos = nearTop ? y + 22 : y - 14;
    el.style.left = `${leftPos}px`;
    el.style.top = `${topPos}px`;
    el.style.transform = `translate3d(${tx}, ${ty}, 0)`;
  }, []);

  const showPriceTooltip = useCallback((title: string, text: string, x: number, y: number) => {
    pricePointerRef.current = { x, y };
    setPriceTooltip((prev) =>
      prev && prev.title === title && prev.text === text
        ? prev
        : { title, text }
    );
    applyPriceTooltipPosition(x, y);
  }, [applyPriceTooltipPosition]);

  const movePriceTooltip = useCallback(
    (x: number, y: number) => {
      pricePointerRef.current = { x, y };
      if (priceRafRef.current !== null) return;
      priceRafRef.current = requestAnimationFrame(() => {
        priceRafRef.current = null;
        applyPriceTooltipPosition(pricePointerRef.current.x, pricePointerRef.current.y);
      });
    },
    [applyPriceTooltipPosition]
  );

  const hidePriceTooltip = useCallback(() => {
    setPriceTooltip(null);
  }, []);

  useEffect(() => {
    if (priceTooltip) {
      applyPriceTooltipPosition(pricePointerRef.current.x, pricePointerRef.current.y);
    }
  }, [priceTooltip, applyPriceTooltipPosition]);

  useEffect(() => {
    if (!priceTooltip) return;
    const handleOutsidePointerDown = (e: PointerEvent) => {
      if (e.pointerType !== 'touch' && e.pointerType !== 'pen') return;
      if (priceTooltipRef.current && priceTooltipRef.current.contains(e.target as Node)) return;
      setPriceTooltip(null);
    };
    document.addEventListener('pointerdown', handleOutsidePointerDown, true);
    return () => {
      document.removeEventListener('pointerdown', handleOutsidePointerDown, true);
    };
  }, [priceTooltip]);

  useEffect(() => {
    return () => {
      if (priceRafRef.current !== null) cancelAnimationFrame(priceRafRef.current);
    };
  }, []);

  // Horizontal scroll container reference, SVG ref for interactive reference line dragging, and direct badge DOM ref
  const chartScrollRef = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const refLineBadgeGroupRef = useRef<SVGGElement>(null);
  const refLineBadgeBoundsRef = useRef<{ minX: number; maxX: number } | null>(null);
  const [customRefLineVal, setCustomRefLineVal] = useState<number | null>(null);
  const [isDraggingRefLine, setIsDraggingRefLine] = useState<boolean>(false);

  const syncRefLineBadgePosition = useCallback((scrollLeft: number) => {
    const group = refLineBadgeGroupRef.current;
    const bounds = refLineBadgeBoundsRef.current;
    if (!group || !bounds) return;
    const clampedX = Math.max(bounds.minX, Math.min(bounds.maxX, Math.max(bounds.minX, scrollLeft + 12)));
    group.setAttribute('transform', `translate(${clampedX}, 0)`);
  }, []);

  useEffect(() => {
    const el = chartScrollRef.current;
    if (!el) return;
    const onNativeWheel = (e: WheelEvent) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        const maxScroll = el.scrollWidth - el.clientWidth;
        if (maxScroll > 0) {
          if ((e.deltaY > 0 && el.scrollLeft < maxScroll - 1) || (e.deltaY < 0 && el.scrollLeft > 1)) {
            el.scrollLeft += e.deltaY;
            e.preventDefault();
          }
        }
      }
    };
    el.addEventListener('wheel', onNativeWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onNativeWheel);
    };
  }, []);

  // Floating top-right chart controls (Explosion + Ø Schnitt): appear on chart/bar hover or tap and stay reachable
  const [showExplosionOverlay, setShowExplosionOverlay] = useState<boolean>(false);
  const explosionHideTimerRef = useRef<number | null>(null);
  const isHoveringExplosionRef = useRef<boolean>(false);
  const hasExplosionControl = Boolean(
    activeCategoryIndex === 0 && onExplosionModeChange && !isAllWeightsZero
  );
  const hasAverageControl = Boolean(barAverageMetrics !== null && onToggleAverageLine);
  const hasChartOverlayControls = models.length > 0 && !isAllWeightsZero;

  const revealExplosionOverlay = useCallback(() => {
    if (!hasChartOverlayControls) return;
    if (explosionHideTimerRef.current !== null) {
      window.clearTimeout(explosionHideTimerRef.current);
      explosionHideTimerRef.current = null;
    }
    setShowExplosionOverlay(true);
  }, [hasChartOverlayControls]);

  const scheduleHideExplosionOverlay = useCallback((delayMs = 2200) => {
    if (isHoveringExplosionRef.current) return;
    if (explosionHideTimerRef.current !== null) {
      window.clearTimeout(explosionHideTimerRef.current);
    }
    explosionHideTimerRef.current = window.setTimeout(() => {
      explosionHideTimerRef.current = null;
      if (!isHoveringExplosionRef.current) {
        setShowExplosionOverlay(false);
      }
    }, delayMs);
  }, []);

  useEffect(() => {
    return () => {
      if (explosionHideTimerRef.current !== null) {
        window.clearTimeout(explosionHideTimerRef.current);
      }
    };
  }, []);

  // Reset persistent bar info when switching categories, scoreMode, or when explosion is set to 'off'
  useEffect(() => {
    setPersistentModel(null);
    setPersistentSegment(null);
    setHoveredSegment(null);
    setPriceTooltip(null);
    if (!hasChartOverlayControls) {
      setShowExplosionOverlay(false);
    }
  }, [activeCategoryIndex, hoveredCategoryComp, scoreMode, currentExplosionMode, hasChartOverlayControls]);

  // Reset custom comparison line back to exact average when toggled off or when axis/category changes
  useEffect(() => {
    if (!showAverageLine) {
      setCustomRefLineVal(null);
      setIsDraggingRefLine(false);
    }
  }, [showAverageLine]);

  useEffect(() => {
    setCustomRefLineVal(null);
  }, [activeCategoryIndex, scoreMode]);

  // Smooth scroll down to "How to read this" section at the exact anchor explaining this category
  const scrollToCategoryExplanation = (compOrId: BenchmarkComponent | string) => {
    const compId = typeof compOrId === 'string' ? compOrId : compOrId.id;
    const anchorId = BENCHMARK_ANCHOR_MAP[compId] || (compId.startsWith('note-') ? compId : 'final-scores-section');
    if (onScrollToParagraph) {
      onScrollToParagraph(anchorId);
    } else {
      const container = document.getElementById('csv-notes-section');
      if (container) {
        container.scrollIntoView({ behavior: getPreferredScrollBehavior(), block: 'start' });
      }
      const doScrollToTarget = () => {
        const el = document.getElementById(anchorId) || document.getElementById('final-scores-section');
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
    }
  };

  // Score details for default banner state & Row 2 fallback (synchronized with ScoreSlider popup descriptions)
  const currentScoreInfo = useMemo(() => {
    const isDe = lang === 'de';
    if (isCustomWeighted) {
      const hasSimpleBench = (benchmarkWeights?.trickQuestionsOld ?? 0) > 0;
      return {
        name: isDe ? 'Finale Punktzahl (Personalisiert)' : 'Final Score (Personalized)',
        color: '#10B981', // Emerald
        badgeLabel: isDe
          ? hasSimpleBench
            ? '9 Benchmarks + SimpleBench'
            : '9 Benchmarks (Gewichtet)'
          : hasSimpleBench
          ? '9 Benchmarks + SimpleBench'
          : '9 Benchmarks (Weighted)',
        description: isDe
          ? 'Personalisierte Finale Punktzahl mit Ihren individuellen Faktor-Gewichtungen in Echtzeit.'
          : 'Personalized Final Score recalculated in real time using your custom factor weights.',
        targetId: 'note-col-m',
      };
    }
    return {
      name: isDe ? 'Finale Punktzahl' : 'Final Score',
      color: '#10B981', // Emerald
      badgeLabel: '9 Benchmarks',
      description: isDe ? FINAL_SCORE_TOOLTIP_DESCRIPTION.de : FINAL_SCORE_TOOLTIP_DESCRIPTION.en,
      targetId: 'note-col-m',
    };
  }, [lang, isCustomWeighted]);

  // Fixed 0–100 Y-axis scale across composite scores & benchmarks; for Integrity, default lower bound is 50 unless displayed models drop below 50
  const maxAxisScore = 100;
  const minAxisScore = useMemo(() => {
    if (activeComp?.id !== 'integrity') return 0;
    const vals = models
      .map((m) => m.rawScores[activeComp.key])
      .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
    if (vals.length === 0) return 50;
    const minVal = Math.min(...vals);
    if (minVal >= 50) return 50;
    if (minVal >= 30) return Math.floor(minVal / 10) * 10;
    if (minVal >= 20) return 20;
    return 0;
  }, [activeComp, models]);
  const axisSpan = Math.max(1, maxAxisScore - minAxisScore);
  const topPadding = activeComp ? 46 : 62; // Compact headroom for hovered favicon, price & free-API globe without excess whitespace
  const bottomPadding = 200; // Generous space below baseline for rotated model names with badges without clipping
  const availablePlotHeight = 253; // Preserves consistent vertical bar scale across modes
  const chartHeight = topPadding + availablePlotHeight + bottomPadding;
  const baselineY = topPadding + availablePlotHeight;

  const barWidth = 26;
  const barGap = 12;
  const totalBarSlot = barWidth + barGap; // 38px
  // Dynamically size left margin to fit the first rotated (-52°) model names & Y-axis ticks without wasting mobile width
  const marginLeft = useMemo(() => {
    const minAxisMargin = activeComp ? 50 : 46;
    const needed = models.slice(0, 4).reduce((maxNeeded, m, idx) => {
      const labelText = `${m.displayName}${m.isNew ? (lang === 'de' ? ' ✦ NEU' : ' ✦ NEW') : ''}`;
      const estWidth = labelText.length * 8.0 + 10;
      const leftOverhang = estWidth * 0.62 - (idx * totalBarSlot + barWidth / 2);
      return Math.max(maxNeeded, leftOverhang + 12);
    }, minAxisMargin);
    return Math.round(Math.max(minAxisMargin, Math.min(148, needed)));
  }, [models, lang, activeComp, totalBarSlot, barWidth]);
  // Give Integrity extra right room so the dashed 75% line extends past the bars for cleaner right-aligned labels
  const marginRight = activeComp?.id === 'integrity' ? 148 : 36;
  const calculatedWidth = marginLeft + models.length * totalBarSlot + marginRight;
  const chartWidth = Math.max(380, calculatedWidth);

  // Height formula strictly proportional to axis span
  const scaleY = (val: number) => {
    return (Math.max(0, val) / axisSpan) * availablePlotHeight;
  };

  const getYPosForVal = (val: number): number => {
    return baselineY - scaleY(Math.max(0, val - minAxisScore));
  };

  // Determine if a model matches the search/family filters (multi-select & boolean search supported)
  const isModelHighlighted = (model: ModelRecord): boolean => {
    const targetText = `${model.displayName} ${model.name} ${model.companyName} ${model.creatorClean} ${model.creator || ''}`;
    const matchesSearch = matchesSearchQuery(searchFilter, targetText);

    const matchesFamilies =
      selectedFamilies.length === 0 ||
      selectedFamilies.some((fam) => {
        const famLow = fam.toLowerCase();
        return (
          model.displayName.toLowerCase().includes(famLow) ||
          model.name.toLowerCase().includes(famLow) ||
          model.companyName.toLowerCase().includes(famLow) ||
          model.creatorClean.toLowerCase().includes(famLow) ||
          Boolean(model.creator && model.creator.toLowerCase().includes(famLow))
        );
      });

    const matchesCompany =
      !selectedCompany ||
      model.companyName.toLowerCase() === selectedCompany.toLowerCase() ||
      model.creatorClean.toLowerCase().includes(selectedCompany.toLowerCase()) ||
      Boolean(model.creator && model.creator.toLowerCase().includes(selectedCompany.toLowerCase()));

    return Boolean(matchesSearch && matchesFamilies && matchesCompany);
  };

  const hasActiveHighlight =
    searchFilter.trim().length > 0 || selectedFamilies.length > 0 || selectedCompany !== null;

  // Only depend on hoveredIndex for layout/collision calculations when hover-explosion actually moves bars
  const layoutHoveredIndex =
    currentExplosionMode === 'hover' && explodedViewEnabled && !activeComp ? hoveredIndex : null;

  // Is a bar exploded?
  // an: wie bisher, alle balken werden forciert explodiert dargestellt
  // teils: wie das bisherige aus, nur Balken unter dem Mauszeiger und die benachbarten explodieren
  // aus: Balken explodieren auch bei Mausberührung nicht
  const isExploded = (index: number) => {
    if (currentExplosionMode === 'on') return true;
    if (currentExplosionMode === 'off') return false;
    // 'hover' mode
    if (layoutHoveredIndex === null) return false;
    return (
      index === layoutHoveredIndex ||
      index === layoutHoveredIndex - 1 ||
      index === layoutHoveredIndex + 1
    );
  };

  const handleMouseEnter = (index: number) => {
    if (isDraggingRefLine) return;
    revealExplosionOverlay();
    const m = models[index];
    if (m) {
      setHoveredModelId(m.id);
    }
    if (m && currentExplosionMode !== 'off') {
      setPersistentModel(m);
      const benchmarkDivisor = 7.0;
      if (activeComp) {
        const raw = m.rawScores[activeComp.key] ?? 0;
        const breakdown = m.breakdown.find((b) => b.id === activeComp.id);
        const pts = breakdown?.pointsContribution ?? (activeComp.transform(raw) / benchmarkDivisor);
        const segInfo: HoveredSegmentInfo = {
          comp: activeComp,
          model: m,
          points: pts,
          raw,
        };
        setHoveredSegment(segInfo);
        setPersistentSegment(segInfo);
      } else {
        // Multi-Kategorie Modus: Falls bereits ein Segment vorgewählt war, auf das neue Modell übertragen
        if (persistentSegment) {
          const comp = persistentSegment.comp;
          const breakdown = m.breakdown.find((b) => b.id === comp.id);
          const raw = breakdown?.rawValue ?? m.rawScores[comp.key] ?? 0;
          const pts = breakdown?.pointsContribution ?? (comp.transform(raw) / benchmarkDivisor);
          const segInfo: HoveredSegmentInfo = {
            comp,
            model: m,
            points: pts,
            raw,
          };
          setHoveredSegment(segInfo);
          setPersistentSegment(segInfo);
        }
      }
    }
    if (onExplosionStateChange) {
      onExplosionStateChange(currentExplosionMode === 'on' || currentExplosionMode === 'hover');
    }
  };

  const handleMouseLeave = (modelId?: string) => {
    if (typeof modelId === 'string') {
      setHoveredModelId((prev) => (prev === modelId ? null : prev));
    } else {
      setHoveredModelId(null);
      scheduleHideExplosionOverlay(2200);
    }
    setHoveredSegment(null);
    setPriceTooltip(null);
    // Behalte persistentModel und persistentSegment nur bei, wenn Explosion aktiv ist
    if (currentExplosionMode === 'off') {
      setPersistentModel(null);
      setPersistentSegment(null);
    }
    if (onExplosionStateChange) {
      onExplosionStateChange(currentExplosionMode === 'on');
    }
  };

  const hoveredModel = hoveredIndex !== null ? models[hoveredIndex] : null;
  const resolvedPersistentModel = persistentModel
    ? models.find((m) => m.id === persistentModel.id) ?? persistentModel
    : null;
  const displayedModel = currentExplosionMode === 'off' ? hoveredModel : (hoveredModel || resolvedPersistentModel);
  const displayedSegment = currentExplosionMode === 'off' ? null : (hoveredSegment || persistentSegment);
  const hasRawCoverageInDataset = useMemo(
    () =>
      models.some(
        (m) =>
          m.unimputedScores &&
          BENCHMARK_COMPONENTS.some((c) => typeof m.unimputedScores?.[c.key] === 'number')
      ),
    [models]
  );

  // Grid tick lines matching active axis bounds (step 10 when Integrity starts >= 30, step 20 otherwise)
  const yTicks = useMemo(() => {
    const step = minAxisScore >= 30 ? 10 : 20;
    const ticks: number[] = [];
    for (let v = minAxisScore; v <= maxAxisScore; v += step) {
      ticks.push(v);
    }
    if (ticks[ticks.length - 1] !== maxAxisScore) ticks.push(maxAxisScore);
    return ticks;
  }, [minAxisScore, maxAxisScore]);

  // Regional pattern fill for unexploded bars:
  // Dynamically colors each bar strictly matching the flag of the LLM creator (from CSV lookup table / model metadata):
  // - 🇸🇬 Singapore: Red & White halves with crescent and 5 stars (Agnes / Sapiens AI)
  // - 🇨🇳 China: Red with yellow star & sickle
  // - 🇫🇷 France / Europe: Classic Tricolore (Blue-White-Red)
  // - 🇰🇷 South Korea: White with central Taegeuk & black trigrams
  // - 🇪🇸 Spain: Red-Yellow-Red horizontal stripes with coat of arms
  // - 🇨🇦 Canada: Red-White-Red vertical stripes with red maple leaf
  // - 🇩🇪 Germany: Black-Red-Gold horizontal stripes
  // - 🇺🇸 USA & default: Blue with white stars
  const getCountryBarFill = (model: ModelRecord): string => {
    const flag = model.flag || '';
    const norm = (model.creatorClean + ' ' + model.companyName + ' ' + model.displayName).toLowerCase();

    // 1. Singapore (🇸🇬) - e.g. Agnes / Sapiens AI
    if (
      flag.includes('🇸🇬') ||
      norm.includes('agnes') ||
      norm.includes('sapiens') ||
      norm.includes('singapore')
    ) {
      return 'url(#pattern-singapore)';
    }

    // 2. China (🇨🇳) - e.g. DeepSeek, Alibaba/Qwen, Kimi, MiniMax, Xiaomi, StepFun, GLM
    if (
      flag.includes('🇨🇳') ||
      norm.includes('alibaba') ||
      norm.includes('deepseek') ||
      norm.includes('z.ai') ||
      norm.includes('z ai') ||
      norm.includes('glm') ||
      norm.includes('moonshot') ||
      norm.includes('kimi') ||
      norm.includes('xiaomi') ||
      norm.includes('mimo') ||
      norm.includes('stepfun') ||
      norm.includes('minimax') ||
      norm.includes('inclusion') ||
      norm.includes('baidu') ||
      norm.includes('longcat') ||
      norm.includes('china mobile') ||
      norm.includes('nex agi')
    ) {
      return 'url(#pattern-china)';
    }

    // 3. France / Europe (🇫🇷, 🇪🇺) - e.g. Mistral AI
    if (
      flag.includes('🇫🇷') ||
      flag.includes('🇪🇺') ||
      norm.includes('mistral')
    ) {
      return 'url(#pattern-france)';
    }

    // 4. South Korea (🇰🇷) - e.g. Motif Technologies, Upstage (Solar)
    if (
      flag.includes('🇰🇷') ||
      norm.includes('motif') ||
      norm.includes('upstage') ||
      norm.includes('solar')
    ) {
      return 'url(#pattern-korea)';
    }

    // 5. Spain (🇪🇸) - e.g. Multiverse Computing (Quasar)
    if (
      flag.includes('🇪🇸') ||
      norm.includes('multiverse') ||
      norm.includes('quasar')
    ) {
      return 'url(#pattern-spain)';
    }

    // 6. Canada (🇨🇦) - e.g. Cohere (Command A+)
    if (
      flag.includes('🇨🇦') ||
      norm.includes('cohere') ||
      norm.includes('command a')
    ) {
      return 'url(#pattern-canada)';
    }

    // 7. Germany (🇩🇪) - e.g. DeepL SE
    if (
      flag.includes('🇩🇪') ||
      norm.includes('deepl') ||
      norm.includes('linguee')
    ) {
      return 'url(#pattern-germany)';
    }

    // 8. UAE (🇦🇪) - e.g. MBZUAI / Institute of Foundation Models (Jais, K2 Think)
    if (
      flag.includes('🇦🇪') ||
      norm.includes('mbzuai') ||
      norm.includes('institute of foundation models') ||
      norm.includes('k2 think') ||
      norm.includes('jais') ||
      norm.includes('uae')
    ) {
      return 'url(#pattern-uae)';
    }

    // 9. USA (🇺🇸) & Default
    return 'url(#pattern-usa)';
  };

  // Parses language-matched pricing cell: Col T in DE (€) or Col U in EN ($), or availability note
  interface PriceColInfo {
    type: 'price' | 'note' | 'none';
    text: string;
    displayPrice?: string;
    planName?: string;
    tooltipTitle: string;
    tooltipText: string;
  }

  const getPriceColInfo = (
    raw: string | undefined,
    expectedRegion: 'de' | 'us' = lang === 'de' ? 'de' : 'us',
    modelForStarter?: ModelRecord
  ): PriceColInfo => {
    const isDe = lang === 'de';
    const buildStarterPriceInfo = (): PriceColInfo => {
      if (!modelForStarter || modelForStarter.isApiOnlyOrArchived) {
        return { type: 'none', text: '', tooltipTitle: '', tooltipText: '' };
      }
      const starter = resolveModelStarterPriceRange(
        modelForStarter,
        pricingPlans,
        expectedRegion === 'de' ? 'de' : 'en'
      );
      if (!starter) {
        return { type: 'none', text: '', tooltipTitle: '', tooltipText: '' };
      }
      const amountOnly = starter.price.replace(/[€$]/g, '').trim();
      const priceLine =
        expectedRegion === 'de'
          ? (isDe ? `${amountOnly} € / Monat` : `€${amountOnly} / month`)
          : (isDe ? `${amountOnly} $ / Monat` : `$${amountOnly} / month`);
      const starterDesc = isDe
        ? `\nkostenlos nutzbar; höhere Limits im ${starter.planName}-Abo`
        : `\nfree to use; higher limits with ${starter.planName}`;
      return {
        type: 'price',
        text: starter.price,
        displayPrice: starter.price,
        planName: starter.planName,
        tooltipTitle:
          expectedRegion === 'de'
            ? (isDe ? 'Chatzugriff in DE (Gratis + Starter-Abo)' : 'Chat access in DE (Free + Starter Plan)')
            : (isDe ? 'Chatzugriff in US (Gratis + Starter-Abo)' : 'Chat access in US (Free + Starter Plan)'),
        tooltipText: `${priceLine}${starterDesc}`,
      };
    };

    if (!raw) return buildStarterPriceInfo();
    if (isExplicitApiOrLegacyPriceMarker(raw)) {
      return { type: 'none', text: '', tooltipTitle: '', tooltipText: '' };
    }
    const clean = roundCurrencyTokensInText(raw.trim());
    if (!clean || clean === '-' || clean.toLowerCase() === 'n/a' || clean.toLowerCase().includes('abokosten') || clean.toLowerCase().includes('monthly cost')) {
      return buildStarterPriceInfo();
    }

    const buildRangeSuffix = (amountOnly: string): string => {
      if (!/[-–—]/.test(amountOnly)) return '';
      const nums =
        amountOnly
          .match(/\d+/g)
          ?.map((n) => parseInt(n, 10))
          .filter((n) => Number.isFinite(n)) || [];
      const minVal = nums.length > 0 ? Math.min(...nums) : 0;
      const maxVal = nums.length > 0 ? Math.max(...nums) : 0;
      if (minVal === 0 && maxVal > 0) {
        return isDe
          ? '\nkostenlos nutzbar; höhere Limits im Starter-Abo'
          : '\nfree to use; higher limits in starter plan';
      }
      // High-tier flagship plans (>= 80) vary by capacity/usage tier rather than 1-year discount
      if (minVal >= 80 || maxVal >= 90) {
        return isDe
          ? '\nje nach Abo-Stufe / Nutzungslimit'
          : '\ndepending on plan tier / usage limit';
      }
      return isDe
        ? '\nbei Zahlung für 1 Jahr vs. monatlicher Zahlung'
        : '\nif paid for 1 year vs. if paid monthly';
    };

    if (clean.includes('€')) {
      const compactPrice = roundCurrencyString(clean.replace(/\s*€/g, '€'));
      const amountOnly = compactPrice.replace(/€/g, '').trim();
      const priceLine = isDe ? `${amountOnly} € / Monat` : `€${amountOnly} / month`;
      const rangeSuffix = buildRangeSuffix(amountOnly);
      return {
        type: 'price',
        text: compactPrice,
        displayPrice: compactPrice,
        tooltipTitle: isDe ? 'Chatzugriff in DE' : 'Chat access in DE',
        tooltipText: `${priceLine}${rangeSuffix}`,
      };
    }

    if (clean.includes('$')) {
      const compactPrice = roundCurrencyString(clean.replace(/\s*\$/g, '$').replace(/\$\s+/g, '$'));
      const amountOnly = compactPrice.replace(/\$/g, '').trim();
      const priceLine = isDe ? `${amountOnly} $ / Monat` : `$${amountOnly} / month`;
      const rangeSuffix = buildRangeSuffix(amountOnly);
      return {
        type: 'price',
        text: compactPrice,
        displayPrice: compactPrice,
        tooltipTitle: isDe ? 'Chatzugriff in US' : 'Chat access in US',
        tooltipText: `${priceLine}${rangeSuffix}`,
      };
    }

    return {
      type: 'note',
      text: clean,
      tooltipTitle: expectedRegion === 'us'
        ? (isDe ? 'Verfügbarkeit US / Hinweis' : 'US Availability / Notice')
        : (isDe ? 'Verfügbarkeit / Hinweis' : 'Availability / Notice'),
      tooltipText: clean,
    };
  };

  // Determine if a company's favicon needs stronger zoom to eliminate excess whitespace
  const isZoomedCompany = (model: ModelRecord): boolean => {
    const norm = (model.companyName + ' ' + model.creatorClean + ' ' + model.displayName).toLowerCase();
    return (
      norm.includes('google') ||
      norm.includes('anthropic') ||
      norm.includes('openai') ||
      norm.includes('chatgpt') ||
      norm.includes('gpt') ||
      norm.includes('meta')
    );
  };

  // Format Month + 2-digit Year (e.g. "Sep 26") for bar top display when sorted by date
  // Strictly displays ONLY Month and 2-digit Year, NEVER the day and NEVER the point score!
  const formatMonthYearShort = (dateStr: string | undefined): string => {
    if (!dateStr) return '';
    const clean = dateStr.trim();
    const monthsEn = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthsDe = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
    const monthList = lang === 'de' ? monthsDe : monthsEn;

    // 1. Try ISO date YYYY-MM-DD or YYYY-MM
    const isoMatch = clean.match(/^(\d{4})-(\d{1,2})/);
    if (isoMatch) {
      const year2 = isoMatch[1].slice(-2);
      const monthNum = parseInt(isoMatch[2], 10);
      if (monthNum >= 1 && monthNum <= 12) {
        return `${monthList[monthNum - 1]} ${year2}`;
      }
    }

    // 2. Try text formats with month word and 2/4 digit year: e.g. "Google Sept 26", "Sep 2026", "Oct 24"
    const textMatch = clean.match(/(Jan|Feb|Mär|Mar|Apr|Mai|May|Jun|Jul|Aug|Sep|Sept|Okt|Oct|Nov|Dez|Dec)[a-z]*[\s./\-_]*(\d{2,4})/i);
    if (textMatch) {
      const monthMap: Record<string, number> = {
        jan: 1, feb: 2, mär: 3, mar: 3, apr: 4, mai: 5, may: 5,
        jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, okt: 10, oct: 10,
        nov: 11, dez: 12, dec: 12
      };
      const mNum = monthMap[textMatch[1].toLowerCase()] || 1;
      const year2 = textMatch[2].slice(-2);
      return `${monthList[mNum - 1]} ${year2}`;
    }

    // Fallback: If split by hyphen
    const parts = clean.split('-');
    if (parts.length >= 2) {
      const year2 = parts[0].slice(-2);
      const monthNum = parseInt(parts[1], 10);
      if (monthNum >= 1 && monthNum <= 12) {
        return `${monthList[monthNum - 1]} ${year2}`;
      }
    }

    return '';
  };

  // Format X-axis label without country flag, but with 💲 and prominent ✦ NEU/NEW badge
  const formatAxisLabel = (model: ModelRecord): string => {
    let label = model.displayName;
    if (model.isNew && !label.includes('✦') && !label.includes('★') && !label.includes('NEW')) {
      label += lang === 'de' ? ' ✦ NEU' : ' ✦ NEW';
    }
    if (model.isPaid && !label.includes('💲')) label += ' 💲';
    return label;
  };

  // Precompute bar geometry & collision-free price/note label positions so adjacent price ranges never overlap
  const barLayouts = useMemo(() => {
    const placedLabels: Array<{ leftX: number; rightX: number; y: number }> = [];
    return models.map((model, index) => {
      const barX = marginLeft + index * totalBarSlot;
      const barCenterX = barX + barWidth / 2;
      const exploded = isExploded(index);
      const isLayoutHovered = layoutHoveredIndex === index;
      const highlighted = isModelHighlighted(model);

      const catRaw = activeComp ? (model.rawScores[activeComp.key] ?? 0) : 0;
      const catVal = activeComp ? activeComp.transform(catRaw) : 0;
      const catBreakdown = activeComp ? model.breakdown.find((b) => b.id === activeComp.id) : null;
      const catPoints =
        catBreakdown?.pointsContribution ??
        (activeComp ? catVal / 7.0 : 0);

      const score =
        activeCategoryIndex === 0
          ? (model.scoreNew ?? model.scoreNewReported ?? model.score)
          : (model.score ?? model.scoreNewReported ?? model.scoreNewCalculated);

      const isFutureModel = Boolean(model.isFuture);
      const hasFutureEstimatedScore =
        isFutureModel &&
        (activeComp
          ? model.rawScores[activeComp.key] !== null &&
            model.rawScores[activeComp.key] !== undefined
          : typeof score === 'number' && score > 0);
      const effectiveExploded = isFutureModel && !hasFutureEstimatedScore ? false : exploded;

      let totalBarHeight: number;
      let barTopY: number;
      let barBottomY: number;
      let barCenterY: number;

      if (isFutureModel && !hasFutureEstimatedScore) {
        totalBarHeight = (36 / 100) * availablePlotHeight;
        barTopY = baselineY - totalBarHeight;
        barBottomY = baselineY;
        barCenterY = baselineY - totalBarHeight / 2;
      } else if (activeComp) {
        totalBarHeight = scaleY(Math.max(0, catVal - minAxisScore));
        barTopY = baselineY - totalBarHeight;
        barBottomY = baselineY;
        barCenterY = baselineY - totalBarHeight / 2;
      } else {
        totalBarHeight = scaleY(Math.max(0, score - minAxisScore));
        barTopY = baselineY - totalBarHeight;
        barBottomY = baselineY;
        barCenterY = baselineY - totalBarHeight / 2;
      }

      const explosionGap = !effectiveExploded
        ? 0
        : isLayoutHovered
        ? 2.5
        : currentExplosionMode === 'on'
        ? 2.2
        : 1.8;

      const effectiveBreakdown =
        isFutureModel && !hasFutureEstimatedScore
          ? []
          : activeCategoryIndex === 0
          ? createModelBreakdown(model.rawScores, score, scoreMode, benchmarkWeights)
          : model.breakdown;

      const visibleBreakdown =
        scoreMode === 'new' && isCustomWeighted
          ? effectiveBreakdown.filter((comp) => comp.pointsContribution > 0.004)
          : effectiveBreakdown;

      let currentOffset = 0;
      const segments = visibleBreakdown.map((comp, segIdx) => {
        const segHeight = scaleY(comp.pointsContribution);
        const gapOffset = effectiveExploded ? segIdx * explosionGap : 0;
        const segY = baselineY - (currentOffset + segHeight + gapOffset);
        currentOffset += segHeight;
        return {
          comp,
          segHeight,
          segY,
        };
      });

      const topSegment = segments[segments.length - 1];
      if (!activeComp && (!isFutureModel || hasFutureEstimatedScore)) {
        barTopY = effectiveExploded && topSegment ? topSegment.segY : (baselineY - totalBarHeight);
      }

      const activeRegionPriceRaw = lang === 'de' ? model.priceDeMonthly : model.priceUsMonthly;
      const priceInfo = getPriceColInfo(
        activeRegionPriceRaw,
        lang === 'de' ? 'de' : 'us',
        isFutureModel ? undefined : model
      );
      const isBelowBar = catRaw < 0 && isScienceKnowledge;
      let basePriceY = barTopY - 8;
      if (activeComp && totalBarHeight < 36) {
        const logoY = Math.max(24, barTopY - 18);
        basePriceY = logoY - 18;
      } else if (isBelowBar) {
        basePriceY = sortBy === 'date' ? barBottomY + 28 : barBottomY + 16;
      } else if (exploded && isLayoutHovered) {
        const logoY = Math.max(26, barTopY - 26);
        basePriceY = logoY - 24;
      } else if (exploded && !isLayoutHovered) {
        const logoY = Math.max(20, barTopY - 22);
        basePriceY = logoY - 18;
      } else if (sortBy === 'date') {
        basePriceY = barTopY - 20;
      }

      const displayPrice = priceInfo.displayPrice || '';
      const isLongPrice = displayPrice.length >= 5;
      const priceFontSize = isLongPrice ? 13 : 14;
      const charAdvance = isLongPrice ? priceFontSize * 0.56 : priceFontSize * 0.6;
      const textWidth = displayPrice.length * charAdvance;

      const isBlind = Boolean(model.isBlind || model.rawScores?.visionPlotOld === 0);
      const showFreeApiGlobe = Boolean(model.isFreeApi);

      // Always keep price/note, free-API globe, and text-only (blind) icon horizontally centered
      // directly above their bar, stacking vertically when multiple are present so they never collide.
      const priceX = barCenterX;
      const globeX = barCenterX;
      const blindX = barCenterX;

      let priceY = basePriceY;
      let globeY = basePriceY;
      let blindY = basePriceY;

      const placeBox = (startY: number, leftX: number, rightX: number, minY: number, step: number): number => {
        let y = startY;
        if (isBelowBar) {
          while (
            placedLabels.some(
              (p) =>
                Math.abs(y - p.y) < step &&
                leftX - 3 < p.rightX &&
                rightX + 3 > p.leftX
            )
          ) {
            y += step;
          }
        } else {
          while (
            y > minY &&
            placedLabels.some(
              (p) =>
                Math.abs(y - p.y) < step &&
                leftX - 3 < p.rightX &&
                rightX + 3 > p.leftX
            )
          ) {
            y -= step;
          }
          if (y < minY) y = minY;
        }
        placedLabels.push({ leftX, rightX, y });
        return y;
      };

      const hasPriceOrNote = priceInfo.type !== 'none';
      const showFutureBadge =
        isFutureModel &&
        ((sortBy === 'date' && Boolean(model.releaseDate)) || !hasFutureEstimatedScore);

      // Reserve the date/placeholder badge above Future bars only when actually rendered (no ~score numbers above bars)
      const futureBadgeMinY = 14 + (hasPriceOrNote ? 16 : 0) + (showFreeApiGlobe ? 17 : 0);
      const futureBadgeY = showFutureBadge
        ? Math.max(
            futureBadgeMinY,
            activeCategoryIndex === 0 && effectiveExploded
              ? (isLayoutHovered ? Math.max(26, barTopY - 26) : Math.max(18, barTopY - 22)) - 17
              : barTopY - 8
          )
        : basePriceY;

      if (showFutureBadge) {
        placedLabels.push({ leftX: barCenterX - 15, rightX: barCenterX + 15, y: futureBadgeY });
      }

      const effectiveBasePriceY = showFutureBadge ? futureBadgeY - 16 : basePriceY;

      if (hasPriceOrNote) {
        const halfW = priceInfo.type === 'price' ? Math.max(8, textWidth / 2) : 8.5;
        const minPriceY = 15 + (showFreeApiGlobe ? 17 : 0) + (isBlind ? 16 : 0);
        priceY = placeBox(effectiveBasePriceY, priceX - halfW, priceX + halfW, minPriceY, 15);
      }

      if (showFreeApiGlobe) {
        const globeHalfW = 9;
        const stackGap = priceInfo.type === 'note' ? 19 : 17;
        const globeStartY = hasPriceOrNote
          ? (isBelowBar ? priceY + stackGap : priceY - stackGap)
          : showFutureBadge
          ? futureBadgeY - 17
          : basePriceY;
        const minGlobeY = isBlind ? 31 : 14;
        globeY = placeBox(globeStartY, globeX - globeHalfW, globeX + globeHalfW, minGlobeY, 16);
      }

      if (isBlind) {
        const blindHalfW = 8;
        const blindStartY = showFreeApiGlobe
          ? (isBelowBar ? globeY + 16 : globeY - 16)
          : hasPriceOrNote
            ? (isBelowBar
                ? priceY + (priceInfo.type === 'note' ? 18 : 16)
                : priceY - (priceInfo.type === 'note' ? 18 : 16))
            : basePriceY;
        blindY = placeBox(blindStartY, blindX - blindHalfW, blindX + blindHalfW, 13, 15);
      }

      return {
        model,
        index,
        score,
        hasFutureEstimatedScore,
        futureBadgeY,
        barX,
        barCenterX,
        exploded: effectiveExploded,
        highlighted,
        catRaw,
        catVal,
        catPoints,
        totalBarHeight,
        barTopY,
        barBottomY,
        barCenterY,
        explosionGap,
        segments,
        priceInfo,
        basePriceY: effectiveBasePriceY,
        priceY,
        globeY,
        blindY,
        isBlind,
        priceFontSize,
        isLongPrice,
        textWidth,
        priceX,
        globeX,
        blindX,
      };
    });
  }, [
    models,
    layoutHoveredIndex,
    currentExplosionMode,
    explodedViewEnabled,
    activeComp,
    activeCategoryIndex,
    scoreMode,
    benchmarkWeights,
    isCustomWeighted,
    searchFilter,
    selectedFamilies,
    selectedCompany,
    sortBy,
    lang,
    pricingPlans,
    marginLeft,
    totalBarSlot,
    barWidth,
    baselineY,
    minAxisScore,
  ]);

  const stableBarLayouts = useMemo(
    () => [...barLayouts].sort((a, b) => a.model.id.localeCompare(b.model.id)),
    [barLayouts]
  );

  const averageMetrics = useMemo(() => {
    const releasedLayouts = barLayouts.filter((b) => !b.model.isFuture);
    const scoredLayouts =
      releasedLayouts.length > 0
        ? releasedLayouts
        : barLayouts.filter((b) => b.hasFutureEstimatedScore);
    if (scoredLayouts.length === 0) return null;
    const values = scoredLayouts.map((b) => (activeComp ? b.catVal : b.score));
    const sum = values.reduce((acc, v) => acc + v, 0);
    const avg = sum / values.length;
    const aboveCount = values.filter((v) => v >= avg).length;
    const belowCount = values.length - aboveCount;
    return { avg, aboveCount, belowCount };
  }, [barLayouts, activeComp]);

  const activeRefLineVal = useMemo(() => {
    if (averageMetrics === null) return null;
    if (customRefLineVal === null) return averageMetrics.avg;
    return Math.max(minAxisScore, Math.min(maxAxisScore, customRefLineVal));
  }, [averageMetrics, customRefLineVal, minAxisScore, maxAxisScore]);

  const updateRefLineFromClientY = useCallback(
    (clientY: number) => {
      const svg = svgRef.current;
      if (!svg || averageMetrics === null) return;
      const rect = svg.getBoundingClientRect();
      if (rect.height <= 0) return;
      const svgY = ((clientY - rect.top) / rect.height) * chartHeight;
      const rawVal = minAxisScore + ((baselineY - svgY) / availablePlotHeight) * axisSpan;
      const clamped = Math.max(minAxisScore, Math.min(maxAxisScore, rawVal));
      const rounded = Math.round(clamped * 10) / 10;
      // Magnetic snap back to exact average when dragging close to Ø
      if (Math.abs(rounded - averageMetrics.avg) <= 0.4) {
        setCustomRefLineVal(null);
      } else {
        setCustomRefLineVal(rounded);
      }
    },
    [averageMetrics, chartHeight, minAxisScore, maxAxisScore, baselineY, availablePlotHeight, axisSpan]
  );

  const handleRefLinePointerDown = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      e.stopPropagation();
      e.preventDefault();
      e.currentTarget.setPointerCapture(e.pointerId);
      setIsDraggingRefLine(true);
      setPriceTooltip(null);
      updateRefLineFromClientY(e.clientY);
    },
    [updateRefLineFromClientY]
  );

  const handleRefLinePointerMove = useCallback(
    (e: React.PointerEvent<SVGGElement>) => {
      if (!isDraggingRefLine) return;
      e.stopPropagation();
      e.preventDefault();
      updateRefLineFromClientY(e.clientY);
    },
    [isDraggingRefLine, updateRefLineFromClientY]
  );

  const handleRefLinePointerUp = useCallback((e: React.PointerEvent<SVGGElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDraggingRefLine(false);
  }, []);

  return (
    <div className="relative bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-3 pb-3 pt-1.5 sm:px-3.5 sm:pb-3.5 sm:pt-2 shadow-xs transition-colors">
      {/* Floating Top-Right Chart Controls (Explosion + Ø Schnitt): appear on chart/bar hover or tap and stay reachable for 2.2s */}
      {hasChartOverlayControls && (
        <div
          onMouseEnter={() => {
            isHoveringExplosionRef.current = true;
            revealExplosionOverlay();
          }}
          onMouseLeave={() => {
            isHoveringExplosionRef.current = false;
            scheduleHideExplosionOverlay(1400);
          }}
          className={`absolute top-2.5 right-2.5 sm:right-3.5 z-30 flex flex-wrap items-center justify-end gap-1.5 transition-all duration-200 ${
            showExplosionOverlay
              ? 'opacity-100 translate-y-0 pointer-events-auto'
              : 'opacity-0 -translate-y-1 pointer-events-none'
          }`}
        >
          {hasExplosionControl && onExplosionModeChange && (
            <div className="flex items-center gap-1.5 bg-white/95 dark:bg-slate-900/95 backdrop-blur-xs border border-slate-200/90 dark:border-slate-700/80 rounded-lg px-2 py-0.5 shadow-md font-mono text-xs leading-4">
              <span className="font-semibold text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0 pl-0.5">
                {t.explosionToggle}
              </span>
              <div className="flex items-center bg-slate-100 dark:bg-slate-800 rounded p-0.5 gap-0.5">
                <Tooltip
                  title={<span className="text-emerald-400">{lang === 'de' ? 'Explosion: an' : 'Explosion: on'}</span>}
                  align="right"
                  position="bottom"
                  width="w-60"
                  content={
                    lang === 'de'
                      ? 'Alle Balken werden permanent voll in 9 Kriterien aufgefächert dargestellt.'
                      : 'All bars are permanently expanded into their 9 benchmark criteria.'
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      onExplosionModeChange('on');
                      revealExplosionOverlay();
                      scheduleHideExplosionOverlay(2200);
                    }}
                    aria-pressed={currentExplosionMode === 'on'}
                    className={`px-2 py-0.5 rounded text-xs leading-4 font-mono font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      currentExplosionMode === 'on'
                        ? 'bg-emerald-600 text-white shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {t.explosionOn}
                  </button>
                </Tooltip>

                <Tooltip
                  title={<span className="text-blue-400">{lang === 'de' ? 'Explosion: teils (Mauszeiger)' : 'Explosion: hover'}</span>}
                  align="right"
                  position="bottom"
                  width="w-60"
                  content={
                    lang === 'de'
                      ? 'Nur der Balken unter dem Mauszeiger und seine direkten Nachbarn fächern auf.'
                      : 'Only the bar under the mouse cursor and adjacent neighbors expand.'
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      onExplosionModeChange('hover');
                      revealExplosionOverlay();
                      scheduleHideExplosionOverlay(2200);
                    }}
                    aria-pressed={currentExplosionMode === 'hover'}
                    className={`px-2 py-0.5 rounded text-xs leading-4 font-mono font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      currentExplosionMode === 'hover'
                        ? 'bg-blue-600 text-white shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {t.explosionHover}
                  </button>
                </Tooltip>

                <Tooltip
                  title={<span className="text-slate-300">{lang === 'de' ? 'Explosion: aus' : 'Explosion: off'}</span>}
                  align="right"
                  position="bottom"
                  width="w-56"
                  content={
                    lang === 'de'
                      ? 'Balken bleiben immer kompakt und fächern auch bei Mausberührung nicht auf.'
                      : 'Bars stay compact as single bars and never expand on hover.'
                  }
                >
                  <button
                    type="button"
                    onClick={() => {
                      onExplosionModeChange('off');
                      revealExplosionOverlay();
                      scheduleHideExplosionOverlay(2200);
                    }}
                    aria-pressed={currentExplosionMode === 'off'}
                    className={`px-2 py-0.5 rounded text-xs leading-4 font-mono font-bold transition-all cursor-pointer whitespace-nowrap shrink-0 ${
                      currentExplosionMode === 'off'
                        ? 'bg-slate-600 text-white shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {t.explosionOff}
                  </button>
                </Tooltip>
              </div>
            </div>
          )}

          {hasAverageControl && barAverageMetrics !== null && onToggleAverageLine && (
            <Tooltip
              align="right"
              position="bottom"
              width="w-64"
              title={lang === 'de' ? 'Durchschnitt & Vergleichslinie (Ø)' : 'Average & Comparison Line (Ø)'}
              content={
                lang === 'de'
                  ? `Mittelwert über alle ${barAverageMetrics.totalCount} angezeigten Modelle: ${barAverageMetrics.avg.toFixed(1).replace('.', ',')}${barAverageMetrics.isCategory ? '%' : ' Pkt.'} (↑ ${barAverageMetrics.aboveCount} darüber · ↓ ${barAverageMetrics.belowCount} darunter). Linie im Diagramm vertikal als Maßstab verschiebbar.`
                  : `Mean across all ${barAverageMetrics.totalCount} visible models: ${barAverageMetrics.avg.toFixed(1)}${barAverageMetrics.isCategory ? '%' : ' pts'} (↑ ${barAverageMetrics.aboveCount} above · ↓ ${barAverageMetrics.belowCount} below). Drag the line vertically in the chart as a comparison ruler.`
              }
            >
              <button
                type="button"
                onClick={() => {
                  onToggleAverageLine();
                  revealExplosionOverlay();
                  scheduleHideExplosionOverlay(2200);
                }}
                aria-pressed={showAverageLine}
                className={`inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded-lg border text-xs leading-4 font-mono font-bold shadow-md backdrop-blur-xs transition-colors cursor-pointer tabular-nums whitespace-nowrap shrink-0 ${
                  showAverageLine
                    ? 'bg-amber-500 text-white border-amber-600 hover:bg-amber-600'
                    : 'bg-white/95 dark:bg-slate-900/95 hover:bg-slate-50 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200/90 dark:border-slate-700/80 hover:border-amber-400 hover:text-amber-600 dark:hover:text-amber-400'
                }`}
              >
                <span
                  className={`w-2.5 h-0 border-t-2 border-dashed shrink-0 ${
                    showAverageLine ? 'border-white' : 'border-amber-500'
                  }`}
                />
                <span>
                  {showAverageLine
                    ? `Ø ${lang === 'de' ? barAverageMetrics.avg.toFixed(1).replace('.', ',') : barAverageMetrics.avg.toFixed(1)}${barAverageMetrics.isCategory ? '%' : ''}`
                    : lang === 'de'
                    ? 'Ø Schnitt'
                    : 'Ø Avg'}
                </span>
              </button>
            </Tooltip>
          )}

          <ChartExportMenu
            svgRef={svgRef}
            filenameBase={activeComp ? `science-ai-ranking-${activeComp.id}` : 'science-ai-ranking'}
            title={
              activeComp
                ? `${lang === 'de' ? 'KI für die Wissenschaft' : 'AI For Science'} – ${
                    lang === 'de' ? activeComp.nameDe : activeComp.nameEn
                  }`
                : lang === 'de'
                ? 'KI für die Wissenschaft – Rangliste'
                : 'AI For Science – Ranking'
            }
            lang={lang}
            onActivity={() => {
              revealExplosionOverlay();
              scheduleHideExplosionOverlay(2200);
            }}
          />
        </div>
      )}

      {/* SVG Chart Container: Retains full readable bar scale and supports smooth mousewheel scrolling */}
      <div
        ref={chartScrollRef}
        onScroll={(e) => {
          if (showAverageLine) {
            syncRefLineBadgePosition(e.currentTarget.scrollLeft);
          }
        }}
        onMouseEnter={() => revealExplosionOverlay()}
        onMouseLeave={() => scheduleHideExplosionOverlay(2200)}
        onPointerDown={(e) => {
          lastPointerTypeRef.current =
            e.pointerType === 'touch' || e.pointerType === 'pen' ? e.pointerType : 'mouse';
          if (e.pointerType === 'touch' || e.pointerType === 'pen') {
            revealExplosionOverlay();
            scheduleHideExplosionOverlay(3500);
          }
        }}
        className="relative select-none w-full overflow-x-auto overflow-y-hidden pb-2 sm:pb-3 custom-scrollbar"
      >
        {isAllWeightsZero && !activeComp ? (
          <div className="py-12 px-4 text-center text-xs text-slate-700 dark:text-slate-300 space-y-1">
            <div className="font-semibold text-amber-700 dark:text-amber-400">
              {lang === 'de'
                ? 'Alle 9 Benchmark-Gewichte stehen auf 0 %.'
                : 'All 9 benchmark weights are set to 0%.'}
            </div>
            <div>
              {lang === 'de'
                ? 'Erhöhe mindestens einen Regler in „Eigene Gewichtung“, um das Ranking anzuzeigen.'
                : 'Increase at least one slider in Custom Weighting to display the ranking.'}
            </div>
          </div>
        ) : models.length === 0 ? (
          <div className="py-12 text-center text-xs text-slate-700 dark:text-slate-300">
            {lang === 'de' ? 'Keine Modelle für die aktuelle Filterauswahl gefunden.' : 'No models match the current filter selection.'}
          </div>
        ) : (
          <>
            <div className="sm:hidden flex items-center justify-end px-2 pb-1 text-xs font-mono text-slate-500 dark:text-slate-400">
              <span>{lang === 'de' ? '← Diagramm wischen →' : '← Swipe chart →'}</span>
            </div>
            <div
              style={{
                width: `${chartWidth}px`,
                minWidth: `${chartWidth}px`,
              }}
              className="mx-auto"
            >
              <svg
                ref={svgRef}
                role="img"
                aria-label={
                  lang === 'de'
                    ? `Balkendiagramm der KI-Modell-Rangliste mit ${models.length} Modellen`
                    : `AI model ranking bar chart showing ${models.length} models`
                }
                viewBox={`0 0 ${chartWidth} ${chartHeight}`}
                width={chartWidth}
                height={chartHeight}
                className="block overflow-visible"
                preserveAspectRatio="xMidYMid meet"
                onMouseLeave={() => {
                  if (!isDraggingRefLine) {
                    handleMouseLeave();
                  }
                }}
              >
            <ChartSvgDefs />

          {/* Horizontal Gridlines */}
          {yTicks.map((tick) => {
            const yPos = getYPosForVal(tick);
            const isBaseline = tick === minAxisScore;
            const gridEndX = Math.max(marginLeft + 40, chartWidth - marginRight + 22);
            return (
              <g key={`tick-${tick}`}>
                <line
                  x1={marginLeft - 8}
                  y1={yPos}
                  x2={gridEndX}
                  y2={yPos}
                  stroke={isBaseline ? '#334155' : '#CBD5E1'}
                  className={isBaseline ? 'dark:stroke-slate-400' : 'dark:stroke-slate-800'}
                  strokeWidth={isBaseline ? 1.5 : 1}
                  strokeDasharray={isScienceKnowledge && !isBaseline ? '2,2' : undefined}
                />
                <text
                  x={marginLeft - 12}
                  y={yPos + 5}
                  textAnchor="end"
                  fill={isBaseline ? '#0F172A' : '#334155'}
                  fontSize="15"
                  fontFamily="var(--font-mono)"
                  className="dark:fill-slate-300 tabular-nums font-semibold"
                >
                  {tick}
                </text>
              </g>
            );
          })}

          {/* Model Bars rendered in stable ID order so CSS translateX animates rank reordering smoothly */}
          {stableBarLayouts.map(({
            model,
            index,
            score,
            hasFutureEstimatedScore,
            futureBadgeY,
            barX,
            exploded,
            highlighted,
            catRaw,
            catPoints,
            totalBarHeight,
            barTopY,
            barBottomY,
            barCenterY,
            explosionGap,
            segments,
            priceInfo,
            basePriceY,
            priceY,
            globeY,
            blindY,
            isBlind,
            priceFontSize,
            isLongPrice,
            textWidth,
            priceX,
            globeX,
            blindX,
          }) => {
            const isHovered = hoveredIndex === index;
            const localBarX = 0;
            const localBarCenterX = barWidth / 2;
            const localPriceX = priceX - barX;
            const localGlobeX = globeX - barX;
            const localBlindX = blindX - barX;

            // Unexploded country color fill: USA stars, China sickle, Europe blue-yellow
            const countryFill = getCountryBarFill(model);

            // Opacity handling
            let barOpacity = 1;
            if (currentExplosionMode !== 'on' && hoveredIndex !== null && !activeComp) {
              if (!exploded && hoveredIndex !== index) {
                barOpacity = 0.45;
              }
            }

            const isStaggeredUp = priceY < basePriceY - 6;

            return (
              <g
                key={model.id}
                className="cursor-pointer motion-reduce:transition-none"
                style={{
                  transform: `translateX(${barX}px)`,
                  opacity: barOpacity,
                  transition: 'transform 420ms cubic-bezier(0.22, 1, 0.36, 1), opacity 200ms ease',
                }}
                onMouseEnter={() => handleMouseEnter(index)}
                onMouseLeave={() => {
                  handleMouseLeave(model.id);
                }}
              >
                {/* Column invisible hit rect (stops at baseline so rotated X-axis model links below are never occluded) */}
                <rect
                  x={localBarX - barGap / 2}
                  y={0}
                  width={totalBarSlot}
                  height={baselineY + 4}
                  fill="#000000"
                  opacity={0}
                  pointerEvents="all"
                  style={{ pointerEvents: 'all' }}
                  onMouseEnter={() => {
                    if (activeComp) {
                      const segInfo: HoveredSegmentInfo = {
                        comp: activeComp,
                        model,
                        points: catPoints,
                        raw: catRaw,
                      };
                      setHoveredSegment(segInfo);
                      setPersistentSegment(segInfo);
                      setPersistentModel(model);
                    }
                  }}
                />

                {/* Render Future/Rumor blueprint bar (if unscored), single category bar, or the 8 multi-category segments */}
                {model.isFuture && !hasFutureEstimatedScore ? (
                  <g
                    className="cursor-pointer"
                    onMouseEnter={() => {
                      setPersistentModel(model);
                      setHoveredSegment(null);
                      setPersistentSegment(null);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setPersistentModel(model);
                      setHoveredSegment(null);
                      setPersistentSegment(null);
                    }}
                  >
                    <rect
                      x={localBarX}
                      y={barTopY}
                      width={barWidth}
                      height={Math.max(24, totalBarHeight)}
                      rx={4}
                      ry={4}
                      fill="url(#pattern-future-rumor)"
                      stroke="url(#future-silver-border-grad)"
                      strokeWidth={isHovered ? 2.6 : 2}
                      strokeDasharray="4,3"
                      className="animate-future-silver-glow"
                      style={{
                        transition: 'y 0.25s ease-out, height 0.25s ease-out, stroke-width 0.15s ease',
                      }}
                    />
                  </g>
                ) : activeComp ? (
                  <g
                    className="cursor-pointer"
                    onClick={(e) => {
                      e.stopPropagation();
                      const isTouch = lastPointerTypeRef.current === 'touch' || lastPointerTypeRef.current === 'pen';
                      const alreadySelected =
                        persistentModel?.id === model.id && persistentSegment?.comp.id === activeComp.id;
                      if (isTouch && !alreadySelected) {
                        handleMouseEnter(index);
                        const segInfo: HoveredSegmentInfo = {
                          comp: activeComp,
                          model,
                          points: catPoints,
                          raw: catRaw,
                        };
                        setHoveredSegment(segInfo);
                        setPersistentSegment(segInfo);
                        setPersistentModel(model);
                        return;
                      }
                      scrollToCategoryExplanation(activeComp.id);
                    }}
                  >
                    <rect
                      x={localBarX}
                      y={barTopY}
                      width={barWidth}
                      height={Math.max(1, totalBarHeight)}
                      rx={2}
                      ry={2}
                      fill={activeComp.color}
                      opacity={model.isFuture ? 0.86 : 1}
                      stroke={isHovered ? '#FFFFFF' : 'rgba(0,0,0,0.18)'}
                      strokeWidth={isHovered ? 1.5 : 0.75}
                      style={{
                        transition: 'y 0.25s ease-out, height 0.25s ease-out',
                      }}
                      onMouseEnter={() => {
                        const segInfo: HoveredSegmentInfo = {
                          comp: activeComp,
                          model,
                          points: catPoints,
                          raw: catRaw,
                        };
                        setHoveredSegment(segInfo);
                        setPersistentSegment(segInfo);
                        setPersistentModel(model);
                      }}
                    />
                  </g>
                ) : (
                  /* The 8 Segments */
                  segments.map((seg, sIdx) => {
                    const isBenchmarkFocused = activeBenchmarkId === seg.comp.id;
                    const isOtherFocused = activeBenchmarkId !== null && !isBenchmarkFocused;

                    const fillColor = exploded ? seg.comp.color : countryFill;
                    const baseOpacity = isOtherFocused && exploded ? 0.35 : 1;
                    const opacity = model.isFuture ? baseOpacity * 0.88 : baseOpacity;
                    const isTop = sIdx === segments.length - 1;
                    const benchMeta =
                      BENCHMARK_COMPONENTS.find((b) => b.id === seg.comp.id) ??
                      RETIRED_TIMELINE_BENCHMARKS.find((b) => b.id === seg.comp.id);

                    const handleSegmentClick = (e: React.MouseEvent) => {
                      e.stopPropagation();
                      const isTouch = lastPointerTypeRef.current === 'touch' || lastPointerTypeRef.current === 'pen';
                      if (!exploded) {
                        if (isTouch) {
                          handleMouseEnter(index);
                          if (benchMeta) {
                            const segInfo: HoveredSegmentInfo = {
                              comp: benchMeta,
                              model,
                              points: seg.comp.pointsContribution,
                              raw: seg.comp.rawValue,
                            };
                            setHoveredSegment(segInfo);
                            setPersistentSegment(segInfo);
                            setPersistentModel(model);
                          }
                        }
                        return;
                      }
                      const alreadySelected =
                        persistentModel?.id === model.id && persistentSegment?.comp.id === seg.comp.id;
                      if (isTouch && !alreadySelected && benchMeta) {
                        handleMouseEnter(index);
                        const segInfo: HoveredSegmentInfo = {
                          comp: benchMeta,
                          model,
                          points: seg.comp.pointsContribution,
                          raw: seg.comp.rawValue,
                        };
                        setHoveredSegment(segInfo);
                        setPersistentSegment(segInfo);
                        setPersistentModel(model);
                        return;
                      }
                      scrollToCategoryExplanation(seg.comp.id);
                    };

                    return (
                      <g
                        key={seg.comp.id}
                        className={exploded ? 'cursor-pointer' : undefined}
                        onClick={handleSegmentClick}
                      >
                        <rect
                          x={localBarX}
                          y={seg.segY}
                          width={barWidth}
                          height={Math.max(1, seg.segHeight)}
                          rx={exploded ? 1.5 : isTop ? 2 : 0}
                          ry={exploded ? 1.5 : isTop ? 2 : 0}
                          fill={fillColor}
                          opacity={opacity}
                          stroke={
                            exploded
                              ? 'rgba(255,255,255,0.3)'
                              : model.flag.includes('🇨🇳')
                              ? '#991B1B'
                              : model.flag.includes('🇫🇷')
                              ? '#002654'
                              : '#1E3A8A'
                          }
                          strokeWidth={exploded ? 0.5 : 0.75}
                          style={{
                            transition: 'y 0.25s ease-out, height 0.25s ease-out, fill 0.25s ease-out, opacity 0.2s',
                          }}
                          onMouseEnter={() => {
                            if (exploded && benchMeta) {
                              const segInfo: HoveredSegmentInfo = {
                                comp: benchMeta,
                                model,
                                points: seg.comp.pointsContribution,
                                raw: seg.comp.rawValue,
                              };
                              setHoveredSegment(segInfo);
                              setPersistentSegment(segInfo);
                              setPersistentModel(model);
                            }
                          }}
                        />

                        {/* Seamless hit area covering the segment and explosion gap to eliminate any dead zones */}
                        {exploded && benchMeta && (
                          <rect
                            x={localBarX - 2}
                            y={seg.segY - 1}
                            width={barWidth + 4}
                            height={Math.max(1, seg.segHeight + explosionGap + 2)}
                            fill="#000000"
                            opacity={0}
                            pointerEvents="all"
                            className="cursor-pointer"
                            style={{
                              pointerEvents: 'all',
                              transition: 'y 0.25s ease-out, height 0.25s ease-out',
                            }}
                            onClick={handleSegmentClick}
                            onMouseEnter={() => {
                              const segInfo: HoveredSegmentInfo = {
                                comp: benchMeta,
                                model,
                                points: seg.comp.pointsContribution,
                                raw: seg.comp.rawValue,
                              };
                              setHoveredSegment(segInfo);
                              setPersistentSegment(segInfo);
                              setPersistentModel(model);
                            }}
                          />
                        )}

                        {/* Umgerechneter Wert (Punkteanteil), der innerhalb des Scores dazugewonnen wurde */}
                        {exploded && seg.segHeight >= 13 && (
                          <text
                            x={localBarCenterX}
                            y={seg.segY + seg.segHeight / 2 + 4.5}
                            textAnchor="middle"
                            fill="#FFFFFF"
                            fontSize="13"
                            fontFamily="var(--font-mono)"
                            fontWeight="bold"
                            pointerEvents="none"
                            style={{
                              textShadow: '0 1px 2px rgba(0,0,0,0.85), 0 0 1px rgba(0,0,0,0.95)',
                            }}
                          >
                            {`+${Math.round(seg.comp.pointsContribution)}`}
                          </text>
                        )}
                      </g>
                    );
                  })
                )}

                {/* Pulsing Glitter-Silver-Glowing Border & Sparkle Glints Overlay for Future Forecast Bars */}
                {model.isFuture && hasFutureEstimatedScore && (() => {
                  const frameHeight = Math.max(16, baselineY - barTopY);
                  return (
                    <g pointerEvents="none" className="select-none">
                      {/* Outer silver-violet glowing pulsing frame */}
                      <rect
                        x={localBarX - 1.5}
                        y={barTopY - 1.5}
                        width={barWidth + 3}
                        height={frameHeight + 3}
                        rx={3.5}
                        ry={3.5}
                        fill="none"
                        stroke="url(#future-silver-border-grad)"
                        strokeWidth={isHovered ? 3 : 2.3}
                        className="animate-future-silver-glow"
                        style={{
                          transition: 'y 0.25s ease-out, height 0.25s ease-out',
                        }}
                      />
                      {/* Shimmering crisp white-silver dashed accent border */}
                      <rect
                        x={localBarX - 1.5}
                        y={barTopY - 1.5}
                        width={barWidth + 3}
                        height={frameHeight + 3}
                        rx={3.5}
                        ry={3.5}
                        fill="none"
                        stroke="rgba(255,255,255,0.92)"
                        strokeWidth={1}
                        strokeDasharray="5,4"
                        className="animate-future-silver-glow"
                        style={{
                          transition: 'y 0.25s ease-out, height 0.25s ease-out',
                        }}
                      />
                      {/* Twinkling silver sparkle glints on top-right & mid-left border */}
                      <text
                        x={localBarX + barWidth + 1}
                        y={barTopY + 3}
                        textAnchor="middle"
                        fontSize="10"
                        fill="#FFFFFF"
                        className="animate-future-sparkle"
                        style={{ filter: 'drop-shadow(0 0 3px rgba(167,139,250,0.95))' }}
                      >
                        ✦
                      </text>
                      {frameHeight >= 46 && (
                        <text
                          x={localBarX - 1}
                          y={barTopY + Math.min(frameHeight * 0.42, 48)}
                          textAnchor="middle"
                          fontSize="8"
                          fill="#E2E8F0"
                          className="animate-future-sparkle"
                          style={{
                            animationDelay: '0.75s',
                            filter: 'drop-shadow(0 0 2.5px rgba(255,255,255,0.95))',
                          }}
                        >
                          ✦
                        </text>
                      )}
                    </g>
                  );
                })()}

                {/* MITTIGES FAVICON AUF UNEXPLODIERTEN BALKEN BZW. KATEGORIE-BALKEN */}
                {((!activeComp && !exploded && totalBarHeight >= 22) || (activeComp && totalBarHeight >= 36)) && (() => {
                  const isZoomed = isZoomedCompany(model);
                  const circleRadius = 11.5;
                  const imgSize = isZoomed ? 27 : 19;
                  const cleanId = model.id.replace(/[^a-zA-Z0-9_-]/g, '_');
                  const clipId = `clip-unexp-${cleanId}`;
                  const iconCenterY = activeComp && totalBarHeight >= 48 ? barCenterY - 10 : barCenterY;
                  const isSelected = selectedCompany && (
                    model.companyName.toLowerCase() === selectedCompany.toLowerCase() ||
                    model.creatorClean.toLowerCase().includes(selectedCompany.toLowerCase())
                  );

                  return (
                    <g
                      className="cursor-pointer group/fav"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectCompany?.(model.companyName);
                      }}
                      onMouseEnter={(e) => {
                        showPriceTooltip(
                          '',
                          lang === 'de' ? `Nach Hersteller filtern:\n${model.companyName}` : `Filter by manufacturer:\n${model.companyName}`,
                          e.clientX,
                          e.clientY
                        );
                      }}
                      onMouseMove={(e) => movePriceTooltip(e.clientX, e.clientY)}
                      onMouseLeave={hidePriceTooltip}
                    >
                      <defs>
                        <clipPath id={clipId}>
                          <circle cx={localBarCenterX} cy={iconCenterY} r={circleRadius - 0.75} />
                        </clipPath>
                      </defs>
                      <circle
                        cx={localBarCenterX}
                        cy={iconCenterY}
                        r={circleRadius}
                        fill="#FFFFFF"
                        stroke={isSelected ? '#2563EB' : 'rgba(0,0,0,0.35)'}
                        strokeWidth={isSelected ? 2.5 : 1}
                        className="transition-colors duration-150 group-hover/fav:stroke-blue-500 group-hover/fav:stroke-2"
                      />
                      {model.faviconUrl ? (
                        <image
                          href={model.faviconUrl}
                          x={localBarCenterX - imgSize / 2}
                          y={iconCenterY - imgSize / 2}
                          width={imgSize}
                          height={imgSize}
                          preserveAspectRatio="xMidYMid meet"
                          clipPath={`url(#${clipId})`}
                          pointerEvents="none"
                        />
                      ) : (
                        <text
                          x={localBarCenterX}
                          y={iconCenterY + 4}
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="700"
                          fill="#475569"
                          pointerEvents="none"
                          className="select-none"
                        >
                          {(model.companyName || model.displayName || '?').trim().charAt(0).toUpperCase()}
                        </text>
                      )}
                      {/* Transparent hit area to make clicking 100% reliable without any jump */}
                      <circle
                        cx={localBarCenterX}
                        cy={iconCenterY}
                        r={circleRadius + 5}
                        fill="transparent"
                      />
                    </g>
                  );
                })()}

                {/* For the 8 category scores: render manufacturer favicon ABOVE the bar if the bar is too short (< 36px) */}
                {activeComp && totalBarHeight < 36 && (() => {
                  const isZoomed = isZoomedCompany(model);
                  const circleRadius = 11.5;
                  const imgSize = isZoomed ? 27 : 19;
                  const cleanId = model.id.replace(/[^a-zA-Z0-9_-]/g, '_');
                  const clipId = `clip-cat-short-${cleanId}`;
                  const logoY = Math.max(24, barTopY - 18);
                  const isSelected = selectedCompany && (
                    model.companyName.toLowerCase() === selectedCompany.toLowerCase() ||
                    model.creatorClean.toLowerCase().includes(selectedCompany.toLowerCase())
                  );

                  return (
                    <g
                      className="cursor-pointer group/fav"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectCompany?.(model.companyName);
                      }}
                      onMouseEnter={(e) => {
                        showPriceTooltip(
                          '',
                          lang === 'de' ? `Nach Hersteller filtern:\n${model.companyName}` : `Filter by manufacturer:\n${model.companyName}`,
                          e.clientX,
                          e.clientY
                        );
                      }}
                      onMouseMove={(e) => movePriceTooltip(e.clientX, e.clientY)}
                      onMouseLeave={hidePriceTooltip}
                    >
                      <defs>
                        <clipPath id={clipId}>
                          <circle cx={localBarCenterX} cy={logoY} r={circleRadius - 0.75} />
                        </clipPath>
                      </defs>
                      <circle
                        cx={localBarCenterX}
                        cy={logoY}
                        r={circleRadius}
                        fill="#FFFFFF"
                        stroke={isSelected ? '#2563EB' : 'rgba(0,0,0,0.35)'}
                        strokeWidth={isSelected ? 2.5 : 1}
                        className="transition-colors duration-150 group-hover/fav:stroke-blue-500 group-hover/fav:stroke-2"
                      />
                      {model.faviconUrl ? (
                        <image
                          href={model.faviconUrl}
                          x={localBarCenterX - imgSize / 2}
                          y={logoY - imgSize / 2}
                          width={imgSize}
                          height={imgSize}
                          preserveAspectRatio="xMidYMid meet"
                          clipPath={`url(#${clipId})`}
                          pointerEvents="none"
                        />
                      ) : (
                        <text
                          x={localBarCenterX}
                          y={logoY + 4}
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="700"
                          fill="#475569"
                          pointerEvents="none"
                          className="select-none"
                        >
                          {(model.companyName || model.displayName || '?').trim().charAt(0).toUpperCase()}
                        </text>
                      )}
                      {/* Transparent hit area to make clicking 100% reliable without any jump */}
                      <circle
                        cx={localBarCenterX}
                        cy={logoY}
                        r={circleRadius + 5}
                        fill="transparent"
                      />
                    </g>
                  );
                })()}

                {/* Future / Rumored model badge above bar: only show date (when date-sorted) or placeholder (when unscored); omit ~score numbers */}
                {model.isFuture && ((sortBy === 'date' && Boolean(model.releaseDate)) || !hasFutureEstimatedScore) && (() => {
                  const labelText =
                    sortBy === 'date' && model.releaseDate
                      ? `~${formatMonthYearShort(model.releaseDate)}`
                      : model.expectedRelease
                      ? model.expectedRelease.replace(/\b20(\d{2})\b/, '$1').slice(0, 8)
                      : '🔮 ?';
                  return (
                    <text
                      x={localBarCenterX}
                      y={futureBadgeY}
                      textAnchor="middle"
                      className="fill-violet-700 dark:fill-violet-300 font-bold tabular-nums select-none"
                      fontSize="12"
                      fontFamily="var(--font-mono)"
                      style={{ transition: 'y 0.25s ease-out' }}
                    >
                      {labelText}
                    </text>
                  );
                })()}

                {/* Release Month & Year when sorted by date (Month + 2-digit Year only, score number removed) */}
                {!model.isFuture && sortBy === 'date' && (
                  <text
                    x={localBarCenterX}
                    y={catRaw < 0 && isScienceKnowledge ? barBottomY + 14 : barTopY - 6}
                    textAnchor="middle"
                    className="fill-blue-700 dark:fill-blue-400 font-bold tabular-nums"
                    fontSize="15"
                    fontFamily="var(--font-mono)"
                    style={{
                      transition: 'y 0.25s ease-out',
                    }}
                  >
                    {formatMonthYearShort(model.releaseDate)}
                  </text>
                )}

                {/* Company Favicon shifted high enough and larger above exploded bar: nur für die 3 Hauptscores */}
                {activeCategoryIndex === 0 && exploded && isHovered && (() => {
                  const isZoomed = isZoomedCompany(model);
                  const circleRadius = 12.5;
                  const imgSize = isZoomed ? 31 : 22;
                  const cleanId = model.id.replace(/[^a-zA-Z0-9_-]/g, '_');
                  const clipId = `clip-exp-hov-${cleanId}`;
                  const logoY = Math.max(26, barTopY - 26);
                  const isSelected = selectedCompany && (
                    model.companyName.toLowerCase() === selectedCompany.toLowerCase() ||
                    model.creatorClean.toLowerCase().includes(selectedCompany.toLowerCase())
                  );

                  return (
                    <g
                      className="cursor-pointer group/fav"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectCompany?.(model.companyName);
                      }}
                      onMouseEnter={(e) => {
                        showPriceTooltip(
                          '',
                          lang === 'de' ? `Nach Hersteller filtern:\n${model.companyName}` : `Filter by manufacturer:\n${model.companyName}`,
                          e.clientX,
                          e.clientY
                        );
                      }}
                      onMouseMove={(e) => movePriceTooltip(e.clientX, e.clientY)}
                      onMouseLeave={hidePriceTooltip}
                    >
                      <defs>
                        <clipPath id={clipId}>
                          <circle cx={localBarCenterX} cy={logoY} r={circleRadius - 0.75} />
                        </clipPath>
                      </defs>
                      <circle
                        cx={localBarCenterX}
                        cy={logoY}
                        r={circleRadius}
                        fill="#FFFFFF"
                        stroke={isSelected ? '#2563EB' : 'rgba(0,0,0,0.25)'}
                        strokeWidth={isSelected ? 2.5 : 1}
                        className="transition-colors duration-150 group-hover/fav:stroke-blue-500 group-hover/fav:stroke-2"
                      />
                      {model.faviconUrl ? (
                        <image
                          href={model.faviconUrl}
                          x={localBarCenterX - imgSize / 2}
                          y={logoY - imgSize / 2}
                          width={imgSize}
                          height={imgSize}
                          preserveAspectRatio="xMidYMid meet"
                          clipPath={`url(#${clipId})`}
                          pointerEvents="none"
                        />
                      ) : (
                        <text
                          x={localBarCenterX}
                          y={logoY + 4}
                          textAnchor="middle"
                          fontSize="11"
                          fontWeight="700"
                          fill="#475569"
                          pointerEvents="none"
                          className="select-none"
                        >
                          {(model.companyName || model.displayName || '?').trim().charAt(0).toUpperCase()}
                        </text>
                      )}
                      {/* Transparent hit area to make clicking 100% reliable without any jump */}
                      <circle
                        cx={localBarCenterX}
                        cy={logoY}
                        r={circleRadius + 5}
                        fill="transparent"
                      />
                    </g>
                  );
                })()}

                {/* Companion Mini-Favicon above Neighbor Exploded Bars: nur für die 3 Hauptscores */}
                {activeCategoryIndex === 0 && exploded && !isHovered && (() => {
                  const isZoomed = isZoomedCompany(model);
                  const circleRadius = 9.5;
                  const imgSize = isZoomed ? 24 : 16;
                  const cleanId = model.id.replace(/[^a-zA-Z0-9_-]/g, '_');
                  const clipId = `clip-exp-nbr-${cleanId}`;
                  const logoY = Math.max(18, barTopY - 22);
                  const isSelected = selectedCompany && (
                    model.companyName.toLowerCase() === selectedCompany.toLowerCase() ||
                    model.creatorClean.toLowerCase().includes(selectedCompany.toLowerCase())
                  );

                  return (
                    <g
                      className="cursor-pointer group/fav"
                      onClick={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        onSelectCompany?.(model.companyName);
                      }}
                      onMouseEnter={(e) => {
                        showPriceTooltip(
                          '',
                          lang === 'de' ? `Nach Hersteller filtern:\n${model.companyName}` : `Filter by manufacturer:\n${model.companyName}`,
                          e.clientX,
                          e.clientY
                        );
                      }}
                      onMouseMove={(e) => movePriceTooltip(e.clientX, e.clientY)}
                      onMouseLeave={hidePriceTooltip}
                      opacity={isSelected ? '1' : '0.9'}
                    >
                      <defs>
                        <clipPath id={clipId}>
                          <circle cx={localBarCenterX} cy={logoY} r={circleRadius - 0.75} />
                        </clipPath>
                      </defs>
                      <circle
                        cx={localBarCenterX}
                        cy={logoY}
                        r={circleRadius}
                        fill="#FFFFFF"
                        stroke={isSelected ? '#2563EB' : 'rgba(0,0,0,0.2)'}
                        strokeWidth={isSelected ? 2 : 0.75}
                        className="transition-colors duration-150 group-hover/fav:stroke-blue-500 group-hover/fav:stroke-2"
                      />
                      {model.faviconUrl ? (
                        <image
                          href={model.faviconUrl}
                          x={localBarCenterX - imgSize / 2}
                          y={logoY - imgSize / 2}
                          width={imgSize}
                          height={imgSize}
                          preserveAspectRatio="xMidYMid meet"
                          clipPath={`url(#${clipId})`}
                          pointerEvents="none"
                        />
                      ) : (
                        <text
                          x={localBarCenterX}
                          y={logoY + 3.5}
                          textAnchor="middle"
                          fontSize="10"
                          fontWeight="700"
                          fill="#475569"
                          pointerEvents="none"
                          className="select-none"
                        >
                          {(model.companyName || model.displayName || '?').trim().charAt(0).toUpperCase()}
                        </text>
                      )}
                      {/* Transparent hit area to make clicking 100% reliable without any jump */}
                      <circle
                        cx={localBarCenterX}
                        cy={logoY}
                        r={circleRadius + 5}
                        fill="transparent"
                      />
                    </g>
                  );
                })()}

                {/* Euro-Price from Col T rendered centered above bar / logo */}
                {priceInfo.type === 'price' && (() => {
                  const displayPrice = priceInfo.displayPrice || '';
                  const bookingHref = getSubscriptionBookingUrl({
                    labOrCompany: model.companyName || model.creatorClean,
                    modelName: model.displayName,
                    planText: priceInfo.planName,
                    priceText: displayPrice,
                    lang: lang === 'de' ? 'de' : 'en',
                    consumerPlans: pricingPlans,
                  });
                  const tooltipFullText = bookingHref
                    ? `${priceInfo.tooltipText}\n${lang === 'de' ? 'Klick für Abo-Buchung' : 'Click to view / book plan'}`
                    : priceInfo.tooltipText;

                  const priceBadgeInner = (
                    <g
                      className={`${bookingHref ? 'cursor-pointer group/price' : 'cursor-help'}`}
                      onMouseEnter={(e) => {
                        showPriceTooltip(priceInfo.tooltipTitle, tooltipFullText, e.clientX, e.clientY);
                      }}
                      onMouseMove={(e) => movePriceTooltip(e.clientX, e.clientY)}
                      onMouseLeave={hidePriceTooltip}
                    >
                      <rect
                        x={localPriceX - textWidth / 2 - 4}
                        y={priceY - priceFontSize}
                        width={textWidth + 8}
                        height={priceFontSize + 5}
                        fill="transparent"
                      />
                      <text
                        x={localPriceX}
                        y={priceY}
                        textAnchor="middle"
                        className={`font-mono font-bold select-none fill-emerald-600 dark:fill-emerald-400 pointer-events-none transition-colors ${
                          bookingHref
                            ? 'group-hover/price:fill-emerald-500 dark:group-hover/price:fill-emerald-300 group-hover/price:underline'
                            : ''
                        }`}
                        fontSize={priceFontSize}
                        style={{
                          letterSpacing: isLongPrice ? '-0.03em' : undefined,
                          transition: 'y 0.25s ease-out',
                        }}
                      >
                        {displayPrice}
                      </text>
                    </g>
                  );

                  return (
                    <g>
                      {isStaggeredUp && (
                        <line
                          x1={localBarCenterX}
                          y1={priceY + 3}
                          x2={localBarCenterX}
                          y2={basePriceY - 2}
                          stroke="#10B981"
                          strokeOpacity={0.4}
                          strokeWidth={1}
                          strokeDasharray="2,2"
                          pointerEvents="none"
                        />
                      )}
                      {(() => {
                        const safeBookingHref = toSafeHttpUrl(bookingHref);
                        return safeBookingHref ? (
                          <a
                            href={safeBookingHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="cursor-pointer group/price"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {priceBadgeInner}
                          </a>
                        ) : (
                          priceBadgeInner
                        );
                      })()}
                    </g>
                  );
                })()}

                {/* Availability / Restriction Notice: centered directly above bar */}
                {priceInfo.type === 'note' && (
                  <g
                    className="cursor-pointer group/note"
                    onMouseEnter={(e) => {
                      showPriceTooltip(priceInfo.tooltipTitle, priceInfo.tooltipText, e.clientX, e.clientY);
                    }}
                    onMouseMove={(e) => movePriceTooltip(e.clientX, e.clientY)}
                    onMouseLeave={hidePriceTooltip}
                    onClick={(e) => {
                      e.stopPropagation();
                      showPriceTooltip(priceInfo.tooltipTitle, priceInfo.tooltipText, e.clientX, e.clientY);
                    }}
                  >
                    <circle
                      cx={localBarCenterX}
                      cy={priceY - 4}
                      r={8}
                      className="fill-amber-100 dark:fill-amber-950 stroke-amber-500 dark:stroke-amber-400 group-hover/note:fill-amber-200 dark:group-hover/note:fill-amber-900 group-hover/note:stroke-amber-600 dark:group-hover/note:stroke-amber-300 transition-colors"
                      strokeWidth="1.2"
                    />
                    <text
                      x={localBarCenterX}
                      y={priceY + 0.5}
                      textAnchor="middle"
                      className="fill-amber-800 dark:fill-amber-200 font-bold select-none pointer-events-none"
                      fontSize="13"
                      fontFamily="var(--font-sans)"
                    >
                      !
                    </text>
                    <circle
                      cx={localBarCenterX}
                      cy={priceY - 4}
                      r={12}
                      fill="transparent"
                    />
                  </g>
                )}

                {/* Free API blue globe-grid icon: centered above bar (stacked neatly above price/note or ~score) */}
                {model.isFreeApi && (() => {
                  const apiHref = toSafeHttpUrl(model.apiLink) || toSafeHttpUrl(model.modelUrl);
                  const tooltipText = apiHref
                    ? (lang === 'de'
                        ? 'klick mich für\nkostenlosen API-Schlüssel'
                        : 'click me for\nfree API key')
                    : (lang === 'de' ? 'Kostenlose API' : 'Free API');

                  const globeContent = (
                    <>
                      <circle
                        cx={localGlobeX}
                        cy={globeY - 5}
                        r={10}
                        fill="transparent"
                      />
                      <text
                        x={localGlobeX}
                        y={globeY}
                        textAnchor="middle"
                        className={`select-none fill-blue-600 dark:fill-blue-400 font-bold transition-transform duration-150 ${
                          apiHref ? 'cursor-pointer group-hover/globe:scale-125 group-hover/globe:fill-blue-500' : 'cursor-help'
                        }`}
                        fontSize="15"
                        style={{
                          transition: 'y 0.25s ease-out, transform 0.15s ease-out',
                          transformOrigin: `${localGlobeX}px ${globeY - 4}px`,
                        }}
                      >
                        🌐
                      </text>
                    </>
                  );

                  if (!apiHref) {
                    return (
                      <g
                        className="cursor-help group/globe"
                        onMouseEnter={(e) => {
                          showPriceTooltip('', tooltipText, e.clientX, e.clientY);
                        }}
                        onMouseMove={(e) => movePriceTooltip(e.clientX, e.clientY)}
                        onMouseLeave={hidePriceTooltip}
                      >
                        {globeContent}
                      </g>
                    );
                  }

                  return (
                    <a
                      href={apiHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="cursor-pointer group/globe"
                      onClick={(e) => e.stopPropagation()}
                      onMouseEnter={(e) => {
                        showPriceTooltip('', tooltipText, e.clientX, e.clientY);
                      }}
                      onMouseMove={(e) => movePriceTooltip(e.clientX, e.clientY)}
                      onMouseLeave={hidePriceTooltip}
                    >
                      {globeContent}
                    </a>
                  );
                })()}

                {/* Blind / text-only model icon (MMMU-Pro = 0): crossed-out eye centered above bar */}
                {isBlind && (() => {
                  const blindTitle = lang === 'de' ? 'Kein Bild-Input' : 'No image input';
                  const blindBody =
                    lang === 'de'
                      ? 'Reines Textmodell\n(MMMU-Pro = 0)'
                      : 'Text-only model\n(MMMU-Pro = 0)';
                  return (
                    <g
                      className="cursor-help group/blind"
                      onMouseEnter={(e) => {
                        showPriceTooltip(blindTitle, blindBody, e.clientX, e.clientY);
                      }}
                      onMouseMove={(e) => movePriceTooltip(e.clientX, e.clientY)}
                      onMouseLeave={hidePriceTooltip}
                    >
                      <circle
                        cx={localBlindX}
                        cy={blindY - 5}
                        r={10}
                        fill="transparent"
                      />
                      <EyeOff
                        x={localBlindX - 6.5}
                        y={blindY - 11.5}
                        width={13}
                        height={13}
                        strokeWidth={2.2}
                        className="text-slate-500 dark:text-slate-400 group-hover/blind:text-slate-800 dark:group-hover/blind:text-slate-200 transition-colors"
                      />
                    </g>
                  );
                })()}

                {/* Rotated Model Name below Baseline: OHNE Flagge, klickbar falls modelUrl vorhanden */}
                <g transform={`translate(${localBarCenterX}, ${baselineY + 14})`}>
                  {(() => {
                    const safeModelHref = toSafeHttpUrl(model.modelUrl);
                    return safeModelHref ? (() => {
                    const modelNameTooltipText =
                      model.isFuture && !model.chatLink && !model.apiLink
                        ? (lang === 'de' ? 'Gerüchte-Quelle öffnen' : 'Open rumor source')
                        : model.isPaid
                        ? (lang === 'de' ? 'zum kostenpflichtigen\nChat' : 'to paid\nchat')
                        : model.isApiOnlyOrArchived
                        ? (lang === 'de' ? 'zur API-Konsole / Info' : 'to API console / info')
                        : (lang === 'de' ? 'zum Chat' : 'to chat');

                    return (
                      <a
                        href={safeModelHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="cursor-pointer group"
                        onClick={(e) => e.stopPropagation()}
                        onMouseEnter={(e) => {
                          showPriceTooltip('', modelNameTooltipText, e.clientX, e.clientY);
                        }}
                        onMouseMove={(e) => movePriceTooltip(e.clientX, e.clientY)}
                        onMouseLeave={hidePriceTooltip}
                      >
                        <text
                          x="0"
                          y="0"
                          textAnchor="end"
                          transform="rotate(-52)"
                          fill={
                            model.isFuture
                              ? '#6D28D9'
                              : isHovered || (hasActiveHighlight && highlighted)
                              ? '#1D4ED8'
                              : '#000000'
                          }
                          className={
                            model.isFuture
                              ? 'dark:fill-violet-300 transition-colors hover:fill-violet-500 cursor-pointer'
                              : 'dark:fill-slate-100 transition-colors hover:fill-blue-600 dark:hover:fill-blue-400 cursor-pointer'
                          }
                          fontSize="15"
                          fontFamily="var(--font-sans)"
                          fontWeight={isHovered || (hasActiveHighlight && highlighted) ? '700' : '600'}
                        >
                          {model.displayName}
                          {!model.isFuture && model.isNew && (
                            <tspan fill="#F59E0B" fontWeight="bold">{lang === 'de' ? ' ✦ NEU' : ' ✦ NEW'}</tspan>
                          )}
                        </text>
                      </a>
                    );
                  })() : (
                    <text
                      x="0"
                      y="0"
                      textAnchor="end"
                      transform="rotate(-52)"
                      fill={
                        model.isFuture
                          ? '#6D28D9'
                          : isHovered || (hasActiveHighlight && highlighted)
                          ? '#1D4ED8'
                          : '#000000'
                      }
                      className={
                        model.isFuture
                          ? 'dark:fill-violet-300 transition-colors'
                          : 'dark:fill-slate-100 transition-colors'
                      }
                      fontSize="15"
                      fontFamily="var(--font-sans)"
                      fontWeight={isHovered || (hasActiveHighlight && highlighted) ? '700' : '600'}
                    >
                      {model.displayName}
                      {!model.isFuture && model.isNew && (
                        <tspan fill="#F59E0B" fontWeight="bold">{lang === 'de' ? ' ✦ NEU' : ' ✦ NEW'}</tspan>
                      )}
                    </text>
                  );
                  })()}
                </g>
              </g>
            );
          })}

          {/* Permanent 75% Baseline Reference Line for Integrity / Anti-Arrogance (Raw 0 = 75%) */}
          {activeComp?.id === 'integrity' && (() => {
            const y75 = getYPosForVal(75);
            const lineStartX = marginLeft - 8;
            const lineEndX = Math.max(lineStartX + 40, chartWidth - 10);
            const rightEdgeX = lineEndX - 2;
            const avgCollisionLeft =
              showAverageLine &&
              activeRefLineVal !== null &&
              Math.abs(getYPosForVal(activeRefLineVal) - y75) < 38;
            const badge75X = avgCollisionLeft ? marginLeft + 116 : marginLeft + 8;

            const aboveText =
              lang === 'de'
                ? 'korrekte Selbsteinschätzung / Selbstkenntnis'
                : 'accurate self-assessment / self-awareness';
            const belowText =
              lang === 'de'
                ? 'überheblich oder schüchtern'
                : 'overconfident or timid';
            const aboveCenterY = Math.max(12, y75 - 12);
            const belowCenterY = y75 + 14;
            const estMaxLabelW = Math.round(Math.max(aboveText.length, belowText.length) * 6.5 + 32);

            return (
              <g className="opacity-65 hover:opacity-100 transition-opacity duration-200 select-none">
                <defs>
                  <filter id="integrity-ref-shadow" x="-30%" y="-80%" width="160%" height="260%">
                    <feDropShadow dx="0" dy="1" stdDeviation="1.2" floodColor="#0F172A" floodOpacity="0.45" />
                  </filter>
                </defs>

                {/* Invisible slim hit areas along the dashed line and over the right-aligned labels */}
                <rect
                  x={lineStartX}
                  y={y75 - 6}
                  width={Math.max(40, lineEndX - lineStartX)}
                  height={12}
                  fill="transparent"
                />
                <rect
                  x={Math.max(lineStartX, rightEdgeX - estMaxLabelW)}
                  y={aboveCenterY - 10}
                  width={estMaxLabelW + 6}
                  height={belowCenterY - aboveCenterY + 20}
                  fill="transparent"
                />

                {/* Pure dashed baseline extending past the bars to the right (no objectBoundingBox filter on 0-height line) */}
                <line
                  x1={lineStartX}
                  y1={y75 + 1}
                  x2={lineEndX}
                  y2={y75 + 1}
                  stroke="#FFFFFF"
                  strokeOpacity="0.7"
                  strokeWidth="3"
                  strokeDasharray="7,5"
                  strokeLinecap="round"
                  className="dark:stroke-slate-950"
                />
                <line
                  x1={lineStartX}
                  y1={y75}
                  x2={lineEndX}
                  y2={y75}
                  stroke="#0F172A"
                  className="dark:stroke-slate-100"
                  strokeWidth="2"
                  strokeDasharray="7,5"
                  strokeLinecap="round"
                />

                {/* Borderless shadowed 75% baseline marker on the left side */}
                <text
                  x={badge75X}
                  y={y75 - 5}
                  textAnchor="start"
                  fill="#0F172A"
                  className="dark:fill-slate-100 tabular-nums"
                  fontSize="11.5"
                  fontFamily="var(--font-mono)"
                  fontWeight="700"
                  filter="url(#integrity-ref-shadow)"
                >
                  75%
                </text>

                {/* Above 75%: Right-aligned accurate self-assessment with upward arrows on both sides */}
                <text
                  x={rightEdgeX}
                  y={aboveCenterY + 4}
                  textAnchor="end"
                  className="fill-emerald-900 dark:fill-emerald-200"
                  fontSize="12"
                  fontFamily="var(--font-sans)"
                  fontWeight="700"
                  filter="url(#integrity-ref-shadow)"
                >
                  <tspan fontWeight="800">↑</tspan>
                  {` ${aboveText} `}
                  <tspan fontWeight="800">↑</tspan>
                </text>

                {/* Below 75%: Right-aligned overconfident or timid with downward arrows on both sides */}
                <text
                  x={rightEdgeX}
                  y={belowCenterY + 4}
                  textAnchor="end"
                  className="fill-rose-900 dark:fill-rose-200"
                  fontSize="12"
                  fontFamily="var(--font-sans)"
                  fontWeight="700"
                  filter="url(#integrity-ref-shadow)"
                >
                  <tspan fontWeight="800">↓</tspan>
                  {` ${belowText} `}
                  <tspan fontWeight="800">↓</tspan>
                </text>
              </g>
            );
          })()}

          {/* Interactive Draggable Average / Reference Scale Line Overlay */}
          {showAverageLine && averageMetrics !== null && activeRefLineVal !== null && (() => {
            const isCustom = customRefLineVal !== null;
            const avgY = getYPosForVal(averageMetrics.avg);
            const refY = getYPosForVal(activeRefLineVal);
            const lineStartX = marginLeft - 4;
            const lineEndX = Math.max(lineStartX + 40, chartWidth - marginRight + 8);
            const valueText = `${formatDec(activeRefLineVal, 1)}${activeComp ? '%' : ''}`;
            const badgeText = isCustom ? `↕ ${valueText}` : `↕ Ø ${valueText}`;
            const resetBtnW = isCustom ? 20 : 0;
            const badgeW = badgeText.length * 7.8 + 16 + resetBtnW;
            const badgeH = 23;
            const badgeY = refY < topPadding + 14 ? Math.min(baselineY - badgeH - 4, refY + 6) : Math.max(8, refY - badgeH - 4);
            const badgeMinX = marginLeft + 4;
            const badgeMaxX = Math.max(badgeMinX, lineEndX - badgeW - 4);
            refLineBadgeBoundsRef.current = { minX: badgeMinX, maxX: badgeMaxX };
            const currentScrollLeft = chartScrollRef.current?.scrollLeft ?? 0;
            const badgeX = Math.max(
              badgeMinX,
              Math.min(badgeMaxX, Math.max(badgeMinX, currentScrollLeft + 12))
            );
            const lineStroke = isCustom ? '#0284C7' : '#D97706';
            const badgeFill = isCustom ? '#0369A1' : '#B45309';

            return (
              <g className="select-none">
                {/* Subtle ghost reference at true Ø whenever user dragged the ruler away from average */}
                {isCustom && (
                  <g className="pointer-events-none">
                    <line
                      x1={lineStartX}
                      y1={avgY}
                      x2={lineEndX}
                      y2={avgY}
                      stroke="#D97706"
                      strokeOpacity="0.48"
                      strokeWidth="1.5"
                      strokeDasharray="3,4"
                      strokeLinecap="round"
                    />
                    <text
                      x={lineStartX - 4}
                      y={avgY + 3.5}
                      textAnchor="end"
                      fill="#B45309"
                      className="dark:fill-amber-400 font-mono font-bold"
                      fontSize="10"
                    >
                      Ø
                    </text>
                  </g>
                )}

                {/* Draggable line & handle group */}
                <g
                  role="slider"
                  aria-label={
                    lang === 'de'
                      ? 'Verschiebbare Vergleichslinie (Maßstab)'
                      : 'Draggable comparison reference line'
                  }
                  aria-valuemin={minAxisScore}
                  aria-valuemax={maxAxisScore}
                  aria-valuenow={Math.round(activeRefLineVal * 10) / 10}
                  className={isDraggingRefLine ? 'cursor-grabbing' : 'cursor-ns-resize'}
                  style={{ touchAction: 'none' }}
                  onPointerDown={handleRefLinePointerDown}
                  onPointerMove={handleRefLinePointerMove}
                  onPointerUp={handleRefLinePointerUp}
                  onPointerCancel={handleRefLinePointerUp}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    setCustomRefLineVal(null);
                  }}
                >
                  <title>
                    {lang === 'de'
                      ? isCustom
                        ? `Vergleichslinie: ${valueText} (Ø ${formatDec(averageMetrics.avg, 1)}${activeComp ? '%' : ''}) — vertikal ziehen oder Doppelklick für Ø`
                        : `Durchschnitt Ø ${valueText} — vertikal ziehen als Vergleichslinie / Maßstab`
                      : isCustom
                      ? `Reference line: ${valueText} (Ø ${formatDec(averageMetrics.avg, 1)}${activeComp ? '%' : ''}) — drag vertically or double-click to reset to Ø`
                      : `Average Ø ${valueText} — drag vertically as a comparison ruler`}
                  </title>

                  {/* Wide invisible vertical hit target along the entire comparison line */}
                  <rect
                    x={lineStartX}
                    y={refY - 11}
                    width={Math.max(40, lineEndX - lineStartX)}
                    height={22}
                    fill="transparent"
                    pointerEvents="all"
                  />

                  {/* Soft backdrop stroke so dashed line reads clearly over dark flags and light gaps */}
                  <line
                    x1={lineStartX}
                    y1={refY}
                    x2={lineEndX}
                    y2={refY}
                    stroke="#FFFFFF"
                    strokeOpacity="0.88"
                    strokeWidth={isDraggingRefLine ? '5' : '4.2'}
                    strokeLinecap="round"
                  />
                  <line
                    x1={lineStartX}
                    y1={refY}
                    x2={lineEndX}
                    y2={refY}
                    stroke={lineStroke}
                    strokeWidth={isDraggingRefLine ? '2.8' : '2.25'}
                    strokeDasharray={isCustom ? '8,3' : '7,4'}
                    strokeLinecap="round"
                  />

                  {/* Draggable badge handle (tracks horizontal scroll directly via DOM transform with zero React re-renders) */}
                  <g ref={refLineBadgeGroupRef} transform={`translate(${badgeX}, 0)`}>
                    <rect
                      x={0}
                      y={badgeY}
                      width={badgeW}
                      height={badgeH}
                      rx={6}
                      fill={badgeFill}
                      stroke="#FFFFFF"
                      strokeWidth={isDraggingRefLine ? '1.75' : '1.25'}
                    />
                    <text
                      x={(badgeW - resetBtnW) / 2}
                      y={badgeY + 15.5}
                      textAnchor="middle"
                      fill="#FFFFFF"
                      fontSize="12.5"
                      fontFamily="var(--font-mono)"
                      fontWeight="700"
                      className="font-mono tabular-nums pointer-events-none"
                    >
                      {badgeText}
                    </text>

                    {/* Integrated 1-click Reset-to-Ø button inside badge when moved off average */}
                    {isCustom && (
                      <g
                        className="cursor-pointer"
                        onPointerDown={(e) => {
                          e.stopPropagation();
                        }}
                        onClick={(e) => {
                          e.stopPropagation();
                          setCustomRefLineVal(null);
                        }}
                      >
                        <title>
                          {lang === 'de' ? 'Zurück auf Durchschnitt (Ø)' : 'Reset to average (Ø)'}
                        </title>
                        <line
                          x1={badgeW - resetBtnW}
                          y1={badgeY + 4}
                          x2={badgeW - resetBtnW}
                          y2={badgeY + badgeH - 4}
                          stroke="rgba(255,255,255,0.4)"
                          strokeWidth="1"
                        />
                        <rect
                          x={badgeW - resetBtnW}
                          y={badgeY}
                          width={resetBtnW}
                          height={badgeH}
                          rx={5}
                          fill="transparent"
                          pointerEvents="all"
                        />
                        <text
                          x={badgeW - resetBtnW / 2}
                          y={badgeY + 15.5}
                          textAnchor="middle"
                          fill="#FFFFFF"
                          fontSize="12"
                          fontWeight="700"
                          className="pointer-events-none"
                        >
                          ↺
                        </text>
                      </g>
                    )}
                  </g>
                </g>
              </g>
            );
          })()}
          </svg>
        </div>
        </>
        )}
      </div>

      {/* Unified explainer & info bar below chart: natural wrapping on mobile & desktop with zero bar flicker */}
      <div className="relative z-20 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 min-h-[62px] px-3 py-2 mt-2 rounded-lg bg-slate-50/90 dark:bg-slate-800/60 border border-slate-200/90 dark:border-slate-700/80 text-xs font-sans overflow-visible">
        <div className="flex-1 min-w-0 overflow-visible flex flex-col justify-center gap-1">
          {displayedModel ? (
            <>
              {/* Row 1: Flowing sentence — Rank, Favicon + Model Link, Release Date, Score, Active Segment, Storyline */}
              <div className="flex flex-wrap items-baseline gap-x-1 gap-y-0.5 text-slate-600 dark:text-slate-300 min-h-[20px] text-xs leading-5 font-sans">
                {displayedModel.rank > 0 && (
                  <span className="shrink-0 leading-5">
                    {lang === 'de' ? 'Auf Rang' : 'Rank'}{' '}
                    <strong className="font-semibold text-slate-900 dark:text-white tabular-nums">
                      #{displayedModel.rank}
                    </strong>
                    :
                  </span>
                )}

                {(() => {
                  const safeDisplayedModelHref = toSafeHttpUrl(displayedModel.modelUrl);
                  return safeDisplayedModelHref ? (
                  <Tooltip
                    content={`${displayedModel.displayName} · ${t.openChatbotApp}`}
                    position="top"
                    align="left"
                    width="w-auto max-w-xs"
                    className="shrink-0 items-baseline"
                  >
                    <a
                      href={safeDisplayedModelHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="leading-5 font-bold text-slate-900 dark:text-white hover:text-blue-600 dark:hover:text-blue-400 transition-colors group cursor-pointer shrink-0"
                    >
                      <span className="w-4 h-4 rounded-full overflow-hidden inline-flex items-center justify-center align-[-3px] mr-1 bg-white border border-slate-200 dark:border-slate-700 shadow-2xs shrink-0 group-hover:scale-105 transition-transform">
                        {displayedModel.faviconUrl ? (
                          <img
                            src={displayedModel.faviconUrl}
                            alt=""
                            className={`w-full h-full object-contain ${
                              isZoomedCompany(displayedModel) ? 'scale-145' : 'scale-110'
                            }`}
                            onError={(e) => {
                              (e.target as HTMLElement).style.display = 'none';
                            }}
                          />
                        ) : (
                          <span className="text-[10px] font-bold text-slate-600 leading-none select-none">
                            {(displayedModel.companyName || displayedModel.displayName || '?').trim().charAt(0).toUpperCase()}
                          </span>
                        )}
                      </span>
                      <span className="underline decoration-slate-300 dark:decoration-slate-600 underline-offset-2 group-hover:decoration-blue-500">
                        {displayedModel.displayName}
                      </span>
                      <ExternalLink className="w-3 h-3 inline-block align-[-1.5px] ml-1 opacity-60 group-hover:opacity-100 shrink-0" />
                    </a>
                  </Tooltip>
                ) : (
                  <span className="leading-5 font-bold text-slate-900 dark:text-white shrink-0">
                    <span className="w-4 h-4 rounded-full overflow-hidden inline-flex items-center justify-center align-[-3px] mr-1 bg-white border border-slate-200 dark:border-slate-700 shadow-2xs shrink-0">
                      {displayedModel.faviconUrl ? (
                        <img
                          src={displayedModel.faviconUrl}
                          alt=""
                          className={`w-full h-full object-contain ${
                            isZoomedCompany(displayedModel) ? 'scale-145' : 'scale-110'
                          }`}
                          onError={(e) => {
                            (e.target as HTMLElement).style.display = 'none';
                          }}
                        />
                      ) : (
                        <span className="text-[10px] font-bold text-slate-600 leading-none select-none">
                          {(displayedModel.companyName || displayedModel.displayName || '?').trim().charAt(0).toUpperCase()}
                        </span>
                      )}
                    </span>
                    <span>{displayedModel.displayName}</span>
                  </span>
                  );
                })()}

                {(displayedModel.isBlind || displayedModel.rawScores?.visionPlotOld === 0) && (
                  <Tooltip
                    content={
                      lang === 'de'
                        ? 'Kein Bild-Input (MMMU-Pro = 0) – Reines Textmodell'
                        : 'No image input (MMMU-Pro = 0) – Text-only model'
                    }
                    position="top"
                  >
                    <span
                      className="inline-flex items-center text-slate-500 dark:text-slate-400 shrink-0 cursor-help"
                      aria-label={lang === 'de' ? 'Kein Bild-Input' : 'No image input'}
                    >
                      <EyeOff className="w-3.5 h-3.5" />
                    </span>
                  </Tooltip>
                )}

                {typeof displayedModel.openWeights === 'boolean' && (() => {
                  const isOpen = displayedModel.openWeights;
                  const targetTermId = isOpen ? 'weights-open' : 'weights-closed';
                  return (
                    <Tooltip
                      title={
                        <span className={isOpen ? 'text-emerald-400' : 'text-slate-300'}>
                          {isOpen ? 'Open Weights' : 'Closed Weights'}
                        </span>
                      }
                      content={
                        <div>
                          <div className={onNavigateToGlossaryTerm ? 'mb-2' : ''}>
                            {isOpen
                              ? lang === 'de'
                                ? 'Open Weights (offen): Modellgewichte sind frei verfügbar und können lokal oder auf eigenen Servern betrieben werden.'
                                : 'Open Weights: Model weights are publicly available and can be self-hosted or run locally.'
                              : lang === 'de'
                              ? 'Closed Weights (geschlossen): Proprietäres Modell, nur über Cloud-Chat oder API des Anbieters nutzbar.'
                              : 'Closed Weights: Proprietary model accessible only via the provider’s hosted chat or API.'}
                          </div>
                          {onNavigateToGlossaryTerm && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onNavigateToGlossaryTerm(targetTermId);
                              }}
                              className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-400 hover:text-blue-300 hover:underline pt-1.5 border-t border-slate-800/90 w-full cursor-pointer transition-colors"
                            >
                              <BookOpen className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                              <span>
                                {lang === 'de'
                                  ? 'Ausführliche Erklärung im Glossar öffnen →'
                                  : 'Read full explanation in Glossary →'}
                              </span>
                            </button>
                          )}
                        </div>
                      }
                      position="top"
                      width="w-72"
                    >
                      {onNavigateToGlossaryTerm ? (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onNavigateToGlossaryTerm(targetTermId);
                          }}
                          className={`inline-flex items-center gap-1 px-1.5 py-0 rounded border font-mono text-[10px] font-semibold leading-4 shrink-0 cursor-pointer transition-colors ${
                            isOpen
                              ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 hover:border-emerald-400 dark:hover:border-emerald-600'
                              : 'text-slate-600 dark:text-slate-300 bg-slate-100/90 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700 hover:bg-slate-200/90 dark:hover:bg-slate-700 hover:border-slate-400 dark:hover:border-slate-500'
                          }`}
                          aria-label={
                            lang === 'de'
                              ? `${isOpen ? 'Open Weights' : 'Closed Weights'} – Erklärung im Glossar öffnen`
                              : `${isOpen ? 'Open Weights' : 'Closed Weights'} – Open explanation in Glossary`
                          }
                        >
                          {isOpen ? (
                            <LockOpen className="w-2.5 h-2.5 shrink-0" />
                          ) : (
                            <Lock className="w-2.5 h-2.5 shrink-0" />
                          )}
                          <span className="hover:underline">{isOpen ? 'Open Weights' : 'Closed Weights'}</span>
                        </button>
                      ) : (
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0 rounded border font-mono text-[10px] font-semibold leading-4 shrink-0 cursor-help ${
                            isOpen
                              ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70'
                              : 'text-slate-600 dark:text-slate-300 bg-slate-100/90 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700'
                          }`}
                        >
                          {isOpen ? (
                            <LockOpen className="w-2.5 h-2.5 shrink-0" />
                          ) : (
                            <Lock className="w-2.5 h-2.5 shrink-0" />
                          )}
                          <span>{isOpen ? 'Open Weights' : 'Closed Weights'}</span>
                        </span>
                      )}
                    </Tooltip>
                  );
                })()}

                {displayedModel.reasoningLevel && (() => {
                  const rl = displayedModel.reasoningLevel;
                  const isNone = rl === 'None';
                  const badgeTone =
                    rl === 'Max'
                      ? 'text-purple-800 dark:text-purple-200 bg-purple-50/90 dark:bg-purple-950/50 border-purple-200 dark:border-purple-800/80'
                      : rl === 'Xhigh'
                      ? 'text-fuchsia-800 dark:text-fuchsia-200 bg-fuchsia-50/90 dark:bg-fuchsia-950/50 border-fuchsia-200 dark:border-fuchsia-800/80'
                      : rl === 'High'
                      ? 'text-indigo-800 dark:text-indigo-200 bg-indigo-50/90 dark:bg-indigo-950/50 border-indigo-200 dark:border-indigo-800/80'
                      : rl === 'Medium'
                      ? 'text-sky-800 dark:text-sky-200 bg-sky-50/90 dark:bg-sky-950/50 border-sky-200 dark:border-sky-800/80'
                      : rl === 'Low' || rl === 'Minimal'
                      ? 'text-cyan-800 dark:text-cyan-200 bg-cyan-50/90 dark:bg-cyan-950/50 border-cyan-200 dark:border-cyan-800/80'
                      : rl === 'Reasoning'
                      ? 'text-violet-800 dark:text-violet-200 bg-violet-50/90 dark:bg-violet-950/50 border-violet-200 dark:border-violet-800/80'
                      : 'text-slate-600 dark:text-slate-300 bg-slate-100/90 dark:bg-slate-800/70 border-slate-200 dark:border-slate-700';
                  const labelText =
                    rl === 'None'
                      ? lang === 'de'
                        ? 'Kein Reasoning'
                        : 'Non-reasoning'
                      : rl === 'Reasoning'
                      ? 'Reasoning'
                      : `Reasoning: ${rl}`;
                  const tooltipText = isNone
                    ? lang === 'de'
                      ? 'Kein Reasoning-Modell: Antwortet direkt ohne vorgeschalteten Denkprozess.'
                      : 'Non-reasoning model: Responds directly without an explicit thinking phase.'
                    : rl === 'Reasoning'
                    ? lang === 'de'
                      ? 'Reasoning-Modell: Nutzt internes Nachdenken vor der Antwort (ohne separate Effort-Stufe auf Artificial Analysis).'
                      : 'Reasoning model: Uses internal thinking before answering (no separate effort tier listed on Artificial Analysis).'
                    : lang === 'de'
                    ? `Reasoning-Stufe „${rl}“: Evaluierte Denk-Intensität laut Artificial Analysis.`
                    : `Reasoning level "${rl}": Evaluated thinking effort tier according to Artificial Analysis.`;
                  return (
                    <Tooltip content={tooltipText} position="top">
                      <span
                        className={`inline-flex items-center gap-1 px-1.5 py-0 rounded border font-mono text-[10px] font-semibold leading-4 shrink-0 cursor-help ${badgeTone}`}
                      >
                        <Brain className="w-2.5 h-2.5 shrink-0" />
                        <span>{labelText}</span>
                      </span>
                    </Tooltip>
                  );
                })()}

                {displayedModel.isFuture ? (
                  <span className="shrink-0 leading-5 text-violet-700 dark:text-violet-300 font-medium">
                    🔮{' '}
                    {displayedModel.releaseDate
                      ? `${lang === 'de' ? 'ca.' : 'est.'} ${formatReleaseDateLocalized(displayedModel.releaseDate, lang)}`
                      : displayedModel.expectedRelease
                      ? `${lang === 'de' ? 'ca.' : 'est.'} ${displayedModel.expectedRelease}`
                      : lang === 'de'
                      ? 'noch unveröffentlicht'
                      : 'unreleased'}
                  </span>
                ) : (
                  displayedModel.releaseDate && (
                    <span className="shrink-0 leading-5">
                      {lang === 'de' ? 'veröffentlicht' : 'released'}{' '}
                      <span className="font-medium text-slate-800 dark:text-slate-100 tabular-nums">
                        {formatReleaseDateLocalized(displayedModel.releaseDate, lang)}
                      </span>
                    </span>
                  )
                )}

                {activeCategoryIndex === 0 && (() => {
                  const rawScore =
                    displayedModel.score ??
                    displayedModel.scoreNewReported ??
                    displayedModel.scoreNewCalculated;
                  if (rawScore === null || rawScore === undefined || (displayedModel.isFuture && rawScore <= 0)) return null;
                  const displayScoreNum =
                    displayedModel.isFuture && typeof rawScore === 'number'
                      ? Math.round(rawScore)
                      : rawScore;
                  const formattedScore =
                    typeof displayScoreNum === 'number'
                      ? Number.isInteger(displayScoreNum)
                        ? String(displayScoreNum)
                        : formatDec(displayScoreNum, 1)
                      : String(displayScoreNum);
                  const pointsWord =
                    lang === 'de'
                      ? displayScoreNum === 1
                        ? 'Punkt'
                        : 'Punkten'
                      : displayScoreNum === 1
                      ? 'point'
                      : 'points';
                  return (
                    <span className="shrink-0 leading-5">
                      {displayedModel.isFuture
                        ? lang === 'de'
                          ? 'mit rund'
                          : 'with around'
                        : lang === 'de'
                        ? 'mit'
                        : 'with'}{' '}
                      <strong
                        className={`font-bold tabular-nums ${
                          displayedModel.isFuture
                            ? 'text-violet-700 dark:text-violet-300'
                            : 'text-emerald-700 dark:text-emerald-400'
                        }`}
                      >
                        {formattedScore}
                      </strong>{' '}
                      {pointsWord}
                    </span>
                  );
                })()}

                {/* Measurement coverage indicator (X/9 gemessen vs. imputiert) */}
                {activeCategoryIndex === 0 &&
                  hasRawCoverageInDataset &&
                  !displayedModel.isFuture &&
                  displayedModel.unimputedScores &&
                  (() => {
                    const u = displayedModel.unimputedScores;
                    const items = BENCHMARK_COMPONENTS.map((comp, idx) => ({
                      comp,
                      label: getBenchmarkCategoryLabel(categoryNames?.[idx], lang, comp, isPreTranslatedCategoryNames),
                      isMeasured: typeof u[comp.key] === 'number' && !isNaN(u[comp.key] as number),
                    }));
                    const measuredCount = items.filter((it) => it.isMeasured).length;
                    const badgeClasses =
                      measuredCount >= 7
                        ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70'
                        : measuredCount >= 5
                        ? 'text-slate-700 dark:text-slate-300 bg-slate-100/90 dark:bg-slate-800/80 border-slate-200 dark:border-slate-700'
                        : 'text-amber-800 dark:text-amber-300 bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70';

                    return (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 mx-0.5 leading-5">
                          ·
                        </span>
                        <Tooltip
                          title={
                            lang === 'de'
                              ? `Messabdeckung: ${measuredCount}/9 Benchmarks`
                              : `Measurement coverage: ${measuredCount}/9 benchmarks`
                          }
                          badge={
                            lang === 'de'
                              ? `${9 - measuredCount} imputiert`
                              : `${9 - measuredCount} imputed`
                          }
                          position="top"
                          align="left"
                          width="w-72"
                          content={
                            <div className="space-y-1">
                              {items.map((it) => (
                                <div key={it.comp.id} className="flex items-center justify-between gap-2 text-[11px]">
                                  <span className="flex items-center gap-1.5 truncate">
                                    <span
                                      className="w-2 h-2 rounded-full shrink-0"
                                      style={{ backgroundColor: it.comp.color }}
                                    />
                                    <span className="truncate">{it.label}</span>
                                  </span>
                                  <span
                                    className={`font-mono font-semibold shrink-0 ${
                                      it.isMeasured ? 'text-emerald-400' : 'text-amber-300/90'
                                    }`}
                                  >
                                    {it.isMeasured
                                      ? lang === 'de'
                                        ? '✓ gemessen'
                                        : '✓ measured'
                                      : lang === 'de'
                                      ? '~ imputiert'
                                      : '~ imputed'}
                                  </span>
                                </div>
                              ))}
                            </div>
                          }
                          className="shrink-0 items-baseline"
                        >
                          <span
                            className={`inline-flex items-center px-1.5 py-0 rounded border font-mono text-[11px] font-semibold tabular-nums leading-4 cursor-help whitespace-nowrap ${badgeClasses}`}
                          >
                            {measuredCount}/9 {lang === 'de' ? 'gemessen' : 'measured'}
                          </span>
                        </Tooltip>
                      </>
                    );
                  })()}

                {/* Single-category measured vs. imputed indicator when explosion is off */}
                {activeCategoryIndex >= 1 &&
                  !displayedSegment &&
                  hasRawCoverageInDataset &&
                  !displayedModel.isFuture &&
                  displayedModel.unimputedScores &&
                  activeComp &&
                  (() => {
                    const isMeasured =
                      typeof displayedModel.unimputedScores?.[activeComp.key] === 'number' &&
                      !isNaN(displayedModel.unimputedScores[activeComp.key] as number);
                    return (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 mx-0.5 leading-5">
                          ·
                        </span>
                        <span
                          className={`inline-flex items-center px-1.5 py-0 rounded border font-mono text-[11px] font-semibold leading-4 whitespace-nowrap ${
                            isMeasured
                              ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70'
                              : 'text-amber-800 dark:text-amber-300 bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70'
                          }`}
                        >
                          {isMeasured
                            ? lang === 'de'
                              ? 'gemessen'
                              : 'measured'
                            : lang === 'de'
                            ? 'imputiert'
                            : 'imputed'}
                        </span>
                      </>
                    );
                  })()}

                {/* Single-category source/leaderboard link (remains visible while hovering a bar) */}
                {activeCategoryIndex >= 1 &&
                  !displayedSegment &&
                  activeComp &&
                  (() => {
                    const sourceMeta = resolveBenchmarkSourceMeta(activeComp, row33Meta);
                    if (!sourceMeta.url) return null;
                    const hostLabel = formatSourceLinkHost(sourceMeta.url, sourceMeta.label);
                    return (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 mx-0.5 leading-5">
                          ·
                        </span>
                        <a
                          href={sourceMeta.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={`${lang === 'de' ? 'Quelle öffnen' : 'Open source'}: ${sourceMeta.url}`}
                          className="inline-flex items-center gap-1 leading-5 font-medium text-slate-700 dark:text-slate-200 underline decoration-slate-300 dark:decoration-slate-600 underline-offset-2 hover:text-blue-600 dark:hover:text-blue-400 transition-colors shrink-0"
                        >
                          <span>
                            {lang === 'de' ? 'Quelle' : 'Source'}: {hostLabel}
                          </span>
                          <ExternalLink className="w-2.5 h-2.5 opacity-70 shrink-0" aria-hidden="true" />
                        </a>
                      </>
                    );
                  })()}

                {/* Active Benchmark Segment Breakdown (full explanation + leaderboard badge link in popup tooltip) */}
                {displayedSegment && (() => {
                  const leaderboardMeta = resolveBenchmarkLeaderboardMeta(displayedSegment.comp, row33Meta);
                  return (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 mx-1 leading-5">
                      ·
                    </span>
                    <Tooltip
                      title={lang === 'de' ? displayedSegment.comp.nameDe : displayedSegment.comp.nameEn}
                      badge={
                        leaderboardMeta.url ? (
                          <a
                            href={leaderboardMeta.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            title={`${lang === 'de' ? 'Leaderboard öffnen' : 'Open leaderboard'}: ${leaderboardMeta.url}`}
                            className="inline-flex items-center gap-1 text-xs font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700 hover:border-emerald-500/80 hover:text-emerald-300 transition-colors cursor-pointer leading-tight"
                          >
                            <span>{displayedSegment.comp.sourceName}</span>
                            <ExternalLink className="w-2.5 h-2.5 opacity-80 shrink-0" aria-hidden="true" />
                          </a>
                        ) : (
                          displayedSegment.comp.sourceName
                        )
                      }
                      content={
                        <div className="space-y-1.5">
                          <p>{lang === 'en' ? displayedSegment.comp.descriptionEn : displayedSegment.comp.descriptionDe}</p>
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              scrollToCategoryExplanation(displayedSegment.comp.id);
                            }}
                            className="w-full pt-1.5 border-t border-slate-700/60 text-xs text-slate-200 hover:text-emerald-300 flex items-center gap-1.5 cursor-pointer text-left transition-colors group"
                          >
                            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0 group-hover:scale-125 transition-transform" />
                            <span className="group-hover:underline font-medium">
                              {lang === 'de' ? 'Zur Erklärung springen' : 'Jump to explanation'}
                            </span>
                          </button>
                        </div>
                      }
                      position="top"
                      align="left"
                      width="w-80 max-w-sm"
                      className="shrink-0 items-baseline"
                    >
                      <button
                        type="button"
                        onClick={() => scrollToCategoryExplanation(displayedSegment.comp.id)}
                        className="leading-5 font-semibold shrink-0 hover:underline cursor-pointer group"
                      >
                        <span
                          className="inline-block w-2.5 h-2.5 rounded-xs align-[-1px] mr-1.5 shadow-2xs border border-black/10 dark:border-white/10 group-hover:scale-110 transition-transform"
                          style={{ backgroundColor: displayedSegment.comp.color }}
                        />
                        <span style={{ color: displayedSegment.comp.color }}>
                          {lang === 'de' ? displayedSegment.comp.nameDe : displayedSegment.comp.nameEn}
                        </span>{' '}
                        <span className="tabular-nums text-slate-900 dark:text-white font-bold">
                          {activeCategoryIndex === 0
                            ? `+${formatDec(displayedSegment.points, 1)} ${t.points}`
                            : formatRawCategoryScore(displayedSegment.comp, displayedSegment.raw, lang)}
                        </span>
                        {hasRawCoverageInDataset &&
                          !displayedModel.isFuture &&
                          displayedModel.unimputedScores &&
                          (() => {
                            const isMeasured =
                              typeof displayedModel.unimputedScores?.[displayedSegment.comp.key] === 'number' &&
                              !isNaN(displayedModel.unimputedScores[displayedSegment.comp.key] as number);
                            return (
                              <span
                                className={`ml-1.5 inline-flex items-center px-1 py-0 rounded border font-mono text-[10px] font-semibold leading-4 align-[1px] ${
                                  isMeasured
                                    ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800/70'
                                    : 'text-amber-800 dark:text-amber-300 bg-amber-50/90 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/70'
                                }`}
                              >
                                {isMeasured
                                  ? lang === 'de'
                                    ? 'gemessen'
                                    : 'measured'
                                  : lang === 'de'
                                  ? 'imputiert'
                                  : 'imputed'}
                              </span>
                            );
                          })()}
                      </button>
                    </Tooltip>
                  </>
                  );
                })()}

                {/* Storyline from CSV Col O — directly integrated without prefix */}
                {activeCategoryIndex === 0 && displayedModel.storyline && (() => {
                  const rawStory = translateStoryline(displayedModel.storyline, lang, dynamicStorylines);
                  const cleanStory = rawStory.replace(/^["„“'»«\s]+/, '').replace(/["„“'»«\s]+$/, '').trim();
                  if (!cleanStory) return null;
                  return (
                    <>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 mx-1 leading-5">
                        ·
                      </span>
                      <span className="text-slate-700 dark:text-slate-200 font-normal leading-5">
                        {cleanStory}
                      </span>
                    </>
                  );
                })()}

                {(() => {
                  const activeDisplayedPriceRaw = lang === 'de' ? displayedModel.priceDeMonthly : displayedModel.priceUsMonthly;
                  if (!activeDisplayedPriceRaw) return null;
                  const pInfo = getPriceColInfo(activeDisplayedPriceRaw, lang === 'de' ? 'de' : 'us');
                  if (pInfo.type === 'note') {
                    return (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 mx-1 leading-5">
                          ·
                        </span>
                        <span className="text-amber-700 dark:text-amber-400 font-medium leading-5">
                          <span className="inline-flex items-center justify-center align-[-2px] mr-1 w-4 h-4 rounded-full bg-amber-100 dark:bg-amber-950 border border-amber-500 text-amber-800 dark:text-amber-200 text-[10px] font-bold leading-none shrink-0">!</span>
                          <span>{pInfo.text}</span>
                        </span>
                      </>
                    );
                  }
                  return null;
                })()}
              </div>

              {/* Row 2: API metadata (Endpoint URL first, Model ID second) or fallback notice */}
              {(() => {
                const hasApiDetails = Boolean(displayedModel.apiEndpointUrl || displayedModel.apiModelName);
                const safeApiHref =
                  displayedModel.apiLink && /^https?:\/\//i.test(displayedModel.apiLink)
                    ? displayedModel.apiLink
                    : displayedModel.isFuture &&
                      displayedModel.isFreeApi &&
                      displayedModel.modelUrl &&
                      /^https?:\/\//i.test(displayedModel.modelUrl)
                    ? displayedModel.modelUrl
                    : null;
                const isDisplayedFreeApi = Boolean(displayedModel.isFreeApi);
                const apiLeadIcon = isDisplayedFreeApi ? (
                  <Globe className="w-3 h-3 inline-block align-[-2px] mr-1 shrink-0" aria-hidden="true" />
                ) : (
                  <Plug
                    className={`w-3 h-3 inline-block align-[-2px] mr-1 shrink-0 ${
                      hasApiDetails || safeApiHref ? '' : 'opacity-60'
                    }`}
                    aria-hidden="true"
                  />
                );
                const apiLeadLabel = isDisplayedFreeApi ? 'Free API' : 'API';

                return (
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-slate-700 dark:text-slate-300 min-h-[20px] text-xs leading-5 font-sans">
                    {safeApiHref ? (
                      <a
                        href={safeApiHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`leading-5 font-semibold underline underline-offset-2 shrink-0 transition-colors cursor-pointer ${
                          isDisplayedFreeApi
                            ? 'text-blue-700 dark:text-blue-400 decoration-blue-300 dark:decoration-blue-500/60 hover:text-blue-800 dark:hover:text-blue-300'
                            : 'text-slate-800 dark:text-slate-100 decoration-slate-300 dark:decoration-slate-600 hover:text-blue-600 dark:hover:text-blue-400'
                        }`}
                        title={
                          isDisplayedFreeApi
                            ? lang === 'de'
                              ? 'Kostenlosen API-Schlüssel öffnen'
                              : 'Open free API key page'
                            : lang === 'de'
                            ? 'API-Seite öffnen'
                            : 'Open API page'
                        }
                      >
                        {apiLeadIcon}
                        <span>{apiLeadLabel}</span>
                        <ExternalLink className="w-2.5 h-2.5 inline-block align-[-1px] ml-1 opacity-60 shrink-0" />
                      </a>
                    ) : (
                      <span
                        className={`leading-5 font-semibold shrink-0 ${
                          isDisplayedFreeApi
                            ? 'text-blue-700 dark:text-blue-400'
                            : hasApiDetails
                            ? 'text-slate-700 dark:text-slate-200'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {apiLeadIcon}
                        <span>{apiLeadLabel}</span>
                      </span>
                    )}

                    {hasApiDetails ? (
                      <>
                        {displayedModel.apiEndpointUrl && (
                          <code
                            title={lang === 'de' ? 'API-Endpunkt' : 'API endpoint'}
                            className="px-1.5 py-px rounded bg-slate-200/75 dark:bg-slate-700/70 font-mono text-[12px] leading-5 text-slate-800 dark:text-slate-100 select-all break-all min-w-0"
                          >
                            {displayedModel.apiEndpointUrl}
                          </code>
                        )}

                        {displayedModel.apiEndpointUrl && displayedModel.apiModelName && (
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 leading-5">·</span>
                        )}

                        {displayedModel.apiModelName && (
                          <code
                            title={lang === 'de' ? 'API-Modell-ID' : 'API model ID'}
                            className="px-1.5 py-px rounded bg-slate-200/75 dark:bg-slate-700/70 font-mono text-[12px] leading-5 font-semibold text-slate-900 dark:text-white select-all break-all min-w-0"
                          >
                            {displayedModel.apiModelName}
                          </code>
                        )}
                      </>
                    ) : (
                      <>
                        <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 leading-5">·</span>
                        <span className="text-slate-500 dark:text-slate-400 font-normal leading-5">
                          {lang === 'de'
                            ? 'Keine API-Infos hinterlegt'
                            : 'No API details listed'}
                        </span>
                      </>
                    )}
                  </div>
                );
              })()}
            </>
          ) : displayedCategoryComp ? (
            <>
              {/* Row 1: Category Name, Date Sort */}
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-slate-700 dark:text-slate-300 min-h-[20px] text-xs leading-5 font-sans">
                <Tooltip
                  content={(() => {
                    const isRetiredCat = activeCategoryIndex > BENCHMARK_COMPONENTS.length;
                    const rawCatHeader = isRetiredCat
                      ? retiredCategoryNames?.[activeCategoryIndex - BENCHMARK_COMPONENTS.length - 1]
                      : categoryNames && activeCategoryIndex > 0
                      ? categoryNames[activeCategoryIndex - 1]
                      : undefined;
                    const isPreTranslated = isRetiredCat
                      ? isPreTranslatedRetiredCategoryNames
                      : isPreTranslatedCategoryNames;
                    return lang === 'de'
                      ? `${getBenchmarkCategoryLabel(rawCatHeader, 'de', displayedCategoryComp, isPreTranslated)}: Zur Erläuterung in „Anleitung & Methodik“ springen`
                      : `${getBenchmarkCategoryLabel(rawCatHeader, 'en', displayedCategoryComp, false)}: Jump to explanation in "How to read this"`;
                  })()}
                  align="left"
                  position="top"
                  width="w-72 max-w-sm"
                  className="shrink-0 items-baseline"
                >
                  <button
                    type="button"
                    onClick={() => scrollToCategoryExplanation(displayedCategoryComp.id)}
                    className="leading-5 font-bold shrink-0 hover:underline cursor-pointer group"
                    style={{ color: displayedCategoryComp.color }}
                  >
                    <span
                      className="inline-block w-2.5 h-2.5 rounded-xs align-[-1px] mr-1.5 shadow-2xs border border-black/10 dark:border-white/10 group-hover:scale-110 transition-transform"
                      style={{ backgroundColor: displayedCategoryComp.color }}
                    />
                    <span className="font-bold text-slate-900 dark:text-white">
                      {getBenchmarkCategoryLabel(
                        activeCategoryIndex > BENCHMARK_COMPONENTS.length
                          ? retiredCategoryNames?.[activeCategoryIndex - BENCHMARK_COMPONENTS.length - 1]
                          : categoryNames && activeCategoryIndex > 0
                          ? categoryNames[activeCategoryIndex - 1]
                          : undefined,
                        lang,
                        displayedCategoryComp,
                        activeCategoryIndex > BENCHMARK_COMPONENTS.length
                          ? isPreTranslatedRetiredCategoryNames
                          : isPreTranslatedCategoryNames
                      )}
                    </span>
                  </button>
                </Tooltip>

                {(() => {
                  const sourceMeta = resolveBenchmarkSourceMeta(displayedCategoryComp, row33Meta);
                  if (!sourceMeta.url) return null;
                  const hostLabel = formatSourceLinkHost(sourceMeta.url, sourceMeta.label);
                  return (
                    <>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 leading-5">·</span>
                      <a
                        href={sourceMeta.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`${lang === 'de' ? 'Quelle öffnen' : 'Open source'}: ${sourceMeta.url}`}
                        className="inline-flex items-center gap-1 leading-5 font-medium text-slate-700 dark:text-slate-200 underline decoration-slate-300 dark:decoration-slate-600 underline-offset-2 hover:text-blue-600 dark:hover:text-blue-400 transition-colors shrink-0"
                      >
                        <span>
                          {lang === 'de' ? 'Quelle' : 'Source'}: {hostLabel}
                        </span>
                        <ExternalLink className="w-2.5 h-2.5 opacity-70 shrink-0" aria-hidden="true" />
                      </a>
                    </>
                  );
                })()}

                {sortBy === 'date' && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 leading-5">·</span>
                    <span className="text-blue-700 dark:text-blue-400 font-medium leading-5 shrink-0">
                      <Calendar className="w-3 h-3 inline-block align-[-2px] mr-1 shrink-0" aria-hidden="true" />
                      <span>{t.sortedByDateLabel}</span>
                    </span>
                  </>
                )}
              </div>

              {/* Row 2: Full Category Description */}
              <div className="text-slate-600 dark:text-slate-300 min-h-[20px] text-xs leading-5 font-sans">
                <span className="font-normal leading-5">
                  {lang === 'en' ? displayedCategoryComp.descriptionEn : displayedCategoryComp.descriptionDe}
                </span>
              </div>
            </>
          ) : (
            <>
              {/* Row 1: Score Mode, Criteria Badge, Date Sort */}
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-slate-700 dark:text-slate-300 min-h-[20px] text-xs leading-5 font-sans">
                <Tooltip
                  content={
                    lang === 'de'
                      ? `${currentScoreInfo.name}: Zur Erläuterung in „Anleitung & Methodik“ springen`
                      : `${currentScoreInfo.name}: Jump to explanation in "How to read this"`
                  }
                  align="left"
                  position="top"
                  width="w-72 max-w-sm"
                  className="shrink-0 items-baseline"
                >
                  <button
                    type="button"
                    onClick={() => scrollToCategoryExplanation(currentScoreInfo.targetId)}
                    className="leading-5 font-bold shrink-0 hover:opacity-80 transition-opacity cursor-pointer group text-left"
                    style={{ color: currentScoreInfo.color }}
                  >
                    <span
                      className="inline-block w-2.5 h-2.5 rounded-xs align-[-1px] mr-1.5 shadow-2xs border border-black/10 dark:border-white/10 group-hover:scale-110 transition-transform"
                      style={{ backgroundColor: currentScoreInfo.color }}
                    />
                    <span className="font-bold text-slate-900 dark:text-white">
                      {currentScoreInfo.name}
                    </span>
                  </button>
                </Tooltip>

                <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 leading-5">·</span>
                <span className="tabular-nums text-slate-600 dark:text-slate-300 leading-5 shrink-0">
                  {currentScoreInfo.badgeLabel}
                </span>

                {(() => {
                  const externalUrl = toSafeHttpUrl(row33Meta?.scoreNewColM?.sourceUrl);
                  if (!externalUrl) return null;
                  const hostLabel = formatSourceLinkHost(externalUrl, row33Meta?.scoreNewColM?.text);
                  return (
                    <>
                      <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 leading-5">·</span>
                      <a
                        href={externalUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        title={`${lang === 'de' ? 'Quelle öffnen' : 'Open source'}: ${externalUrl}`}
                        className="inline-flex items-center gap-1 leading-5 font-medium text-slate-700 dark:text-slate-200 underline decoration-slate-300 dark:decoration-slate-600 underline-offset-2 hover:text-blue-600 dark:hover:text-blue-400 transition-colors shrink-0"
                      >
                        <span>
                          {lang === 'de' ? 'Quelle' : 'Source'}: {hostLabel}
                        </span>
                        <ExternalLink className="w-2.5 h-2.5 opacity-70 shrink-0" aria-hidden="true" />
                      </a>
                    </>
                  );
                })()}

                {sortBy === 'date' && (
                  <>
                    <span aria-hidden="true" className="text-slate-300 dark:text-slate-600 select-none shrink-0 leading-5">·</span>
                    <span className="text-blue-700 dark:text-blue-400 font-medium leading-5 shrink-0">
                      <Calendar className="w-3 h-3 inline-block align-[-2px] mr-1 shrink-0" aria-hidden="true" />
                      <span>{t.sortedByDateLabel}</span>
                    </span>
                  </>
                )}
              </div>

              {/* Row 2: Full Composite Score Description */}
              <div className="text-slate-600 dark:text-slate-300 min-h-[20px] text-xs leading-5 font-sans">
                <span className="font-normal leading-5">
                  {currentScoreInfo.description}
                </span>
              </div>
            </>
          )}
        </div>

        {/* Right-aligned Compare action controls, vertically centered in the bottom info bar */}
        {onToggleCompareModel && (displayedModel || (compareSelectedIds?.length ?? 0) > 0) && (() => {
          const isInCompare = Boolean(
            displayedModel && compareSelectedIds && compareSelectedIds.includes(displayedModel.id)
          );
          const queuedCount = compareSelectedIds?.length ?? 0;
          return (
            <div className="flex items-center gap-1.5 shrink-0 self-start sm:self-center">
              {displayedModel && (
                <button
                  type="button"
                  onClick={() => onToggleCompareModel(displayedModel.id)}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border font-mono text-xs font-semibold leading-none transition-colors cursor-pointer whitespace-nowrap ${
                    isInCompare
                      ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                      : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:border-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300'
                  }`}
                  title={
                    isInCompare
                      ? lang === 'de'
                        ? 'Aus Vergleichsauswahl entfernen'
                        : 'Remove from comparison'
                      : lang === 'de'
                      ? 'Modell zum Vergleichen vormerken (max. 4)'
                      : 'Add model to Compare (max 4)'
                  }
                >
                  {isInCompare ? (
                    <Check className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {isInCompare
                      ? lang === 'de'
                        ? 'Im Vergleich'
                        : 'Comparing'
                      : lang === 'de'
                      ? 'Vergleichen'
                      : 'Compare'}
                  </span>
                </button>
              )}
              {queuedCount > 0 && onOpenCompareView && (
                <button
                  type="button"
                  onClick={onOpenCompareView}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border border-emerald-300 dark:border-emerald-700/80 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 font-mono text-xs font-semibold leading-none transition-colors cursor-pointer whitespace-nowrap tabular-nums"
                  title={
                    lang === 'de'
                      ? 'Direkt zum Vergleichs-Tab wechseln'
                      : 'Open Compare tab'
                  }
                >
                  <Columns2 className="w-3.5 h-3.5 shrink-0" />
                  <span>({queuedCount}) →</span>
                </button>
              )}
            </div>
          );
        })()}
      </div>

      {/* Floating compact price / availability note & action tooltip (rAF ref-positioned, 0 re-renders on mousemove, no backdrop-blur) */}
      {priceTooltip && (
        <div
          ref={priceTooltipRef}
          className="pointer-events-none fixed z-50 will-change-transform"
        >
          <div className={`w-max max-w-[310px] px-2.5 py-1.5 rounded-lg shadow-xl bg-slate-900/[0.97] dark:bg-slate-950/[0.97] text-slate-100 border border-slate-700/80 text-xs font-sans ${priceTooltip.title ? 'text-left' : 'text-center'}`}>
            {priceTooltip.title && (
              <div className="text-[11px] uppercase tracking-wider text-slate-400 font-semibold mb-0.5">
                {priceTooltip.title}
              </div>
            )}
            <div className="font-medium text-slate-100 whitespace-pre-line leading-tight">
              {priceTooltip.text}
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
