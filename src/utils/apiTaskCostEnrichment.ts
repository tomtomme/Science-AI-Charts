import type { AaLeaderboardModel } from '../types/aaMonitor';
import type { ApiTokenPriceItem } from '../types/pricingMonitor';

function normKey(raw: string): string {
  return (raw || '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b(preview|beta|instruct|chat|latest|0\d{3}|202\d)\b/g, ' ')
    .replace(/[^a-z0-9]+/g, '');
}

function labMatchesCreator(lab: string, creator: string): boolean {
  const l = (lab || '').toLowerCase();
  const c = (creator || '').toLowerCase();
  if (!l || !c) return true;
  if (c.includes(l) || l.includes(c)) return true;
  if (l === 'spacexsi' && (c.includes('spacex') || c.includes('xai'))) return true;
  if (l === 'moonshot' && (c.includes('kimi') || c.includes('moonshot'))) return true;
  if (l === 'z.ai' && (c.includes('z ai') || c.includes('z.ai') || c.includes('zhipu'))) return true;
  if (l === 'alibaba' && (c.includes('alibaba') || c.includes('qwen'))) return true;
  return false;
}

function cleanEffortLabel(suffix: string | undefined, fullName: string): string | undefined {
  const src = (suffix || '').trim();
  if (src) {
    const cleaned = src
      .replace(/,\s*default fallback/i, '')
      .replace(/default fallback/i, '')
      .trim();
    if (cleaned) return cleaned;
  }
  const paren = fullName.match(/\(([^)]+)\)/);
  if (!paren) return undefined;
  const cleaned = paren[1]
    .replace(/,\s*default fallback/i, '')
    .replace(/default fallback/i, '')
    .trim();
  return cleaned || undefined;
}

/**
 * Enriches OpenRouter API pricing items with empirical Cost-per-Task & AA Intelligence Index v5
 * measurements from Artificial Analysis (capturing real hidden reasoning token consumption).
 * Falls back to bundled baseline items when live AA models are not loaded (e.g., static GitHub Pages).
 */
