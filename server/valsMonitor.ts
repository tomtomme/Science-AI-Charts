import os from 'node:os';
import path from 'node:path';
import { applyKnownModelAliases } from './utils/modelAliases.ts';
import type { ManualRowMapping } from '../src/types/integrityMonitor.ts';
import type {
  ValsArchiveBackfillResponse,
  ValsArchiveMatchedRow,
  ValsArchiveUnmatchedModel,
  ValsArchiveVersionKey,
  ValsArchiveVersionPlan,
  ValsCheckReport,
  ValsDiffItem,
  ValsLeaderboardModel,
  ValsMonitorStatusResponse,
  ValsRemovedRowItem,
  ValsSheetModelSnapshot,
} from '../src/types/valsMonitor.ts';
import {
  SCORE_DIFF_THRESHOLD,
  computeReleaseDateTiebreaker,
  countDiffStatuses,
  createMonitorRuntime,
  fetchTextWithTimeout,
  formatExactScore,
  haveCompatibleModelVariants,
  matchCompanyName,
  reserveManualMappings,
} from './utils/monitorBase.ts';

const VALS_INDEX_URL = 'https://www.vals.ai/benchmarks/vals_index';
const CACHE_FILE_PATH = path.join(os.tmpdir(), 'science-iq-vals-monitor-cache-v2.json');

function decodeHtmlAttr(input: string): string {
  return input
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

function decodeAstroValue(val: unknown): unknown {
  if (Array.isArray(val) && val.length === 2 && (val[0] === 0 || val[0] === 1)) {
    if (val[0] === 0) {
      const inner = val[1];
      if (inner && typeof inner === 'object') {
        if (Array.isArray(inner)) {
          return inner.map(decodeAstroValue);
        }
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(inner as Record<string, unknown>)) {
          out[k] = decodeAstroValue(v);
        }
        return out;
      }
      return inner;
    }
    if (val[0] === 1 && Array.isArray(val[1])) {
      return val[1].map(decodeAstroValue);
    }
  }
  if (Array.isArray(val)) {
    return val.map(decodeAstroValue);
  }
  return val;
}

interface RawValsAstroItem {
  position?: unknown;
  model?: unknown;
  accuracy?: unknown;
  company?: unknown;
  slug?: unknown;
  cost?: unknown;
}

