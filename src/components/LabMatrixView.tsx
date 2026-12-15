import React, { useState, useMemo, useEffect, useCallback, useDeferredValue } from 'react';
import { LabEntry, ModelRecord } from '../types';
import { LabPlanInfo } from '../types/pricingMonitor';
import { DEFAULT_LAB_PLANS } from '../data/pricingPlansFallback';
import { Search, ExternalLink, Cpu, Layers, HelpCircle, BookOpen, Minus, Plus, SlidersHorizontal } from 'lucide-react';
import { Tooltip } from './Tooltip';
import { getPreferredScrollBehavior } from '../utils/dateUtils';
import {
  WEIGHTS_CONCEPTS,
  GlossaryCategory,
  GlossaryTermDef,
  GLOSSARY_TERMS,
  SizeCategoryDef,
  SIZE_CATEGORIES,
  GranularSizeDef,
  GRANULAR_SLIDER_STEPS,
  GRANULAR_SLIDER_KEYS,
  getSizeFilterTiers,
} from '../data/labMatrixData';
import {
  hasExactEnSubscriptionTiersTranslation,
  looksGermanSubscriptionTiers,
  normalizePricingLabKey,
} from '../utils/labMatrixPricing';
import {
  fetchLabTiersEnTranslations,
  getBundledLabTiersEnTranslations,
} from '../services/translationService';
import { LabMatrixCard } from './labs/LabMatrixCard';
import { LabWeightsAndGlossary } from './labs/LabWeightsAndGlossary';
import {
  CONTROL_SHELL_CLASS,
  STEPPER_BTN_CLASS,
  STEPPER_ICON_CLASS,
  STEPPER_VALUE_CLASS,
} from './controlBarStyles';
import { CountryFlag } from './labs/CountryFlag';
import { translateCountryName } from '../utils/countryNames';

export {
  WEIGHTS_CONCEPTS,
  GLOSSARY_TERMS,
  SIZE_CATEGORIES,
  GRANULAR_SLIDER_STEPS,
  GRANULAR_SLIDER_KEYS,
  getSizeFilterTiers,
};
export type { GlossaryCategory, GlossaryTermDef, SizeCategoryDef, GranularSizeDef };

export type LabGroup = 'all' | 'top10' | 'contender' | 'tweakers' | 'small' | 'harness';

export interface LabMatrixViewProps {
  labs: LabEntry[];
  models?: ModelRecord[];
  allModels?: ModelRecord[];
  pricingPlans?: LabPlanInfo[];
  onSelectLabForBenchmark?: (creatorName: string) => void;
  lang?: 'de' | 'en';
  activeGroup?: LabGroup;
  onActiveGroupChange?: (group: LabGroup) => void;
  showAdvanced?: boolean;
  onToggleAdvanced?: () => void;
  hideHeaderControls?: boolean;
  onActiveAdvancedFiltersCountChange?: (count: number) => void;
  resetSignal?: number;
}

type WeightsFilter = 'all' | 'open' | 'hybrid' | 'closed';

