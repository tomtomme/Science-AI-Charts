import { ModelRecord, SheetColumnLayout } from '../types';
import {
  ExistingFutureRumorSnapshot,
  FutureEstimatedScores,
  FutureRumorDiffUpdate,
  FutureRumorModel,
  FutureRumorsJobSnapshot,
  FutureRumorsReport,
  FutureRumorsResearchRequest,
  LabTrajectoryBaseline,
} from '../types/futureRumors';
import { fetchWithTimeout } from '../utils/fetchWithTimeout';
import { buildAuthJsonHeaders, parseMonitorJsonResponse } from './monitorApiClient';
import {
  batchUpdateCellsGrid,
  batchUpdateSheetCells,
  CellUpdateSpec,
  columnIndexToA1,
  deleteWholeRowPreservingLookupTable,
  fetchSheetValues,
  fetchSpreadsheetMetadata,
  GridRangeCellBlock,
  quoteSheetTitle,
  reorderSheetBlockRowsInPlace,
  replaceAndInsertMultipleRows,
} from './googleSheetsService';
import {
  findChronologicalFutureInsertRow,
  normalizeChronologicalDate,
  SheetRowDateEntry,
} from '../utils/sheetChronology';
import {
  DEFAULT_FUTURE_CORE_ANCHOR_KEYS,
  evaluateLiveImputedFutureScores,
  fitLiveImputationsFromRows,
  isCommaDecimalLocale,
  LiveImputationContext,
  localizeFormulaForLocale,
} from './imputationSetupService';

const KNOWN_LAB_API_DEFAULTS: Record<string, { source: string; endpoint: string }> = {
  openai: { source: 'Official API', endpoint: 'https://api.openai.com/v1/chat/completions' },
  anthropic: { source: 'Official API', endpoint: 'https://api.anthropic.com/v1/messages' },
  google: {
    source: 'Official API',
    endpoint: 'https://generativelanguage.googleapis.com/v1beta/openai/chat/completions',
  },
  xai: { source: 'Official API', endpoint: 'https://api.x.ai/v1/chat/completions' },
  spacexsi: { source: 'Official API', endpoint: 'https://api.x.ai/v1/chat/completions' },
  deepseek: { source: 'Official API', endpoint: 'https://api.deepseek.com/chat/completions' },
  alibaba: {
    source: 'Hugging Face',
    endpoint: 'https://router.huggingface.co/v1/chat/completions',
  },
  qwen: {
    source: 'Hugging Face',
    endpoint: 'https://router.huggingface.co/v1/chat/completions',
  },
  mistral: { source: 'Official API', endpoint: 'https://api.mistral.ai/v1/chat/completions' },
  meta: { source: 'OpenRouter', endpoint: 'https://openrouter.ai/api/v1/chat/completions' },
  moonshot: { source: 'Official API', endpoint: 'https://api.moonshot.ai/v1/chat/completions' },
  kimi: { source: 'Official API', endpoint: 'https://api.moonshot.ai/v1/chat/completions' },
  'z.ai': { source: 'Official API', endpoint: 'https://api.z.ai/api/paas/v4/chat/completions' },
  zhipu: { source: 'Official API', endpoint: 'https://api.z.ai/api/paas/v4/chat/completions' },
  minimax: { source: 'Official API', endpoint: 'https://api.minimax.io/v1/chat/completions' },
  stepfun: { source: 'Official API', endpoint: 'https://api.stepfun.com/v1/chat/completions' },
};

function normalizeEstimatedScoreTo0100(
  key: keyof FutureEstimatedScores,
  val: number | null | undefined
): number | null {
  if (typeof val !== 'number' || !Number.isFinite(val)) return null;
  if (key === 'integrity' && val < 0) {
    return Math.round(Math.max(0, Math.min(100, (val + 300) / 4)) * 10) / 10;
  }
  return Math.max(0, Math.min(100, val));
}

export function computeEstimatedNewScore(s: FutureEstimatedScores): number | null {
  const weightedTerms: Array<{ val: number; weight: number }> = [];
  const add = (key: keyof FutureEstimatedScores, weight: number, transform?: (v: number) => number) => {
    const norm = normalizeEstimatedScoreTo0100(key, s[key]);
    if (norm !== null) {
      weightedTerms.push({ val: transform ? transform(norm) : norm, weight });
    }
  };
  add('iq', 0.5);
  add('nonHallucination', 1.0);
  add('scienceKnowledge', 1.0);
  add('integrity', 1.0);
  add('diagnostics', 1.0);
  add('excelAnalyst', 0.5);
  add('gdpx', 1.0);
  add('vals', 0.5);
  add('plotReading', 1.0, (v) => (v * v) / 100);

  const totalWeight = weightedTerms.reduce((acc, t) => acc + t.weight, 0);
  if (totalWeight <= 0) return null;
  const weightedSum = weightedTerms.reduce((acc, t) => acc + t.val * t.weight, 0);
  return Math.round((weightedSum / totalWeight) * 10) / 10;
}

/**
 * Strips rumor/stealth wrappers like "Suspected: Subquadratic (Stealth)" down to the canonical
 * lab lookup key ("Subquadratic") so Column AV matches the Favicon & Flag Lookup Table in BF:BH,
 * while preserving "Unknown (Stealth)" when no lab name is present.
 */
export function extractCanonicalCompanyName(rawCompany: string): string {
  const trimmed = (rawCompany || '').trim();
  if (!trimmed) return '';
  const stripped = trimmed
    .replace(/^(?:suspected|rumored|rumoured|probable|likely|attributed\s+to)\s*:\s*/i, '')
    .replace(
      /\s*\((?:stealth|cloaked|rumor|rumour|rumored|preview|alpha|beta|leak|unconfirmed)\)\s*/gi,
      ' '
    )
    .replace(/\s+/g, ' ')
    .trim();
  if (!stripped || /^(?:unknown|stealth|unattributed|tba|n\/a|-)$/i.test(stripped)) {
    return trimmed;
  }
  return stripped;
}

const DE_SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mär',
  'Apr',
  'Mai',
  'Jun',
  'Jul',
  'Aug',
  'Sept',
  'Okt',
  'Nov',
  'Dez',
] as const;

const MONTH_NAME_TO_IDX: Record<string, number> = {
  jan: 0,
  januar: 0,
  january: 0,
  feb: 1,
  februar: 1,
  february: 1,
  mar: 2,
  mär: 2,
  märz: 2,
  maerz: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  mai: 4,
  jun: 5,
  juni: 5,
  june: 5,
  jul: 6,
  juli: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  okt: 9,
  oktober: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  dez: 11,
  dezember: 11,
  december: 11,
};

/**
 * Formats Future model Column C ("Creator | Release") in concise German short form
 * WITHOUT a middle dot, e.g. "Anthropic Dez 26" or "Google Apr 27".
 */