export async function fetchLiveValsLeaderboard(
  previousKnownIds: string[] = []
): Promise<{
  updatedAt: string | null;
  versionLabel: string;
  models: ValsLeaderboardModel[];
  newlyDiscoveredIds: string[];
}> {
  const html = await fetchTextWithTimeout(
    VALS_INDEX_URL,
    'Science-AI-Charts-ValsMonitor/1.0 (+https://www.vals.ai/benchmarks/vals_index)',
    'text/html,*/*'
  );
  const islandMatches = Array.from(html.matchAll(/<astro-island\b([^>]*)>/gi));

  let rawItems: RawValsAstroItem[] | null = null;
  let graphDate: string | null = null;
  let versionLabel = '';

  for (const m of islandMatches) {
    const attrs = m[1] || '';
    const propsMatch = attrs.match(/\bprops="([^"]+)"/i);
    if (!propsMatch) continue;
    const decodedAttr = decodeHtmlAttr(propsMatch[1]);

    if (
      decodedAttr.includes('BenchmarkVersionSelector') ||
      decodedAttr.includes('currentVersion') ||
      decodedAttr.includes('"versions"')
    ) {
      try {
        const verObj = JSON.parse(decodedAttr) as Record<string, unknown>;
        const curVer = decodeAstroValue(verObj.currentVersion);
        if (typeof curVer === 'string' && curVer.trim()) {
          versionLabel = curVer.trim();
        }
        const decodedVersions = decodeAstroValue(verObj.versions);
        if (!versionLabel && Array.isArray(decodedVersions)) {
          const versionsList = decodedVersions as Array<Record<string, unknown>>;
          const activeVer =
            versionsList.find(
              (v) =>
                v &&
                typeof v === 'object' &&
                String(v.slug || '').trim().toLowerCase() === 'vals_index' &&
                typeof v.label === 'string' &&
                /^v\d+(?:\.\d+)*$/i.test(v.label.trim())
            ) ??
            versionsList.find(
              (v) =>
                v &&
                typeof v === 'object' &&
                typeof v.label === 'string' &&
                /^v\d+(?:\.\d+)*$/i.test(v.label.trim())
            );
          if (activeVer && typeof activeVer.label === 'string') {
            versionLabel = activeVer.label.trim();
          }
        }
      } catch {
        // Optional version metadata
      }
    }

    if (!decodedAttr.includes('regularLeaderboardItems')) continue;

    let parsedObj: Record<string, unknown>;
    try {
      parsedObj = JSON.parse(decodedAttr) as Record<string, unknown>;
    } catch {
      continue;
    }

    const items = decodeAstroValue(parsedObj.regularLeaderboardItems);
    if (Array.isArray(items) && items.length > 0) {
      rawItems = items as RawValsAstroItem[];
      const gd = decodeAstroValue(parsedObj.graphDate);
      if (typeof gd === 'string' && gd.trim()) {
        graphDate = gd.trim();
      }
      const badge = decodeAstroValue(parsedObj.badgeLabel);
      if (!versionLabel && typeof badge === 'string' && /v\d+(?:\.\d+)?/i.test(badge)) {
        const bm = badge.match(/(v\d+(?:\.\d+)?)/i);
        if (bm) versionLabel = bm[1];
      }
      break;
    }
  }

  if (!rawItems || rawItems.length === 0) {
    throw new Error('Could not find regularLeaderboardItems on vals.ai/benchmarks/vals_index.');
  }

  const prevSet = new Set(previousKnownIds);
  const hasBaseline = prevSet.size > 0;
  const seenIds = new Set<string>();
  const models: ValsLeaderboardModel[] = [];

  for (let i = 0; i < rawItems.length; i++) {
    const raw = rawItems[i];
    const name = String(raw.model || '').trim();
    if (!name) continue;

    const company = String(raw.company || '').trim();
    const accRaw = String(raw.accuracy ?? '').replace(/%$/, '').trim();
    const score = Number(accRaw);
    if (!Number.isFinite(score)) continue;

    const dotIdx = accRaw.indexOf('.');
    const scoreDecimals = dotIdx !== -1 ? accRaw.length - dotIdx - 1 : 0;
    const rankNum = Number(raw.position);
    const rank = Number.isFinite(rankNum) && rankNum > 0 ? rankNum : i + 1;
    const costNum = raw.cost !== null && raw.cost !== undefined ? Number(raw.cost) : null;
    const slugRaw = String(raw.slug || '').trim();
    const id =
      slugRaw ||
      name
        .toLowerCase()
        .replace(/[^a-z0-9.]+/g, '-')
        .replace(/^-+|-+$/g, '');

    if (!id || seenIds.has(id)) continue;
    if (isNonLlmValsModel(id, name)) continue;
    seenIds.add(id);

    models.push({
      id,
      name,
      company,
      rank,
      score,
      scoreDecimals,
      roundedScore: score,
      cost: costNum !== null && Number.isFinite(costNum) ? Math.round(costNum * 100) / 100 : null,
      isNewToSource: hasBaseline && !prevSet.has(id),
    });
  }

  if (models.length < 20) {
    throw new Error(`Parsed unexpectedly few Vals Index rows (${models.length}).`);
  }

  models.sort((a, b) => a.rank - b.rank);
  const newlyDiscoveredIds = models.filter((m) => m.isNewToSource).map((m) => m.id);

  // Also fetch archived Vals Index versions (v2.2, v2.1, v2, v1) in parallel so models that only
  // appeared in historical Vals releases can still be discovered and added as new Sheet rows
  // (while never polluting live v2.3 Raw scores or removed-row audits).
  const archiveResults = await Promise.allSettled(
    VALS_ARCHIVE_SPECS.map(async (spec) => ({
      version: spec.version,
      data: await fetchArchivedValsVersionModels(spec.slug),
    }))
  );

  const liveByKey = new Map<string, ValsLeaderboardModel>();
  for (const lm of models) {
    const normKey = normalizeValsModelName(lm.name).compactBase;
    if (normKey) liveByKey.set(normKey, lm);
    liveByKey.set(lm.id.toLowerCase(), lm);
  }

  const archiveOnlyMap = new Map<string, ValsLeaderboardModel>();
  for (const settled of archiveResults) {
    if (settled.status !== 'fulfilled') continue;
    const { version, data } = settled.value;
    for (const am of data.models) {
      if (isNonLlmValsModel(am.id, am.name)) continue;
      const normKey = normalizeValsModelName(am.name).compactBase || am.id.toLowerCase();
      const liveHit = liveByKey.get(am.id.toLowerCase()) ?? liveByKey.get(normKey);
      if (liveHit) {
        liveHit.archiveScores = { ...(liveHit.archiveScores ?? {}), [version]: am.score };
        continue;
      }

      const existingArchive = archiveOnlyMap.get(normKey);
      if (existingArchive) {
        if (existingArchive.archiveScores && existingArchive.archiveScores[version] === undefined) {
          existingArchive.archiveScores[version] = am.score;
        }
        continue;
      }

      const archiveId = `archive:${am.id}`;
      archiveOnlyMap.set(normKey, {
        ...am,
        id: archiveId,
        isNewToSource: false,
        archiveOnlyVersion: version,
        archiveScores: { [version]: am.score },
      });
    }
  }

  const combinedModels = [...models, ...Array.from(archiveOnlyMap.values())];

  return {
    updatedAt: graphDate,
    versionLabel,
    models: combinedModels,
    newlyDiscoveredIds,
  };
}

const NON_LLM_VALS_MODEL_RE =
  /\b(?:decision|gemini[- ]decision|tts|stt|whisper|transcribe|imagen|veo|sora|flux|midjourney|dall[- ]?e|stable[- ]?diffusion|lyria|suno|udio|embed(?:ding)?s?|rerank(?:er)?|audio[- ]only|video[- ]only|image[- ]gen)\b/i;

function isNonLlmValsModel(rawKey: string, name: string): boolean {
  const combined = `${rawKey || ''} ${name || ''}`;
  return NON_LLM_VALS_MODEL_RE.test(combined);
}

interface ParsedValsModelName {
  compactFull: string;
  compactBase: string;
  compactWithoutParams: string;
  paramTokens: string[];
  variantTokens: Set<string>;
  qualifiers: string[];
}

