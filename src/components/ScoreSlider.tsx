import React, { useMemo } from 'react';
import { Minus, Plus, ExternalLink } from 'lucide-react';
import { ScoreMode, BenchmarkComponent, Row33Metadata } from '../types';
import {
  BENCHMARK_COMPONENTS,
  RETIRED_TIMELINE_BENCHMARKS,
  getBenchmarkCategoryLabel,
  getCompositeScoreLabel,
} from '../data/benchmarks';
import { Language, TRANSLATIONS } from '../utils/i18n';
import { getPreferredScrollBehavior } from '../utils/dateUtils';
import { Tooltip } from './Tooltip';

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
  oldScoreModelCount?: number;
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
  oldScoreModelCount,
}) => {
  const t = TRANSLATIONS[lang];
  const maxVal = allowRetiredScores ? 15 : 10;

  // Unified Slider Value:
  // 0 = New Score (scoreMode='new', category=0)
  // 1 = Worst Case (scoreMode='worstCase', category=0)
  // 2 = Old Score (scoreMode='old', category=0)
  // 3..10 = Categories 1..8
  // 11..15 = Retired Categories 9..13 (Columns V..Z)
  const unifiedSliderValue = useMemo(() => {
    if (selectedCategoryIndex === 0) {
      if (scoreMode === 'worstCase') return 1;
      if (scoreMode === 'old') return 2;
      return 0;
    }
    return selectedCategoryIndex + 2;
  }, [selectedCategoryIndex, scoreMode]);

  const handleUnifiedSliderChange = (newVal: number) => {
    if (newVal === 0) {
      onScoreModeChange('new');
      onSelectCategoryIndex(0);
      onHoverCategory?.(null);
    } else if (newVal === 1) {
      onScoreModeChange('worstCase');
      onSelectCategoryIndex(0);
      onHoverCategory?.(null);
    } else if (newVal === 2) {
      onScoreModeChange('old');
      onSelectCategoryIndex(0);
      onHoverCategory?.(null);
    } else {
      const catIdx = newVal - 2;
      onSelectCategoryIndex(catIdx);
      if (catIdx <= 8) {
        onHoverCategory?.(BENCHMARK_COMPONENTS[catIdx - 1]);
      } else if (allowRetiredScores) {
        onHoverCategory?.(RETIRED_TIMELINE_BENCHMARKS[catIdx - 9]);
      }
    }
  };

  const handleUnifiedStep = (step: number) => {
    const nextVal = Math.max(0, Math.min(maxVal, unifiedSliderValue + step));
    handleUnifiedSliderChange(nextVal);
  };

  const activeCategoryComp = useMemo(() => {
    if (selectedCategoryIndex >= 1 && selectedCategoryIndex <= 8) {
      return BENCHMARK_COMPONENTS[selectedCategoryIndex - 1];
    }
    if (allowRetiredScores && selectedCategoryIndex >= 9 && selectedCategoryIndex <= 13) {
      return RETIRED_TIMELINE_BENCHMARKS[selectedCategoryIndex - 9];
    }
    return null;
  }, [selectedCategoryIndex, allowRetiredScores]);

  const activeCategoryName = activeCategoryComp
    ? selectedCategoryIndex >= 9
      ? getBenchmarkCategoryLabel(
          retiredCategoryNames?.[selectedCategoryIndex - 9],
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
  const oldScoreLabel = getCompositeScoreLabel(
    1,
    compositeScoreNames?.[1],
    lang,
    t.scoreModeOld,
    isPreTranslatedCompositeScoreNames
  );
  const worstCaseLabel = getCompositeScoreLabel(
    2,
    compositeScoreNames?.[2],
    lang,
    t.scoreModeWorstCase,
    isPreTranslatedCompositeScoreNames
  );

  // Scroll targets for all 3 composite scores + all 8 benchmark categories + retired benchmarks
  const scoreScrollTargets = useMemo(() => {
    if (unifiedSliderValue === 0) return { targetId: 'note-col-m' };
    if (unifiedSliderValue === 1) return { targetId: 'note-col-n' };
    if (unifiedSliderValue === 2) return { targetId: 'note-col-l' };

    const catIdx = unifiedSliderValue - 2; // 1..8 for active, 9..12 for retired
    if (catIdx <= 8) {
      const colTargets = [
        'note-col-d',
        'note-col-e',
        'note-col-f',
        'note-col-g',
        'note-col-h',
        'note-col-i',
        'note-col-j',
        'note-col-k',
      ];
      return {
        targetId: colTargets[catIdx - 1] || 'final-scores-section',
      };
    }
    // Retired benchmarks: point to related note sections or top of notes
    const retiredTargets = [
      'note-col-d',
      'note-col-e',
      'note-col-f',
      'note-col-simplebench',
      'note-col-mmmu',
    ];
    return {
      targetId: retiredTargets[catIdx - 9] || 'note-col-simplebench',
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
    if (sourceUrl) {
      const isInternal = sourceUrl.startsWith('#');
      return (
        <a
          href={sourceUrl}
          target={isInternal ? '_self' : '_blank'}
          rel={isInternal ? undefined : 'noopener noreferrer'}
          onClick={(e) => {
            e.stopPropagation();
            if (isInternal) {
              const el = document.getElementById(sourceUrl.slice(1));
              if (el) el.scrollIntoView({ behavior: getPreferredScrollBehavior(), block: 'center' });
            }
          }}
          className="inline-flex items-center gap-1 text-xs font-mono font-semibold px-1.5 py-0.5 rounded bg-slate-800 text-slate-200 border border-slate-700 hover:border-emerald-500/80 hover:text-emerald-300 transition-colors cursor-pointer whitespace-normal break-words text-left leading-tight"
          title={
            isInternal
              ? lang === 'de'
                ? 'Zur Erklärung springen'
                : 'Jump to explanation'
              : `${lang === 'de' ? 'Quelle' : 'Source'}: ${sourceUrl}`
          }
        >
          <span>{text}</span>
          {!isInternal && <ExternalLink className="w-2.5 h-2.5 opacity-70 shrink-0" />}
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
      return {
        title: newScoreLabel,
        badge: renderSyncedBadge(
          item?.text || (lang === 'de' ? '8 Benchmarks' : '8 Benchmarks'),
          item?.sourceUrl || '#note-col-m'
        ),
        desc:
          lang === 'de'
            ? 'Mittelt 8 unabhängige Benchmarks zu Denkvermögen, Faktentreue, Fachwissen, Anti-Arroganz sowie anspruchsvoller Praxisarbeit (Diagnostik, Excel, Engineering, Wirtschaft & Recht) — ausgelegt auf verlässliche wissenschaftliche und berufliche Nutzung.'
            : 'Averages 8 independent benchmarks spanning reasoning, non-hallucination, scientific knowledge, anti-arrogance, and real-world work (diagnostics, Excel, engineering, finance & legal) — built to measure reliable scientific and professional utility.',
      };
    }
    if (unifiedSliderValue === 1) {
      const item = row33Meta?.scoreWorstCaseColN;
      return {
        title: worstCaseLabel,
        badge: renderSyncedBadge(
          item?.text || (lang === 'de' ? 'Straf-Score' : 'Penalty Score'),
          item?.sourceUrl || '#note-col-n'
        ),
        desc:
          lang === 'de'
            ? 'Worst-Case-Score: Der 7-Benchmark-Durchschnitt wird mit der Nicht-Halluzinations-Rate multipliziert. Bestraft unzuverlässige und fabulierende Modelle drastisch.'
            : 'Worst-case penalty score: 7-benchmark average multiplied by non-hallucination rate. Heavily penalizes fabricating models.',
      };
    }
    if (unifiedSliderValue === 2) {
      const item = row33Meta?.scoreOldColL;
      return {
        title: oldScoreLabel,
        badge: renderSyncedBadge(
          item?.text || (lang === 'de' ? '5 Benchmarks' : '5 Benchmarks'),
          item?.sourceUrl || '#note-col-l'
        ),
        desc:
          lang === 'de'
            ? oldScoreModelCount
              ? `Historischer Gesamt-Score basierend auf den ursprünglichen 5 Benchmarks. Ermöglicht den Langzeitvergleich über ${oldScoreModelCount} Modelle.`
              : 'Historischer Gesamt-Score basierend auf den ursprünglichen 5 Benchmarks für den Langzeitvergleich.'
            : oldScoreModelCount
            ? `Historical final score based on the original 5 benchmarks. Enables long-term tracking across ${oldScoreModelCount} models.`
            : 'Historical final score based on the original 5 benchmarks for long-term tracking.',
      };
    }
    if (activeCategoryComp) {
      const isRetired = unifiedSliderValue > 10;
      const numPrefix = !isRetired ? `#${unifiedSliderValue - 2} ` : '';
      const name = activeCategoryName || (lang === 'de' ? activeCategoryComp.nameDe : activeCategoryComp.nameEn);

      let syncedItem: { text: string; sourceUrl?: string } | undefined;
      if (row33Meta) {
        const id = activeCategoryComp.id;
        if (id in row33Meta.benchmarks) {
          syncedItem = row33Meta.benchmarks[id as keyof typeof row33Meta.benchmarks];
        } else if (id in row33Meta.retiredBenchmarks) {
          syncedItem = row33Meta.retiredBenchmarks[id as keyof typeof row33Meta.retiredBenchmarks];
        }
      }

      const badgeText = syncedItem?.text || activeCategoryComp.sourceName || 'Benchmark';
      const badgeUrl = syncedItem?.sourceUrl || activeCategoryComp.sourceUrl;

      return {
        title: `${numPrefix}${name}`,
        badge: renderSyncedBadge(badgeText, badgeUrl),
        desc: lang === 'de' ? activeCategoryComp.descriptionDe : activeCategoryComp.descriptionEn,
      };
    }
    return null;
  }, [unifiedSliderValue, activeCategoryComp, activeCategoryName, lang, newScoreLabel, oldScoreLabel, worstCaseLabel, row33Meta, oldScoreModelCount]);

  const sliderControl = (
    <div className="relative flex items-center gap-1 min-[560px]:gap-0.5 md:gap-1 lg:gap-0.5 xl:gap-1.5 bg-slate-100 dark:bg-slate-800/90 border border-slate-200 dark:border-slate-700/80 rounded-lg p-0.5 w-full min-[560px]:w-auto min-w-0 max-w-full font-mono text-xs min-[560px]:text-[11px] md:text-xs lg:text-[11px] xl:text-xs cursor-pointer">
      <span className="min-[560px]:hidden md:inline lg:hidden xl:inline text-xs font-mono font-bold text-slate-700 dark:text-slate-300 pl-1 xl:pl-1.5 whitespace-nowrap shrink-0">
        Score:
      </span>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handleUnifiedStep(-1);
        }}
        disabled={unifiedSliderValue <= 0}
        aria-label={lang === 'de' ? 'Vorheriges Score-Kriterium' : 'Previous score criterion'}
        className="w-8 h-8 min-[560px]:w-5 min-[560px]:h-5 flex items-center justify-center rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer shrink-0 transition-colors"
      >
        <Minus className="w-3 h-3" />
      </button>
      <input
        type="range"
        min={0}
        max={maxVal}
        step={1}
        value={unifiedSliderValue}
        onChange={(e) => handleUnifiedSliderChange(Number(e.target.value))}
        aria-label={lang === 'de' ? 'Score-Kriterien-Schieberegler' : 'Score criteria slider'}
        className="flex-1 min-w-[44px] min-[560px]:flex-none min-[560px]:w-10 sm:w-12 md:w-16 lg:w-11 xl:w-24 h-1.5 bg-slate-200 dark:bg-slate-700 rounded-lg appearance-none cursor-pointer accent-blue-600"
      />
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          handleUnifiedStep(1);
        }}
        disabled={unifiedSliderValue >= maxVal}
        aria-label={lang === 'de' ? 'Nächstes Score-Kriterium' : 'Next score criterion'}
        className="w-8 h-8 min-[560px]:w-5 min-[560px]:h-5 flex items-center justify-center rounded hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 disabled:opacity-30 cursor-pointer shrink-0 transition-colors"
      >
        <Plus className="w-3 h-3" />
      </button>

      {/* Badge button showing active criterion/score mode */}
      <div className="min-w-0 flex-1 max-w-[165px] min-[560px]:flex-none min-[560px]:w-[104px] sm:w-[116px] md:w-[144px] lg:w-[104px] xl:w-[165px] min-[560px]:max-w-none overflow-hidden flex items-center pr-0.5">
        {unifiedSliderValue === 0 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleScroll('note-col-m');
            }}
            className="text-xs font-mono font-bold px-1.5 py-0.5 rounded bg-emerald-600 text-white shadow-2xs flex items-center gap-1.5 truncate w-full cursor-pointer hover:bg-emerald-500 transition-colors"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />
            <span className="truncate">{newScoreLabel}</span>
          </button>
        )}
        {unifiedSliderValue === 1 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleScroll('note-col-n');
            }}
            className="text-xs font-mono font-bold px-1.5 py-0.5 rounded bg-rose-600 text-white shadow-2xs flex items-center gap-1.5 truncate w-full cursor-pointer hover:bg-rose-500 transition-colors"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />
            <span className="truncate">{worstCaseLabel}</span>
          </button>
        )}
        {unifiedSliderValue === 2 && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleScroll('note-col-l');
            }}
            className="text-xs font-mono font-bold px-1.5 py-0.5 rounded bg-amber-600 text-white shadow-2xs flex items-center gap-1.5 truncate w-full cursor-pointer hover:bg-amber-500 transition-colors"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />
            <span className="truncate">{oldScoreLabel}</span>
          </button>
        )}
        {unifiedSliderValue >= 3 && activeCategoryComp && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleScroll(scoreScrollTargets.targetId);
            }}
            className="text-xs font-mono font-bold px-1.5 py-0.5 rounded text-white shadow-2xs flex items-center gap-1 truncate w-full cursor-pointer hover:opacity-90 transition-opacity"
            style={{ backgroundColor: activeCategoryComp.color }}
          >
            <span className="w-1.5 h-1.5 rounded-full bg-white shrink-0" />
            <span className="truncate">
              {unifiedSliderValue <= 10 ? `#${unifiedSliderValue - 2} ` : ''}
              {activeCategoryName || (lang === 'de' ? activeCategoryComp.nameDe : activeCategoryComp.nameEn)}
            </span>
          </button>
        )}
      </div>
    </div>
  );

  if (!activeScoreTooltip) {
    return sliderControl;
  }

  return (
    <Tooltip
      title={activeScoreTooltip.title}
      badge={activeScoreTooltip.badge}
      position="bottom"
      align="center"
      width="w-[380px]"
      className="w-full min-[560px]:w-auto max-w-full min-w-0"
      content={
        <div className="space-y-1.5">
          <p className="leading-snug">{activeScoreTooltip.desc}</p>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handleScroll(scoreScrollTargets.targetId);
            }}
            className="w-full pt-1.5 border-t border-slate-700/60 text-xs text-slate-200 hover:text-emerald-300 flex items-center gap-1.5 cursor-pointer text-left transition-colors group"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 shrink-0 group-hover:scale-125 transition-transform" />
            <span className="group-hover:underline font-medium">
              {lang === 'de'
                ? 'Klicken, um zur Erklärung zu springen'
                : 'Click to jump to explanation'}
            </span>
          </button>
        </div>
      }
    >
      {sliderControl}
    </Tooltip>
  );
};