export function formatFutureCreatorColC(
  companyName: string,
  estimatedReleaseDate?: string,
  expectedWindow?: string
): string {
  const company = (companyName || '').trim();
  const iso = (estimatedReleaseDate || '').trim();

  const isoMatch = /^(\d{4})-(\d{2})(?:-\d{2})?$/.exec(iso);
  if (isoMatch) {
    const yy = isoMatch[1].slice(2);
    const monIdx = Math.max(0, Math.min(11, parseInt(isoMatch[2], 10) - 1));
    return company ? `${company} ${DE_SHORT_MONTHS[monIdx]} ${yy}` : `${DE_SHORT_MONTHS[monIdx]} ${yy}`;
  }

  const win = (expectedWindow || '').trim();
  if (win) {
    const monYearMatch =
      /\b(jan(?:uary|uar)?|feb(?:ruary|ruar)?|mar(?:ch)?|m[äa]r(?:z)?|maerz|apr(?:il)?|ma[iy]|jun[ie]?|jul[iy]?|aug(?:ust)?|sep(?:t(?:ember)?)?|o[ck]t(?:ober)?|nov(?:ember)?|de[cz](?:ember)?)\b\.?\s*['’]?(?:20)?(\d{2})\b/i.exec(
        win
      );
    if (monYearMatch) {
      const mKey = monYearMatch[1].toLowerCase().replace(/\.$/, '');
      const mIdx = MONTH_NAME_TO_IDX[mKey];
      if (typeof mIdx === 'number') {
        const tag = `${DE_SHORT_MONTHS[mIdx]} ${monYearMatch[2]}`;
        return company ? `${company} ${tag}` : tag;
      }
    }

    const qMatch = /\bQ([1-4])\s*['’]?(?:20)?(\d{2})\b/i.exec(win);
    if (qMatch) {
      const tag = `Q${qMatch[1]} ${qMatch[2]}`;
      return company ? `${company} ${tag}` : tag;
    }
  }

  return company ? `${company} Prognose` : 'Prognose';
}

/** Strips any leading `🔮` or `[Prognose]` / `[Forecast]` prefix from Col AE storylines. */
export function stripStorylineForecastPrefix(story: string): string {
  return (story || '')
    .replace(/^\s*(?:🔮\s*)?(?:\[(?:Prognose|Forecast|Rumor|Gerücht)\]\s*)?(?:🔮\s*)*/i, '')
    .trim();
}

export function toModelApiSlug(name: string): string {
  return (name || '')
    .replace(/^🔮\s*/, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9.+-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Keeps Col AW (`aaModelName`) synchronized when the user renames a future model,
 * preserving any trailing reasoning-effort suffix like `(Max)` or `(xhigh)`.
 */
export function syncAaModelNameOnRename(
  prevAaName: string | undefined,
  newModelName: string
): string {
  const cleanNew = newModelName.replace(/^🔮\s*/, '').trim();
  if (!cleanNew) return '';
  const prevTrimmed = (prevAaName || '').trim();
  const suffixMatch = prevTrimmed.match(/\s*(\([^)]+\))\s*$/);
  if (suffixMatch && !cleanNew.endsWith(suffixMatch[1])) {
    return `${cleanNew} ${suffixMatch[1]}`;
  }
  return cleanNew;
}

/**
 * Keeps Col AY (`apiModelName`) synchronized when the user renames a future model,
 * preserving any provider namespace prefix (e.g. `moonshotai/kimi-3.1-flash`).
 */
export function syncApiModelNameOnRename(
  prevApiName: string | undefined,
  newModelName: string
): string {
  const newSlug = toModelApiSlug(newModelName);
  if (!newSlug) return '';
  const prevTrimmed = (prevApiName || '').trim();
  const slashIdx = prevTrimmed.lastIndexOf('/');
  if (slashIdx > 0) {
    const prefix = prevTrimmed.slice(0, slashIdx + 1);
    return `${prefix}${newSlug}`;
  }
  return newSlug;
}

/**
 * Synchronizes all name-dependent fields (`modelName`, `aaModelName`, `apiModelName`)
 * when a user manually renames a future model in the Checker UI.
 */
export function syncFutureModelRename(
  prev: FutureRumorModel,
  nextModelName: string
): FutureRumorModel {
  return {
    ...prev,
    modelName: nextModelName,
    aaModelName: syncAaModelNameOnRename(prev.aaModelName, nextModelName),
    apiModelName: syncApiModelNameOnRename(prev.apiModelName, nextModelName),
  };
}

function escapeSheetsStringLiteral(raw: string): string {
  return raw.replace(/"/g, '""');
}

/**
 * Builds a canonical US/EN Google Sheets formula for Col B (`colNameLabel`) on a Future row
 * that dynamically derives `<Flag> 🔮 <Model Name>` from Col AI (`colModelName`) + the creator column
 * (`colModelCreator`) via the Favicon/Flag Lookup Table (`colCompany:colFlag`, currently `BI:BK`).
 * Uses neutral `"🌐"` in `IFNA(...)` instead of hardcoding a country flag so flags always come from
 * the Lookup Table and missing/shifted lookups are immediately visible.
 * Must be passed through `localizeFormulaForLocale` before writing via `batchUpdateCellsGrid`.
 */
export function buildFutureNameLabelFormula(
  rowNum: number,
  layout: SheetColumnLayout,
  fallbackFlag?: string
): string | null {
  if (layout.colModelName < 0 || layout.colModelCreator < 0) return null;
  const aiRef = `${columnIndexToA1(layout.colModelName)}${rowNum}`;
  const creatorRef = `${columnIndexToA1(layout.colModelCreator)}${rowNum}`;
  if (
    typeof layout.colCompany === 'number' &&
    layout.colCompany >= 0 &&
    typeof layout.colFlag === 'number' &&
    layout.colFlag >= layout.colCompany
  ) {
    const compCol = columnIndexToA1(layout.colCompany);
    const flagCol = columnIndexToA1(layout.colFlag);
    const flagColIdx = layout.colFlag - layout.colCompany + 1;
    return `=IF(TRIM(${aiRef})="","",IFNA(VLOOKUP(TRIM(REGEXREPLACE(${creatorRef},"\\s*\\([^)]*\\)","")),$${compCol}$35:$${flagCol},${flagColIdx},FALSE),"🌐")&" 🔮 "&TRIM(${aiRef}))`;
  }
  const safeFallback = escapeSheetsStringLiteral((fallbackFlag || '').trim() || '🌐');
  return `=IF(TRIM(${aiRef})="","","${safeFallback} 🔮 "&TRIM(${aiRef}))`;
}

/**
 * Builds a canonical US/EN Google Sheets formula for Col C (`colCreatorYear`) on a Future row
 * referencing Col AV (`colModelCreator`) and Col AU (`colReleaseDate`), handling both native
 * Sheets Date serial numbers and ISO YYYY-MM-DD text cells. Must be passed through `localizeFormulaForLocale`
 * before writing via `batchUpdateCellsGrid`.
 */
export function buildFutureCreatorYearFormula(
  rowNum: number,
  layout: SheetColumnLayout
): string | null {
  if (layout.colModelCreator < 0 || layout.colReleaseDate < 0) return null;
  const avRef = `${columnIndexToA1(layout.colModelCreator)}${rowNum}`;
  const auRef = `${columnIndexToA1(layout.colReleaseDate)}${rowNum}`;
  return `=IF(AND(TRIM(${avRef})="",TRIM(TO_TEXT(${auRef}))=""),"",TRIM(REGEXREPLACE(${avRef},"\\s*\\([^)]*\\)",""))&IF(ISNUMBER(${auRef})," "&CHOOSE(MONTH(${auRef}),"Jan","Feb","Mär","Apr","Mai","Jun","Jul","Aug","Sep","Okt","Nov","Dez")&" "&RIGHT(YEAR(${auRef}),2),IF(REGEXMATCH(TRIM(TO_TEXT(${auRef})),"^\\d{4}-\\d{2}-\\d{2}$")," "&CHOOSE(VALUE(MID(TRIM(TO_TEXT(${auRef})),6,2)),"Jan","Feb","Mär","Apr","Mai","Jun","Jul","Aug","Sep","Okt","Nov","Dez")&" "&MID(TRIM(TO_TEXT(${auRef})),3,2),"")))`;
}

/**
 * Builds a canonical formula for Col AW (`colAaModelName`) linked to Col AI (`colModelName`),
 * preserving any trailing parenthesized effort/variant tag like `(Pro)` or `(Max)`.
 */
export function buildFutureAaModelNameFormula(
  rowNum: number,
  layout: SheetColumnLayout,
  aaModelName: string | undefined,
  canonicalModelName: string
): string | null {
  if (layout.colModelName < 0) return null;
  const aiRef = `${columnIndexToA1(layout.colModelName)}${rowNum}`;
  const cleanCanonical = canonicalModelName.replace(/^🔮\s*/, '').trim();
  const cleanAa = (aaModelName || '').replace(/^🔮\s*/, '').trim();
  if (!cleanAa || cleanAa.toLowerCase() === cleanCanonical.toLowerCase()) {
    return `=TRIM(${aiRef})`;
  }
  const suffixMatch = cleanAa.match(/^(.*?)\s*(\([^)]+\))$/);
  if (
    suffixMatch &&
    suffixMatch[1].trim().toLowerCase() === cleanCanonical.toLowerCase()
  ) {
    return `=TRIM(${aiRef})&" ${escapeSheetsStringLiteral(suffixMatch[2])}"`;
  }
  return null;
}

/**
 * Builds a canonical formula for Col AY (`colApiModelName`) linked to Col AI (`colModelName`)
 * when the API slug matches the standard kebab-case slug (with optional `provider/` namespace).
 * Returns `null` for distinct codename slugs (e.g. `mistral-nemochonk-flash`) so explicit slugs are preserved.
 */
export function buildFutureApiModelNameFormula(
  rowNum: number,
  layout: SheetColumnLayout,
  apiModelName: string | undefined,
  canonicalModelName: string
): string | null {
  if (layout.colModelName < 0) return null;
  const aiRef = `${columnIndexToA1(layout.colModelName)}${rowNum}`;
  const expectedSlug = toModelApiSlug(canonicalModelName);
  const cleanApi = (apiModelName || '').trim();
  const slugExpr = `LOWER(REGEXREPLACE(REGEXREPLACE(TRIM(${aiRef}),"[^a-zA-Z0-9.+-]+","-"),"^-+|-+$",""))`;
  if (!cleanApi || (expectedSlug && cleanApi.toLowerCase() === expectedSlug)) {
    return `=${slugExpr}`;
  }
  const slashIdx = cleanApi.lastIndexOf('/');
  if (slashIdx > 0 && expectedSlug) {
    const prefix = cleanApi.slice(0, slashIdx + 1);
    const tail = cleanApi.slice(slashIdx + 1);
    if (tail.toLowerCase() === expectedSlug) {
      return `="${escapeSheetsStringLiteral(prefix)}"&${slugExpr}`;
    }
  }
  return null;
}

/**
 * Applies the Sheet's live-fitted imputation regressions + Lab Empirical Bayes offsets
 * to a FutureRumorModel's dependent scores using its core anchors (`iq`, `nonHallucination`,
 * `scienceKnowledge`, plus any user-overridden raw anchors).
 */
export function applyLiveImputationToFutureRumor(
  model: FutureRumorModel,
  context: LiveImputationContext | null
): FutureRumorModel {
  if (!context) {
    return {
      ...model,
      estimatedNewScore: computeEstimatedNewScore(model.estimatedScores),
    };
  }
  const evaluated = evaluateLiveImputedFutureScores({
    scores: model.estimatedScores,
    rawAnchorKeys: model.rawAnchorKeys,
    companyName: extractCanonicalCompanyName(model.companyName) || model.companyName,
    context,
  });
  return {
    ...model,
    estimatedScores: evaluated.scores,
    rawAnchorKeys: evaluated.rawAnchorKeys,
    estimatedNewScore: computeEstimatedNewScore(evaluated.scores),
  };
}

function a1ColumnLettersToIndex(colLetters: string): number {
  const clean = colLetters.replace(/\$/g, '').toUpperCase();
  let idx = 0;
  for (let i = 0; i < clean.length; i++) {
    idx = idx * 26 + (clean.charCodeAt(i) - 64);
  }
  return idx - 1;
}

/**
 * When rows are inserted right at `targetStartRow1Based` (e.g. Row 36), Google Sheets pushes the top
 * boundary of any Row 35 formula range starting at Row 36 down to `shiftedStartRow1Based` (e.g. `AV44:AV307`).
 * This helper restores data-column range starts (`0..maxDataColIndexExclusive - 1`, excluding Lookup Table `BF:BH`)
 * back to `targetStartRow1Based` (`AV36:AV307`) so the newly inserted rows are immediately included in Row 35 MAP spills.
 */
export function restoreShiftedTopRowInMapFormula(
  formula: string,
  targetStartRow1Based: number,
  shiftedStartRow1Based: number,
  maxDataColIndexExclusive = 59
): string {
  if (!formula || targetStartRow1Based >= shiftedStartRow1Based) return formula;
  const re = new RegExp(
    `(\\$?[A-Za-z]{1,2}\\$?)${shiftedStartRow1Based}(\\s*:\\s*\\$?[A-Za-z]{1,2}\\$?\\d+)`,
    'g'
  );
  return formula.replace(re, (fullMatch, colPrefix: string, rangeTail: string) => {
    const colIdx = a1ColumnLettersToIndex(colPrefix);
    if (colIdx < 0 || colIdx >= maxDataColIndexExclusive) {
      return fullMatch;
    }
    return `${colPrefix}${targetStartRow1Based}${rangeTail}`;
  });
}

/**
 * Removes legacy `ISNUMBER(SEARCH("🔮", x_lbl&""))` guards from existing Row 35 `=MAP(...)` formulas
 * so that future rumor rows written into the `Raw` columns automatically spill through the `=MAP(...)`
 * formulas in Row 35 without returning blank `""`.
 */
export function stripFutureEmojiSkipFromMapFormula(formula: string): string {
  if (!formula || !formula.includes('🔮')) return formula;
  return formula
    .replace(
      /OR\(\s*([A-Za-z0-9_]+="")\s*[,;]\s*ISNUMBER\(SEARCH\("🔮"\s*[,;]\s*[A-Za-z0-9_]+&""\)\)\s*\)/gi,
      '$1'
    )
    .replace(
      /ISNUMBER\(SEARCH\("🔮"\s*[,;]\s*[A-Za-z0-9_]+&""\)\)/gi,
      'FALSE'
    );
}

function buildFutureRumorsResearchPayload(
  models: ModelRecord[],
  rawRows?: string[][],
  columnLayout?: SheetColumnLayout,
  targetCount = 14
): FutureRumorsResearchRequest {
  const releasedModels = models
    .filter((m) => !m.isFuture)
    .sort((a, b) => (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999));

  // Collect already-released model names (newest first) so the researcher strictly excludes them
  const existingModelNames = releasedModels
    .map((m) => m.displayName || m.name)
    .filter(Boolean);

  // Build trajectory baselines covering up to 4 recent models per company (prioritizing distinct DE/US price tiers)
  const labTrajectories: LabTrajectoryBaseline[] = [];
  const countPerCompany = new Map<string, number>();
  const seenTierPerCompany = new Map<string, Set<string>>();
  const scoredRecent = [...releasedModels]
    .filter((m) => m.hasConcreteReleaseDate && (m.scoreNew ?? m.scoreNewReported ?? 0) > 0)
    .sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''));

  for (const m of scoredRecent) {
    const compKey = (m.companyName || '').toLowerCase();
    const seen = countPerCompany.get(compKey) ?? 0;
    const priceKey = `${(m.priceDeMonthly || '').trim()}|${(m.priceUsMonthly || '').trim()}`;
    const seenTiers = seenTierPerCompany.get(compKey) ?? new Set<string>();
    const isNewPaidTier = Boolean(m.priceDeMonthly || m.priceUsMonthly) && !seenTiers.has(priceKey);
    if (seen >= 4 || (seen >= 2 && !isNewPaidTier)) continue;
    countPerCompany.set(compKey, seen + 1);
    seenTiers.add(priceKey);
    seenTierPerCompany.set(compKey, seenTiers);
    labTrajectories.push({
      modelName: m.displayName || m.name,
      companyName: m.companyName,
      releaseDate: m.releaseDate,
      scoreNew: m.scoreNew ?? m.scoreNewReported ?? null,
      scores: {
        iq: m.rawScores.actCodeReason,
        nonHallucination: m.rawScores.nonHallucination,
        scienceKnowledge: m.rawScores.scienceKnowledge,
        integrity: m.rawScores.integrity,
        diagnostics: m.rawScores.medReasoning,
        excelAnalyst: m.rawScores.excelAgent,
        gdpx: m.rawScores.trickQuestions,
        vals: m.rawScores.econLegal,
        trickQuestions: m.rawScores.trickQuestionsOld ?? null,
        plotReading: m.rawScores.visionPlotOld ?? null,
      },
      dePrice: m.priceDeMonthly || undefined,
      usPrice: m.priceUsMonthly || undefined,
      apiProviderSource: m.apiModelSource || undefined,
      apiEndpointUrl: m.apiEndpointUrl || undefined,
    });
    if (labTrajectories.length >= 42) break;
  }

  // Extract optional existing Row 36 "Expectations for the next months" storyline note as extra watchlist context
  let existingExpectationsNote: string | undefined;
  if (rawRows && columnLayout) {
    const startIdx = Math.max(35, (columnLayout.historyStartRow || 36) - 1);
    for (let r = startIdx; r < Math.min(rawRows.length, startIdx + 5); r++) {
      const row = rawRows[r] || [];
      const b = (row[columnLayout.colNameLabel] || '').trim().toLowerCase();
      if (b.includes('expectations')) {
        const note = (row[columnLayout.colStoryline] || '').trim();
        if (note) existingExpectationsNote = note;
        break;
      }
    }
  }

  // Collect existing future rumor models already in the Sheet so the researcher
  // checks them for concrete diffs instead of re-researching or duplicating them
  const existingFutureModels: ExistingFutureRumorSnapshot[] = models
    .filter((m) => Boolean(m.isFuture) && typeof m.sheetRowNumber === 'number')
    .sort((a, b) => (a.sheetRowNumber ?? 9999) - (b.sheetRowNumber ?? 9999))
    .map((m) => {
      const rowNum = m.sheetRowNumber as number;
      const rawRow = rawRows?.[rowNum - 1];
      const rawNameCell =
        rawRow && columnLayout && columnLayout.colModelName >= 0
          ? (rawRow[columnLayout.colModelName] || '').trim()
          : '';
      const rawStoryCell =
        rawRow && columnLayout && columnLayout.colStoryline >= 0
          ? (rawRow[columnLayout.colStoryline] || '').trim()
          : '';
      const rawDateCell =
        rawRow && columnLayout && columnLayout.colReleaseDate >= 0
          ? (rawRow[columnLayout.colReleaseDate] || '').trim()
          : '';
      const rawCreatorCell =
        rawRow && columnLayout && columnLayout.colModelCreator >= 0
          ? (rawRow[columnLayout.colModelCreator] || '').trim()
          : '';
      const rawAaNameCell =
        rawRow && columnLayout && typeof columnLayout.colAaModelName === 'number' && columnLayout.colAaModelName >= 0
          ? (rawRow[columnLayout.colAaModelName] || '').trim()
          : '';

      const rawDePriceCell =
        rawRow && columnLayout && typeof columnLayout.colDePrice === 'number' && columnLayout.colDePrice >= 0
          ? (rawRow[columnLayout.colDePrice] || '').trim()
          : '';
      const rawUsPriceCell =
        rawRow && columnLayout && typeof columnLayout.colUsPrice === 'number' && columnLayout.colUsPrice >= 0
          ? (rawRow[columnLayout.colUsPrice] || '').trim()
          : '';

      const rawChatCell =
        rawRow && columnLayout && columnLayout.colChatLink >= 0
          ? (rawRow[columnLayout.colChatLink] || '').trim()
          : '';
      const rawApiCell =
        rawRow && columnLayout && columnLayout.colApiLink >= 0
          ? (rawRow[columnLayout.colApiLink] || '').trim()
          : '';

      const cleanModelName = (rawNameCell || m.displayName || m.name || '')
        .replace(/^🔮\s*/, '')
        .trim();

      return {
        sheetRowNumber: rowNum,
        modelName: cleanModelName,
        companyName: rawCreatorCell || m.companyName || '',
        estimatedReleaseDate: rawDateCell || m.releaseDate || '',
        storyline: rawStoryCell || m.storyline || '',
        dePrice: rawDePriceCell || m.priceDeMonthly || '',
        usPrice: rawUsPriceCell || m.priceUsMonthly || '',
        aaModelName: rawAaNameCell || undefined,
        apiModelName: m.apiModelName || undefined,
        chatUrl: /^https?:\/\//i.test(rawChatCell) ? rawChatCell : undefined,
        apiUrl: /^https?:\/\//i.test(rawApiCell) ? rawApiCell : undefined,
        scoreNew: m.scoreNew ?? m.scoreNewReported ?? null,
      };
    })
    .filter((f) => Boolean(f.modelName));

  return {
    existingModelNames,
    existingFutureModels,
    existingExpectationsNote,
    labTrajectories,
    targetCount,
  };
}