const STRICT_VARIANT_TOKENS = [
  'mini',
  'nano',
  'micro',
  'flash',
  'lite',
  'pro',
  'ultra',
  'max',
  'plus',
  'prev',
  'turbo',
  'open',
  'oss',
  'ember',
  'glimmer',
  'spark',
  'wonder',
  'full',
  'thinking',
  'fast',
  'speciale',
];

function normalizeValsModelName(raw: string): ParsedValsModelName {
  let s = (raw || '').toLowerCase().trim();
  s = s.replace(/[^\p{L}\p{N}\s()._-]/gu, ' ');
  s = s.replace(/\bchatgpt[-\s]*/g, 'gpt ');
  s = s.replace(/\bdeepseek\s+v(?=\d)/g, 'deepseek ');
  s = s.replace(/\bqwen(?=\d)/g, 'qwen ');
  s = applyKnownModelAliases(s);
  s = s.replace(/\bminimax[-\s]*/g, 'minimax ');
  s = s.replace(/\bpreview\b/g, 'prev');
  s = s.replace(/(\b\d+)\.0\b/g, '$1');

  if (/^\s*wonder(?:\s+full)?\s*$/i.test(s)) {
    s = `muse ${s}`;
  }
  if (/^\s*hy4(?:\b|\s|$)/i.test(s) && !/\btencent\b/.test(s)) {
    s = `tencent ${s}`;
  }

  const qualifiers: string[] = [];
  const baseWithoutParens = s.replace(/\(([^)]+)\)/g, (_m, inner: string) => {
    const trimmed = inner.trim().toLowerCase();
    qualifiers.push(trimmed);
    // Keep true model-variant names like "(Speciale)" in the base name so they never collide with the non-Speciale base model
    if (/\bspeciale\b/.test(trimmed)) {
      return ` ${trimmed} `;
    }
    return ' ';
  });

  const paramTokens: string[] = [];
  const withoutParams = baseWithoutParens.replace(/\b(\d+(?:\.\d+)?)\s*([bm])\b/gi, (_m, n, u) => {
    paramTokens.push(`${n}${String(u).toLowerCase()}`);
    return ' ';
  });

  const variantTokens = new Set<string>();
  const words = baseWithoutParens.split(/[^a-z0-9]+/).filter(Boolean);
  for (const w of words) {
    if (STRICT_VARIANT_TOKENS.includes(w)) {
      variantTokens.add(w);
    }
  }

  return {
    compactFull: s.replace(/[^a-z0-9]/g, ''),
    compactBase: baseWithoutParens.replace(/[^a-z0-9]/g, ''),
    compactWithoutParams: withoutParams.replace(/[^a-z0-9]/g, ''),
    paramTokens,
    variantTokens,
    qualifiers,
  };
}

function haveCompatibleVariants(a: ParsedValsModelName, b: ParsedValsModelName): boolean {
  return haveCompatibleModelVariants(a, b, STRICT_VARIANT_TOKENS);
}

function scoreValsSheetCandidate(
  src: ValsLeaderboardModel,
  sheet: ValsSheetModelSnapshot
): number {
  const sNorm = normalizeValsModelName(src.name);
  const candidates = [
    normalizeValsModelName(sheet.displayName),
    normalizeValsModelName(sheet.name),
  ];

  let bestNameScore = 0;
  let matchedParsed = candidates[0];

  for (const c of candidates) {
    if (!haveCompatibleVariants(sNorm, c)) continue;

    let score = 0;
    if (c.compactFull === sNorm.compactFull) {
      score = 920;
    } else if (c.compactBase === sNorm.compactBase && c.compactBase.length >= 4) {
      score = 880;
    } else if (
      sNorm.paramTokens.length > 0 &&
      c.paramTokens.length === 0 &&
      c.compactBase === sNorm.compactWithoutParams &&
      c.compactBase.length >= 6
    ) {
      score = 810;
    } else if (
      sNorm.paramTokens.length === 0 &&
      c.paramTokens.length > 0 &&
      sNorm.compactBase === c.compactWithoutParams &&
      sNorm.compactBase.length >= 6
    ) {
      score = 790;
    } else if (
      sheet.colK !== null &&
      c.compactBase.length >= 6 &&
      sNorm.compactBase.length >= 6 &&
      c.compactBase.startsWith(sNorm.compactBase) &&
      /^\d{4}$/.test(c.compactBase.slice(sNorm.compactBase.length))
    ) {
      score = 730;
    }

    if (score > bestNameScore) {
      bestNameScore = score;
      matchedParsed = c;
    }
  }

  if (bestNameScore === 0) return 0;

  let totalScore = bestNameScore;
  const qStr = matchedParsed.qualifiers.join(' ');
  if (/\b(max|xhigh|highest|high)\b/.test(qStr)) totalScore += 35;
  if (/\b(med|medium|low|fast|lite)\b/.test(qStr)) totalScore -= 90;

  if (sheet.colK !== null) totalScore += 40;
  if (sheet.colKIsBold === true) totalScore += 20;
  if (matchCompanyName(src.company, sheet.companyName)) totalScore += 25;
  totalScore += computeReleaseDateTiebreaker(sheet.releaseDate, 2025);

  return totalScore;
}

export interface ValsPreferencesInput {
  ignoredIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
}

