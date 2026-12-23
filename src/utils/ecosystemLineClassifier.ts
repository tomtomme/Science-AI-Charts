import type { LabEntry } from '../types';
import type { MonitoredLab } from '../types/pricingMonitor';
import { matchMonitoredLabKey } from '../data/pricingPlansFallback';
import { parseCsvRows } from './csvParser';

export type EcosystemSizeTierKey = keyof LabEntry['parameterSizes'];

export type PricingLineKind = 'paid' | 'starter' | 'ecosystem';

export interface ModelPricingLine {
  lineKey: string;
  kind: PricingLineKind;
  source: 'ecosystem' | 'variant' | 'legacy';
}

export interface EcosystemNamedTierToken {
  token: string; // normalized lowercase token (e.g. "wonder full", "mythos", "titanium", "flash")
  slug: string; // stable lineKey slug (e.g. "wonder-full", "mythos", "titanium", "flash")
  tierKey: EcosystemSizeTierKey;
  isOpenWeight: boolean;
}

export interface EcosystemLabLineProfile {
  lab: MonitoredLab;
  weightsType?: 'open' | 'closed' | 'hybrid';
  tokens: EcosystemNamedTierToken[];
}

export type EcosystemLineIndex = Map<MonitoredLab, EcosystemLabLineProfile>;

const ECOSYSTEM_TIER_KEYS: EcosystemSizeTierKey[] = [
  'micro',
  'mini',
  'tiny',
  'small',
  'medium',
  'large',
  'massive',
  'colossal',
  'planetary',
  'singularity',
  'godTier',
];

const ECOSYSTEM_TIER_ROW_SPECS: Array<{ key: EcosystemSizeTierKey; keywords: string[] }> = [
  { key: 'micro', keywords: ['micro <', 'micro'] },
  { key: 'mini', keywords: ['mini <', 'mini'] },
  { key: 'tiny', keywords: ['tiny <', 'tiny'] },
  { key: 'small', keywords: ['small <', 'small'] },
  { key: 'medium', keywords: ['medium <', 'medium'] },
  { key: 'large', keywords: ['large <', 'large'] },
  { key: 'massive', keywords: ['massive <', 'massive'] },
  { key: 'colossal', keywords: ['colossal <', 'colossal'] },
  { key: 'planetary', keywords: ['planetary <', 'planetary'] },
  { key: 'singularity', keywords: ['singularity <', 'singularity'] },
  { key: 'godTier', keywords: ['god tier', 'godtier'] },
];

/**
 * Lightweight, Node-safe parser for the live Ecosystem CSV tab (gid=355721692).
 * Extracts each creator block's parameterSizes and merges openWeights/weightsType metadata
 * from fallback entries so the server can read live Ecosystem tiers without browser SDK imports.
 */