export function hydrateFutureRumorsReport(
  report: FutureRumorsReport,
  rawRows?: string[][],
  columnLayout?: SheetColumnLayout
): FutureRumorsReport {
  const liveCtx =
    rawRows && rawRows.length > 0 ? fitLiveImputationsFromRows(rawRows, columnLayout) : null;
  const hydratedModels = (Array.isArray(report.models) ? report.models : []).map((m) =>
    applyLiveImputationToFutureRumor(m, liveCtx)
  );
  return {
    ...report,
    models: hydratedModels,
    updates: Array.isArray(report.updates) ? report.updates : [],
  };
}

export async function requestFutureRumorsResearch(
  models: ModelRecord[],
  rawRows?: string[][],
  columnLayout?: SheetColumnLayout,
  targetCount = 14
): Promise<FutureRumorsReport> {
  const payload = buildFutureRumorsResearchPayload(models, rawRows, columnLayout, targetCount);
  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    '/api/future-rumors/research',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    115_000
  );

  const data = await parseMonitorJsonResponse<{ report?: FutureRumorsReport; error?: string }>(res);
  if (!data.report) {
    throw new Error(data.error || 'No future rumors report returned.');
  }

  return hydrateFutureRumorsReport(data.report, rawRows, columnLayout);
}

export async function startFutureRumorsJobRequest(
  models: ModelRecord[],
  rawRows?: string[][],
  columnLayout?: SheetColumnLayout,
  targetCount = 14
): Promise<FutureRumorsJobSnapshot> {
  const payload = buildFutureRumorsResearchPayload(models, rawRows, columnLayout, targetCount);
  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    '/api/future-rumors/jobs',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
    },
    20_000
  );
  const data = await parseMonitorJsonResponse<{ job?: FutureRumorsJobSnapshot; error?: string }>(res);
  if (!data.job) {
    throw new Error(data.error || 'Failed to start future rumors background job.');
  }
  return data.job;
}