export function buildValsDiffs(
  sourceModels: ValsLeaderboardModel[],
  sheetModels: ValsSheetModelSnapshot[],
  preferences?: ValsPreferencesInput
): ValsDiffItem[] {
  const ignoredSet = new Set(preferences?.ignoredIds ?? []);
  const liveModels = sourceModels.filter((m) => !m.archiveOnlyVersion);
  const archiveOnlyModels = sourceModels.filter((m) => Boolean(m.archiveOnlyVersion));

  // 1. Match live v2.x leaderboard models exclusively (preserving 1-to-1 Sheet row uniqueness)
  const { usedSheetRows, resolvedMatches } = reserveManualMappings(
    liveModels,
    sheetModels,
    ignoredSet,
    preferences?.manualMappings ?? {}
  );

  for (const src of liveModels) {
    if (ignoredSet.has(src.id) || resolvedMatches.has(src.id)) continue;

    let bestMatch: ValsSheetModelSnapshot | null = null;
    let bestScore = 0;

    for (const candidate of sheetModels) {
      if (usedSheetRows.has(candidate.sheetRowNumber)) continue;
      const score = scoreValsSheetCandidate(src, candidate);
      if (score >= 700 && score > bestScore) {
        bestScore = score;
        bestMatch = candidate;
      }
    }

    if (bestMatch) {
      usedSheetRows.add(bestMatch.sheetRowNumber);
      resolvedMatches.set(src.id, bestMatch);
    }
  }

  // 2. Match archive-only models against ALL Sheet models (including rows already matched by live
  // or higher-effort variants) purely to detect models that have NO row in the Sheet yet.
  const archiveMatches = new Map<string, ValsSheetModelSnapshot>();
  const manualMappings = preferences?.manualMappings ?? {};
  const sheetByRow = new Map<number, ValsSheetModelSnapshot>(
    sheetModels.map((s) => [s.sheetRowNumber, s])
  );
  for (const src of archiveOnlyModels) {
    if (ignoredSet.has(src.id)) continue;
    const rawArchiveId = src.id.replace(/^archive:/, '');
    const mapped = manualMappings[src.id] ?? manualMappings[rawArchiveId];
    if (mapped && sheetByRow.has(mapped.sheetRowNumber)) {
      archiveMatches.set(src.id, sheetByRow.get(mapped.sheetRowNumber)!);
      continue;
    }
    let bestMatch: ValsSheetModelSnapshot | null = null;
    let bestScore = 0;
    for (const candidate of sheetModels) {
      const score = scoreValsSheetCandidate(src, candidate);
      if (score >= 700 && score > bestScore) {
        bestScore = score;
        bestMatch = candidate;
      }
    }
    if (bestMatch) {
      archiveMatches.set(src.id, bestMatch);
    }
  }

  return sourceModels.map((src): ValsDiffItem => {
    const base = {
      valsId: src.id,
      valsName: src.name,
      company: src.company,
      rank: src.rank,
      liveScore: src.score,
      scoreDecimals: src.scoreDecimals,
      writeScore: src.score,
      ...(src.archiveOnlyVersion ? { archiveOnlyVersion: src.archiveOnlyVersion } : {}),
      ...(src.archiveScores ? { archiveScores: src.archiveScores } : {}),
    };

    if (ignoredSet.has(src.id)) {
      return {
        ...base,
        status: 'ignored',
        matchedModelId: null,
        matchedDisplayName: null,
        sheetRowNumber: null,
        currentColK: null,
        currentColKIsBold: null,
        reason: 'Vom Benutzer ignoriert.',
      };
    }

    // Archive-only models NEVER overwrite live Vals Raw (Col AA); they either already exist
    // in the Sheet (unchanged) or are surfaced as new_unmatched so the user can add a row.
    if (src.archiveOnlyVersion) {
      const archMatch = archiveMatches.get(src.id) ?? null;
      if (archMatch) {
        return {
          ...base,
          status: 'unchanged',
          matchedModelId: archMatch.id,
          matchedDisplayName: archMatch.displayName,
          sheetRowNumber: archMatch.sheetRowNumber,
          currentColK: archMatch.colK,
          currentColKIsBold: archMatch.colKIsBold,
          reason: `Archiv-Modell (${src.archiveOnlyVersion}) ist bereits im Sheet vorhanden.`,
        };
      }
      const verScoresText = Object.entries(src.archiveScores ?? {})
        .map(([v, s]) => `${v}: ${formatExactScore(s, 2)}`)
        .join(', ');
      return {
        ...base,
        status: 'new_unmatched',
        matchedModelId: null,
        matchedDisplayName: null,
        sheetRowNumber: null,
        currentColK: null,
        currentColKIsBold: null,
        reason: `Aus Vals-Archiv (${verScoresText || src.archiveOnlyVersion}) — noch keine Zeile im Sheet.`,
      };
    }

    const bestMatch = resolvedMatches.get(src.id) ?? null;
    if (!bestMatch) {
      return {
        ...base,
        status: 'new_unmatched',
        matchedModelId: null,
        matchedDisplayName: null,
        sheetRowNumber: null,
        currentColK: null,
        currentColKIsBold: null,
        reason: 'Kein passendes Modell gefunden — zuordnen oder neu ergänzen.',
      };
    }

    if (bestMatch.colK === null) {
      return {
        ...base,
        status: 'missing',
        matchedModelId: bestMatch.id,
        matchedDisplayName: bestMatch.displayName,
        sheetRowNumber: bestMatch.sheetRowNumber,
        currentColK: null,
        currentColKIsBold: bestMatch.colKIsBold,
        reason: 'Wert fehlt noch (wird offiziell übernommen).',
      };
    }

    const isEstimateNonBold = bestMatch.colKIsBold === false;
    const delta = Math.abs(bestMatch.colK - src.score);
    const liveFormatted = formatExactScore(src.score, src.scoreDecimals);

    if (isEstimateNonBold) {
      return {
        ...base,
        status: 'overwrite_estimate',
        matchedModelId: bestMatch.id,
        matchedDisplayName: bestMatch.displayName,
        sheetRowNumber: bestMatch.sheetRowNumber,
        currentColK: bestMatch.colK,
        currentColKIsBold: false,
        reason: `Schätzwert (${bestMatch.colK}) → offiziellen Wert (${liveFormatted}) übernehmen.`,
      };
    }

    if (delta >= SCORE_DIFF_THRESHOLD) {
      return {
        ...base,
        status: 'changed',
        matchedModelId: bestMatch.id,
        matchedDisplayName: bestMatch.displayName,
        sheetRowNumber: bestMatch.sheetRowNumber,
        currentColK: bestMatch.colK,
        currentColKIsBold: bestMatch.colKIsBold,
        reason: `Offizieller Wert weicht ab (${bestMatch.colK} → ${liveFormatted}).`,
      };
    }

    return {
      ...base,
      status: 'unchanged',
      matchedModelId: bestMatch.id,
      matchedDisplayName: bestMatch.displayName,
      sheetRowNumber: bestMatch.sheetRowNumber,
      currentColK: bestMatch.colK,
      currentColKIsBold: bestMatch.colKIsBold,
      reason: 'Synchron.',
    };
  });
}