export function parseEcosystemTierEntriesFromCsv(
  csvText: string,
  fallbackEntries: LabEntry[]
): LabEntry[] {
  const rows = parseCsvRows(csvText);
  if (rows.length < 10) return fallbackEntries;

  const fallbackByLab = new Map<MonitoredLab, LabEntry>();
  for (const fb of fallbackEntries) {
    const lab = matchMonitoredLabKey(fb.creator) || matchMonitoredLabKey(fb.engineName || '');
    if (lab && !fallbackByLab.has(lab)) {
      fallbackByLab.set(lab, fb);
    }
  }

  // Locate every "Creator:" header row across Top 10, Contenders, and Wrappers blocks
  const creatorRowIndices: number[] = [];
  for (let r = 0; r < rows.length; r++) {
    const col0 = (rows[r]?.[0] || '').trim().toLowerCase();
    if (col0 === 'creator:' || col0.startsWith('creator:')) {
      creatorRowIndices.push(r);
    }
  }
  if (creatorRowIndices.length === 0) return fallbackEntries;

  const parsed: LabEntry[] = [];
  for (let b = 0; b < creatorRowIndices.length; b++) {
    const startRow = creatorRowIndices[b];
    const endRow = b + 1 < creatorRowIndices.length ? creatorRowIndices[b + 1] - 1 : rows.length - 1;
    const creatorRow = rows[startRow] || [];

    // Locate optional "ChatBot Family Name:" row and size-tier rows inside this block
    let engineRowIdx = -1;
    const tierRowMap: Partial<Record<EcosystemSizeTierKey, number>> = {};
    for (let r = startRow + 1; r <= endRow; r++) {
      const col0 = (rows[r]?.[0] || '').trim().toLowerCase();
      if (!col0) continue;
      if (engineRowIdx === -1 && col0.includes('chatbot family')) {
        engineRowIdx = r;
        continue;
      }
      if (
        col0.includes('notes') ||
        col0.includes('model lab') ||
        col0.includes('local ai') ||
        col0.includes('based on')
      ) {
        continue;
      }
      for (const spec of ECOSYSTEM_TIER_ROW_SPECS) {
        if (tierRowMap[spec.key] !== undefined) continue;
        if (spec.keywords.some((kw) => col0.startsWith(kw) || col0.includes(`${kw} `))) {
          tierRowMap[spec.key] = r;
          break;
        }
      }
    }

    for (let col = 1; col < creatorRow.length; col++) {
      const creator = (creatorRow[col] || '').trim();
      if (!creator || creator === '-' || creator === '–') continue;
      const engineName = engineRowIdx !== -1 ? (rows[engineRowIdx]?.[col] || '').trim() : '';
      const lab = matchMonitoredLabKey(creator) || matchMonitoredLabKey(engineName);
      if (!lab) continue;

      const parameterSizes: LabEntry['parameterSizes'] = {};
      for (const key of ECOSYSTEM_TIER_KEYS) {
        const rIdx = tierRowMap[key];
        if (rIdx !== undefined) {
          const val = (rows[rIdx]?.[col] || '').trim();
          if (val) parameterSizes[key] = val;
        }
      }

      const fb = fallbackByLab.get(lab);
      parsed.push({
        id: fb?.id || `${lab.toLowerCase()}-${col}`,
        group: fb?.group || 'top10',
        country: fb?.country || '',
        countryFlag: fb?.countryFlag || '',
        creator,
        famousFor: fb?.famousFor || '',
        engineName: engineName || fb?.engineName || '',
        weightsType: fb?.weightsType,
        openWeights: fb?.openWeights,
        parameterSizes,
      });
    }
  }

  return parsed.length > 0 ? parsed : fallbackEntries;
}

/**
 * Bare lab / engine names that are NOT distinct sub-lines on their own
 * (e.g. Zhipu's "GLM" cell or Perplexity's "Mistral"/"Llama" base-model labels).
 */
const GENERIC_ENGINE_OR_LAB_TOKENS = new Set([
  'gpt',
  'claude',
  'gemini',
  'muse',
  'grok',
  'kimi',
  'qwen',
  'glm',
  'deepseek',
  'mistral',
  'llama',
  'phi',
  'nova',
  'nemotron',
  'mercury',
  'minimax',
  'sonar',
  'jamba',
  'solar',
  'step',
  'ling',
  'ernie',
  'hy',
  'hunyuan',
  'mimo',
  'command',
  'mai',
  'llm',
]);

/**
 * Known canonical subscription-line overrides so:
 * 1. Existing deterministic paid/starter lines keep stable lineKeys and exact plan pricing.
 * 2. Historical codename renames within the same slot (e.g. Gemini Argon -> Neon) share a bucket.
 */
const CANONICAL_ECOSYSTEM_OVERRIDES: Partial<
  Record<MonitoredLab, Record<string, { lineKey: string; kind: PricingLineKind }>>