export const LabMatrixView: React.FC<LabMatrixViewProps> = React.memo(({
  labs,
  models,
  allModels,
  pricingPlans = DEFAULT_LAB_PLANS,
  onSelectLabForBenchmark,
  lang = 'de',
  activeGroup: controlledActiveGroup,
  onActiveGroupChange,
  showAdvanced: controlledShowAdvanced,
  onToggleAdvanced,
  hideHeaderControls = false,
  onActiveAdvancedFiltersCountChange,
  resetSignal = 0,
}) => {
  // Default to 'top10' (Top LLM Labs) as requested
  const [internalActiveGroup, setInternalActiveGroup] = useState<LabGroup>('top10');
  const [weightsFilter, setWeightsFilter] = useState<WeightsFilter>('all');
  const [selectedSizeFilters, setSelectedSizeFilters] = useState<string[]>([]);
  const [simplifiedSizeView, setSimplifiedSizeView] = useState<boolean>(true);
  const [selectedCountries, setSelectedCountries] = useState<string[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const deferredSearchQuery = useDeferredValue(searchQuery);
  const [internalShowAdvanced, setInternalShowAdvanced] = useState<boolean>(false);
  const [expandedLabId, setExpandedLabId] = useState<string | null>(null);
  const [glossaryCategory, setGlossaryCategory] = useState<GlossaryCategory | 'all'>('all');
  const [glossarySearch, setGlossarySearch] = useState<string>('');
  const [dynamicLabTiersEn, setDynamicLabTiersEn] = useState<Record<string, string>>({});

  useEffect(() => {
    if (resetSignal === 0) return;
    setInternalActiveGroup('top10');
    setWeightsFilter('all');
    setSelectedSizeFilters([]);
    setSimplifiedSizeView(true);
    setSelectedCountries([]);
    setSearchQuery('');
    setInternalShowAdvanced(false);
    setExpandedLabId(null);
    setGlossaryCategory('all');
    setGlossarySearch('');
  }, [resetSignal]);

  useEffect(() => {
    if (lang !== 'en') return;
    const entriesToTranslate: Record<string, string> = {};
    for (const lab of labs) {
      const tiers = (lab.subscriptionTiers || '').trim();
      if (
        tiers &&
        !hasExactEnSubscriptionTiersTranslation(tiers) &&
        looksGermanSubscriptionTiers(tiers)
      ) {
        entriesToTranslate[lab.id] = tiers;
      }
    }
    if (Object.keys(entriesToTranslate).length === 0) return;

    const bundled = getBundledLabTiersEnTranslations(entriesToTranslate);
    if (bundled) {
      setDynamicLabTiersEn((prev) => ({ ...bundled, ...prev }));
    }

    let cancelled = false;
    void fetchLabTiersEnTranslations(entriesToTranslate).then((translations) => {
      if (!cancelled && translations) {
        setDynamicLabTiersEn((prev) => ({ ...prev, ...translations }));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [lang, labs]);

  const activeGroup = controlledActiveGroup ?? internalActiveGroup;
  const isSizeFilterDisabled = activeGroup === 'harness';
  const showAdvanced = controlledShowAdvanced ?? internalShowAdvanced;
  const toggleAdvanced = onToggleAdvanced ?? (() => setInternalShowAdvanced((prev) => !prev));

  const selectedSizeTiers = useMemo(() => {
    if (selectedSizeFilters.length === 0) return [];
    const tierSet = new Set<keyof LabEntry['parameterSizes']>();
    for (const key of selectedSizeFilters) {
      for (const t of getSizeFilterTiers(key)) {
        tierSet.add(t);
      }
    }
    return Array.from(tierSet);
  }, [selectedSizeFilters]);

  const hasActiveSizeFilter = selectedSizeFilters.length > 0;
  const isSimplifiedView = hasActiveSizeFilter && simplifiedSizeView;

  const activeAdvancedFiltersCount = useMemo(() => {
    let count = 0;
    if (weightsFilter !== 'all') count++;
    if (selectedCountries.length > 0) count += selectedCountries.length;
    if (searchQuery.trim() !== '') count++;
    if (selectedSizeFilters.length > 0) count += selectedSizeFilters.length;
    return count;
  }, [weightsFilter, selectedCountries, searchQuery, selectedSizeFilters]);

  useEffect(() => {
    onActiveAdvancedFiltersCountChange?.(activeAdvancedFiltersCount);
  }, [activeAdvancedFiltersCount, onActiveAdvancedFiltersCountChange]);

  // Group counts
  const allCount = labs.length;
  const top10Count = labs.filter((l) => l.group === 'top10').length;
  const contenderCount = labs.filter((l) => l.group === 'contender').length;
  const tweakersCount = labs.filter((l) => l.group === 'tweakers').length;
  const smallCount = labs.filter((l) => l.group === 'small').length;
  const harnessCount = labs.filter((l) => l.group === 'harness').length;

  // Automatically prune selected countries that no longer exist in the active lab group,
  // and reset model size filters when switching to Agent Harnesses (which have no size classification)
  useEffect(() => {
    setSelectedCountries((prev) => {
      if (prev.length === 0) return prev;
      const targetLabs = activeGroup === 'all' ? labs : labs.filter((l) => l.group === activeGroup);
      const validCountries = new Set(targetLabs.map((l) => l.country));
      const remaining = prev.filter((c) => validCountries.has(c));
      return remaining.length === prev.length ? prev : remaining;
    });
    if (activeGroup === 'harness') {
      setSelectedSizeFilters((prev) => (prev.length > 0 ? [] : prev));
    }
  }, [activeGroup, labs]);

  const handleGroupChange = (group: LabGroup) => {
    if (onActiveGroupChange) {
      onActiveGroupChange(group);
    } else {
      setInternalActiveGroup(group);
    }
  };

  const toggleCountrySelection = (country: string) => {
    setSelectedCountries((prev) =>
      prev.includes(country) ? prev.filter((c) => c !== country) : [...prev, country]
    );
  };

  const toggleSizeCategorySelection = (catKey: string) => {
    if (isSizeFilterDisabled) return;
    if (catKey === 'all') {
      setSelectedSizeFilters([]);
      return;
    }
    const cat = SIZE_CATEGORIES.find((c) => c.key === catKey);
    const catSubKeys = new Set<string>(cat ? cat.tiers.map((t) => String(t)) : []);
    setSelectedSizeFilters((prev) => {
      if (prev.includes(catKey)) {
        return prev.filter((k) => k !== catKey);
      }
      // Remove any individual granular sub-tiers covered by this combined pill and add the combined pill
      const cleaned = prev.filter((k) => !catSubKeys.has(k));
      return [...cleaned, catKey];
    });
  };

  // Slider helpers: granular single-category steps (0 to 10)
  const primarySizeFilter = selectedSizeFilters.length === 1 ? selectedSizeFilters[0] : 'all';

  const currentSliderIndex = useMemo(() => {
    if (selectedSizeFilters.length === 0) return 0;
    const refKey = selectedSizeFilters[selectedSizeFilters.length - 1];
    const directIdx = GRANULAR_SLIDER_KEYS.indexOf(refKey);
    if (directIdx !== -1) return directIdx;
    // Map 2-category-combined pill selections to their base slider positions
    if (refKey === 'planetary_singularity') return 9;
    if (refKey === 'massive_colossal') return 7;
    if (refKey === 'medium_large') return 5;
    if (refKey === 'small_tiny') return 3;
    if (refKey === 'mini_micro') return 1;
    if (refKey === 'small_micro') return 3; // backward compatibility fallback
    return 0;
  }, [selectedSizeFilters]);

  const handleSliderChange = (newIndex: number) => {
    if (isSizeFilterDisabled) return;
    const safeIdx = Math.max(0, Math.min(GRANULAR_SLIDER_KEYS.length - 1, newIndex));
    const key = GRANULAR_SLIDER_KEYS[safeIdx];
    setSelectedSizeFilters(key === 'all' ? [] : [key]);
  };

  const handleSliderStep = (delta: number) => {
    if (isSizeFilterDisabled) return;
    const nextIdx = Math.max(0, Math.min(GRANULAR_SLIDER_KEYS.length - 1, currentSliderIndex + delta));
    const key = GRANULAR_SLIDER_KEYS[nextIdx];
    setSelectedSizeFilters(key === 'all' ? [] : [key]);
  };

  // Aggregate distinct countries with flags and lab counts for active group
  const countries = useMemo(() => {
    const targetLabs = activeGroup === 'all' ? labs : labs.filter((l) => l.group === activeGroup);
    const map = new Map<string, { country: string; flag: string; count: number }>();
    targetLabs.forEach((l) => {
      const raw = l.country?.trim();
      if (!raw || raw.toLowerCase().startsWith('small llm')) return;
      const existing = map.get(raw);
      if (existing) {
        existing.count += 1;
      } else {
        map.set(raw, { country: raw, flag: l.countryFlag || '🌐', count: 1 });
      }
    });
    return Array.from(map.values()).sort((a, b) => b.count - a.count);
  }, [labs, activeGroup]);

  // Aggregate lab counts per model size category based on active group, weights, and selected countries
  const sizeCategoryCounts = useMemo(() => {
    const baseLabs = labs.filter((l) => {
      if (activeGroup !== 'all' && l.group !== activeGroup) return false;
      if (weightsFilter === 'open' && l.weightsType !== 'open') return false;
      if (weightsFilter === 'hybrid' && l.weightsType !== 'hybrid') return false;
      if (weightsFilter === 'closed' && l.weightsType !== 'closed') return false;
      if (selectedCountries.length > 0 && !selectedCountries.includes(l.country)) return false;
      return true;
    });

    const counts: Record<string, number> = {
      all: baseLabs.length,
    };

    SIZE_CATEGORIES.forEach((cat) => {
      if (cat.key === 'all') return;
      counts[cat.key] = baseLabs.filter((lab) => {
        return cat.tiers.some((tierKey) => {
          const val = lab.parameterSizes[tierKey];
          return Boolean(val && val.trim() && val.trim() !== '-');
        });
      }).length;
    });

    GRANULAR_SLIDER_STEPS.forEach((step) => {
      if (step.key === 'all') return;
      counts[step.key] = baseLabs.filter((lab) => {
        return step.tiers.some((tierKey) => {
          const val = lab.parameterSizes[tierKey];
          return Boolean(val && val.trim() && val.trim() !== '-');
        });
      }).length;
    });

    return counts;
  }, [labs, activeGroup, weightsFilter, selectedCountries]);

  // Filtered labs list based on Group, Weights Filter, Size Filters, Countries, and Search Query
  const filteredLabs = useMemo(() => {
    const list = labs.filter((lab) => {
      // 1. Group filter
      if (activeGroup !== 'all' && lab.group !== activeGroup) return false;

      // 2. Weights filter (Vendor level: All, Open, Hybrid, Closed)
      if (weightsFilter === 'open') {
        if (lab.weightsType !== 'open') return false;
      } else if (weightsFilter === 'hybrid') {
        if (lab.weightsType !== 'hybrid') return false;
      } else if (weightsFilter === 'closed') {
        if (lab.weightsType !== 'closed') return false;
      }

      // 3. Country filter (multi-select OR)
      if (selectedCountries.length > 0) {
        if (!selectedCountries.includes(lab.country)) return false;
      }

      // 4. Model Size Filter (multi-select OR across selected categories / granular tiers)
      if (selectedSizeTiers.length > 0) {
        const hasMatchingTier = selectedSizeTiers.some((tierKey) => {
          const val = lab.parameterSizes[tierKey];
          return Boolean(val && val.trim() && val.trim() !== '-');
        });
        if (!hasMatchingTier) return false;
      }

      // 5. Search query
      if (!deferredSearchQuery.trim()) return true;
      const q = deferredSearchQuery.toLowerCase().trim();
      return (
        lab.creator.toLowerCase().includes(q) ||
        lab.country.toLowerCase().includes(q) ||
        translateCountryName(lab.country, lang).toLowerCase().includes(q) ||
        (lab.engineName && lab.engineName.toLowerCase().includes(q)) ||
        (lab.basedOn && lab.basedOn.toLowerCase().includes(q)) ||
        (lab.harness && lab.harness.toLowerCase().includes(q)) ||
        (lab.form && lab.form.toLowerCase().includes(q)) ||
        (lab.note && lab.note.toLowerCase().includes(q)) ||
        (lab.famousFor && lab.famousFor.toLowerCase().includes(q)) ||
        (lab.specialties && lab.specialties.toLowerCase().includes(q)) ||
        Object.values(lab.parameterSizes).some((v) => v && v.toLowerCase().includes(q))
      );
    });

    // Always sort labs alphabetically by vendor / creator name (A-Z) across all filter states
    return [...list].sort((a, b) =>
      a.creator.localeCompare(b.creator, undefined, { sensitivity: 'base', numeric: true })
    );
  }, [labs, activeGroup, weightsFilter, selectedSizeTiers, selectedCountries, deferredSearchQuery, lang]);

  // Index benchmark models by normalized lab key so every card gets live pricing/availability metadata
  const modelsByLabKey = useMemo(() => {
    const sourceModels = allModels && allModels.length > 0 ? allModels : models || [];
    const map = new Map<string, ModelRecord[]>();
    for (const m of sourceModels) {
      const keys = new Set<string>([
        normalizePricingLabKey(m.companyName),
        normalizePricingLabKey(m.creatorClean),
      ]);
      for (const key of keys) {
        if (!key) continue;
        const arr = map.get(key);
        if (arr) {
          arr.push(m);
        } else {
          map.set(key, [m]);
        }
      }
    }
    return map;
  }, [allModels, models]);

  // Horizontal mouse wheel scrolling for overflow button strips
  const handleHorizontalWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY !== 0) {
      e.currentTarget.scrollLeft += e.deltaY;
    }
  };

  const scrollToWeightsExplainer = useCallback((targetId?: string) => {
    const targetElementId = targetId || 'weights-explainer-section';
    const el = document.getElementById(targetElementId);
    if (el) {
      el.scrollIntoView({ behavior: getPreferredScrollBehavior(), block: 'center' });
      el.classList.add('ring-2', 'ring-blue-500', 'transition-all');
      setTimeout(() => {
        el.classList.remove('ring-2', 'ring-blue-500');
      }, 2500);
    }
  }, []);

  const handleToggleExpandLab = useCallback((labId: string) => {
    setExpandedLabId((prev) => (prev === labId ? null : labId));
  }, []);

  const scrollToGlossary = (targetId?: string) => {
    if (targetId && targetId !== 'glossary-section') {
      setGlossaryCategory('all');
      setGlossarySearch('');
    }
    const targetElementId = targetId || 'glossary-section';
    const el = document.getElementById(targetElementId);
    if (el) {
      el.scrollIntoView({
        behavior: getPreferredScrollBehavior(),
        block: targetElementId === 'glossary-section' ? 'start' : 'center',
      });
      el.classList.add('ring-4', 'ring-blue-500', 'ring-offset-2', 'dark:ring-offset-slate-900', 'transition-all');
      setTimeout(() => {
        el.classList.remove('ring-4', 'ring-blue-500', 'ring-offset-2', 'dark:ring-offset-slate-900');
      }, 3500);
    }
  };

  return (
    <div className="w-full max-w-[1720px] mx-auto px-3 sm:px-6 py-3 sm:py-3.5 space-y-3">
      {/* Top Bar: Permanently visible Category Tabs on the left, Glossary / Original Sheet / Advanced on the right */}
      {!hideHeaderControls && (
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3 pb-2 border-b border-slate-200 dark:border-slate-800">
          {/* Segmented Filter: "All Labs" to "Agent Scaffolding" */}
          <div
            className="flex items-center gap-0.5 bg-slate-100 dark:bg-slate-800/90 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700/80 overflow-x-auto scrollbar-none sm:scrollbar-thin w-full min-w-0 max-w-full"
            onWheel={handleHorizontalWheel}
          >
            <button
              type="button"
              onClick={() => handleGroupChange('all')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-all whitespace-nowrap cursor-pointer ${
                activeGroup === 'all'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {lang === 'de' ? `Alle Labore (${allCount})` : `All Labs (${allCount})`}
            </button>
            <button
              type="button"
              onClick={() => handleGroupChange('top10')}
              className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-md transition-all whitespace-nowrap cursor-pointer ${
                activeGroup === 'top10'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {lang === 'de' ? `Top LLM-Labore (${top10Count})` : `Top LLM Labs (${top10Count})`}
            </button>
            <button
              type="button"
              onClick={() => handleGroupChange('contender')}
              className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-md transition-all whitespace-nowrap cursor-pointer ${
                activeGroup === 'contender'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {lang === 'de' ? `Herausforderer (${contenderCount})` : `Contenders (${contenderCount})`}
            </button>
            <button
              type="button"
              onClick={() => handleGroupChange('tweakers')}
              className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-md transition-all whitespace-nowrap cursor-pointer ${
                activeGroup === 'tweakers'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {lang === 'de' ? `Modell-Optimierer (${tweakersCount})` : `Model Tweakers (${tweakersCount})`}
            </button>
            <button
              type="button"
              onClick={() => handleGroupChange('small')}
              className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-md transition-all whitespace-nowrap cursor-pointer ${
                activeGroup === 'small'
                  ? 'bg-blue-600 text-white shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              {lang === 'de' ? `Labore kleiner Modelle (${smallCount})` : `Small Model Labs (${smallCount})`}
            </button>
            <Tooltip
              title={lang === 'de' ? 'Agentensteuerung' : 'Agent Scaffolding & Harness'}
              badge={lang === 'de' ? 'Glossar' : 'Glossary'}
              align="center"
              width="w-72"
              content={
                <div>
                  <p className="text-slate-300 leading-snug mb-2">
                    {lang === 'de'
                      ? 'Entwickler von Software-Umgebungen wie Aider, OpenHands oder Cursor. Sie bauen die Agentensteuerung: Sie statten LLMs mit Werkzeugen (Terminal, Dateizugriff) aus, zerlegen komplexe Aufgaben in Teilschritte und halten das Modell in einer autonomen Ausführungsschleife (ReAct-Loop), bis die Arbeit vollständig erledigt ist.'
                      : 'Developers of agentic runtime environments like Aider, OpenHands, or Cursor. Instead of training raw models, they build the execution scaffolding ("harness"): equipping LLMs with tools (terminal, file system), decomposing tasks into sub-steps, and running them in autonomous loops until finished.'}
                  </p>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      scrollToGlossary('term-harness');
                    }}
                    className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 hover:underline pt-1 border-t border-slate-800/80 w-full cursor-pointer font-semibold"
                  >
                    <span>{lang === 'de' ? 'Agentensteuerung im Glossar nachschlagen ↓' : 'View Harness in Glossary ↓'}</span>
                  </button>
                </div>
              }
            >
              <button
                type="button"
                onClick={() => handleGroupChange('harness')}
                className={`px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-md transition-all whitespace-nowrap cursor-pointer ${
                  activeGroup === 'harness'
                    ? 'bg-blue-600 text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {lang === 'de' ? `Agentensteuerung (${harnessCount})` : `Agent Scaffolding (${harnessCount})`}
              </button>
            </Tooltip>
          </div>

          {/* Action Buttons: Glossary, Original Sheet, and Advanced toggle */}
          <div className="shrink-0 flex items-center gap-2 self-end xl:self-auto">
            <Tooltip
              title={lang === 'de' ? 'Glossar & Fachbegriffe' : 'Glossary & Terms'}
              align="right"
              width="w-64"
              content={
                lang === 'de'
                  ? 'Zu den Definitionen springen (Neuronales Netz, Modell, Chatbot, Generative KI, Agentensteuerung etc.)'
                  : 'Jump to definitions (Neural Network, Model, Chatbot, Generative AI, Harness etc.)'
              }
            >
              <button
                type="button"
                onClick={() => scrollToGlossary()}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors border border-slate-200 dark:border-slate-700/80 cursor-pointer"
              >
                <BookOpen className="w-3.5 h-3.5 text-blue-500" />
                <span>{lang === 'de' ? 'Glossar' : 'Glossary'}</span>
              </button>
            </Tooltip>

            <a
              href="https://docs.google.com/spreadsheets/d/1Meep9uT4Q2qRWaBM1Bwu4ZnYNB0J51ib-hP1OsOOCuI/edit?gid=355721692#gid=355721692"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-mono font-bold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-lg transition-colors border border-slate-200 dark:border-slate-700/80"
              title={lang === 'de' ? 'Original-Tabelle in neuem Reiter öffnen' : 'Open original spreadsheet in new tab'}
            >
              <span>{lang === 'de' ? 'Original-Tabelle' : 'Original Sheet'}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>

            {/* Advanced Button */}
            <button
              type="button"
              onClick={toggleAdvanced}
              aria-expanded={showAdvanced}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-mono font-bold transition-all border cursor-pointer shrink-0 ${
                showAdvanced
                  ? 'bg-blue-600 text-white border-blue-500 shadow-2xs ring-2 ring-blue-500/20'
                  : 'bg-slate-100 dark:bg-slate-800/90 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700/80'
              }`}
            >
              <SlidersHorizontal className={`w-3.5 h-3.5 ${showAdvanced ? 'text-white' : 'text-blue-500'}`} />
              <span>Filter</span>
              {activeAdvancedFiltersCount > 0 && (
                <span className={`text-xs px-1.5 py-0.5 leading-none rounded-full font-bold ${
                  showAdvanced ? 'bg-white text-blue-700' : 'bg-blue-600 text-white'
                }`}>
                  {activeAdvancedFiltersCount}
                </span>
              )}
              <span className={`text-xs ${showAdvanced ? 'text-blue-100' : 'text-slate-600 dark:text-slate-400'}`}>
                {showAdvanced ? '▲' : '▼'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Advanced Drawer: Revealed when showAdvanced is true */}
      {showAdvanced && (
        <div className="flex flex-col gap-2 sm:gap-2.5 bg-slate-50 dark:bg-slate-800/60 p-2.5 sm:p-3 rounded-xl border border-slate-200 dark:border-slate-800 animate-fadeIn">
          <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-2.5 sm:gap-y-2">
            {/* Country Filter Buttons (multi-select): wrap cleanly instead of being squeezed into horizontal scroll */}
            <div className="flex flex-wrap items-center gap-1.5 text-xs min-w-0">
              <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 shrink-0 mr-0.5 flex items-center gap-1">
                <span>🌐</span>
                <span>{lang === 'de' ? 'Länder:' : 'Countries:'}</span>
              </span>
              <button
                type="button"
                aria-pressed={selectedCountries.length === 0}
                onClick={() => setSelectedCountries([])}
                className={`inline-flex items-center justify-center min-h-[36px] sm:min-h-[28px] px-2.5 sm:px-2 xl:px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                  selectedCountries.length === 0
                    ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 border border-slate-900 dark:border-slate-100 shadow-2xs'
                    : 'bg-slate-100 dark:bg-slate-800/90 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700/80 hover:bg-slate-200/80 dark:hover:bg-slate-700 hover:text-slate-950 dark:hover:text-white'
                }`}
              >
                {lang === 'de' ? 'Alle Länder (A-Z)' : 'All Countries (A-Z)'}
              </button>
              {countries.map((c) => {
                const isSelected = selectedCountries.includes(c.country);
                return (
                  <button
                    key={c.country}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => toggleCountrySelection(c.country)}
                    className={`inline-flex items-center gap-1.5 min-h-[36px] sm:min-h-[28px] px-2.5 sm:px-2 xl:px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all cursor-pointer ${
                      isSelected
                        ? 'bg-blue-600 text-white border border-blue-500 shadow-2xs'
                        : 'bg-slate-100 dark:bg-slate-800/90 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700/80 hover:bg-slate-200/80 dark:hover:bg-slate-700 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    <CountryFlag country={c.country} fallbackEmoji={c.flag} size="sm" />
                    <span>{translateCountryName(c.country, lang)}</span>
                    <span className={`text-xs ${isSelected ? 'text-blue-100' : 'text-slate-600 dark:text-slate-400'}`}>
                      ({c.count})
                    </span>
                  </button>
                );
              })}
              {selectedCountries.length > 1 && (
                <button
                  type="button"
                  onClick={() => setSelectedCountries([])}
                  className="inline-flex items-center min-h-[36px] sm:min-h-[28px] px-2.5 sm:px-2 py-1.5 sm:py-1 rounded-lg text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold cursor-pointer shrink-0 transition-colors"
                >
                  ✕ {lang === 'de' ? 'Zurücksetzen' : 'Reset'}
                </button>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2 max-w-full w-full lg:w-auto">
              {/* Open / Hybrid / Closed Weights Segmented Toggle Button */}
              <div className="flex flex-wrap items-center gap-1 bg-slate-100 dark:bg-slate-800/90 p-1 sm:p-0.5 rounded-lg border border-slate-200 dark:border-slate-700/80 shadow-2xs max-w-full">
                <span className="text-xs font-semibold text-slate-600 dark:text-slate-400 px-1.5 xl:px-2 flex items-center gap-1">
                  <Layers className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
                  <span>{lang === 'de' ? 'Gewichte:' : 'Weights:'}</span>
                  <Tooltip
                    title={lang === 'de' ? 'Modellgewichte' : 'Model Weights'}
                    align="center"
                    width="w-60"
                    content={
                      lang === 'de'
                        ? 'Erklärung zu Offen, Hybrid und Geschlossen anzeigen.'
                        : 'Show explanation of Open, Hybrid, and Closed weights.'
                    }
                  >
                    <button
                      type="button"
                      onClick={() => scrollToWeightsExplainer()}
                      className="p-1 -m-0.5 rounded text-slate-500 dark:text-slate-400 hover:text-blue-500 transition-colors cursor-pointer"
                      aria-label={lang === 'de' ? 'Erklärung zu Modellgewichten' : 'Weights explanation'}
                    >
                      <HelpCircle className="w-3.5 h-3.5" />
                    </button>
                  </Tooltip>
                </span>
                <button
                  type="button"
                  onClick={() => setWeightsFilter('all')}
                  className={`inline-flex items-center justify-center min-h-[34px] sm:min-h-[26px] px-2.5 sm:px-2 xl:px-2.5 py-1.5 sm:py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                    weightsFilter === 'all'
                      ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-2xs'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                  }`}
                >
                  {lang === 'de' ? 'Alle' : 'All'}
                </button>

                {/* Open Button with Tooltip */}
                <Tooltip
                  title={
                    <span className="flex items-center gap-1.5 text-cyan-400 font-bold">
                      <span className="w-2 h-2 rounded-full bg-cyan-500" />
                      <span>{lang === 'de' ? WEIGHTS_CONCEPTS.open.titleDe : WEIGHTS_CONCEPTS.open.titleEn}</span>
                    </span>
                  }
                  badge={lang === 'de' ? 'Offen' : 'Open'}
                  align="center"
                  width="w-64"
                  content={
                    <div>
                      <p className="text-slate-300 leading-snug mb-2">
                        {lang === 'de' ? WEIGHTS_CONCEPTS.open.tooltipDe : WEIGHTS_CONCEPTS.open.tooltipEn}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          scrollToWeightsExplainer('weights-open');
                        }}
                        className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 hover:underline pt-1 border-t border-slate-800/80 w-full cursor-pointer font-semibold"
                      >
                        <span>{lang === 'de' ? 'Ausführliche Erklärung anzeigen ↓' : 'Show full explanation ↓'}</span>
                      </button>
                    </div>
                  }
                >
                  <button
                    type="button"
                    onClick={() => setWeightsFilter('open')}
                    className={`inline-flex items-center justify-center min-h-[34px] sm:min-h-[26px] px-2.5 sm:px-2 xl:px-2.5 py-1.5 sm:py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                      weightsFilter === 'open'
                        ? 'bg-cyan-600 text-white shadow-2xs'
                        : 'text-cyan-700 dark:text-cyan-300 hover:bg-cyan-50 dark:hover:bg-cyan-950/50'
                    }`}
                  >
                    {lang === 'de' ? 'Offen' : 'Open'}
                  </button>
                </Tooltip>

                {/* Hybrid Button with Tooltip */}
                <Tooltip
                  title={
                    <span className="flex items-center gap-1.5 text-purple-400 font-bold">
                      <span className="w-2 h-2 rounded-full bg-purple-500" />
                      <span>{lang === 'de' ? WEIGHTS_CONCEPTS.hybrid.titleDe : WEIGHTS_CONCEPTS.hybrid.titleEn}</span>
                    </span>
                  }
                  badge="Hybrid"
                  align="center"
                  width="w-64"
                  content={
                    <div>
                      <p className="text-slate-300 leading-snug mb-2">
                        {lang === 'de' ? WEIGHTS_CONCEPTS.hybrid.tooltipDe : WEIGHTS_CONCEPTS.hybrid.tooltipEn}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          scrollToWeightsExplainer('weights-hybrid');
                        }}
                        className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 hover:underline pt-1 border-t border-slate-800/80 w-full cursor-pointer font-semibold"
                      >
                        <span>{lang === 'de' ? 'Ausführliche Erklärung anzeigen ↓' : 'Show full explanation ↓'}</span>
                      </button>
                    </div>
                  }
                >
                  <button
                    type="button"
                    onClick={() => setWeightsFilter('hybrid')}
                    className={`inline-flex items-center justify-center min-h-[34px] sm:min-h-[26px] px-2.5 sm:px-2 xl:px-2.5 py-1.5 sm:py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                      weightsFilter === 'hybrid'
                        ? 'bg-purple-600 text-white shadow-2xs'
                        : 'text-purple-700 dark:text-purple-300 hover:bg-purple-50 dark:hover:bg-purple-950/50'
                    }`}
                  >
                    Hybrid
                  </button>
                </Tooltip>

                {/* Closed Button with Tooltip */}
                <Tooltip
                  title={
                    <span className="flex items-center gap-1.5 text-slate-300 font-bold">
                      <span className="w-2 h-2 rounded-full bg-slate-500" />
                      <span>{lang === 'de' ? WEIGHTS_CONCEPTS.closed.titleDe : WEIGHTS_CONCEPTS.closed.titleEn}</span>
                    </span>
                  }
                  badge={lang === 'de' ? 'Geschlossen' : 'Closed'}
                  align="center"
                  width="w-64"
                  content={
                    <div>
                      <p className="text-slate-300 leading-snug mb-2">
                        {lang === 'de' ? WEIGHTS_CONCEPTS.closed.tooltipDe : WEIGHTS_CONCEPTS.closed.tooltipEn}
                      </p>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          scrollToWeightsExplainer('weights-closed');
                        }}
                        className="inline-flex items-center gap-1 text-xs text-blue-400 hover:text-blue-300 hover:underline pt-1 border-t border-slate-800/80 w-full cursor-pointer font-semibold"
                      >
                        <span>{lang === 'de' ? 'Ausführliche Erklärung anzeigen ↓' : 'Show full explanation ↓'}</span>
                      </button>
                    </div>
                  }
                >
                  <button
                    type="button"
                    onClick={() => setWeightsFilter('closed')}
                    className={`inline-flex items-center justify-center min-h-[34px] sm:min-h-[26px] px-2.5 sm:px-2 xl:px-2.5 py-1.5 sm:py-1 text-xs font-semibold rounded-md transition-all cursor-pointer ${
                      weightsFilter === 'closed'
                        ? 'bg-slate-700 text-white dark:bg-slate-300 dark:text-slate-900 shadow-2xs'
                        : 'text-slate-700 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/70 hover:text-slate-950 dark:hover:text-white'
                    }`}
                  >
                    {lang === 'de' ? 'Geschlossen' : 'Closed'}
                  </button>
                </Tooltip>
              </div>

              {/* Search Input */}
              <div className="relative flex-1 sm:flex-initial min-w-[180px] sm:w-52 lg:w-64 max-w-full">
                <Search className="w-4 h-4 text-slate-600 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={
                    lang === 'de'
                      ? 'Lab, Modellfamilie, Werkzeuge oder Land filtern...'
                      : 'Filter by lab, model family, tooling or country...'
                  }
                  className="w-full min-h-[42px] sm:min-h-[32px] pl-9 pr-9 py-2 sm:py-1.5 text-xs bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700/80 rounded-lg text-slate-800 dark:text-slate-200 placeholder-slate-500 dark:placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 w-7 h-7 sm:w-6 sm:h-6 flex items-center justify-center rounded-md text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs cursor-pointer"
                  >
                    ✕
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Model Size Filter (Slider & Quick Category Pills) */}
          <div
            className={`flex flex-col md:flex-row md:flex-wrap md:items-center justify-between gap-2 pt-2 border-t border-slate-200/80 dark:border-slate-800/80 transition-opacity ${
              isSizeFilterDisabled ? 'opacity-50' : ''
            }`}
            aria-disabled={isSizeFilterDisabled}
            title={
              isSizeFilterDisabled
                ? lang === 'de'
                  ? 'Agentensteuerung hat keine Modellgrößen-Klassifikation'
                  : 'Agent scaffolding has no model size classification'
                : undefined
            }
          >
            {/* Left: Size Slider with [-] and [+] step buttons and active size indicator */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Tooltip
                title={lang === 'de' ? 'Modellgröße (Parameter)' : 'Model Size (Parameters)'}
                align="left"
                width="w-64"
                content={
                  isSizeFilterDisabled
                    ? lang === 'de'
                      ? 'In der Kategorie „Agentensteuerung“ gibt es keine Modellgrößen-Klassifikation, daher ist dieser Filter deaktiviert.'
                      : 'Agent scaffolding entries have no model size classification, so this filter is disabled.'
                    : lang === 'de'
                    ? 'Filtert Modelle nach Parameteranzahl: von ultrakompakten Lokalmodellen (< 0,5 Mrd. / Mikro) bis zu Spitzen-Giganten (≥ 15 Bio. / Singularität). Stufenlos über Schieberegler oder Schnellwahl-Kategorien wählbar.'
                    : 'Filter models by parameter count: from on-device (< 0.5B / Micro) to frontier megascale (≥ 15T / Singularity). Adjust via slider steps or quick-select categories.'
                }
              >
                <div
                  className={`flex items-center gap-1.5 text-xs font-semibold cursor-help ${
                    isSizeFilterDisabled
                      ? 'text-slate-400 dark:text-slate-500'
                      : 'text-slate-700 dark:text-slate-300'
                  }`}
                >
                  <Cpu
                    className={`w-3.5 h-3.5 ${
                      isSizeFilterDisabled ? 'text-slate-400 dark:text-slate-500' : 'text-blue-500'
                    }`}
                  />
                  <span>{lang === 'de' ? 'Modellgröße:' : 'Model Size:'}</span>
                  <HelpCircle className="w-3 h-3 text-slate-600 dark:text-slate-400" />
                </div>
              </Tooltip>

              {/* Compact size stepper with - and + directly flanking the active label */}
              <div
                className={`${CONTROL_SHELL_CLASS} flex items-center gap-1.5 min-[560px]:gap-1 w-full sm:w-auto justify-between sm:justify-start ${
                  isSizeFilterDisabled ? 'opacity-50 cursor-not-allowed' : ''
                }`}
              >
                <button
                  type="button"
                  onClick={() => handleSliderStep(-1)}
                  disabled={isSizeFilterDisabled || currentSliderIndex === 0}
                  aria-label={lang === 'de' ? 'Modellgrößen-Filter verkleinern' : 'Decrease model size filter'}
                  className={STEPPER_BTN_CLASS}
                >
                  <Minus className={STEPPER_ICON_CLASS} />
                </button>

                {/* Active size indicator badge */}
                <span
                  className={`${STEPPER_VALUE_CLASS} flex-1 sm:flex-none min-w-[96px] text-center ${
                    isSizeFilterDisabled
                      ? 'bg-slate-200/80 dark:bg-slate-800/80 text-slate-500 dark:text-slate-400'
                      : 'bg-white/85 dark:bg-slate-900/75 text-slate-800 dark:text-slate-100 border border-slate-200/80 dark:border-slate-700/70'
                  }`}
                >
                  {selectedSizeFilters.length === 0
                    ? (lang === 'de' ? 'Alle' : 'All')
                    : selectedSizeFilters.length > 1
                    ? (lang === 'de'
                        ? `${selectedSizeFilters.length} Klassen`
                        : `${selectedSizeFilters.length} classes`)
                    : primarySizeFilter === 'planetary_singularity'
                    ? (lang === 'de' ? 'Planetar / Sing.' : 'Planetary / Sing.')
                    : primarySizeFilter === 'massive_colossal'
                    ? (lang === 'de' ? 'Massiv / Kolossal' : 'Massive / Colossal')
                    : primarySizeFilter === 'medium_large'
                    ? (lang === 'de' ? 'Mittel / Groß' : 'Medium / Large')
                    : primarySizeFilter === 'small_tiny'
                    ? (lang === 'de' ? 'Klein / Winzig' : 'Small / Tiny')
                    : primarySizeFilter === 'mini_micro'
                    ? (lang === 'de' ? 'Mini / Mikro' : 'Mini / Micro')
                    : (lang === 'de'
                        ? `${GRANULAR_SLIDER_STEPS.find((s) => s.key === primarySizeFilter)?.nameDe || ''} (${GRANULAR_SLIDER_STEPS.find((s) => s.key === primarySizeFilter)?.rangeBadgeDe || ''})`
                        : `${GRANULAR_SLIDER_STEPS.find((s) => s.key === primarySizeFilter)?.nameEn || ''} (${GRANULAR_SLIDER_STEPS.find((s) => s.key === primarySizeFilter)?.rangeBadgeEn || ''})`)}
                </span>

                <button
                  type="button"
                  onClick={() => handleSliderStep(1)}
                  disabled={isSizeFilterDisabled || currentSliderIndex === GRANULAR_SLIDER_KEYS.length - 1}
                  aria-label={lang === 'de' ? 'Modellgrößen-Filter vergrößern' : 'Increase model size filter'}
                  className={STEPPER_BTN_CLASS}
                >
                  <Plus className={STEPPER_ICON_CLASS} />
                </button>
              </div>
            </div>

            {/* Right: Quick filter buttons for the 5 primary 2-category-combined pills + All (multi-select) */}
            <div className="flex flex-wrap items-center gap-1.5">
              {SIZE_CATEGORIES.map((cat) => {
                const isExact =
                  cat.key === 'all'
                    ? selectedSizeFilters.length === 0
                    : selectedSizeFilters.includes(cat.key);
                const isSubSelected =
                  !isExact &&
                  cat.key !== 'all' &&
                  cat.tiers.some((tierKey) => selectedSizeFilters.includes(String(tierKey)));
                const count = sizeCategoryCounts[cat.key] ?? 0;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    disabled={isSizeFilterDisabled}
                    aria-pressed={!isSizeFilterDisabled && (isExact || isSubSelected)}
                    onClick={() => toggleSizeCategorySelection(cat.key)}
                    className={`flex items-center gap-1.5 min-h-[36px] sm:min-h-[28px] px-2.5 sm:px-2 xl:px-2.5 py-1.5 sm:py-1 rounded-lg text-xs font-semibold whitespace-nowrap transition-all ${
                      isSizeFilterDisabled
                        ? 'bg-slate-100 dark:bg-slate-800/70 text-slate-400 dark:text-slate-500 border border-slate-200 dark:border-slate-700/70 cursor-not-allowed'
                        : isExact
                        ? 'bg-blue-600 text-white border border-blue-500 shadow-2xs cursor-pointer'
                        : isSubSelected
                        ? 'bg-blue-50 dark:bg-blue-950/60 text-blue-700 dark:text-blue-300 border-2 border-blue-500 shadow-2xs cursor-pointer'
                        : 'bg-slate-100 dark:bg-slate-800/90 text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-slate-700/80 hover:bg-slate-200/80 dark:hover:bg-slate-700 hover:text-slate-950 dark:hover:text-white cursor-pointer'
                    }`}
                  >
                    {cat.key !== 'all' && (
                      <span
                        className={`w-2 h-2 rounded-full ${cat.dotClass} shrink-0 ${
                          isSizeFilterDisabled ? 'grayscale opacity-40' : ''
                        }`}
                      />
                    )}
                    <span>{lang === 'de' ? cat.nameDe : cat.nameEn}</span>
                    <span
                      className={`text-xs ${
                        isSizeFilterDisabled
                          ? 'text-slate-400 dark:text-slate-500'
                          : isExact
                          ? 'text-blue-100'
                          : isSubSelected
                          ? 'text-blue-600 dark:text-blue-400 font-bold'
                          : 'text-slate-600 dark:text-slate-400'
                      }`}
                    >
                      ({count})
                    </span>
                  </button>
                );
              })}

              {/* Clear size filter button if active */}
              {hasActiveSizeFilter && !isSizeFilterDisabled && (
                <button
                  type="button"
                  onClick={() => setSelectedSizeFilters([])}
                  className="inline-flex items-center min-h-[36px] sm:min-h-[28px] px-2.5 sm:px-2 py-1.5 sm:py-1 rounded-lg text-xs text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/40 font-semibold cursor-pointer shrink-0 transition-colors"
                >
                  ✕ {lang === 'de' ? 'Zurücksetzen' : 'Reset'}
                </button>
              )}
            </div>
          </div>

          {/* Informative banner when one or more size filters are active */}
          {hasActiveSizeFilter && (() => {
            const activeInfos = selectedSizeFilters
              .map(
                (key) =>
                  GRANULAR_SLIDER_STEPS.find((s) => s.key === key) ||
                  SIZE_CATEGORIES.find((c) => c.key === key)
              )
              .filter((info): info is NonNullable<typeof info> => Boolean(info));
            const isSingle = activeInfos.length === 1;
            const singleInfo = isSingle ? activeInfos[0] : null;
            const combinedTitle = activeInfos
              .map((info) => (lang === 'de' ? info.nameDe : info.nameEn))
              .join(' + ');

            return (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs px-2.5 py-1.5 rounded-lg bg-blue-50/70 dark:bg-blue-950/40 border border-blue-200/80 dark:border-blue-900/60 text-blue-900 dark:text-blue-200">
                <div className="flex items-center gap-2 overflow-hidden text-ellipsis">
                  <span className="font-bold shrink-0">
                    {combinedTitle}
                    {isSingle ? ':' : ''}
                  </span>
                  {singleInfo ? (
                    <span className="text-blue-700 dark:text-blue-300 truncate">
                      {lang === 'de' ? singleInfo.descDe : singleInfo.descEn}
                    </span>
                  ) : (
                    <span className="text-blue-700 dark:text-blue-300 truncate">
                      {lang === 'de'
                        ? 'Zeigt Labore mit mindestens einem Modell in den gewählten Größenklassen.'
                        : 'Shows labs with at least one model in any of the selected size classes.'}
                    </span>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0 self-end sm:self-auto">
                  <Tooltip
                    content={
                      lang === 'de'
                        ? 'Karten auf Anbieter, Modellfamilie & gewählte Modelle reduzieren oder Vollansicht anzeigen'
                        : 'Toggle reduced cards (Vendor, chatbot family & selected models) vs. full cards'
                    }
                    align="right"
                    width="w-64"
                  >
                    <button
                      type="button"
                      onClick={() => setSimplifiedSizeView((prev) => !prev)}
                      className="inline-flex items-center min-h-[36px] sm:min-h-[28px] px-2.5 sm:px-2 py-1.5 sm:py-1 text-xs font-semibold rounded-lg bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-800 text-blue-700 dark:text-blue-300 hover:bg-blue-100 dark:hover:bg-blue-900/50 transition-colors cursor-pointer"
                    >
                      {simplifiedSizeView
                        ? (lang === 'de' ? 'Kompakte Ansicht: An' : 'Compact View: On')
                        : (lang === 'de' ? 'Vollansicht: An' : 'Full View: On')}
                    </button>
                  </Tooltip>
                  <span className="text-xs font-semibold text-blue-600 dark:text-blue-400">
                    {filteredLabs.length} {lang === 'de' ? 'Labore' : 'labs'}
                  </span>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {/* Grid of Lab Cards (Responsive 1 to 4 cols) */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
        {filteredLabs.map((lab) => (
          <LabMatrixCard
            key={lab.id}
            lab={lab}
            lang={lang}
            translatedTiersEn={dynamicLabTiersEn[lab.id]}
            isExpanded={expandedLabId === lab.id}
            onToggleExpand={handleToggleExpandLab}
            isSimplifiedView={isSimplifiedView}
            selectedSizeTiers={selectedSizeTiers}
            modelsByLabKey={modelsByLabKey}
            pricingPlans={pricingPlans}
            onSelectLabForBenchmark={onSelectLabForBenchmark}
            onScrollToWeightsExplainer={scrollToWeightsExplainer}
          />
        ))}
      </div>

      {/* Empty State */}
      {filteredLabs.length === 0 && (
        <div className="text-center py-12 bg-white dark:bg-slate-900 rounded-xl border border-slate-200 dark:border-slate-800">
          <p className="text-sm text-slate-500">
            {lang === 'de'
              ? 'Keine KI-Labore gefunden, die den Filterkriterien entsprechen.'
              : 'No LLM labs found matching the search criteria.'}
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery('');
              handleGroupChange('all');
              setSelectedCountries([]);
              setWeightsFilter('all');
              setSelectedSizeFilters([]);
            }}
            className="mt-3 px-3 py-1.5 text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
          >
            {lang === 'de' ? 'Alle Filter zurücksetzen' : 'Reset all filters'}
          </button>
        </div>
      )}

      {/* Weights Concepts Explainer & Glossary */}
      <LabWeightsAndGlossary
        lang={lang}
        glossaryCategory={glossaryCategory}
        onGlossaryCategoryChange={setGlossaryCategory}
        glossarySearch={glossarySearch}
        onGlossarySearchChange={setGlossarySearch}
      />
    </div>
  );
});