function summarizeValsReportCounts(
  _totalSourceModels: number,
  versionLabel: string,
  diffs: ValsDiffItem[],
  hasSheetModels: boolean
) {
  const counts = countDiffStatuses(diffs);
  let summaryDe = '';
  let summaryEn = '';

  if (!hasSheetModels) {
    summaryDe = `Live-Daten für Vals Index ${versionLabel} geladen.`;
    summaryEn = `Live data loaded for Vals Index ${versionLabel}.`;
  } else if (counts.actionableCount > 0) {
    const partsDe: string[] = [];
    const partsEn: string[] = [];
    if (counts.unmatchedCount > 0) {
      partsDe.push(`${counts.unmatchedCount} nicht zugeordnet`);
      partsEn.push(`${counts.unmatchedCount} unmatched`);
    }
    if (counts.missingCount > 0) {
      partsDe.push(`${counts.missingCount} fehlend`);
      partsEn.push(`${counts.missingCount} missing`);
    }
    if (counts.overwriteEstimateCount > 0) {
      partsDe.push(
        counts.overwriteEstimateCount === 1 ? '1 Schätzwert' : `${counts.overwriteEstimateCount} Schätzwerte`
      );
      partsEn.push(`${counts.overwriteEstimateCount} estimate(s)`);
    }
    if (counts.changedCount > 0) {
      partsDe.push(`${counts.changedCount} geändert`);
      partsEn.push(`${counts.changedCount} changed`);
    }
    summaryDe = `${partsDe.join(', ')}.`;
    summaryEn = `${partsEn.join(', ')}.`;
  } else {
    summaryDe = 'Alle Einträge sind aktuell.';
    summaryEn = 'All entries are up to date.';
  }

  return { ...counts, summaryDe, summaryEn };
}

type ValsLiveResult = {
  updatedAt: string | null;
  versionLabel: string;
  models: ValsLeaderboardModel[];
  newlyDiscoveredIds: string[];
};

function computeRemovedValsRows(
  sheetModels: ValsSheetModelSnapshot[],
  diffs: ValsDiffItem[],
  versionLabel: string
): ValsRemovedRowItem[] {
  const matchedSheetRows = new Set<number>();
  for (const d of diffs) {
    if (d.archiveOnlyVersion) continue;
    if (typeof d.sheetRowNumber === 'number' && d.sheetRowNumber > 0) {
      matchedSheetRows.add(d.sheetRowNumber);
    }
  }
  const verText = versionLabel ? `Vals ${versionLabel}` : 'aktuellen Vals-Leaderboard';
  const removed: ValsRemovedRowItem[] = [];
  for (const sheet of sheetModels) {
    if (sheet.colK === null || sheet.colKIsBold === false) continue;
    if (matchedSheetRows.has(sheet.sheetRowNumber)) continue;
    removed.push({
      sheetRowNumber: sheet.sheetRowNumber,
      modelId: sheet.id,
      displayName: sheet.displayName,
      currentScore: sheet.colK,
      currentIsBold: sheet.colKIsBold,
      reason: `Wert (${sheet.colK}) steht in Vals Raw, Modell fehlt aber im ${verText}.`,
    });
  }
  removed.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  return removed;
}

const runtime = createMonitorRuntime<
  ValsLeaderboardModel,
  ValsSheetModelSnapshot,
  ValsDiffItem,
  ValsCheckReport,
  ValsLiveResult