export async function fetchFutureRumorsJobStatus(
  jobId: string
): Promise<FutureRumorsJobSnapshot> {
  const headers = await buildAuthJsonHeaders();
  const res = await fetchWithTimeout(
    `/api/future-rumors/jobs/${encodeURIComponent(jobId)}`,
    {
      method: 'GET',
      headers,
    },
    15_000
  );
  const data = await parseMonitorJsonResponse<{ job?: FutureRumorsJobSnapshot; error?: string }>(res);
  if (!data.job) {
    throw new Error(data.error || 'Failed to fetch future rumors job status.');
  }
  return data.job;
}

/**
 * Finds any existing Future Rumor rows currently sitting directly above the first released History row,
 * strictly below the History Header Row (Row 35), so replacing them can NEVER delete Row 35 headers/MAPs.
 */
export function findExistingFutureRowRange(
  models: ModelRecord[],
  firstReleasedHistoryRow: number,
  minHistoryRow = 36
): { startRow1Based: number; endRow1BasedInclusive: number; count: number } | null {
  const safeMinRow = Math.max(36, minHistoryRow);
  const futureRows = models
    .filter((m) => {
      if (!m.isFuture || typeof m.sheetRowNumber !== 'number') return false;
      if (m.sheetRowNumber < safeMinRow || m.sheetRowNumber >= firstReleasedHistoryRow) return false;
      const lowerName = (m.displayName || m.name || '').trim().toLowerCase();
      if (
        lowerName === 'full ai timeline' ||
        lowerName === 'history' ||
        lowerName === 'model name & version' ||
        lowerName === 'how to read this'
      ) {
        return false;
      }
      return true;
    })
    .map((m) => m.sheetRowNumber as number)
    .sort((a, b) => a - b);

  if (futureRows.length === 0) return null;

  return {
    startRow1Based: futureRows[0],
    endRow1BasedInclusive: futureRows[futureRows.length - 1],
    count: futureRows.length,
  };
}

export interface DeleteFutureRowParams {
  spreadsheetId: string;
  sheetId: number;
  sheetTitle: string;
  layout: SheetColumnLayout;
  deleteRow1Based: number;
  existingFutureRange: { startRow1Based: number; endRow1BasedInclusive: number; count: number } | null;
  accessToken: string;
}

/**
 * Deletes an existing Future rumor row from Google Sheets while protecting the right-hand
 * Favicon & Link Lookup Table (`BF:BH`).
 */
export async function deleteFutureRowFromSheet(params: DeleteFutureRowParams): Promise<void> {
  const {
    spreadsheetId,
    sheetId,
    sheetTitle,
    layout,
    deleteRow1Based,
    accessToken,
  } = params;

  const minProtectedRow = Math.max(36, layout.historyStartRow || 36);
  if (!Number.isFinite(deleteRow1Based) || deleteRow1Based < minProtectedRow) {
    throw new Error(`Refusing to delete protected row ${deleteRow1Based}.`);
  }

  const maxTableColExclusive =
    typeof layout.colCompany === 'number' && layout.colCompany > 40 ? layout.colCompany : 59;

  await deleteWholeRowPreservingLookupTable({
    spreadsheetId,
    sheetId,
    sheetTitle,
    deleteRow1Based,
    maxTableColumnExclusive: maxTableColExclusive,
    accessToken,
  });
}

export interface ApplyFutureRumorDiffUpdatesParams {
  spreadsheetId: string;
  sheetId?: number;
  sheetTitle: string;
  layout: SheetColumnLayout;
  updates: FutureRumorDiffUpdate[];
  existingFutureRange?: { startRow1Based: number; endRow1BasedInclusive: number; count: number } | null;
  accessToken: string;
  rawRows?: string[][];
  spreadsheetLocale?: string;
}

function detectCommaDecimalFromFormulaRows(formulaRows: string[][] | undefined): boolean {
  if (!formulaRows) return false;
  for (const row of formulaRows) {
    for (const cell of row) {
      if (typeof cell !== 'string' || !cell.startsWith('=')) continue;
      let inDoubleQ = false;
      let inSingleQ = false;
      let braceDepth = 0;
      for (let i = 1; i < cell.length; i++) {
        const ch = cell[i];
        if (inDoubleQ) {
          if (ch === '"' && cell[i + 1] === '"') i += 1;
          else if (ch === '"') inDoubleQ = false;
        } else if (inSingleQ) {
          if (ch === "'" && cell[i + 1] === "'") i += 1;
          else if (ch === "'") inSingleQ = false;
        } else if (ch === '"') {
          inDoubleQ = true;
        } else if (ch === "'") {
          inSingleQ = true;
        } else if (ch === '{') {
          braceDepth += 1;
        } else if (ch === '}') {
          braceDepth = Math.max(0, braceDepth - 1);
        } else if (ch === ';' && braceDepth === 0) {
          return true;
        }
      }
    }
  }
  return false;
}

async function resolveCommaDecimalLocale(
  spreadsheetId: string,
  accessToken: string,
  explicitLocale?: string,
  fallbackFormulaRows?: string[][]
): Promise<boolean> {
  if (explicitLocale) {
    return isCommaDecimalLocale(explicitLocale);
  }
  try {
    const meta = await fetchSpreadsheetMetadata(spreadsheetId, accessToken);
    if (meta.locale) {
      return isCommaDecimalLocale(meta.locale);
    }
  } catch {
    // Fall back to inspecting live formulas below
  }
  return detectCommaDecimalFromFormulaRows(fallbackFormulaRows);
}

function localizeFormulaBlocks(
  blocks: GridRangeCellBlock[],
  commaDecimal: boolean
): GridRangeCellBlock[] {
  if (!commaDecimal) return blocks;
  return blocks.map((block) => ({
    ...block,
    rows: block.rows.map((row) =>
      row.map((cell) =>
        typeof cell === 'string' && cell.startsWith('=')
          ? localizeFormulaForLocale(cell, true)
          : cell
      )
    ),
  }));
}

/**
 * Applies selected diff updates to EXISTING future model rows in-place (zero rows inserted or deleted!).
 * Keeps all name/date-dependent columns (Col B Name Label, Col C Creator/Date, Col AI Model Name,
 * Col AW AA Model Name, Col AY API Model Name) synchronized via live locale-safe Sheet formulas so
 * subsequent manual edits in Google Sheets propagate automatically, and chronologically re-sorts
 * the Future block in-place whenever any release date changes.
 */
