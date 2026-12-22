import React, { useMemo } from 'react';
import { Minus, Plus, ExternalLink } from 'lucide-react';
import { ScoreMode, BenchmarkComponent, Row33Metadata } from '../types';
import {
  BENCHMARK_COMPONENTS,
  FINAL_SCORE_TOOLTIP_DESCRIPTION,
  RETIRED_TIMELINE_BENCHMARKS,
  formatSourceLinkHost,
  getBenchmarkCategoryLabel,
  getCompositeScoreLabel,
  resolveBenchmarkSourceMeta,
} from '../data/benchmarks';
import { Language, TRANSLATIONS } from '../utils/i18n';
import { getPreferredScrollBehavior } from '../utils/dateUtils';
import { toSafeHttpUrl } from '../utils/urlSafety';
import { Tooltip } from './Tooltip';
import {
  CONTROL_SHELL_CLASS,
  STEPPER_BTN_CLASS,
  STEPPER_ICON_CLASS,
  STEPPER_VALUE_CLASS,
} from './controlBarStyles';

interface ScoreSliderProps {
  scoreMode: ScoreMode;
  onScoreModeChange: (mode: ScoreMode) => void;
  selectedCategoryIndex: number;
  onSelectCategoryIndex: (index: number) => void;
  categoryNames?: string[];
  isPreTranslatedCategoryNames?: boolean;
  compositeScoreNames?: string[];
  isPreTranslatedCompositeScoreNames?: boolean;
  retiredCategoryNames?: string[];
  isPreTranslatedRetiredCategoryNames?: boolean;
  onHoverCategory?: (comp: BenchmarkComponent | null) => void;
  onScrollToParagraph?: (targetId: string) => void;
  lang: Language;
  allowRetiredScores?: boolean;
  row33Meta?: Row33Metadata;
  className?: string;
}