>({
  label: 'Vals',
  cacheFilePath: CACHE_FILE_PATH,
  sourceUrl: VALS_INDEX_URL,
  reportSchemaVersion: 5,
  checkFailureFallbackMessage: 'Vals Index check failed.',
  fetchLiveLeaderboard: fetchLiveValsLeaderboard,
  buildDiffs: buildValsDiffs,
  summarizeCounts: (live, diffs, hasSheetModels, existingReport) =>
    summarizeValsReportCounts(
      live.models.filter((m) => !m.archiveOnlyVersion).length,
      live.versionLabel || existingReport?.versionLabel || '',
      diffs,
      hasSheetModels
    ),
  createReport: ({
    checkedAt,
    nextCheckDueAt,
    live,
    baselineKnownCount,
    trigger,
    diffs,
    counts,
  }) => ({
    checkedAt,
    nextCheckDueAt,
    sourceUpdatedAt: live.updatedAt,
    versionLabel: live.versionLabel,
    sourceUrl: VALS_INDEX_URL,
    totalSourceModels: live.models.filter((m) => !m.archiveOnlyVersion).length,
    baselineKnownCount,
    newlyDiscoveredSourceIds: live.newlyDiscoveredIds,
    trigger,
    models: live.models,
    diffs,
    ...counts,
  }),
  getDiffSourceId: (d) => d.valsId,
  markDiffIgnored: (d) => ({
    ...d,
    status: 'ignored',
    matchedModelId: null,
    matchedDisplayName: null,
    sheetRowNumber: null,
    currentColK: null,
    currentColKIsBold: null,
    reason: 'Vom Benutzer ignoriert.',
  }),
  enrichReportWithSheetModels: (report, sheetModels, diffs) => {
    const removedRows = computeRemovedValsRows(sheetModels, diffs, report.versionLabel);
    return {
      removedRows,
      removedCount: removedRows.length,
    };
  },
});

export async function getValsMonitorStatus(): Promise<ValsMonitorStatusResponse> {
  return runtime.getStatus();
}

export async function runValsCheck(options?: {
  models?: ValsSheetModelSnapshot[];
  trigger?: 'manual' | 'daily_auto';
  replaceAll?: boolean;
  ignoredIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
}): Promise<ValsCheckReport> {
  return runtime.runCheck(options);
}

export async function updateValsPreferences(options: {
  replaceAll?: boolean;
  ignoredIds?: string[];
  ignoreIds?: string[];
  unignoreIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
  unmapIds?: string[];
  models?: ValsSheetModelSnapshot[];
}): Promise<ValsCheckReport | null> {
  return runtime.updatePreferences(options);
}

const VALS_ARCHIVE_SPECS: ReadonlyArray<{ version: ValsArchiveVersionKey; slug: string }> = [
  { version: 'v2.2', slug: 'vals_index_v2_2' },
  { version: 'v2.1', slug: 'vals_index_v2_1' },
  { version: 'v2', slug: 'vals_index_v2' },
  { version: 'v1', slug: 'vals_index_v1' },
];

const ARCHIVE_HOST_PROVIDERS = new Set([
  'bedrock',
  'baseten',
  'fireworks',
  'fireworks ai',
  'together',
  'together ai',
  'openrouter',
  'deepinfra',
  'novita',
  'vertex',
  'azure',
]);

const ARCHIVE_KEY_PREFIX_TO_COMPANY: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  meta: 'Meta',
  deepseek: 'DeepSeek',
  alibaba: 'Alibaba',
  qwen: 'Alibaba',
  mistralai: 'Mistral AI',
  mistral: 'Mistral AI',
  grok: 'xAI',
  xai: 'xAI',
  zai: 'Z.ai',
  zhipu: 'Z.ai',
  kimi: 'Moonshot AI',
  moonshot: 'Moonshot AI',
  minimax: 'MiniMax',
  tencent: 'Tencent',
  amazon: 'Amazon',
  xiaomi: 'Xiaomi',
  nvidia: 'Nvidia',
  stepfun: 'StepFun',
  thinkingmachines: 'Thinking Machines',
  reflection: 'Reflection',
  inception: 'Inception',
  ant: 'Ant',
};

function resolveArchiveCompany(rawKey: string, rawProvider: unknown): string {
  const providerStr = typeof rawProvider === 'string' ? rawProvider.trim() : '';
  const prefix = rawKey.includes('/') ? rawKey.split('/')[0].trim().toLowerCase() : '';
  const tailLow = (rawKey.includes('/') ? rawKey.slice(rawKey.indexOf('/') + 1) : rawKey).toLowerCase();

  if (tailLow.includes('nemotron')) return 'Nvidia';
  if (tailLow.includes('deepseek')) return 'DeepSeek';
  if (tailLow.includes('mistral') || tailLow.includes('ministral')) return 'Mistral AI';
  if (tailLow.includes('ember') || tailLow.includes('muse')) return 'Meta';
  if (tailLow.includes('ergo')) return 'Amazon';

  if (providerStr && !ARCHIVE_HOST_PROVIDERS.has(providerStr.toLowerCase())) {
    return providerStr;
  }
  if (prefix && ARCHIVE_KEY_PREFIX_TO_COMPANY[prefix]) {
    return ARCHIVE_KEY_PREFIX_TO_COMPANY[prefix];
  }
  return providerStr || prefix;
}