> = {
  OpenAI: {
    astra: { lineKey: 'OpenAI:Pro', kind: 'paid' },
    sol: { lineKey: 'OpenAI:Sol', kind: 'paid' },
    terra: { lineKey: 'OpenAI:Terra', kind: 'paid' },
    luna: { lineKey: 'OpenAI:Luna', kind: 'starter' },
  },
  Anthropic: {
    fable: { lineKey: 'Anthropic:Fable', kind: 'paid' },
    opus: { lineKey: 'Anthropic:Opus', kind: 'paid' },
    sonnet: { lineKey: 'Anthropic:Sonnet', kind: 'starter' },
  },
  Google: {
    carbon: { lineKey: 'Google:Ultra', kind: 'paid' },
    neon: { lineKey: 'Google:Pro', kind: 'paid' },
    helium: { lineKey: 'Google:Helium', kind: 'starter' },
    hydrogen: { lineKey: 'Google:Hydrogen', kind: 'starter' },
  },
  Meta: {
    'wonder full': { lineKey: 'Meta:MuseCodePower', kind: 'paid' },
    wonder: { lineKey: 'Meta:MuseWonder', kind: 'paid' },
    spark: { lineKey: 'Meta:MuseSpark', kind: 'paid' },
  },
  Moonshot: {
    flash: { lineKey: 'Moonshot:KimiFlash', kind: 'starter' },
    max: { lineKey: 'Moonshot:Max', kind: 'paid' },
    ultra: { lineKey: 'Moonshot:Ultra', kind: 'paid' },
  },
  SpaceXSI: {
    ultra: { lineKey: 'SpaceXSI:Ultra', kind: 'paid' },
    super: { lineKey: 'SpaceXSI:Super', kind: 'paid' },
  },
};

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function slugifyLineToken(token: string): string {
  return token
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/**
 * Returns true if a token in an Ecosystem size-tier cell is a generation/version number
 * (e.g. "v0".."v5", "K1".."K3", "M4") or bare parameter size ("2-4B", "9-27B"),
 * rather than a parallel named product line.
 * Generation tokens must NOT split models into separate parallel lines, otherwise
 * Grok 5 would fail to supersede Grok 4 or Kimi K3 would fail to supersede Kimi K2.
 */
export function isGenerationOrSizeOnlyToken(token: string): boolean {
  const low = token.trim().toLowerCase();
  if (!low || low.length < 2) return true;
  if (/^[vkm]\d+(?:\.\d+)?$/i.test(low)) return true; // v0..v5, K1..K3, M1..M4
  if (/^\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s*[bmt]$/i.test(low)) return true; // 2-4B, 9-27B, 1T
  if (/^\d+(?:\.\d+)?$/.test(low)) return true;
  return false;
}

/**
 * Extracts clean, named parallel product-line tokens from a single Ecosystem parameterSizes cell.
 * Examples:
 * - "Fable/Mythos"     -> ["fable", "mythos"]
 * - "Flash (=35B)"     -> ["flash"]
 * - "Wonder Full"      -> ["wonder full"]
 * - "Gemma 12-31B"     -> ["gemma"]
 * - "gpt-oss 120B"     -> ["gpt-oss"]
 * - "v4", "K3", "2-4B" -> [] (filtered as generation/size-only tokens)
 */
export function extractNamedEcosystemTokens(rawCell: string | undefined): string[] {
  if (!rawCell) return [];
  const cleaned = rawCell
    .replace(/\([^)]*\)/g, ' ') // strip parenthetical notes like "(=35B)"
    .replace(/\bseries\b/gi, ' ')
    .trim();
  if (!cleaned || cleaned === '-' || cleaned === '–') return [];

  const parts = cleaned
    .split(/[/,;+&]+/)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  const out: string[] = [];
  for (const part of parts) {
    // Strip trailing parameter-size suffix (e.g. "Gemma 12-31B" -> "Gemma", "gpt-oss 20B" -> "gpt-oss")
    const withoutParamSuffix = part
      .replace(/\s+\d+(?:\.\d+)?(?:\s*[-–]\s*\d+(?:\.\d+)?)?\s*[bmt]\b/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    // Strip leading bare generation prefix before a named tier modifier
    // (e.g. "K3 Flash" -> "flash", "v4 Heavy" -> "heavy") so version bumps like K3.2 Flash still match.
    const withoutLeadingGenPrefix = withoutParamSuffix
      .replace(/^(?:[vkm]\d+(?:\.\d+)?|\d+(?:\.\d+)?)\s+(?=[a-z])/i, '')
      .trim();

    const candidate = (withoutLeadingGenPrefix || withoutParamSuffix).toLowerCase();
    if (!candidate) continue;
    if (isGenerationOrSizeOnlyToken(candidate)) continue;
    if (GENERIC_ENGINE_OR_LAB_TOKENS.has(candidate)) continue;
    // Skip descriptive prose like "Qwen based R1 Distill"
    if (candidate.split(' ').length > 3) continue;
    if (/\bbased\b/.test(candidate)) continue;

    out.push(candidate);
  }
  return Array.from(new Set(out));
}

function matchesTokenInModelName(token: string, modelNameLow: string): boolean {
  if (!token || !modelNameLow) return false;
  const pattern = escapeRegExp(token).replace(/\s+/g, '[\\s-]+');
  return new RegExp(`(?:^|[^a-z0-9])${pattern}(?:$|[^a-z0-9])`, 'i').test(modelNameLow);
}

/**
 * Builds a lookup index of named parallel model lines per monitored lab directly from
 * live Ecosystem LabEntry records (parameterSizes + openWeights).
 */
export function buildEcosystemLineIndex(labEntries: LabEntry[]): EcosystemLineIndex {
  const index: EcosystemLineIndex = new Map();

  for (const entry of labEntries || []) {
    const lab = matchMonitoredLabKey(entry.creator) || matchMonitoredLabKey(entry.engineName || '');
    if (!lab) continue;

    const existing = index.get(lab);
    const tokenMap = new Map<string, EcosystemNamedTierToken>(
      (existing?.tokens || []).map((t) => [t.token, t])
    );

    for (const tierKey of ECOSYSTEM_TIER_KEYS) {
      const rawCell = entry.parameterSizes?.[tierKey];
      const tokens = extractNamedEcosystemTokens(rawCell);
      const isOpenWeight = entry.openWeights?.[tierKey] === true;
      for (const token of tokens) {
        const slug = slugifyLineToken(token);
        if (!slug) continue;
        // Prefer more specific / later entry if duplicate
        if (!tokenMap.has(token)) {
          tokenMap.set(token, { token, slug, tierKey, isOpenWeight });
        }
      }
    }

    // Sort longest token first so "wonder full" matches before "wonder", "spark open" before "spark",
    // "flash-lite" before "flash", and "4 max" before "max".
    const sortedTokens = Array.from(tokenMap.values()).sort(
      (a, b) => b.token.length - a.token.length
    );

    index.set(lab, {
      lab,
      weightsType: entry.weightsType ?? existing?.weightsType,
      tokens: sortedTokens,
    });
  }

  return index;
}

/**
 * Returns true for explicitly known free / open-weights / mini / lite model families
 * (or open-weight Ecosystem tiers of closed/hybrid labs like Gemma, gpt-oss, Glimmer, Spark Open)
 * that should NOT be treated as unknown paid consumer-plan models.
 */
export function isExcludedFromPaidPlans(
  displayName: string,
  lab: MonitoredLab,
  ecosystemIndex?: EcosystemLineIndex
): boolean {
  const nameLow = (displayName || '').toLowerCase();
  if (lab === 'OpenAI' && /\bgpt[-\s]?oss\b|\bmini\b|\bnano\b|\bspark\b/i.test(nameLow)) return true;
  if (lab === 'Anthropic' && /\bhaiku\b/i.test(nameLow)) return true;
  if (lab === 'Google' && /\bgemma\b|\bflash[-\s]?lite\b/i.test(nameLow)) return true;
  if (lab === 'Meta' && /\bllama\b|\bglimmer\b|\bember\b|\bopen\b/i.test(nameLow)) return true;
  if (lab === 'SpaceXSI' && /\bmini\b|\bfast\b|\bopen\b/i.test(nameLow)) return true;
  if (lab === 'Moonshot' && /\bopen\b|\blite\b|\bmini\b/i.test(nameLow)) return true;

  // Dynamic Ecosystem open-weight exclusion for closed/hybrid labs whose open-weight releases
  // are separate free community models (e.g. Gemma, gpt-oss, Glimmer, Spark Open),
  // NOT open-weight consumer-chat labs like Moonshot/Alibaba/Mistral.
  const isClosedPrimaryLab =
    lab === 'OpenAI' || lab === 'Anthropic' || lab === 'Google' || lab === 'Meta';
  const profile = ecosystemIndex?.get(lab);
  if (isClosedPrimaryLab && profile) {
    const matchedTier = profile.tokens.find((t) => matchesTokenInModelName(t.token, nameLow));
    if (matchedTier?.isOpenWeight) {
      return true;
    }
  }

  return false;
}

/**
 * Universal product-class variant extractor (Layer 2 fallback when a newly released sub-line
 * is not yet listed in the Ecosystem sheet, or for generation-numbered labs like SpaceXSI/Moonshot).
 * Guarantees that distinct speed/size/role/tier classes (e.g. Flash vs. Pro, Code vs. Flagship,
 * Heavy vs. Base, Ultra vs. Super) NEVER falsely mark each other as superseded.
 */
const UNIVERSAL_VARIANT_PATTERNS: Array<{ slug: string; regex: RegExp }> = [
  { slug: 'flash-lite', regex: /\bflash[-\s]?lite\b/i },
  { slug: 'ultra', regex: /\bultra\b/i },
  { slug: 'heavy', regex: /\bheavy\b/i },
  { slug: 'super', regex: /\bsuper\b/i },
  { slug: 'max', regex: /\bmax\b/i },
  { slug: 'flash', regex: /\bflash\b/i },
  { slug: 'fast', regex: /\bfast\b/i },
  { slug: 'turbo', regex: /\bturbo\b/i },
  { slug: 'air', regex: /\bair\b/i },
  { slug: 'code', regex: /\b(?:codex|coder|code)\b/i },
  { slug: 'lite', regex: /\blite\b/i },
  { slug: 'mini', regex: /\bmini\b/i },
  { slug: 'nano', regex: /\bnano\b/i },
  { slug: 'small', regex: /\bsmall\b/i },
  { slug: 'medium', regex: /\bmedium\b/i },
  { slug: 'large', regex: /\blarge\b/i },
  { slug: 'plus', regex: /\bplus\b/i },
];

function detectUniversalVariantSlug(nameLow: string): string | null {
  for (const { slug, regex } of UNIVERSAL_VARIANT_PATTERNS) {
    if (regex.test(nameLow)) {
      return slug;
    }
  }
  return null;
}

/**
 * Generalized 2-Layer Pricing-Line Classifier for ALL labs:
 *
 * Layer 1 — Live Ecosystem Sheet (`LabEntry.parameterSizes`):
 *   Every named parallel tier row in the Ecosystem sheet (e.g. Anthropic Fable/Mythos/Model X,
 *   Google Hydrogen/Helium/Neon/Carbon/Titanium, OpenAI Luna/Terra/Sol/Astra/Cyber/Ada,
 *   Meta Spark/Wonder/Wonder Full, Mistral Flash/Large, Alibaba Flash/Plus/Max, Zhipu Flash)
 *   automatically becomes its own parallel lineKey.
 *
 * Layer 2 — Universal Product-Class Variant Rule + Legacy Rename Aliases:
 *   - Historical slot renames whose old codename left the Ecosystem sheet (e.g. Gemini Argon -> Neon,
 *     GPT-5.4 Pro -> GPT-6.3 Astra) still share the canonical successor lineKey.
 *   - Distinct universal product classes (Flash, Fast, Turbo, Air, Code/Codex, Heavy, Ultra, Super,
 *     Max, Mini, Lite, Nano, Small, Medium, Large, Plus) ALWAYS receive separate lineKeys so a
 *     complementary variant (e.g. Kimi K3.2 Flash alongside Kimi K3.1 Pro, or a future Grok 5 Code)
 *     can NEVER falsely mark the flagship/Pro line as superseded.
 */
export function classifyModelLineWithEcosystem(
  displayName: string,
  lab: MonitoredLab,
  ecosystemIndex?: EcosystemLineIndex
): ModelPricingLine | null {
  const nameLow = (displayName || '').toLowerCase();
  if (!nameLow) return null;
  if (isExcludedFromPaidPlans(nameLow, lab, ecosystemIndex)) return null;

  // --- Layer 1: Live Ecosystem Named Tier Lines ---
  const profile = ecosystemIndex?.get(lab);
  if (profile && profile.tokens.length > 0) {
    const matched = profile.tokens.find((t) => matchesTokenInModelName(t.token, nameLow));
    if (matched) {
      const override = CANONICAL_ECOSYSTEM_OVERRIDES[lab]?.[matched.token];
      if (override) {
        return { lineKey: override.lineKey, kind: override.kind, source: 'ecosystem' };
      }
      return {
        lineKey: `${lab}:eco:${matched.slug}`,
        kind: 'ecosystem',
        source: 'ecosystem',
      };
    }
  }

  // --- Layer 1b: Legacy in-slot codename aliases (removed from Ecosystem after rename) ---
  if (lab === 'OpenAI') {
    if (/\bastra\b|\bpro\b/i.test(nameLow)) {
      return { lineKey: 'OpenAI:Pro', kind: 'paid', source: 'legacy' };
    }
    if (/\bsol\b/i.test(nameLow)) return { lineKey: 'OpenAI:Sol', kind: 'paid', source: 'legacy' };
    if (/\bterra\b/i.test(nameLow)) return { lineKey: 'OpenAI:Terra', kind: 'paid', source: 'legacy' };
    if (/\bluna\b/i.test(nameLow)) return { lineKey: 'OpenAI:Luna', kind: 'starter', source: 'legacy' };
  }

  if (lab === 'Anthropic') {
    if (/\bfable\b/i.test(nameLow)) return { lineKey: 'Anthropic:Fable', kind: 'paid', source: 'legacy' };
    if (/\bopus\b/i.test(nameLow)) return { lineKey: 'Anthropic:Opus', kind: 'paid', source: 'legacy' };
    if (/\bsonnet\b/i.test(nameLow)) return { lineKey: 'Anthropic:Sonnet', kind: 'starter', source: 'legacy' };
  }

  if (lab === 'Google') {
    if (/\bcarbon\b|\bultra\b/i.test(nameLow)) {
      return { lineKey: 'Google:Ultra', kind: 'paid', source: 'legacy' };
    }
    if (/\bneon\b|\bargon\b|\bkrypton\b|\bxenon\b|\bpro\b/i.test(nameLow)) {
      return { lineKey: 'Google:Pro', kind: 'paid', source: 'legacy' };
    }
    if (/\bhelium\b/i.test(nameLow)) return { lineKey: 'Google:Helium', kind: 'starter', source: 'legacy' };
    if (/\bhydrogen\b/i.test(nameLow)) return { lineKey: 'Google:Hydrogen', kind: 'starter', source: 'legacy' };
  }

  if (lab === 'Meta') {
    if (/\bwonder\s+full\b/i.test(nameLow)) {
      return { lineKey: 'Meta:MuseCodePower', kind: 'paid', source: 'legacy' };
    }
    if (/\bmuse\s+wonder\b/i.test(nameLow)) {
      return { lineKey: 'Meta:MuseWonder', kind: 'paid', source: 'legacy' };
    }
    if (/\bmuse\s+spark\b/i.test(nameLow)) {
      return { lineKey: 'Meta:MuseSpark', kind: 'paid', source: 'legacy' };
    }
  }

  // --- Layer 2: Universal Product-Class Variant Separation ---
  const variantSlug = detectUniversalVariantSlug(nameLow);
  if (variantSlug) {
    if (lab === 'SpaceXSI') {
      if (variantSlug === 'ultra') return { lineKey: 'SpaceXSI:Ultra', kind: 'paid', source: 'variant' };
      if (variantSlug === 'super') return { lineKey: 'SpaceXSI:Super', kind: 'paid', source: 'variant' };
      return { lineKey: `SpaceXSI:variant:${variantSlug}`, kind: 'ecosystem', source: 'variant' };
    }
    if (lab === 'Moonshot') {
      if (variantSlug === 'ultra') return { lineKey: 'Moonshot:Ultra', kind: 'paid', source: 'variant' };
      if (variantSlug === 'max') return { lineKey: 'Moonshot:Max', kind: 'paid', source: 'variant' };
      if (variantSlug === 'flash') return { lineKey: 'Moonshot:KimiFlash', kind: 'starter', source: 'variant' };
      return { lineKey: `Moonshot:variant:${variantSlug}`, kind: 'ecosystem', source: 'variant' };
    }
    return { lineKey: `${lab}:variant:${variantSlug}`, kind: 'ecosystem', source: 'variant' };
  }

  // --- Layer 2b: Generation-numbered base/flagship lines (SpaceXSI Grok 4/5/6, Moonshot Kimi K3/K4/K5) ---
  if (lab === 'SpaceXSI' && /\bgrok\s*[456](\.\d+)?\b/i.test(nameLow)) {
    return { lineKey: 'SpaceXSI:GrokStarter', kind: 'starter', source: 'variant' };
  }
  if (lab === 'Moonshot' && /\bkimi\s*k?[345](\.\d+)?\b/i.test(nameLow)) {
    return { lineKey: 'Moonshot:KimiStarter', kind: 'starter', source: 'variant' };
  }

  return null;
}