export function enrichApiPricesWithEmpiricalTaskCost(
  items: ApiTokenPriceItem[],
  aaModels?: AaLeaderboardModel[] | null,
  fallbackBaseline?: ApiTokenPriceItem[] | null
): ApiTokenPriceItem[] {
  const usableAa = (aaModels || []).filter(
    (m) =>
      !m.deprecated &&
      typeof m.intelligenceIndexCostPerTask === 'number' &&
      Number.isFinite(m.intelligenceIndexCostPerTask) &&
      m.intelligenceIndexCostPerTask > 0
  );

  const baselineById = new Map<string, ApiTokenPriceItem>();
  const baselineByName = new Map<string, ApiTokenPriceItem>();
  for (const b of fallbackBaseline || []) {
    if (typeof b.costPerTaskUsd === 'number' && b.costPerTaskUsd > 0) {
      baselineById.set(b.openRouterId.toLowerCase(), b);
      baselineByName.set(`${b.lab.toLowerCase()}|${normKey(b.modelName)}`, b);
    }
  }

  return items.map((item) => {
    const itemNorm = normKey(item.modelName);
    const slugNorm = normKey(item.openRouterId.split('/').pop() || '');

    if (usableAa.length > 0 && itemNorm.length >= 3) {
      const candidates = usableAa.filter((aa) => {
        if (!labMatchesCreator(item.lab, aa.creator)) return false;
        const aaReleaseNorm = normKey(aa.releaseName || aa.name);
        const aaNameNorm = normKey(aa.name);
        const aaSlugNorm = normKey(aa.releaseSlug || '');
        return (
          aaReleaseNorm === itemNorm ||
          aaNameNorm === itemNorm ||
          (slugNorm.length >= 4 && aaSlugNorm === slugNorm) ||
          (itemNorm.length >= 5 && aaReleaseNorm.startsWith(itemNorm)) ||
          (aaReleaseNorm.length >= 5 && itemNorm.startsWith(aaReleaseNorm))
        );
      });

      if (candidates.length > 0) {
        // Pick the highest-IQ variant (matches the frontier score tracked in the main chart)
        const sortedByIq = [...candidates].sort((a, b) => {
          const iqA = a.scores.iq ?? -1;
          const iqB = b.scores.iq ?? -1;
          if (iqB !== iqA) return iqB - iqA;
          return (a.intelligenceIndexCostPerTask ?? 9999) - (b.intelligenceIndexCostPerTask ?? 9999);
        });
        const best = sortedByIq[0];
        const costs = candidates
          .map((c) => c.intelligenceIndexCostPerTask!)
          .filter((v) => Number.isFinite(v) && v > 0);
        const minCost = Math.min(...costs);
        const maxCost = Math.max(...costs);
        const range: [number, number] | null =
          costs.length > 1 && maxCost - minCost >= 0.01
            ? [Math.round(minCost * 1000) / 1000, Math.round(maxCost * 1000) / 1000]
            : null;

        return {
          ...item,
          costPerTaskUsd: Math.round(best.intelligenceIndexCostPerTask! * 1000) / 1000,
          costPerTaskRangeUsd: range,
          costPerTaskEffort: cleanEffortLabel(best.suffix, best.name),
          aaIntelligenceIndex:
            typeof best.scores.iq === 'number' && Number.isFinite(best.scores.iq)
              ? best.scores.iq
              : item.aaIntelligenceIndex ?? null,
          timePerTaskSec: best.intelligenceIndexTimePerTask ?? item.timePerTaskSec ?? null,
        };
      }
    }

    // Preserve already-populated empirical metrics
    if (typeof item.costPerTaskUsd === 'number' && item.costPerTaskUsd > 0) {
      return item;
    }

    // Fall back to bundled snapshot AA metrics if same model was refreshed via OpenRouter only
    const base =
      baselineById.get(item.openRouterId.toLowerCase()) ||
      baselineByName.get(`${item.lab.toLowerCase()}|${itemNorm}`);
    if (base) {
      return {
        ...item,
        costPerTaskUsd: base.costPerTaskUsd,
        costPerTaskRangeUsd: base.costPerTaskRangeUsd ?? null,
        costPerTaskEffort: base.costPerTaskEffort,
        aaIntelligenceIndex: base.aaIntelligenceIndex ?? null,
        timePerTaskSec: base.timePerTaskSec ?? null,
      };
    }

    return item;
  });
}

/**
 * Computes the mathematically non-dominated Pareto Frontier over (Cost per Task ↓, AA-IQ ↑).
 * A model is Pareto-optimal iff no other model in the list achieves both >= IQ and <= Cost/Task
 * with at least one strict advantage (scale-invariant & immune to tiny low-IQ distortion).
 */
export function computeParetoFrontierIds(items: ApiTokenPriceItem[]): Set<string> {
  const eligible = items.filter(
    (m) =>
      typeof m.costPerTaskUsd === 'number' &&
      Number.isFinite(m.costPerTaskUsd) &&
      m.costPerTaskUsd > 0 &&
      typeof m.aaIntelligenceIndex === 'number' &&
      Number.isFinite(m.aaIntelligenceIndex) &&
      m.aaIntelligenceIndex >= 15 // exclude near-zero capability models from cluttering frontier
  );

  const frontier = new Set<string>();
  for (const a of eligible) {
    let dominated = false;
    for (const b of eligible) {
      if (a.id === b.id) continue;
      const bCheaperOrEqual = b.costPerTaskUsd! <= a.costPerTaskUsd!;
      const bSmarterOrEqual = b.aaIntelligenceIndex! >= a.aaIntelligenceIndex!;
      const strictAdvantage =
        b.costPerTaskUsd! < a.costPerTaskUsd! || b.aaIntelligenceIndex! > a.aaIntelligenceIndex!;
      if (bCheaperOrEqual && bSmarterOrEqual && strictAdvantage) {
        dominated = true;
        break;
      }
    }
    if (!dominated) {
      frontier.add(a.id);
    }
  }
  return frontier;
}