function humanizeValsArchiveSlug(rawKey: string): string {
  const prefix = rawKey.includes('/') ? rawKey.split('/')[0].trim().toLowerCase() : '';
  let s = rawKey.includes('/') ? rawKey.slice(rawKey.indexOf('/') + 1) : rawKey;

  // Normalize Vals internal API slug quirks to match standard leaderboard / Sheet names
  s = s.replace(/(\d+)p(\d+)/gi, '$1.$2');
  s = s.replace(/_/g, ' ');
  // Strip trailing API snapshot dates & thinking/reasoning/oss suffixes
  s = s.replace(/[- ]20\d{2}-\d{2}-\d{2}\b/g, '');
  s = s.replace(/[- ]20\d{6}\b/g, '');
  s = s.replace(/[- ](?:thinking|reasoning|oss)\b/gi, '');
  // Strip Google "-preview" suffix (Sheet uses "Gemini 3.1 Pro", "Gemini 3 Flash", etc.)
  if (/\bgemini\b/i.test(s)) {
    s = s.replace(/[- ]preview\b/gi, '');
  }
  // Strip trailing Grok 4-digit MMDD snapshot tags like "grok-4.20-0309" before hyphen-to-dot conversion
  s = s.replace(/\b(grok[- ]\d+\.\d+)[- ]\d{4}\b/gi, '$1');
  // Convert hyphenated version pairs like "4-6", "4-5", "4-1" -> "4.6", "4.5", "4.1"
  s = s.replace(/\b(\d+)-(\d+)\b/g, '$1.$2');
  // Strip MoE parameter suffixes like "-120b-a12b", "-550b-a55b", "-30b-a3b"
  s = s.replace(/[- ]\d+(?:\.\d+)?b[- ]a\d+(?:\.\d+)?b\b/gi, '');
  s = s.replace(/\s+/g, ' ').trim();

  const low = s.toLowerCase().replace(/[-_]+/g, ' ').replace(/\s+/g, ' ').trim();

  // Targeted known Vals archive slug -> canonical leaderboard name mappings
  if (low === 'muse spark') return 'Muse Spark 1.0';
  if (
    low === 'muse spark 1 3' ||
    low === 'muse spark 1.3' ||
    low === 'muse spark 1 3 max' ||
    low === 'muse spark 1.3 max'
  ) {
    return 'Muse Spark 1.3';
  }
  if (low === 'ember 1' || low === 'muse ember 1') return 'Muse Ember';
  if (low === 'ergo 1.0' || low === 'ergo 1' || (prefix === 'amazon' && low.startsWith('ergo'))) {
    return 'Amazon Ergo';
  }
  if (low === 'mistral small 2603') return 'Mistral Small 4';
  if (low === 'claude haiku 4.5') return 'Claude 4.5 Haiku';
  if (low === 'claude sonnet 4.5') return 'Claude 4.5 Sonnet';
  if (low === 'claude opus 4.5') return 'Claude Opus 4.5';
  if (low === 'nemotron lightning 3.5') return 'Nemotron 3.5 Lightning';
  if (low === 'grok 4.20 0309') return 'Grok 4.20';
  if (low === 'ling 3.0 flash 2607') return 'Ling-3.0-Flash';
  if (low === 'deepseek v4 pro') return 'DeepSeek V4 Pro 0424';
  if (low === 'deepseek v4 flash 0731') return 'DeepSeek V4 Flash 0731';
  if (low === 'deepseek v4 pro 0813') return 'DeepSeek V4 Pro 0813';
  if (low === 'deepseek v4.1 flash 1017') return 'Deepseek V4.1 Flash 1017';
  if (low === 'deepseek v3.2') return 'DeepSeek V3.2';
  if (low === 'qwen3.5 plus' || low === 'qwen 3.5 plus') return 'Qwen3.5 397B A17B';
  if (low === 'qwen3.5 flash' || low === 'qwen 3.5 flash') return 'Qwen3.5 35B A3B';
  if (low === 'qwen3.6 flash' || low === 'qwen 3.6 flash') return 'Qwen3.6 35B A3B';
  if (low === 'qwen3.8 flash' || low === 'qwen 3.8 flash') return 'Qwen3.8-Flash-Next';
  if (low === 'gpt 5') return 'GPT-5.0';

  return s.replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
}