export async function applyFutureRumorDiffUpdatesToSheet(
  params: ApplyFutureRumorDiffUpdatesParams
): Promise<{ totalUpdatedCells: number; updatedRowCount: number; reorderedRowCount: number }> {
  const {
    spreadsheetId,
    sheetId,
    sheetTitle,
    layout,
    updates,
    existingFutureRange,
    accessToken,
    rawRows,
    spreadsheetLocale,
  } = params;
  if (updates.length === 0) {
    return { totalUpdatedCells: 0, updatedRowCount: 0, reorderedRowCount: 0 };
  }

  const quotedTab = quoteSheetTitle(sheetTitle);
  const cellUpdates: CellUpdateSpec[] = [];
  const formulaBlocks: GridRangeCellBlock[] = [];
  const touchedRows = new Set<number>();
  const dateOverridesByRow = new Map<number, string>();

  // Inspect Row 32..35 spilling =MAP formulas so we never overwrite a spilling column
  const spillingFormulaCols = new Set<number>();
  const minProtectedModelRow = Math.max(36, layout.historyStartRow || 36);
  let inspectedFormulaRows: string[][] | undefined;
  try {
    const formulaRows = await fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMULA');
    inspectedFormulaRows = formulaRows;
    const scanStart0 = Math.max(0, minProtectedModelRow - 5);
    const scanEnd0 = Math.min(formulaRows.length - 1, minProtectedModelRow - 2);
    for (let r0 = scanStart0; r0 <= scanEnd0; r0++) {
      const fRow = formulaRows[r0] || [];
      for (let c = 0; c < fRow.length; c++) {
        const cellFormula = (fRow[c] || '').trim();
        if (/^=.*\b(MAP|ARRAYFORMULA|BYROW)\s*\(/i.test(cellFormula)) {
          spillingFormulaCols.add(c);
        }
      }
    }
  } catch {
    // Non-fatal; fall back safely
  }

  const pushFormulaOrPlain = (rowNum: number, col0Based: number, formula: string | null, plainVal: string) => {
    if (col0Based < 0 || spillingFormulaCols.has(col0Based)) return;
    if (formula && typeof sheetId === 'number') {
      formulaBlocks.push({
        startRow0Based: rowNum - 1,
        startCol0Based: col0Based,
        rows: [[formula]],
      });
    } else {
      cellUpdates.push({
        range: `${quotedTab}!${columnIndexToA1(col0Based)}${rowNum}`,
        value: plainVal,
      });
    }
  };

  for (const upd of updates) {
    const rowNum = upd.sheetRowNumber;
    if (!Number.isFinite(rowNum) || rowNum < 36) continue;
    const rawRow = rawRows?.[rowNum - 1];

    const cleanExistingName = upd.existingModelName.replace(/^🔮\s*/, '').trim();
    const cleanProposedName = upd.proposedModelName.replace(/^🔮\s*/, '').trim();
    const nameChanged = Boolean(cleanProposedName) && cleanProposedName !== cleanExistingName;

    const cleanProposedCompany = extractCanonicalCompanyName(upd.proposedCompanyName);
    const companyChanged =
      Boolean(cleanProposedCompany) && cleanProposedCompany !== upd.existingCompanyName.trim();

    const cleanProposedDate = upd.proposedReleaseDate.trim();
    const dateChanged =
      Boolean(cleanProposedDate) && cleanProposedDate !== upd.existingReleaseDate.trim();

    const finalName = cleanProposedName || cleanExistingName;
    const finalCompany = cleanProposedCompany || upd.existingCompanyName.trim();
    const finalDate = cleanProposedDate || upd.existingReleaseDate.trim();

    if (nameChanged && layout.colModelName >= 0) {
      cellUpdates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colModelName)}${rowNum}`,
        value: cleanProposedName,
      });
      if (typeof layout.colAaModelName === 'number' && layout.colAaModelName >= 0) {
        const existingAa = rawRow ? (rawRow[layout.colAaModelName] || '').trim() : '';
        const nextAa = syncAaModelNameOnRename(existingAa, cleanProposedName);
        const aaFormula = buildFutureAaModelNameFormula(rowNum, layout, nextAa, cleanProposedName);
        pushFormulaOrPlain(rowNum, layout.colAaModelName, aaFormula, nextAa);
      }
      if (typeof layout.colApiModelName === 'number' && layout.colApiModelName >= 0) {
        const existingApi = rawRow ? (rawRow[layout.colApiModelName] || '').trim() : '';
        const nextApi = syncApiModelNameOnRename(existingApi, cleanProposedName);
        const apiFormula = buildFutureApiModelNameFormula(rowNum, layout, nextApi, cleanProposedName);
        pushFormulaOrPlain(rowNum, layout.colApiModelName, apiFormula, nextApi);
      }
      touchedRows.add(rowNum);
    }

    if (companyChanged && layout.colModelCreator >= 0) {
      cellUpdates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colModelCreator)}${rowNum}`,
        value: cleanProposedCompany,
      });
      touchedRows.add(rowNum);
    }

    if ((nameChanged || companyChanged) && layout.colNameLabel >= 0 && !spillingFormulaCols.has(layout.colNameLabel)) {
      const rawExistingLabel = rawRow ? (rawRow[layout.colNameLabel] || '').trim() : '';
      const existingFlagMatch = rawExistingLabel.match(/^([\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]|🌐)/);
      const fallbackFlag = existingFlagMatch ? existingFlagMatch[1] : '🌐';
      const labelFormula = buildFutureNameLabelFormula(rowNum, layout, fallbackFlag);
      pushFormulaOrPlain(
        rowNum,
        layout.colNameLabel,
        labelFormula,
        `${fallbackFlag} 🔮 ${finalName}`
      );
      touchedRows.add(rowNum);
    }

    if (dateChanged && layout.colReleaseDate >= 0) {
      cellUpdates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colReleaseDate)}${rowNum}`,
        value: cleanProposedDate,
      });
      if (/^\d{4}-\d{2}-\d{2}$/.test(cleanProposedDate)) {
        dateOverridesByRow.set(rowNum, cleanProposedDate);
      }
      touchedRows.add(rowNum);
    }

    if ((companyChanged || dateChanged) && layout.colCreatorYear >= 0) {
      const creatorFormula = buildFutureCreatorYearFormula(rowNum, layout);
      pushFormulaOrPlain(
        rowNum,
        layout.colCreatorYear,
        creatorFormula,
        formatFutureCreatorColC(finalCompany, finalDate)
      );
      touchedRows.add(rowNum);
    }

    const cleanProposedStory = stripStorylineForecastPrefix(upd.proposedStoryline);
    const cleanExistingStory = stripStorylineForecastPrefix(upd.existingStoryline);
    if (
      cleanProposedStory &&
      cleanProposedStory !== cleanExistingStory &&
      layout.colStoryline >= 0
    ) {
      const hasUrl = /https?:\/\//i.test(cleanProposedStory);
      const storyWithSource =
        !hasUrl && upd.sourceUrl && /^https?:\/\//i.test(upd.sourceUrl)
          ? `${cleanProposedStory} (${upd.sourceUrl})`
          : cleanProposedStory;
      cellUpdates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colStoryline)}${rowNum}`,
        value: storyWithSource,
      });
      touchedRows.add(rowNum);
    }

    const cleanProposedDePrice = (upd.proposedDePrice ?? '').trim();
    const cleanExistingDePrice = (upd.existingDePrice ?? '').trim();
    if (
      upd.proposedDePrice !== undefined &&
      cleanProposedDePrice !== cleanExistingDePrice &&
      typeof layout.colDePrice === 'number' &&
      layout.colDePrice >= 0
    ) {
      cellUpdates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colDePrice)}${rowNum}`,
        value: cleanProposedDePrice,
      });
      touchedRows.add(rowNum);
    }

    const cleanProposedUsPrice = (upd.proposedUsPrice ?? '').trim();
    const cleanExistingUsPrice = (upd.existingUsPrice ?? '').trim();
    if (
      upd.proposedUsPrice !== undefined &&
      cleanProposedUsPrice !== cleanExistingUsPrice &&
      typeof layout.colUsPrice === 'number' &&
      layout.colUsPrice >= 0
    ) {
      cellUpdates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colUsPrice)}${rowNum}`,
        value: cleanProposedUsPrice,
      });
      touchedRows.add(rowNum);
    }

    const cleanProposedChatUrl = (upd.proposedChatUrl ?? '').trim();
    const cleanExistingChatUrl = (upd.existingChatUrl ?? '').trim();
    if (
      /^https?:\/\//i.test(cleanProposedChatUrl) &&
      cleanProposedChatUrl !== cleanExistingChatUrl &&
      layout.colChatLink >= 0
    ) {
      cellUpdates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colChatLink)}${rowNum}`,
        value: cleanProposedChatUrl,
      });
      touchedRows.add(rowNum);
    }

    const cleanProposedApiUrl = (upd.proposedApiUrl ?? '').trim();
    const cleanExistingApiUrl = (upd.existingApiUrl ?? '').trim();
    if (
      /^https?:\/\//i.test(cleanProposedApiUrl) &&
      cleanProposedApiUrl !== cleanExistingApiUrl &&
      layout.colApiLink >= 0
    ) {
      cellUpdates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colApiLink)}${rowNum}`,
        value: cleanProposedApiUrl,
      });
      touchedRows.add(rowNum);
    }
  }

  if (cellUpdates.length === 0 && formulaBlocks.length === 0) {
    return { totalUpdatedCells: 0, updatedRowCount: 0, reorderedRowCount: 0 };
  }

  let totalUpdatedCells = 0;
  if (cellUpdates.length > 0) {
    const res = await batchUpdateSheetCells(spreadsheetId, cellUpdates, accessToken);
    totalUpdatedCells += res.totalUpdatedCells;
  }
  if (formulaBlocks.length > 0 && typeof sheetId === 'number') {
    const useCommaDecimalSyntax = await resolveCommaDecimalLocale(
      spreadsheetId,
      accessToken,
      spreadsheetLocale,
      inspectedFormulaRows
    );
    const localizedBlocks = localizeFormulaBlocks(formulaBlocks, useCommaDecimalSyntax);
    const fRes = await batchUpdateCellsGrid(spreadsheetId, sheetId, localizedBlocks, accessToken);
    totalUpdatedCells += fRes.totalUpdatedCells;
  }

  // Chronologically re-sort the Future block in-place whenever any release date changed
  let reorderedRowCount = 0;
  if (
    dateOverridesByRow.size > 0 &&
    typeof sheetId === 'number' &&
    existingFutureRange &&
    existingFutureRange.endRow1BasedInclusive > existingFutureRange.startRow1Based &&
    existingFutureRange.startRow1Based >= minProtectedModelRow
  ) {
    const maxTableColExclusive =
      typeof layout.colCompany === 'number' && layout.colCompany > 40 ? layout.colCompany : 59;
    const sortRes = await reorderSheetBlockRowsInPlace({
      spreadsheetId,
      sheetId,
      sheetTitle,
      startRow1Based: existingFutureRange.startRow1Based,
      endRow1BasedInclusive: existingFutureRange.endRow1BasedInclusive,
      colReleaseDate0Based: layout.colReleaseDate,
      maxTableColumnExclusive: maxTableColExclusive,
      accessToken,
      dateOverridesByRow1Based: dateOverridesByRow,
    });
    reorderedRowCount = sortRes.reorderedRowCount;
  }

  return {
    totalUpdatedCells,
    updatedRowCount: touchedRows.size,
    reorderedRowCount,
  };
}

export interface WriteFutureRumorsToSheetParams {
  spreadsheetId: string;
  sheetId: number;
  sheetTitle: string;
  layout: SheetColumnLayout;
  firstReleasedHistoryRow: number;
  existingFutureRange: { startRow1Based: number; endRow1BasedInclusive: number; count: number } | null;
  existingFutureRows?: SheetRowDateEntry[];
  replaceExisting?: boolean;
  rumors: FutureRumorModel[];
  releasedModels?: ModelRecord[];
  accessToken: string;
  spreadsheetLocale?: string;
}

function parsePriceUpperBound(priceStr: string | undefined): number {
  const nums = (priceStr || '').match(/\d+(?:[.,]\d+)?/g);
  if (!nums || nums.length === 0) return -1;
  return Math.max(...nums.map((n) => Number(n.replace(',', '.'))).filter(Number.isFinite));
}

function pickTierMatchedPriceModel(
  modelName: string,
  candidatesWithPrice: ModelRecord[]
): ModelRecord | undefined {
  if (candidatesWithPrice.length === 0) return undefined;
  if (candidatesWithPrice.length === 1) return candidatesWithPrice[0];
  const low = modelName.toLowerCase();
  const sortedByPrice = [...candidatesWithPrice].sort(
    (a, b) =>
      parsePriceUpperBound(a.priceUsMonthly || a.priceDeMonthly) -
      parsePriceUpperBound(b.priceUsMonthly || b.priceDeMonthly)
  );
  if (/\b(opera|fable|krypton|carbon|astra|ultra|heavy|max|pro\s*max|flagship|full)\b/i.test(low)) {
    return sortedByPrice[sortedByPrice.length - 1];
  }
  if (/\b(helium|hydrogen|flash|lite|mini|nano|haiku|small|air|fast|spark|ember|luna|grok)\b/i.test(low)) {
    return sortedByPrice[0];
  }
  // Mid-tier (Sonnet / Opus / Neon / Cobalt / Gluon / Sol / Terra / Pro)
  return sortedByPrice[Math.floor((sortedByPrice.length - 1) / 2)];
}