export const ScoreSlider: React.FC<ScoreSliderProps> = ({
  scoreMode,
  onScoreModeChange,
  selectedCategoryIndex,
  onSelectCategoryIndex,
  categoryNames,
  isPreTranslatedCategoryNames = false,
  compositeScoreNames,
  isPreTranslatedCompositeScoreNames = false,
  retiredCategoryNames,
  isPreTranslatedRetiredCategoryNames = false,
  onHoverCategory,
  onScrollToParagraph,
  lang,
  allowRetiredScores = false,
  row33Meta,
  className = 'w-full min-[560px]:w-auto',
}) => {
  const t = TRANSLATIONS[lang];
  const maxVal = allowRetiredScores
    ? BENCHMARK_COMPONENTS.length + RETIRED_TIMELINE_BENCHMARKS.length
    : BENCHMARK_COMPONENTS.length;

  // Unified Slider Value:
  // 0      = Final Score (category=0)
  // 1..9   = 9 Active Benchmarks (incl. MMMU-Pro / Plot Reading at index 9)
  // 10     = Retired Historical Benchmark (SimpleBench)
  const unifiedSliderValue = Math.max(0, Math.min(maxVal, selectedCategoryIndex));

  const handleUnifiedSliderChange = (newVal: number) => {
    const clamped = Math.max(0, Math.min(maxVal, newVal));
    if (clamped === 0) {
      onScoreModeChange('new');
      onSelectCategoryIndex(0);
      onHoverCategory?.(null);
    } else {
      onSelectCategoryIndex(clamped);
      if (clamped <= BENCHMARK_COMPONENTS.length) {
        onHoverCategory?.(BENCHMARK_COMPONENTS[clamped - 1]);
      } else if (allowRetiredScores) {
        onHoverCategory?.(RETIRED_TIMELINE_BENCHMARKS[clamped - BENCHMARK_COMPONENTS.length - 1]);
      }
    }
  };

  const handleUnifiedStep = (step: number) => {
    const nextVal = Math.max(0, Math.min(maxVal, unifiedSliderValue + step));
    handleUnifiedSliderChange(nextVal);
  };

  const activeCategoryComp = useMemo(() => {
    if (selectedCategoryIndex >= 1 && selectedCategoryIndex <= BENCHMARK_COMPONENTS.length) {
      return BENCHMARK_COMPONENTS[selectedCategoryIndex - 1];
    }
    if (
      allowRetiredScores &&
      selectedCategoryIndex > BENCHMARK_COMPONENTS.length &&
      selectedCategoryIndex <= BENCHMARK_COMPONENTS.length + RETIRED_TIMELINE_BENCHMARKS.length
    ) {
      return RETIRED_TIMELINE_BENCHMARKS[selectedCategoryIndex - BENCHMARK_COMPONENTS.length - 1];
    }
    return null;
  }, [selectedCategoryIndex, allowRetiredScores]);

  const activeCategoryName = activeCategoryComp
    ? selectedCategoryIndex > BENCHMARK_COMPONENTS.length
      ? getBenchmarkCategoryLabel(
          retiredCategoryNames?.[selectedCategoryIndex - BENCHMARK_COMPONENTS.length - 1],
          lang,
          activeCategoryComp,
          isPreTranslatedRetiredCategoryNames
        )
      : getBenchmarkCategoryLabel(
          categoryNames?.[selectedCategoryIndex - 1],
          lang,
          activeCategoryComp,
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

  // Scroll targets for Final Score + 9 active benchmark categories + retired SimpleBench
  const scoreScrollTargets = useMemo(() => {
    if (unifiedSliderValue === 0) return { targetId: 'note-col-m' };

    const catIdx = unifiedSliderValue; // 1..9 for active, 10 for SimpleBench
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
      targetId:
        retiredTargets[catIdx - BENCHMARK_COMPONENTS.length - 1] || 'note-col-simplebench',
    };
  }, [unifiedSliderValue]);

  const handleScroll = (targetId: string) => {
    if (onScrollToParagraph) {
      onScrollToParagraph(targetId);
    } else {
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
    }
  };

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
    if (activeCategoryComp) {
      const name = activeCategoryName || (lang === 'de' ? activeCategoryComp.nameDe : activeCategoryComp.nameEn);
      const sourceMeta = resolveBenchmarkSourceMeta(activeCategoryComp, row33Meta);

      return {
        title: name,
        badge: renderSyncedBadge(sourceMeta.label, sourceMeta.url),
        sourceUrl: sourceMeta.url,
        sourceLabel: sourceMeta.url ? formatSourceLinkHost(sourceMeta.url, sourceMeta.label) : undefined,
        desc: lang === 'de' ? activeCategoryComp.descriptionDe : activeCategoryComp.descriptionEn,
      };
    }
    return null;
  }, [unifiedSliderValue, activeCategoryComp, activeCategoryName, lang, newScoreLabel, row33Meta]);

  const sliderControl = (
    <div
      className={`relative flex items-center gap-1.5 min-[560px]:gap-1 ${CONTROL_SHELL_CLASS} w-full min-[560px]:w-auto min-w-0 max-w-full cursor-pointer`}
    >
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handleUnifiedStep(-1);
        }}
        disabled={unifiedSliderValue <= 0}
        aria-label={lang === 'de' ? 'Vorheriges Punktzahl-Kriterium' : 'Previous score criterion'}
        className={STEPPER_BTN_CLASS}
      >
        <Minus className={STEPPER_ICON_CLASS} />
      </button>

      {/* Badge button showing active criterion/score mode flanked directly by - and + */}
      <div className="min-w-0 flex-1 min-[560px]:flex-none min-[560px]:w-[118px] sm:w-[132px] xl:w-[172px] overflow-hidden flex items-center">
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
        {unifiedSliderValue >= 1 && activeCategoryComp && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleScroll(scoreScrollTargets.targetId);
            }}
            className={`${STEPPER_VALUE_CLASS} text-white shadow-2xs truncate w-full cursor-pointer hover:opacity-90 transition-opacity`}
            style={{ backgroundColor: activeCategoryComp.color }}
          >
            <span className="truncate">
              {activeCategoryName || (lang === 'de' ? activeCategoryComp.nameDe : activeCategoryComp.nameEn)}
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
        disabled={unifiedSliderValue >= maxVal}
        aria-label={lang === 'de' ? 'Nächstes Punktzahl-Kriterium' : 'Next score criterion'}
        className={STEPPER_BTN_CLASS}
      >
        <Plus className={STEPPER_ICON_CLASS} />
      </button>
    </div>
  );

  if (!activeScoreTooltip) {
    return <div className={`${className} max-w-full min-w-0`}>{sliderControl}</div>;
  }

  return (
    <Tooltip
      title={activeScoreTooltip.title}
      badge={activeScoreTooltip.badge}
      position="bottom"
      align="center"
      width="w-[380px]"
      className={`${className} max-w-full min-w-0`}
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
      {sliderControl}
    </Tooltip>
  );
};