async function fetchArchivedValsVersionModels(
  slug: string
): Promise<{ sourceUrl: string; updatedAt: string | null; models: ValsLeaderboardModel[] }> {
  const sourceUrl = `https://www.vals.ai/benchmarks/${slug}`;
  const html = await fetchTextWithTimeout(
    sourceUrl,
    'Science-AI-Charts-ValsArchive/1.0 (+https://www.vals.ai/benchmarks/vals_index)',
    'text/html,*/*'
  );

  let bvUrl = '';
  for (const m of html.matchAll(/<astro-island\b([^>]*)>/gi)) {
    const attrs = m[1] || '';
    const propsMatch = attrs.match(/\bprops="([^"]+)"/i);
    if (!propsMatch) continue;
    const decodedAttr = decodeHtmlAttr(propsMatch[1]);
    if (!decodedAttr.includes('benchmarkViewUrl')) continue;
    try {
      const obj = JSON.parse(decodedAttr) as Record<string, unknown>;
      const decodedUrl = decodeAstroValue(obj.benchmarkViewUrl);
      if (typeof decodedUrl === 'string' && decodedUrl.trim()) {
        bvUrl = decodedUrl.trim();
        break;
      }
    } catch {
      // ignore malformed island
    }
  }

  if (!bvUrl) {
    throw new Error(`Could not locate benchmarkViewUrl on ${sourceUrl}.`);
  }

  const fullJsonUrl = bvUrl.startsWith('http') ? bvUrl : `https://www.vals.ai${bvUrl}`;
  const jsonText = await fetchTextWithTimeout(
    fullJsonUrl,
    'Science-AI-Charts-ValsArchive/1.0 (+https://www.vals.ai/benchmarks/vals_index)',
    'application/json,*/*'
  );
  const parsed = JSON.parse(jsonText) as {
    metadata?: { updated?: string };
    tasks?: { overall?: Record<string, { accuracy?: unknown; provider?: unknown; cost_per_test?: unknown }> };
  };

  const overall = parsed.tasks?.overall ?? {};
  const entries = Object.entries(overall)
    .map(([key, val]) => {
      const acc = Number(val?.accuracy);
      if (!Number.isFinite(acc)) return null;
      const rounded = Math.round(acc * 100) / 100;
      const company = resolveArchiveCompany(key, val?.provider);
      const name = humanizeValsArchiveSlug(key);
      const id = key.includes('/') ? key.slice(key.indexOf('/') + 1) : key;
      const costNum =
        val?.cost_per_test !== undefined && val?.cost_per_test !== null
          ? Number(val.cost_per_test)
          : null;
      return {
        id,
        name,
        company,
        score: rounded,
        scoreDecimals: 2,
        roundedScore: rounded,
        cost: costNum !== null && Number.isFinite(costNum) ? Math.round(costNum * 100) / 100 : null,
      };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  entries.sort((a, b) => b.score - a.score);
  // Deduplicate lower-effort/non-max variants that resolve to the exact same canonical model name
  // within the same Vals archive version (e.g. muse_spark_1_3_max vs muse_spark_1_3 in v2.1 / v2),
  // keeping the highest-scoring representative so the lower variant is never surfaced as a bogus "missing row".
  const seenCanonicalNames = new Set<string>();
  const dedupedEntries = entries.filter((e) => {
    const canon = e.name.toLowerCase().replace(/[^a-z0-9]+/g, '');
    if (!canon) return true;
    if (seenCanonicalNames.has(canon)) return false;
    seenCanonicalNames.add(canon);
    return true;
  });

  const models: ValsLeaderboardModel[] = dedupedEntries.map((e, idx) => ({
    ...e,
    rank: idx + 1,
    isNewToSource: false,
  }));

  const updatedAt =
    typeof parsed.metadata?.updated === 'string' && parsed.metadata.updated.trim()
      ? parsed.metadata.updated.trim()
      : null;

  return { sourceUrl, updatedAt, models };
}

/**
 * Fetches official archived Vals Index versions (v2.2, v2.1, v2, v1) directly from vals.ai
 * and matches each version against the provided Sheet models using the exact Vals matcher.
 */
export async function fetchValsArchiveBackfill(options: {
  models: ValsSheetModelSnapshot[];
  manualMappings?: Record<string, ManualRowMapping>;
}): Promise<ValsArchiveBackfillResponse> {
  const sheetModels = Array.isArray(options.models) ? options.models : [];
  const status = await runtime.getStatus();
  const savedMappings: Record<string, ManualRowMapping> = {
    ...(status.report?.manualMappings ?? {}),
    ...(options.manualMappings ?? {}),
  };

  const versions: ValsArchiveVersionPlan[] = await Promise.all(
    VALS_ARCHIVE_SPECS.map(async (spec) => {
      const archived = await fetchArchivedValsVersionModels(spec.slug);
      // Reuse buildValsDiffs with blank colK so every match cleanly resolves sheetRowNumber
      const neutralSnapshots: ValsSheetModelSnapshot[] = sheetModels.map((m) => ({
        ...m,
        colK: null,
        colKIsBold: null,
      }));
      const diffs = buildValsDiffs(archived.models, neutralSnapshots, {
        ignoredIds: [],
        manualMappings: savedMappings,
      });

      const matchedByRow = new Map<number, ValsArchiveMatchedRow>();
      const unmatchedModels: ValsArchiveUnmatchedModel[] = [];

      for (const diff of diffs) {
        if (diff.sheetRowNumber && diff.matchedModelId && diff.matchedDisplayName) {
          // Keep the first (highest-ranked) match if two archive entries ever collide on one row
          if (!matchedByRow.has(diff.sheetRowNumber)) {
            matchedByRow.set(diff.sheetRowNumber, {
              sheetRowNumber: diff.sheetRowNumber,
              modelId: diff.matchedModelId,
              displayName: diff.matchedDisplayName,
              valsId: diff.valsId,
              valsName: diff.valsName,
              company: diff.company,
              score: diff.liveScore,
            });
          }
        } else {
          unmatchedModels.push({
            valsId: diff.valsId,
            valsName: diff.valsName,
            company: diff.company,
            score: diff.liveScore,
          });
        }
      }

      const matchedRows = Array.from(matchedByRow.values()).sort(
        (a, b) => a.sheetRowNumber - b.sheetRowNumber
      );

      return {
        version: spec.version,
        sourceUrl: archived.sourceUrl,
        updatedAt: archived.updatedAt,
        totalSourceModels: archived.models.length,
        matchedRows,
        unmatchedModels,
      };
    })
  );

  return {
    fetchedAt: new Date().toISOString(),
    versions,
  };
}