export function resolveLabDefaultsForRumor(
  rumor: FutureRumorModel,
  releasedModels?: ModelRecord[]
): { dePrice: string; usPrice: string; apiProviderSource: string; apiEndpointUrl: string } {
  const compLow = (rumor.companyName || '').trim().toLowerCase();
  const isStealth = /stealth|unknown/i.test(compLow);
  const isLikelyOpenOrFree =
    /\b(open|free|oss|weights|\d+b\b)/i.test(rumor.modelName || '') &&
    !/\b(openai|anthropic|google|gemini|claude|gpt|grok)\b/i.test(`${compLow} ${rumor.modelName || ''}`);

  const matchingReleased = (releasedModels || [])
    .filter((m) => !m.isFuture)
    .sort((a, b) => (b.releaseDate || '').localeCompare(a.releaseDate || ''))
    .filter((m) => {
      const mc = (m.companyName || '').trim().toLowerCase();
      return mc && (mc === compLow || (compLow.length >= 3 && (mc.includes(compLow) || compLow.includes(mc))));
    });

  const pricedModels = matchingReleased.filter((m) => m.priceDeMonthly || m.priceUsMonthly);
  const tierMatchedPrice = pickTierMatchedPriceModel(rumor.modelName || '', pricedModels);
  const latestWithApi = matchingReleased.find((m) => m.apiEndpointUrl || m.apiModelSource);

  let knownFallback: { source: string; endpoint: string } | undefined;
  for (const [k, v] of Object.entries(KNOWN_LAB_API_DEFAULTS)) {
    if (compLow.includes(k)) {
      knownFallback = v;
      break;
    }
  }

  // Respect explicit user edits (including clearing to '') when rumor.dePrice/usPrice is already a string
  const fallbackDe = !isStealth && !isLikelyOpenOrFree ? (tierMatchedPrice?.priceDeMonthly || '').trim() : '';
  const fallbackUs = !isStealth && !isLikelyOpenOrFree ? (tierMatchedPrice?.priceUsMonthly || '').trim() : '';

  return {
    dePrice: typeof rumor.dePrice === 'string' ? rumor.dePrice.trim() : fallbackDe,
    usPrice: typeof rumor.usPrice === 'string' ? rumor.usPrice.trim() : fallbackUs,
    apiProviderSource:
      (rumor.apiProviderSource || '').trim() ||
      (isStealth
        ? 'Stealth Endpoint'
        : (latestWithApi?.apiModelSource || knownFallback?.source || 'Official API').trim()),
    apiEndpointUrl:
      (rumor.apiEndpointUrl || '').trim() ||
      (!isStealth ? (latestWithApi?.apiEndpointUrl || knownFallback?.endpoint || '').trim() : ''),
  };
}

/**
 * Inserts the selected Future Rumor forecast models into Google Sheets directly above the newest released model.
 * - Strictly guards the History Header Row (Row 35) so `deleteDimension` / `insertDimension` can NEVER delete or overwrite it.
 * - Inspects live formulas in Row 35 and in the first released row below to avoid `#REF!` spill collisions with `=MAP(...)`.
 * - Populates core columns + all 10 extended columns (AJ/AK DE & US price, AO/AQ Trick Questions, AR/AT Plot Reading,
 *   AW Model Name & Reasoning Level, AY/AZ/BA API model name / provider / endpoint URL).
 * - Post-insertion, strips any legacy `🔮` blanking guard from Row 35 `=MAP(...)` formulas using Google Sheets'
 *   auto-adjusted post-insertion ranges and exact spreadsheet locale syntax.
 */
export async function writeFutureRumorsToSheet(
  params: WriteFutureRumorsToSheetParams
): Promise<{
  totalUpdatedCells: number;
  insertedStartRow: number;
  insertedEndRow: number;
  insertedRows: number[];
}> {
  const {
    spreadsheetId,
    sheetId,
    sheetTitle,
    layout,
    firstReleasedHistoryRow,
    existingFutureRange,
    existingFutureRows,
    replaceExisting,
    rumors,
    releasedModels,
    accessToken,
    spreadsheetLocale,
  } = params;

  if (rumors.length === 0) {
    throw new Error('No future models selected to write.');
  }

  // Hard guard: Row 35 (and anything above layout.historyStartRow) is the History Header Row and MUST NEVER be deleted!
  const minProtectedModelRow = Math.max(36, layout.historyStartRow || 36);
  const safeExistingRange =
    existingFutureRange &&
    existingFutureRange.endRow1BasedInclusive >= minProtectedModelRow &&
    existingFutureRange.endRow1BasedInclusive < firstReleasedHistoryRow
      ? {
          startRow1Based: Math.max(minProtectedModelRow, existingFutureRange.startRow1Based),
          endRow1BasedInclusive: existingFutureRange.endRow1BasedInclusive,
        }
      : null;

  const deleteRange1Based =
    replaceExisting === true &&
    safeExistingRange &&
    safeExistingRange.endRow1BasedInclusive >= safeExistingRange.startRow1Based
      ? safeExistingRange
      : null;

  const quotedTab = quoteSheetTitle(sheetTitle);

  // Inspect live formulas BEFORE insert ONLY to detect:
  // 1) Spilling =MAP / =ARRAYFORMULA / =BYROW columns in Row 32..35 (never write static values into them!)
  // 2) Single-row vs spilling formulas on the first released row below (never PASTE_FORMULA a MAP into rows!)
  const spillingFormulaCols = new Set<number>();
  const singleRowFormulaBelowCols = new Set<number>();
  const spillingFormulaBelowCols = new Set<number>();
  let hasLegacyFutureEmojiGuardInHeader = false;
  let inspectedFormulaRows: string[][] | undefined;

  try {
    const formulaRows = await fetchSheetValues(spreadsheetId, sheetTitle, accessToken, 'FORMULA');
    inspectedFormulaRows = formulaRows;
    const scanStart0 = Math.max(0, minProtectedModelRow - 5);
    const scanEnd0 = Math.min(formulaRows.length - 1, minProtectedModelRow - 2);
    for (let r0 = scanStart0; r0 <= scanEnd0; r0++) {
      const fRow = formulaRows[r0] || [];
      for (let c = 0; c < fRow.length; c++) {
        const cellFormula = (fRow[c] || '').trim();
        if (/^=.*\b(MAP|ARRAYFORMULA|BYROW)\s*\(/i.test(cellFormula)) {
          spillingFormulaCols.add(c);
          if (cellFormula.includes('🔮')) {
            hasLegacyFutureEmojiGuardInHeader = true;
          }
        }
      }
    }

    const belowRow0 = firstReleasedHistoryRow - 1;
    const belowRow = formulaRows[belowRow0] || [];
    for (let c = 0; c < belowRow.length; c++) {
      const cellFormula = (belowRow[c] || '').trim();
      if (!cellFormula.startsWith('=')) continue;
      if (/^=.*\b(MAP|ARRAYFORMULA|BYROW)\s*\(/i.test(cellFormula)) {
        spillingFormulaBelowCols.add(c);
      } else {
        singleRowFormulaBelowCols.add(c);
      }
    }
  } catch {
    // If formula inspection fails, fall back safely to writing only into Raw sidecar columns where available
  }

  const colNameLetter = columnIndexToA1(layout.colNameLabel);
  const colCreatorYearLetter = columnIndexToA1(layout.colCreatorYear);
  const colStorylineLetter = columnIndexToA1(layout.colStoryline);
  const colModelNameLetter = columnIndexToA1(layout.colModelName);
  const colReleaseDateLetter = columnIndexToA1(layout.colReleaseDate);
  const colModelCreatorLetter = columnIndexToA1(layout.colModelCreator);

  const benchmarkSpecs: Array<{
    key: keyof FutureEstimatedScores;
    liveCol: number;
    rawCol: number | undefined;
    pattern: string;
    isIntegrity?: boolean;
  }> = [
    { key: 'iq', liveCol: layout.colActCodeReason, rawCol: layout.colActCodeReasonRaw, pattern: '0.0' },
    { key: 'nonHallucination', liveCol: layout.colNonHallucination, rawCol: layout.colNonHallucinationRaw, pattern: '0.0' },
    { key: 'scienceKnowledge', liveCol: layout.colScienceKnowledge, rawCol: layout.colScienceKnowledgeRaw, pattern: '0.0' },
    {
      key: 'integrity',
      liveCol: layout.colIntegrity,
      rawCol: layout.colIntegrityRaw !== layout.colIntegrity ? layout.colIntegrityRaw : undefined,
      pattern: '0.0',
      isIntegrity: true,
    },
    { key: 'diagnostics', liveCol: layout.colMedReasoning, rawCol: layout.colMedReasoningRaw, pattern: '0.0' },
    { key: 'excelAnalyst', liveCol: layout.colExcelAgent, rawCol: layout.colExcelAgentRaw, pattern: '0.0' },
    { key: 'gdpx', liveCol: layout.colTrickQuestions, rawCol: layout.colTrickQuestionsRaw, pattern: '0.0' },
    { key: 'vals', liveCol: layout.colEconLegal, rawCol: layout.colEconLegalRaw, pattern: '0.00' },
  ];

  const copyTrickOldFormula =
    typeof layout.colTrickOld === 'number' &&
    layout.colTrickOld >= 0 &&
    !spillingFormulaCols.has(layout.colTrickOld) &&
    !spillingFormulaBelowCols.has(layout.colTrickOld) &&
    singleRowFormulaBelowCols.has(layout.colTrickOld);

  const copyPlotOldFormula =
    typeof layout.colMmmuProOld === 'number' &&
    layout.colMmmuProOld >= 0 &&
    !spillingFormulaCols.has(layout.colMmmuProOld) &&
    !spillingFormulaBelowCols.has(layout.colMmmuProOld) &&
    singleRowFormulaBelowCols.has(layout.colMmmuProOld);

  const copyFormulaCandidates: number[] = [
    0,
    layout.colNewScore,
    layout.colWorstCaseScore,
    ...(copyTrickOldFormula ? [layout.colTrickOld] : []),
    ...(copyPlotOldFormula ? [layout.colMmmuProOld] : []),
  ];
  const copyFormulaCols = Array.from(
    new Set(
      copyFormulaCandidates.filter(
        (c) =>
          typeof c === 'number' &&
          c >= 0 &&
          !spillingFormulaCols.has(c) &&
          !spillingFormulaBelowCols.has(c) &&
          singleRowFormulaBelowCols.has(c)
      )
    )
  );

  // Stop row insertions/deletions strictly before the Favicon & Link Lookup Table (Company col)
  const maxTableColExclusive =
    typeof layout.colCompany === 'number' && layout.colCompany > 40 ? layout.colCompany : 59;

  const maxStyledCol = Math.min(
    maxTableColExclusive,
    Math.max(
      layout.colModelCreator + 1,
      layout.colReleaseDate + 1,
      layout.colStoryline + 1,
      layout.colWorstCaseScore + 1,
      typeof layout.colAaModelName === 'number' ? layout.colAaModelName + 1 : 0,
      typeof layout.colApiEndpointUrl === 'number' ? layout.colApiEndpointUrl + 1 : 0,
      30
    )
  );

  const buildRowUpdates = (
    rumor: FutureRumorModel,
    rowNum: number
  ): {
    updates: CellUpdateSpec[];
    formulaBlocks: GridRangeCellBlock[];
    formattedCols: Map<number, string>;
  } => {
    const updates: CellUpdateSpec[] = [];
    const formulaBlocks: GridRangeCellBlock[] = [];
    const formattedCols = new Map<number, string>();

    const canonicalCreator = extractCanonicalCompanyName(rumor.companyName);
    const rawFlag = (rumor.flag || '').trim();
    const cleanFlag =
      (!rawFlag || rawFlag === '🌐') && /\b(subquadratic|subq)\b/i.test(canonicalCreator)
        ? '🇺🇸'
        : rawFlag;
    const nameLabel = `${cleanFlag ? `${cleanFlag} ` : ''}🔮 ${rumor.modelName.trim()}`;
    const creatorWindow = formatFutureCreatorColC(
      canonicalCreator || rumor.companyName.trim(),
      rumor.estimatedReleaseDate,
      rumor.expectedWindow
    );

    const sourceSuffix = rumor.sourceUrl.trim()
      ? ` [${rumor.sourceName.trim() || 'Source'}: ${rumor.sourceUrl.trim()}]`
      : rumor.sourceName.trim()
      ? ` [${rumor.sourceName.trim()}]`
      : '';
    const cleanStory = stripStorylineForecastPrefix(rumor.storyline);
    const storylineWithSource = `${cleanStory}${sourceSuffix}`;

    const hasConcreteDate = /^\d{4}-\d{2}-\d{2}$/.test((rumor.estimatedReleaseDate || '').trim());

    if (!spillingFormulaCols.has(layout.colNameLabel)) {
      const labelFormula = buildFutureNameLabelFormula(rowNum, layout, cleanFlag || '🌐');
      if (labelFormula) {
        formulaBlocks.push({
          startRow0Based: rowNum - 1,
          startCol0Based: layout.colNameLabel,
          rows: [[labelFormula]],
        });
      } else {
        updates.push({ range: `${quotedTab}!${colNameLetter}${rowNum}`, value: nameLabel });
      }
    }

    if (!spillingFormulaCols.has(layout.colCreatorYear)) {
      const creatorFormula = hasConcreteDate
        ? buildFutureCreatorYearFormula(rowNum, layout)
        : null;
      if (creatorFormula) {
        formulaBlocks.push({
          startRow0Based: rowNum - 1,
          startCol0Based: layout.colCreatorYear,
          rows: [[creatorFormula]],
        });
      } else {
        updates.push({ range: `${quotedTab}!${colCreatorYearLetter}${rowNum}`, value: creatorWindow });
      }
    }

    updates.push(
      { range: `${quotedTab}!${colStorylineLetter}${rowNum}`, value: storylineWithSource },
      { range: `${quotedTab}!${colModelNameLetter}${rowNum}`, value: rumor.modelName.trim() },
      {
        range: `${quotedTab}!${colModelCreatorLetter}${rowNum}`,
        value: canonicalCreator || rumor.companyName.trim(),
      }
    );

    if (hasConcreteDate) {
      updates.push({
        range: `${quotedTab}!${colReleaseDateLetter}${rowNum}`,
        value: rumor.estimatedReleaseDate.trim(),
      });
    }

    // Core-Anchor Imputation Mode: write ONLY the 3 core anchors (IQ, Non-Hallu, Science) + any explicitly
    // overridden anchors (or plotReading=0 for text-only) into Raw columns so Sheet MAP formulas impute the rest!
    const anchorSet = new Set<keyof FutureEstimatedScores>(
      rumor.rawAnchorKeys && rumor.rawAnchorKeys.length > 0
        ? rumor.rawAnchorKeys
        : DEFAULT_FUTURE_CORE_ANCHOR_KEYS
    );
    for (const k of DEFAULT_FUTURE_CORE_ANCHOR_KEYS) anchorSet.add(k);
    if (rumor.estimatedScores?.plotReading === 0) anchorSet.add('plotReading');

    for (const bm of benchmarkSpecs) {
      const norm0100 = normalizeEstimatedScoreTo0100(bm.key, rumor.estimatedScores?.[bm.key]);
      if (norm0100 === null) continue;

      const isAnchoredRaw = anchorSet.has(bm.key);
      const hasDistinctRaw = typeof bm.rawCol === 'number' && bm.rawCol >= 0 && bm.rawCol !== bm.liveCol;
      if (isAnchoredRaw && hasDistinctRaw && !spillingFormulaCols.has(bm.rawCol!)) {
        const rawScaleValue = bm.isIntegrity
          ? Math.round((4 * norm0100 - 300) * 10) / 10
          : norm0100;
        updates.push({
          range: `${quotedTab}!${columnIndexToA1(bm.rawCol!)}${rowNum}`,
          value: rawScaleValue,
        });
        formattedCols.set(bm.rawCol!, bm.pattern);
      }

      // If the Live column does NOT yet have a spilling =MAP(...) formula, write the previewed/imputed score into Live
      if (typeof bm.liveCol === 'number' && bm.liveCol >= 0 && !spillingFormulaCols.has(bm.liveCol)) {
        updates.push({
          range: `${quotedTab}!${columnIndexToA1(bm.liveCol)}${rowNum}`,
          value: norm0100,
        });
        formattedCols.set(bm.liveCol, bm.pattern);
      }
    }

    const estTrick = normalizeEstimatedScoreTo0100('trickQuestions', rumor.estimatedScores?.trickQuestions);
    if (estTrick !== null) {
      if (
        anchorSet.has('trickQuestions') &&
        typeof layout.colTrickOldRaw === 'number' &&
        layout.colTrickOldRaw >= 0 &&
        !spillingFormulaCols.has(layout.colTrickOldRaw)
      ) {
        updates.push({
          range: `${quotedTab}!${columnIndexToA1(layout.colTrickOldRaw)}${rowNum}`,
          value: estTrick,
        });
        formattedCols.set(layout.colTrickOldRaw, '0.0');
      }
      if (
        !copyTrickOldFormula &&
        typeof layout.colTrickOld === 'number' &&
        layout.colTrickOld >= 0 &&
        !spillingFormulaCols.has(layout.colTrickOld)
      ) {
        updates.push({
          range: `${quotedTab}!${columnIndexToA1(layout.colTrickOld)}${rowNum}`,
          value: estTrick,
        });
        formattedCols.set(layout.colTrickOld, '0.0');
      }
    }
    if (copyTrickOldFormula && typeof layout.colTrickOld === 'number' && layout.colTrickOld >= 0) {
      formattedCols.set(layout.colTrickOld, '0.0');
    }

    const estPlot = normalizeEstimatedScoreTo0100('plotReading', rumor.estimatedScores?.plotReading);
    if (estPlot !== null) {
      if (
        anchorSet.has('plotReading') &&
        typeof layout.colMmmuProOldRaw === 'number' &&
        layout.colMmmuProOldRaw >= 0 &&
        !spillingFormulaCols.has(layout.colMmmuProOldRaw)
      ) {
        updates.push({
          range: `${quotedTab}!${columnIndexToA1(layout.colMmmuProOldRaw)}${rowNum}`,
          value: estPlot,
        });
        formattedCols.set(layout.colMmmuProOldRaw, '0.0');
      }
      if (
        !copyPlotOldFormula &&
        typeof layout.colMmmuProOld === 'number' &&
        layout.colMmmuProOld >= 0 &&
        !spillingFormulaCols.has(layout.colMmmuProOld)
      ) {
        updates.push({
          range: `${quotedTab}!${columnIndexToA1(layout.colMmmuProOld)}${rowNum}`,
          value: estPlot,
        });
        formattedCols.set(layout.colMmmuProOld, '0.0');
      }
    }
    if (copyPlotOldFormula && typeof layout.colMmmuProOld === 'number' && layout.colMmmuProOld >= 0) {
      formattedCols.set(layout.colMmmuProOld, '0.0');
    }

    // Live Stealth / Codename Chat & API links (Col AF & AG) when already publicly usable
    const cleanChatUrl = (rumor.chatUrl || '').trim();
    if (/^https?:\/\//i.test(cleanChatUrl) && layout.colChatLink >= 0) {
      updates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colChatLink)}${rowNum}`,
        value: cleanChatUrl,
      });
    }
    const cleanApiUrl = (rumor.apiUrl || '').trim();
    if (/^https?:\/\//i.test(cleanApiUrl) && layout.colApiLink >= 0) {
      updates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colApiLink)}${rowNum}`,
        value: cleanApiUrl,
      });
    }

    const labDefaults = resolveLabDefaultsForRumor(rumor, releasedModels);
    if (labDefaults.dePrice && typeof layout.colDePrice === 'number' && layout.colDePrice >= 0) {
      updates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colDePrice)}${rowNum}`,
        value: labDefaults.dePrice,
      });
    }
    if (labDefaults.usPrice && typeof layout.colUsPrice === 'number' && layout.colUsPrice >= 0) {
      updates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colUsPrice)}${rowNum}`,
        value: labDefaults.usPrice,
      });
    }

    const aaNameVal = (rumor.aaModelName || rumor.modelName || '').trim();
    if (
      aaNameVal &&
      typeof layout.colAaModelName === 'number' &&
      layout.colAaModelName >= 0 &&
      !spillingFormulaCols.has(layout.colAaModelName)
    ) {
      const aaFormula = buildFutureAaModelNameFormula(rowNum, layout, aaNameVal, rumor.modelName);
      if (aaFormula) {
        formulaBlocks.push({
          startRow0Based: rowNum - 1,
          startCol0Based: layout.colAaModelName,
          rows: [[aaFormula]],
        });
      } else {
        updates.push({
          range: `${quotedTab}!${columnIndexToA1(layout.colAaModelName)}${rowNum}`,
          value: aaNameVal,
        });
      }
    }

    const defaultSlug = toModelApiSlug(rumor.modelName);
    const apiModelVal = (rumor.apiModelName || defaultSlug).trim();
    if (
      apiModelVal &&
      typeof layout.colApiModelName === 'number' &&
      layout.colApiModelName >= 0 &&
      !spillingFormulaCols.has(layout.colApiModelName)
    ) {
      const apiFormula = buildFutureApiModelNameFormula(rowNum, layout, apiModelVal, rumor.modelName);
      if (apiFormula) {
        formulaBlocks.push({
          startRow0Based: rowNum - 1,
          startCol0Based: layout.colApiModelName,
          rows: [[apiFormula]],
        });
      } else {
        updates.push({
          range: `${quotedTab}!${columnIndexToA1(layout.colApiModelName)}${rowNum}`,
          value: apiModelVal,
        });
      }
    }

    if (
      labDefaults.apiProviderSource &&
      typeof layout.colApiModelSource === 'number' &&
      layout.colApiModelSource >= 0
    ) {
      updates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colApiModelSource)}${rowNum}`,
        value: labDefaults.apiProviderSource,
      });
    }

    if (
      labDefaults.apiEndpointUrl &&
      typeof layout.colApiEndpointUrl === 'number' &&
      layout.colApiEndpointUrl >= 0
    ) {
      updates.push({
        range: `${quotedTab}!${columnIndexToA1(layout.colApiEndpointUrl)}${rowNum}`,
        value: labDefaults.apiEndpointUrl,
      });
    }

    return { updates, formulaBlocks, formattedCols };
  };

  // Sort incoming new rumors strictly descending (undated TBA first, then farthest future -> nearest future)
  const sortedRumors = [...rumors].sort((a, b) => {
    const isoA = normalizeChronologicalDate(a.estimatedReleaseDate || a.expectedWindow);
    const isoB = normalizeChronologicalDate(b.estimatedReleaseDate || b.expectedWindow);
    if (!isoA && !isoB) return 0;
    if (!isoA) return -1;
    if (!isoB) return 1;
    return isoB.localeCompare(isoA);
  });

  // Legacy full-replace path (only if explicitly requested)
  if (deleteRange1Based) {
    const deletedCount =
      deleteRange1Based.endRow1BasedInclusive - deleteRange1Based.startRow1Based + 1;
    const insertAtRow1Based = Math.max(minProtectedModelRow, firstReleasedHistoryRow - deletedCount);
    const allUpdates: CellUpdateSpec[] = [];
    const allFormulaBlocks: GridRangeCellBlock[] = [];
    const mergedFormattedCols = new Map<number, string>();
    sortedRumors.forEach((rumor, idx) => {
      const { updates, formulaBlocks, formattedCols } = buildRowUpdates(
        rumor,
        insertAtRow1Based + idx
      );
      allUpdates.push(...updates);
      allFormulaBlocks.push(...formulaBlocks);
      formattedCols.forEach((pat, col) => mergedFormattedCols.set(col, pat));
    });

    const result = await replaceAndInsertMultipleRows(
      spreadsheetId,
      sheetId,
      {
        sheetTitle,
        deleteRange1Based,
        insertAtRow1Based,
        rowCount: sortedRumors.length,
        copyFormulaColsFromRowBelow: copyFormulaCols,
        cellUpdates: allUpdates,
        maxTableColumnExclusive: maxTableColExclusive,
        transformHeaderFormula: hasLegacyFutureEmojiGuardInHeader
          ? (formula) =>
              formula.includes('🔮') ? stripFutureEmojiSkipFromMapFormula(formula) : formula
          : undefined,
        rowStyle: {
          maxColumnExclusive: maxStyledCol,
          backgroundColor: { red: 0.945, green: 0.933, blue: 0.988 },
          textForegroundColor: { red: 0.28, green: 0.21, blue: 0.54 },
          italic: true,
          bold: false,
          numberFormatCols: [
            ...Array.from(mergedFormattedCols.entries()).map(([col0Based, pattern]) => ({
              col0Based,
              pattern,
            })),
            { col0Based: layout.colNewScore, pattern: '0.0' },
            { col0Based: layout.colWorstCaseScore, pattern: '0.0' },
          ],
        },
      },
      accessToken
    );

    let extraFormulaCells = 0;
    if (allFormulaBlocks.length > 0) {
      const useCommaDecimalSyntax = await resolveCommaDecimalLocale(
        spreadsheetId,
        accessToken,
        spreadsheetLocale,
        inspectedFormulaRows
      );
      const localizedBlocks = localizeFormulaBlocks(allFormulaBlocks, useCommaDecimalSyntax);
      const fRes = await batchUpdateCellsGrid(spreadsheetId, sheetId, localizedBlocks, accessToken);
      extraFormulaCells = fRes.totalUpdatedCells;
    }

    const insertedRows = sortedRumors.map((_, idx) => result.insertedStartRow + idx);
    return {
      ...result,
      totalUpdatedCells: result.totalUpdatedCells + extraFormulaCells,
      insertedRows,
    };
  }

  // Non-destructive chronological insertion (newer / farther future always higher up):
  // Insert each new future rumor at its exact date position inside the Future block without ever deleting existing rows.
  let workingFutureRows: SheetRowDateEntry[] =
    Array.isArray(existingFutureRows) && existingFutureRows.length > 0
      ? existingFutureRows.map((r) => ({ ...r }))
      : safeExistingRange
      ? Array.from(
          { length: safeExistingRange.endRow1BasedInclusive - safeExistingRange.startRow1Based + 1 },
          (_, i) => ({ sheetRowNumber: safeExistingRange.startRow1Based + i, releaseDate: null })
        )
      : [];

  let workingFirstReleasedRow = firstReleasedHistoryRow;
  let totalUpdatedCells = 0;
  const insertedRows: number[] = [];
  let cachedCommaDecimal: boolean | null = null;

  for (let i = 0; i < sortedRumors.length; i++) {
    const rumor = sortedRumors[i];
    const placement = findChronologicalFutureInsertRow({
      targetReleaseDate: rumor.estimatedReleaseDate || rumor.expectedWindow,
      existingFutureRows: workingFutureRows,
      minFutureStartRow: minProtectedModelRow,
      firstReleasedHistoryRow: workingFirstReleasedRow,
    });

    const rowNum = placement.insertAtRow1Based;
    const { updates, formulaBlocks, formattedCols } = buildRowUpdates(rumor, rowNum);

    const res = await replaceAndInsertMultipleRows(
      spreadsheetId,
      sheetId,
      {
        sheetTitle,
        deleteRange1Based: null,
        insertAtRow1Based: rowNum,
        rowCount: 1,
        copyFormulaColsFromRowBelow: copyFormulaCols,
        // Always clone single-row formulas from the first released model row (shifted +1 after this insert)
        copyFormulaSourceRow1BasedAfterInsert: workingFirstReleasedRow + 1,
        cellUpdates: updates,
        maxTableColumnExclusive: maxTableColExclusive,
        transformHeaderFormula:
          i === 0 && hasLegacyFutureEmojiGuardInHeader
            ? (formula) =>
                formula.includes('🔮') ? stripFutureEmojiSkipFromMapFormula(formula) : formula
            : undefined,
        rowStyle: {
          maxColumnExclusive: maxStyledCol,
          backgroundColor: { red: 0.945, green: 0.933, blue: 0.988 },
          textForegroundColor: { red: 0.28, green: 0.21, blue: 0.54 },
          italic: true,
          bold: false,
          numberFormatCols: [
            ...Array.from(formattedCols.entries()).map(([col0Based, pattern]) => ({
              col0Based,
              pattern,
            })),
            { col0Based: layout.colNewScore, pattern: '0.0' },
            { col0Based: layout.colWorstCaseScore, pattern: '0.0' },
          ],
        },
      },
      accessToken
    );

    totalUpdatedCells += res.totalUpdatedCells;
    if (formulaBlocks.length > 0) {
      if (cachedCommaDecimal === null) {
        cachedCommaDecimal = await resolveCommaDecimalLocale(
          spreadsheetId,
          accessToken,
          spreadsheetLocale,
          inspectedFormulaRows
        );
      }
      const localizedBlocks = localizeFormulaBlocks(formulaBlocks, cachedCommaDecimal);
      const fRes = await batchUpdateCellsGrid(spreadsheetId, sheetId, localizedBlocks, accessToken);
      totalUpdatedCells += fRes.totalUpdatedCells;
    }
    // Update previously recorded inserted row indices if this insert landed above them
    for (let j = 0; j < insertedRows.length; j++) {
      if (insertedRows[j] >= rowNum) insertedRows[j] += 1;
    }
    insertedRows.push(rowNum);

    // Keep live row tracker synchronized for subsequent chronological inserts
    workingFutureRows = workingFutureRows.map((entry) =>
      entry.sheetRowNumber >= rowNum
        ? { ...entry, sheetRowNumber: entry.sheetRowNumber + 1 }
        : entry
    );
    workingFutureRows.push({
      sheetRowNumber: rowNum,
      releaseDate: rumor.estimatedReleaseDate || rumor.expectedWindow || null,
    });
    workingFirstReleasedRow += 1;
  }

  const sortedInserted = [...insertedRows].sort((a, b) => a - b);
  return {
    totalUpdatedCells,
    insertedStartRow: sortedInserted[0] ?? firstReleasedHistoryRow,
    insertedEndRow: sortedInserted[sortedInserted.length - 1] ?? firstReleasedHistoryRow,
    insertedRows: sortedInserted,
  };
}
