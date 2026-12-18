import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import type { ManualRowMapping } from '../src/types/integrityMonitor.ts';
import type {
  FreeApiCatalogEntry,
  FreeApiCheckReport,
  FreeApiDiffItem,
  FreeApiMonitorStatusResponse,
  FreeApiSheetModelSnapshot,
  RecentlyRemovedFreeEndpoint,
} from '../src/types/freeApiMonitor.ts';
import {
  NVIDIA_CHAT_ENDPOINT_URL,
  OPENROUTER_CHAT_ENDPOINT_URL,
  type LiveFreeApiCatalogSnapshot,
  type ModelsDevEndpointAuditRecord,
  fetchLiveFreeApiCatalog,
  findBestFreeApiCatalogMatch,
  hasOfficialLabFreeApiTier,
} from './freeApiCatalog.ts';
import {
  FREE_JASP_API_TAG,
  syncStorylineFreeJaspTag,
} from '../src/utils/storylineUtils.ts';
import { computeSheetSnapshotsFingerprint } from '../src/utils/sheetFingerprint.ts';
import {
  CHECK_INTERVAL_MS,
  isTimestampDue,
  matchCompanyName,
  readJsonCacheFile,
  reserveManualMappings,
  sanitizeIgnoredIds,
  sanitizeManualMappings,
  writeJsonCacheFile,
} from './utils/monitorBase.ts';

const CACHE_FILE_PATH = path.join(os.tmpdir(), 'science-iq-free-api-monitor-cache-v1.json');
const NEW_OFFER_WINDOW_MS = 14 * 24 * 60 * 60 * 1000;
const MAX_RECENTLY_REMOVED = 30;

interface PersistedFreeApiCache {
  report: FreeApiCheckReport | null;
  lastCatalog: LiveFreeApiCatalogSnapshot | null;
  previousCatalogEntries: FreeApiCatalogEntry[];
  recentlyRemoved: RecentlyRemovedFreeEndpoint[];
  ignoredIds: string[];
  manualMappings: Record<string, ManualRowMapping>;
  lastError: string | null;
}

let inMemoryCache: PersistedFreeApiCache | null = null;
let inFlightCheck: { key: string; promise: Promise<FreeApiCheckReport> } | null = null;

function normId(val: string | undefined | null): string {
  return String(val || '').trim().toLowerCase();
}

function normCompact(val: string | undefined | null): string {
  return String(val || '')
    .toLowerCase()
    .replace(/:free$/i, '')
    .replace(/[^a-z0-9]/g, '');
}

function extractNvidiaSlugFromUrl(url: string): string {
  const m = /build\.nvidia\.com\/([^/?#]+)\/([^/?#]+)/i.exec(url || '');
  if (!m) return '';
  return `${decodeURIComponent(m[1])}/${decodeURIComponent(m[2])}`.toLowerCase();
}

export function isSheetUsingNvidiaFree(sheet: FreeApiSheetModelSnapshot): boolean {
  const src = (sheet.apiModelSource || '').toLowerCase();
  const ep = (sheet.apiEndpointUrl || '').toLowerCase();
  const link = (sheet.apiLink || '').toLowerCase();
  if (src.includes('nvidia') && !src.includes('paid')) return true;
  if (ep.includes('integrate.api.nvidia.com')) return true;
  if (link.includes('build.nvidia.com/')) return true;
  return false;
}

export function isSheetUsingOpenRouterFree(sheet: FreeApiSheetModelSnapshot): boolean {
  const id = (sheet.apiModelId || '').trim().toLowerCase();
  const src = (sheet.apiModelSource || '').toLowerCase();
  const link = (sheet.apiLink || '').toLowerCase();
  if (/:free$/i.test(id)) return true;
  if (src.includes('openrouter') && /\bfree\b/i.test(src)) return true;
  if (link.includes('openrouter.ai/') && link.includes(':free')) return true;
  return false;
}

export function isSheetUsingStealthFree(sheet: FreeApiSheetModelSnapshot): boolean {
  const id = (sheet.apiModelId || '').trim().toLowerCase();
  const src = (sheet.apiModelSource || '').toLowerCase();
  const ep = (sheet.apiEndpointUrl || '').toLowerCase();
  const link = (sheet.apiLink || '').toLowerCase();
  const story = (sheet.storyline || '').toLowerCase();
  if (ep.includes('opencode.ai')) return true;
  if (link.includes('opencode.ai') || link.includes('models.dev/?search=')) return true;
  if (src.includes('stealth') || src.includes('opencode')) return true;
  if (/-free$/i.test(id) && (story.includes('stealth') || story.includes('opencode'))) return true;
  return false;
}

function normalizeStealthBaseSlug(raw: string): string {
  const base = String(raw || '')
    .trim()
    .toLowerCase()
    .replace(/^[^/]+\//, '')
    .replace(/(?:[-:]free|[-:]preview|[-:]alpha|[-:]beta)$/i, '');
  return normCompact(base);
}

function buildChatCompletionsUrl(apiBaseUrl: string): string {
  const trimmed = (apiBaseUrl || '').trim().replace(/\/+$/, '');
  if (!trimmed) return '';
  if (/\/chat\/completions$/i.test(trimmed)) return trimmed;
  return `${trimmed}/chat/completions`;
}

function findPaidModelsDevReplacement(
  sheet: FreeApiSheetModelSnapshot,
  modelsDevRecords: ModelsDevEndpointAuditRecord[]
): ModelsDevEndpointAuditRecord | null {
  const idBase = normalizeStealthBaseSlug(sheet.apiModelId);
  const nameBase = normalizeStealthBaseSlug(
    sheet.displayName.replace(/\b(?:free|stealth)\b/gi, ' ')
  );
  const targetKeys = new Set([idBase, nameBase].filter((k) => k.length >= 5));
  if (targetKeys.size === 0) return null;

  const AGGREGATOR_PROVIDERS = new Set([
    'openrouter',
    'vercel',
    'kilo',
    'togetherai',
    'fireworks-ai',
    'deepinfra',
    'groq',
    'chutes',
  ]);

  let best: ModelsDevEndpointAuditRecord | null = null;
  let bestScore = 0;

  for (const rec of modelsDevRecords) {
    if (rec.isStealthProvider || rec.isDeprecated || rec.isFree) continue;
    const recIdBase = normalizeStealthBaseSlug(rec.apiModelId);
    const recNameBase = normalizeStealthBaseSlug(rec.displayName);
    if (!targetKeys.has(recIdBase) && !targetKeys.has(recNameBase)) continue;

    let score = 100;
    if (!AGGREGATOR_PROVIDERS.has(rec.providerId.toLowerCase())) score += 50;
    if (rec.apiBaseUrl) score += 20;
    if (rec.docUrl) score += 10;
    if (score > bestScore) {
      bestScore = score;
      best = rec;
    }
  }
  return best;
}

function isAlreadySyncedToEntry(
  sheet: FreeApiSheetModelSnapshot,
  entry: FreeApiCatalogEntry
): boolean {
  const sheetId = normId(sheet.apiModelId);
  const entryId = normId(entry.apiModelId);
  if (!sheetId || sheetId !== entryId) return false;

  const ep = normId(sheet.apiEndpointUrl);
  const link = normId(sheet.apiLink);
  const src = normId(sheet.apiModelSource);

  if (entry.provider === 'nvidia_nim') {
    return (
      ep.includes('integrate.api.nvidia.com') &&
      link.includes('build.nvidia.com') &&
      src.includes('nvidia')
    );
  }
  return (
    ep.includes('openrouter.ai/api/v1/chat/completions') &&
    link.includes('openrouter.ai/') &&
    src.includes('openrouter') &&
    src.includes('free')
  );
}

function entryDirectlyMatchesSheet(
  entry: FreeApiCatalogEntry,
  sheet: FreeApiSheetModelSnapshot
): boolean {
  const sheetId = normId(sheet.apiModelId);
  const entryId = normId(entry.apiModelId);
  if (sheetId) {
    if (sheetId === entryId) return true;
    const sheetBase = sheetId.replace(/:free$/i, '');
    const entryBase = entryId.replace(/:free$/i, '');
    if (sheetBase && sheetBase === entryBase) return true;
    const sheetSlug = sheetBase.includes('/') ? sheetBase.split('/').slice(1).join('/') : sheetBase;
    const entrySlug = entryBase.includes('/') ? entryBase.split('/').slice(1).join('/') : entryBase;
    if (sheetSlug.length >= 6 && normCompact(sheetSlug) === normCompact(entrySlug)) return true;
  }
  if (entry.provider === 'nvidia_nim') {
    const linkSlug = extractNvidiaSlugFromUrl(sheet.apiLink);
    const entryPageSlug = extractNvidiaSlugFromUrl(entry.pageUrl);
    if (linkSlug && entryPageSlug && normCompact(linkSlug) === normCompact(entryPageSlug)) {
      return true;
    }
  }
  return false;
}

function buildFallbackForDeprecatedRow(
  sheet: FreeApiSheetModelSnapshot,
  deprecatedProvider: 'nvidia_nim' | 'openrouter_free',
  alternateFreeMatch: FreeApiCatalogEntry | null
): {
  proposedApiLink: string;
  proposedApiModelId: string;
  proposedApiSource: string;
  proposedApiEndpointUrl: string;
  targetHasFreeApi: boolean;
  reason: string;
} {
  if (alternateFreeMatch) {
    const fromLabel = deprecatedProvider === 'nvidia_nim' ? 'NVIDIA NIM (Free)' : 'OpenRouter (Free)';
    return {
      proposedApiLink: alternateFreeMatch.pageUrl,
      proposedApiModelId: alternateFreeMatch.apiModelId,
      proposedApiSource: alternateFreeMatch.providerLabel,
      proposedApiEndpointUrl: alternateFreeMatch.endpointUrl,
      targetHasFreeApi: true,
      reason: `${fromLabel} nicht mehr gelistet → kostenloser Ersatz auf ${alternateFreeMatch.providerLabel} verfügbar.`,
    };
  }

  const officialFree = hasOfficialLabFreeApiTier(sheet.companyName, sheet.displayName);
  const strippedId = (sheet.apiModelId || '').trim().replace(/:free$/i, '');

  if (deprecatedProvider === 'openrouter_free' && strippedId) {
    return {
      proposedApiLink: `https://openrouter.ai/${strippedId}`,
      proposedApiModelId: strippedId,
      proposedApiSource: 'OpenRouter',
      proposedApiEndpointUrl: OPENROUTER_CHAT_ENDPOINT_URL,
      targetHasFreeApi: false,
      reason:
        'OpenRouter :free Endpoint nicht mehr kostenlos/gelistet → auf regulären OpenRouter-Endpoint umstellen & „+free JASP API use“ entfernen.',
    };
  }

  if (officialFree.hasFreeTier && officialFree.apiLink) {
    return {
      proposedApiLink: officialFree.apiLink,
      proposedApiModelId: strippedId,
      proposedApiSource: 'Official API (Free Tier)',
      proposedApiEndpointUrl: '',
      targetHasFreeApi: true,
      reason:
        'NVIDIA NIM Free-Endpoint nicht mehr gelistet → offiziellen Free Tier prüfen.',
    };
  }

  return {
    proposedApiLink: strippedId.includes('/')
      ? `https://openrouter.ai/${strippedId}`
      : 'https://openrouter.ai/models',
    proposedApiModelId: strippedId,
    proposedApiSource: 'OpenRouter',
    proposedApiEndpointUrl: OPENROUTER_CHAT_ENDPOINT_URL,
    targetHasFreeApi: false,
    reason:
      'NVIDIA NIM Free-Endpoint nicht mehr gelistet (wahrscheinlich entfernt) → auf OpenRouter/Paid API umstellen & „+free JASP API use“ entfernen.',
  };
}

export interface BuildFreeApiDiffsOptions {
  ignoredIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
  previousCatalogIds?: Set<string>;
  nowMs?: number;
}

export function buildFreeApiDiffs(
  catalog: LiveFreeApiCatalogSnapshot,
  sheetModels: FreeApiSheetModelSnapshot[],
  options?: BuildFreeApiDiffsOptions
): {
  diffs: FreeApiDiffItem[];
  healedMappings: Record<string, ManualRowMapping>;
} {
  const ignoredSet = new Set(options?.ignoredIds ?? []);
  const manualMappings = options?.manualMappings ?? {};
  const previousIds = options?.previousCatalogIds;
  const hasPreviousBaseline = Boolean(previousIds && previousIds.size > 0);
  const nowMs = options?.nowMs ?? Date.now();

  const isNewlyAddedEntry = (entry: FreeApiCatalogEntry): boolean => {
    if (hasPreviousBaseline && previousIds && !previousIds.has(entry.id)) {
      return true;
    }
    if (entry.createdTimestamp > 0 && nowMs - entry.createdTimestamp <= NEW_OFFER_WINDOW_MS) {
      return true;
    }
    return false;
  };

  // Pass 1: Reserve user-configured manual mappings
  const { usedSheetRows, resolvedMatches, healedMappings } = reserveManualMappings(
    catalog.allChatFree,
    sheetModels,
    ignoredSet,
    manualMappings
  );

  // Track which Sheet row matched which provider (so OpenRouter Free doesn't create noise if NVIDIA already covers the row)
  const matchedEntryBySheetRow = new Map<number, FreeApiCatalogEntry>();
  for (const entry of catalog.allChatFree) {
    const matched = resolvedMatches.get(entry.id);
    if (matched) {
      matchedEntryBySheetRow.set(matched.sheetRowNumber, entry);
    }
  }

  // Pass 2: Match remaining Sheet models to their highest-priority live free endpoint
  // (NVIDIA NIM Free prioritized over OpenRouter Free via findBestFreeApiCatalogMatch + direct ID check)
  const remainingEntries = catalog.allChatFree.filter(
    (e) => !ignoredSet.has(e.id) && !resolvedMatches.has(e.id)
  );
  const nvidiaRemaining = remainingEntries.filter((e) => e.provider === 'nvidia_nim');
  const openRouterRemaining = remainingEntries.filter((e) => e.provider === 'openrouter_free');

  const usedEntryIds = new Set<string>(resolvedMatches.keys());

  const tryAssignProvider = (providerEntries: FreeApiCatalogEntry[]) => {
    // First pass: direct API ID / URL matches
    for (const entry of providerEntries) {
      if (usedEntryIds.has(entry.id)) continue;
      const directRow = sheetModels.find(
        (s) => !usedSheetRows.has(s.sheetRowNumber) && entryDirectlyMatchesSheet(entry, s)
      );
      if (directRow) {
        usedSheetRows.add(directRow.sheetRowNumber);
        usedEntryIds.add(entry.id);
        resolvedMatches.set(entry.id, directRow);
        matchedEntryBySheetRow.set(directRow.sheetRowNumber, entry);
      }
    }

    // Second pass: name-based matching using shared catalog matcher
    for (const sheet of sheetModels) {
      if (usedSheetRows.has(sheet.sheetRowNumber)) continue;
      const available = providerEntries.filter((e) => !usedEntryIds.has(e.id));
      if (available.length === 0) break;

      const match =
        findBestFreeApiCatalogMatch(available, sheet.displayName) ||
        findBestFreeApiCatalogMatch(available, sheet.name);

      if (match) {
        // Verify publisher isn't blatantly contradictory when both are known and distinct
        const pubOk =
          !match.publisher ||
          !sheet.companyName ||
          matchCompanyName(match.publisher, sheet.companyName, { includeMetaLlama: true }) ||
          normCompact(match.displayName) === normCompact(sheet.displayName) ||
          normCompact(match.displayName) === normCompact(sheet.name);
        if (pubOk) {
          usedSheetRows.add(sheet.sheetRowNumber);
          usedEntryIds.add(match.id);
          resolvedMatches.set(match.id, sheet);
          matchedEntryBySheetRow.set(sheet.sheetRowNumber, match);
        }
      }
    }
  };

  tryAssignProvider(nvidiaRemaining);
  tryAssignProvider(openRouterRemaining);

  // Build live lookup sets for Layer A Deprecation Audit
  const liveNvidiaIdKeys = new Set<string>();
  const liveNvidiaSlugKeys = new Set<string>();
  for (const e of catalog.nvidiaAllPreview) {
    liveNvidiaIdKeys.add(normId(e.apiModelId));
    liveNvidiaIdKeys.add(normCompact(e.apiModelId));
    const slug = e.apiModelId.includes('/') ? e.apiModelId.split('/').slice(1).join('/') : e.apiModelId;
    liveNvidiaSlugKeys.add(normCompact(slug));
    const pageSlug = extractNvidiaSlugFromUrl(e.pageUrl);
    if (pageSlug) liveNvidiaSlugKeys.add(normCompact(pageSlug));
  }

  const liveOpenRouterFreeIdKeys = new Set<string>();
  for (const e of catalog.openRouterFreeChat) {
    liveOpenRouterFreeIdKeys.add(normId(e.apiModelId));
    liveOpenRouterFreeIdKeys.add(normCompact(e.apiModelId));
  }

  const canAuditNvidiaDeprecations = catalog.nvidiaAllPreview.length >= 5;
  const canAuditOpenRouterDeprecations = catalog.openRouterFreeChat.length >= 3;
  const modelsDevRecords = catalog.modelsDevRecords ?? [];
  const canAuditStealthDeprecations = modelsDevRecords.length >= 20;

  const diffs: FreeApiDiffItem[] = [];
  const handledDeprecatedRows = new Set<number>();

  // Layer A: Audit existing Sheet rows referencing NVIDIA NIM Free, OpenRouter Free, or Stealth/OpenCode Free
  for (const sheet of sheetModels) {
    const usesNvidia = isSheetUsingNvidiaFree(sheet);
    const usesOrFree = isSheetUsingOpenRouterFree(sheet);
    const usesStealthFree = !usesNvidia && !usesOrFree && isSheetUsingStealthFree(sheet);
    if (!usesNvidia && !usesOrFree && !usesStealthFree) continue;

    if (usesNvidia && canAuditNvidiaDeprecations) {
      const sheetIdNorm = normId(sheet.apiModelId);
      const sheetIdCompact = normCompact(sheet.apiModelId);
      const sheetSlugCompact = sheetIdNorm.includes('/')
        ? normCompact(sheetIdNorm.split('/').slice(1).join('/'))
        : sheetIdCompact;
      const linkSlugCompact = normCompact(extractNvidiaSlugFromUrl(sheet.apiLink));

      const stillLiveOnNvidia =
        (sheetIdNorm && liveNvidiaIdKeys.has(sheetIdNorm)) ||
        (sheetIdCompact && liveNvidiaIdKeys.has(sheetIdCompact)) ||
        (sheetSlugCompact.length >= 5 && liveNvidiaSlugKeys.has(sheetSlugCompact)) ||
        (linkSlugCompact.length >= 5 && liveNvidiaSlugKeys.has(linkSlugCompact));

      if (!stillLiveOnNvidia) {
        const depId = `deprecated:row:${sheet.sheetRowNumber}:${(
          sheet.apiModelId || sheet.id
        ).toLowerCase()}`;
        handledDeprecatedRows.add(sheet.sheetRowNumber);

        const matchedOr =
          matchedEntryBySheetRow.get(sheet.sheetRowNumber)?.provider === 'openrouter_free'
            ? matchedEntryBySheetRow.get(sheet.sheetRowNumber)!
            : findBestFreeApiCatalogMatch(catalog.openRouterFreeChat, sheet.displayName) ||
              findBestFreeApiCatalogMatch(catalog.openRouterFreeChat, sheet.name);

        const fallback = buildFallbackForDeprecatedRow(sheet, 'nvidia_nim', matchedOr);
        const isIgnored = ignoredSet.has(depId);

        diffs.push({
          entryId: depId,
          provider: 'nvidia_nim',
          providerLabel: 'NVIDIA NIM (Free)',
          apiModelId: sheet.apiModelId || sheet.displayName,
          displayName: sheet.displayName,
          publisher: sheet.companyName,
          pageUrl: sheet.apiLink || NVIDIA_CHAT_ENDPOINT_URL,
          endpointUrl: sheet.apiEndpointUrl || NVIDIA_CHAT_ENDPOINT_URL,
          createdAt: null,
          createdTimestamp: 0,
          isNewlyAdded: false,
          status: isIgnored ? 'ignored' : 'deprecated_in_sheet',
          matchedModelId: isIgnored ? null : sheet.id,
          matchedDisplayName: isIgnored ? null : sheet.displayName,
          sheetRowNumber: isIgnored ? null : sheet.sheetRowNumber,
          currentStoryline: sheet.storyline || '',
          currentApiLink: sheet.apiLink,
          currentApiModelId: sheet.apiModelId,
          currentApiSource: sheet.apiModelSource,
          currentApiEndpointUrl: sheet.apiEndpointUrl,
          proposedStoryline: syncStorylineFreeJaspTag(sheet.storyline, fallback.targetHasFreeApi),
          proposedApiLink: fallback.proposedApiLink,
          proposedApiModelId: fallback.proposedApiModelId,
          proposedApiSource: fallback.proposedApiSource,
          proposedApiEndpointUrl: fallback.proposedApiEndpointUrl,
          reason: isIgnored ? 'Vom Benutzer ignoriert.' : fallback.reason,
        });
      }
    } else if (usesOrFree && canAuditOpenRouterDeprecations) {
      const sheetIdNorm = normId(sheet.apiModelId);
      const sheetIdCompact = normCompact(sheet.apiModelId);
      const stillLiveOnOr =
        (sheetIdNorm && liveOpenRouterFreeIdKeys.has(sheetIdNorm)) ||
        (sheetIdCompact && liveOpenRouterFreeIdKeys.has(sheetIdCompact));

      if (!stillLiveOnOr) {
        const depId = `deprecated:row:${sheet.sheetRowNumber}:${(
          sheet.apiModelId || sheet.id
        ).toLowerCase()}`;
        handledDeprecatedRows.add(sheet.sheetRowNumber);

        const matchedNvidia =
          matchedEntryBySheetRow.get(sheet.sheetRowNumber)?.provider === 'nvidia_nim'
            ? matchedEntryBySheetRow.get(sheet.sheetRowNumber)!
            : findBestFreeApiCatalogMatch(catalog.nvidiaChatFree, sheet.displayName) ||
              findBestFreeApiCatalogMatch(catalog.nvidiaChatFree, sheet.name);

        const fallback = buildFallbackForDeprecatedRow(sheet, 'openrouter_free', matchedNvidia);
        const isIgnored = ignoredSet.has(depId);

        diffs.push({
          entryId: depId,
          provider: 'openrouter_free',
          providerLabel: 'OpenRouter (Free)',
          apiModelId: sheet.apiModelId || sheet.displayName,
          displayName: sheet.displayName,
          publisher: sheet.companyName,
          pageUrl: sheet.apiLink || OPENROUTER_CHAT_ENDPOINT_URL,
          endpointUrl: sheet.apiEndpointUrl || OPENROUTER_CHAT_ENDPOINT_URL,
          createdAt: null,
          createdTimestamp: 0,
          isNewlyAdded: false,
          status: isIgnored ? 'ignored' : 'deprecated_in_sheet',
          matchedModelId: isIgnored ? null : sheet.id,
          matchedDisplayName: isIgnored ? null : sheet.displayName,
          sheetRowNumber: isIgnored ? null : sheet.sheetRowNumber,
          currentStoryline: sheet.storyline || '',
          currentApiLink: sheet.apiLink,
          currentApiModelId: sheet.apiModelId,
          currentApiSource: sheet.apiModelSource,
          currentApiEndpointUrl: sheet.apiEndpointUrl,
          proposedStoryline: syncStorylineFreeJaspTag(sheet.storyline, fallback.targetHasFreeApi),
          proposedApiLink: fallback.proposedApiLink,
          proposedApiModelId: fallback.proposedApiModelId,
          proposedApiSource: fallback.proposedApiSource,
          proposedApiEndpointUrl: fallback.proposedApiEndpointUrl,
          reason: isIgnored ? 'Vom Benutzer ignoriert.' : fallback.reason,
        });
      }
    } else if (usesStealthFree && canAuditStealthDeprecations) {
      const sheetIdNorm = normId(sheet.apiModelId);
      const sheetIdCompact = normCompact(sheet.apiModelId);
      const sheetDispCompact = normCompact(sheet.displayName);

      const matchingStealthRecs = modelsDevRecords.filter((rec) => {
        if (!rec.isStealthProvider) return false;
        const rIdNorm = normId(rec.apiModelId);
        const rIdCompact = normCompact(rec.apiModelId);
        const rNameCompact = normCompact(rec.displayName);
        return (
          (sheetIdNorm && rIdNorm === sheetIdNorm) ||
          (sheetIdCompact.length >= 6 && rIdCompact === sheetIdCompact) ||
          (sheetDispCompact.length >= 6 && rNameCompact === sheetDispCompact)
        );
      });

      const stillActiveFreeStealth = matchingStealthRecs.some(
        (rec) => rec.isFree && !rec.isDeprecated
      );

      if (!stillActiveFreeStealth) {
        const depId = `deprecated:stealth:row:${sheet.sheetRowNumber}:${(
          sheet.apiModelId || sheet.id
        ).toLowerCase()}`;
        handledDeprecatedRows.add(sheet.sheetRowNumber);

        const wasExplicitlyDeprecated = matchingStealthRecs.some((rec) => rec.isDeprecated);
        const altFree =
          findBestFreeApiCatalogMatch(catalog.allChatFree, sheet.displayName) ||
          findBestFreeApiCatalogMatch(catalog.allChatFree, sheet.name);
        const paidReplacement = altFree
          ? null
          : findPaidModelsDevReplacement(sheet, modelsDevRecords);

        let proposedApiLink = '';
        let proposedApiModelId = '';
        let proposedApiSource = '';
        let proposedApiEndpointUrl = '';
        let targetHasFreeApi = false;
        let reason = '';

        if (altFree) {
          proposedApiLink = altFree.pageUrl;
          proposedApiModelId = altFree.apiModelId;
          proposedApiSource = altFree.providerLabel;
          proposedApiEndpointUrl = altFree.endpointUrl;
          targetHasFreeApi = true;
          reason = `Stealth Free-API (${sheet.apiModelId || sheet.displayName}) ist ${
            wasExplicitlyDeprecated ? 'als eingestellt (deprecated) markiert' : 'nicht mehr kostenlos aktiv'
          } → kostenloser Ersatz auf ${altFree.providerLabel} verfügbar.`;
        } else if (paidReplacement) {
          proposedApiLink =
            paidReplacement.docUrl ||
            (paidReplacement.providerId === 'openrouter'
              ? `https://openrouter.ai/${paidReplacement.apiModelId}`
              : '');
          proposedApiModelId = paidReplacement.apiModelId;
          proposedApiSource = paidReplacement.providerName;
          proposedApiEndpointUrl = buildChatCompletionsUrl(paidReplacement.apiBaseUrl);
          targetHasFreeApi = false;
          reason = `Stealth Free-API (${sheet.apiModelId || sheet.displayName}) nicht mehr kostenlos aktiv → auf kostenpflichtige API (${paidReplacement.providerName}: ${paidReplacement.apiModelId}) umstellen & „+free JASP API use“ entfernen.`;
        } else {
          targetHasFreeApi = false;
          reason = wasExplicitlyDeprecated
            ? `Stealth Free-API (${sheet.apiModelId || sheet.displayName}) auf OpenCode/models.dev als eingestellt (deprecated) markiert → Free-API-Link/-Felder leeren & „+free JASP API use“ entfernen.`
            : `Stealth Free-API (${sheet.apiModelId || sheet.displayName}) nicht mehr kostenlos auf OpenCode/models.dev gelistet → Free-API-Felder leeren & „+free JASP API use“ entfernen.`;
        }

        const isIgnored = ignoredSet.has(depId);
        diffs.push({
          entryId: depId,
          provider: 'stealth_free',
          providerLabel: 'Stealth Free (OpenCode)',
          apiModelId: sheet.apiModelId || sheet.displayName,
          displayName: sheet.displayName,
          publisher: sheet.companyName,
          pageUrl: sheet.apiLink || 'https://models.dev',
          endpointUrl: sheet.apiEndpointUrl || '',
          createdAt: null,
          createdTimestamp: 0,
          isNewlyAdded: false,
          status: isIgnored ? 'ignored' : 'deprecated_in_sheet',
          matchedModelId: isIgnored ? null : sheet.id,
          matchedDisplayName: isIgnored ? null : sheet.displayName,
          sheetRowNumber: isIgnored ? null : sheet.sheetRowNumber,
          currentStoryline: sheet.storyline || '',
          currentApiLink: sheet.apiLink,
          currentApiModelId: sheet.apiModelId,
          currentApiSource: sheet.apiModelSource,
          currentApiEndpointUrl: sheet.apiEndpointUrl,
          proposedStoryline: syncStorylineFreeJaspTag(sheet.storyline, targetHasFreeApi),
          proposedApiLink,
          proposedApiModelId,
          proposedApiSource,
          proposedApiEndpointUrl,
          reason: isIgnored ? 'Vom Benutzer ignoriert.' : reason,
        });
      }
    }
  }

  // Emit diffs for every live chat free endpoint (Primary NVIDIA NIM + Secondary OpenRouter Free)
  for (const entry of catalog.allChatFree) {
    const isNew = isNewlyAddedEntry(entry);

    if (ignoredSet.has(entry.id)) {
      diffs.push({
        entryId: entry.id,
        provider: entry.provider,
        providerLabel: entry.providerLabel,
        apiModelId: entry.apiModelId,
        displayName: entry.displayName,
        publisher: entry.publisher,
        pageUrl: entry.pageUrl,
        endpointUrl: entry.endpointUrl,
        createdAt: entry.createdAt,
        createdTimestamp: entry.createdTimestamp,
        isNewlyAdded: isNew,
        status: 'ignored',
        matchedModelId: null,
        matchedDisplayName: null,
        sheetRowNumber: null,
        currentStoryline: '',
        currentApiLink: '',
        currentApiModelId: '',
        currentApiSource: '',
        currentApiEndpointUrl: '',
        proposedStoryline: FREE_JASP_API_TAG,
        proposedApiLink: entry.pageUrl,
        proposedApiModelId: entry.apiModelId,
        proposedApiSource: entry.providerLabel,
        proposedApiEndpointUrl: entry.endpointUrl,
        reason: 'Vom Benutzer ignoriert.',
      });
      continue;
    }

    const matched = resolvedMatches.get(entry.id) ?? null;

    if (matched) {
      // If this row already has a deprecation entry pointing to this replacement, avoid emitting a duplicate row
      if (handledDeprecatedRows.has(matched.sheetRowNumber)) {
        continue;
      }

      const currentStoryline = matched.storyline || '';
      const proposedStoryline = syncStorylineFreeJaspTag(currentStoryline, true);
      const apiSynced = isAlreadySyncedToEntry(matched, entry);
      const storylineSynced = proposedStoryline === currentStoryline;

      if (apiSynced && storylineSynced) {
        diffs.push({
          entryId: entry.id,
          provider: entry.provider,
          providerLabel: entry.providerLabel,
          apiModelId: entry.apiModelId,
          displayName: entry.displayName,
          publisher: entry.publisher,
          pageUrl: entry.pageUrl,
          endpointUrl: entry.endpointUrl,
          createdAt: entry.createdAt,
          createdTimestamp: entry.createdTimestamp,
          isNewlyAdded: isNew,
          status: 'unchanged',
          matchedModelId: matched.id,
          matchedDisplayName: matched.displayName,
          sheetRowNumber: matched.sheetRowNumber,
          currentStoryline,
          currentApiLink: matched.apiLink,
          currentApiModelId: matched.apiModelId,
          currentApiSource: matched.apiModelSource,
          currentApiEndpointUrl: matched.apiEndpointUrl,
          proposedStoryline,
          proposedApiLink: entry.pageUrl,
          proposedApiModelId: entry.apiModelId,
          proposedApiSource: entry.providerLabel,
          proposedApiEndpointUrl: entry.endpointUrl,
          reason: 'Synchron.',
        });
        continue;
      }

      const isUpgrade = entry.provider === 'nvidia_nim' && isSheetUsingOpenRouterFree(matched);
      diffs.push({
        entryId: entry.id,
        provider: entry.provider,
        providerLabel: entry.providerLabel,
        apiModelId: entry.apiModelId,
        displayName: entry.displayName,
        publisher: entry.publisher,
        pageUrl: entry.pageUrl,
        endpointUrl: entry.endpointUrl,
        createdAt: entry.createdAt,
        createdTimestamp: entry.createdTimestamp,
        isNewlyAdded: isNew,
        status: isUpgrade ? 'upgrade_to_primary' : 'new_free_for_model',
        matchedModelId: matched.id,
        matchedDisplayName: matched.displayName,
        sheetRowNumber: matched.sheetRowNumber,
        currentStoryline,
        currentApiLink: matched.apiLink,
        currentApiModelId: matched.apiModelId,
        currentApiSource: matched.apiModelSource,
        currentApiEndpointUrl: matched.apiEndpointUrl,
        proposedStoryline,
        proposedApiLink: entry.pageUrl,
        proposedApiModelId: entry.apiModelId,
        proposedApiSource: entry.providerLabel,
        proposedApiEndpointUrl: entry.endpointUrl,
        reason: apiSynced
          ? 'Free-Endpoint bereits aktiv — „+free JASP API use“ im Kurzkommentar (Spalte O) ergänzen.'
          : isUpgrade
          ? 'Primärer NVIDIA NIM (Free) Endpoint verfügbar (bisher OpenRouter Free).'
          : entry.provider === 'nvidia_nim'
          ? 'Kostenloser NVIDIA NIM (Free) Endpoint für dieses Modell verfügbar.'
          : 'Kostenloser OpenRouter (Free) Endpoint für dieses Modell verfügbar.',
      });
      continue;
    }

    // Check if an unmatched OpenRouter Free model is actually ALREADY covered by a Primary NVIDIA NIM Free Sheet match
    if (entry.provider === 'openrouter_free') {
      const coveredRow = sheetModels.find((s) => {
        const assigned = matchedEntryBySheetRow.get(s.sheetRowNumber);
        if (!assigned || assigned.provider !== 'nvidia_nim') return false;
        return Boolean(
          findBestFreeApiCatalogMatch([entry], s.displayName) ||
            findBestFreeApiCatalogMatch([entry], s.name)
        );
      });
      if (coveredRow) {
        diffs.push({
          entryId: entry.id,
          provider: entry.provider,
          providerLabel: entry.providerLabel,
          apiModelId: entry.apiModelId,
          displayName: entry.displayName,
          publisher: entry.publisher,
          pageUrl: entry.pageUrl,
          endpointUrl: entry.endpointUrl,
          createdAt: entry.createdAt,
          createdTimestamp: entry.createdTimestamp,
          isNewlyAdded: isNew,
          status: 'unchanged',
          matchedModelId: coveredRow.id,
          matchedDisplayName: coveredRow.displayName,
          sheetRowNumber: coveredRow.sheetRowNumber,
          currentStoryline: coveredRow.storyline || '',
          currentApiLink: coveredRow.apiLink,
          currentApiModelId: coveredRow.apiModelId,
          currentApiSource: coveredRow.apiModelSource,
          currentApiEndpointUrl: coveredRow.apiEndpointUrl,
          proposedStoryline: syncStorylineFreeJaspTag(coveredRow.storyline, true),
          proposedApiLink: entry.pageUrl,
          proposedApiModelId: entry.apiModelId,
          proposedApiSource: entry.providerLabel,
          proposedApiEndpointUrl: entry.endpointUrl,
          reason: 'Bereits über primäres NVIDIA NIM (Free) abgedeckt.',
        });
        continue;
      }
    }

    diffs.push({
      entryId: entry.id,
      provider: entry.provider,
      providerLabel: entry.providerLabel,
      apiModelId: entry.apiModelId,
      displayName: entry.displayName,
      publisher: entry.publisher,
      pageUrl: entry.pageUrl,
      endpointUrl: entry.endpointUrl,
      createdAt: entry.createdAt,
      createdTimestamp: entry.createdTimestamp,
      isNewlyAdded: isNew,
      status: 'new_unmatched',
      matchedModelId: null,
      matchedDisplayName: null,
      sheetRowNumber: null,
      currentStoryline: '',
      currentApiLink: '',
      currentApiModelId: '',
      currentApiSource: '',
      currentApiEndpointUrl: '',
      proposedStoryline: FREE_JASP_API_TAG,
      proposedApiLink: entry.pageUrl,
      proposedApiModelId: entry.apiModelId,
      proposedApiSource: entry.providerLabel,
      proposedApiEndpointUrl: entry.endpointUrl,
      reason: 'Neues kostenloses Chat-Modell — einem Sheet-Modell zuordnen, Zeile anlegen oder ignorieren.',
    });
  }

  const statusOrder: Record<FreeApiDiffItem['status'], number> = {
    deprecated_in_sheet: 0,
    upgrade_to_primary: 1,
    new_free_for_model: 2,
    new_unmatched: 3,
    unchanged: 4,
    ignored: 5,
  };

  diffs.sort((a, b) => {
    const sa = statusOrder[a.status];
    const sb = statusOrder[b.status];
    if (sa !== sb) return sa - sb;
    if (a.provider !== b.provider && a.status !== 'new_unmatched') {
      return a.provider === 'nvidia_nim' ? -1 : 1;
    }
    if (b.createdTimestamp !== a.createdTimestamp) {
      return b.createdTimestamp - a.createdTimestamp;
    }
    return a.displayName.localeCompare(b.displayName);
  });

  return { diffs, healedMappings };
}

export function computeRecentlyRemovedFreeEndpoints(
  previousEntries: FreeApiCatalogEntry[],
  currentCatalog: LiveFreeApiCatalogSnapshot,
  existingRemoved: RecentlyRemovedFreeEndpoint[],
  sheetModels: FreeApiSheetModelSnapshot[],
  detectedAtIso: string
): RecentlyRemovedFreeEndpoint[] {
  const currentLiveIds = new Set<string>([
    ...currentCatalog.nvidiaAllPreview.map((e) => e.id),
    ...currentCatalog.openRouterFreeChat.map((e) => e.id),
  ]);

  const nvidiaLiveOk = currentCatalog.nvidiaAllPreview.length >= 5;
  const openRouterLiveOk = currentCatalog.openRouterFreeChat.length >= 3;

  const newlyRemoved: RecentlyRemovedFreeEndpoint[] = [];
  for (const prev of previousEntries) {
    if (prev.provider === 'nvidia_nim' && !nvidiaLiveOk) continue;
    if (prev.provider === 'openrouter_free' && !openRouterLiveOk) continue;
    if (currentLiveIds.has(prev.id)) continue;

    const affected = sheetModels.find((s) => entryDirectlyMatchesSheet(prev, s));
    newlyRemoved.push({
      id: prev.id,
      provider: prev.provider,
      providerLabel: prev.providerLabel,
      apiModelId: prev.apiModelId,
      displayName: prev.displayName,
      pageUrl: prev.pageUrl,
      removedDetectedAt: detectedAtIso,
      ...(affected
        ? {
            affectedSheetModelName: affected.displayName,
            affectedSheetRowNumber: affected.sheetRowNumber,
          }
        : {}),
    });
  }

  // Drop items that came back online and deduplicate
  const byId = new Map<string, RecentlyRemovedFreeEndpoint>();
  for (const item of newlyRemoved) {
    byId.set(item.id, item);
  }
  for (const old of existingRemoved) {
    if (!currentLiveIds.has(old.id) && !byId.has(old.id)) {
      byId.set(old.id, old);
    }
  }

  return Array.from(byId.values()).slice(0, MAX_RECENTLY_REMOVED);
}

function summarizeFreeApiReport(
  catalog: LiveFreeApiCatalogSnapshot,
  diffs: FreeApiDiffItem[],
  hasSheetModels: boolean
) {
  const newFreeForModelCount = diffs.filter((d) => d.status === 'new_free_for_model').length;
  const upgradeToPrimaryCount = diffs.filter((d) => d.status === 'upgrade_to_primary').length;
  const deprecatedInSheetCount = diffs.filter((d) => d.status === 'deprecated_in_sheet').length;
  const newUnmatchedCount = diffs.filter((d) => d.status === 'new_unmatched').length;
  const unchangedCount = diffs.filter((d) => d.status === 'unchanged').length;
  const ignoredCount = diffs.filter((d) => d.status === 'ignored').length;
  const actionableCount =
    newFreeForModelCount + upgradeToPrimaryCount + deprecatedInSheetCount + newUnmatchedCount;

  let summaryDe = '';
  let summaryEn = '';
  if (!hasSheetModels) {
    summaryDe = `Live-Katalog geladen (${catalog.nvidiaChatFree.length} NVIDIA NIM + ${catalog.openRouterFreeChat.length} OpenRouter Free).`;
    summaryEn = `Live catalog loaded (${catalog.nvidiaChatFree.length} NVIDIA NIM + ${catalog.openRouterFreeChat.length} OpenRouter Free).`;
  } else if (actionableCount > 0) {
    const partsDe: string[] = [];
    const partsEn: string[] = [];
    if (deprecatedInSheetCount > 0) {
      partsDe.push(`${deprecatedInSheetCount} entfernt`);
      partsEn.push(`${deprecatedInSheetCount} deprecated`);
    }
    if (upgradeToPrimaryCount > 0) {
      partsDe.push(`${upgradeToPrimaryCount} NVIDIA-Upgrade`);
      partsEn.push(`${upgradeToPrimaryCount} NVIDIA upgrade`);
    }
    if (newFreeForModelCount > 0) {
      partsDe.push(`${newFreeForModelCount} Free-Upgrade`);
      partsEn.push(`${newFreeForModelCount} free available`);
    }
    if (newUnmatchedCount > 0) {
      partsDe.push(`${newUnmatchedCount} neu/offen`);
      partsEn.push(`${newUnmatchedCount} new/unmatched`);
    }
    summaryDe = `${partsDe.join(', ')}.`;
    summaryEn = `${partsEn.join(', ')}.`;
  } else {
    summaryDe = 'Alle Free-API-Endpoints sind aktuell.';
    summaryEn = 'All free API endpoints are up to date.';
  }

  return {
    nvidiaFreeTotalCount: catalog.nvidiaAllPreview.length,
    nvidiaChatCount: catalog.nvidiaChatFree.length,
    openRouterFreeChatCount: catalog.openRouterFreeChat.length,
    newFreeForModelCount,
    upgradeToPrimaryCount,
    deprecatedInSheetCount,
    newUnmatchedCount,
    unchangedCount,
    ignoredCount,
    actionableCount,
    summaryDe,
    summaryEn,
  };
}

async function readCache(): Promise<PersistedFreeApiCache> {
  if (inMemoryCache) return inMemoryCache;
  const parsed = await readJsonCacheFile<Partial<PersistedFreeApiCache>>(CACHE_FILE_PATH);
  if (parsed) {
    const sanitizedIgnored = sanitizeIgnoredIds(parsed.ignoredIds);
    const sanitizedMappings = sanitizeManualMappings(parsed.manualMappings);
    inMemoryCache = {
      report: parsed.report
        ? {
            ...parsed.report,
            ignoredIds: sanitizedIgnored,
            manualMappings: sanitizedMappings,
          }
        : null,
      lastCatalog: parsed.lastCatalog ?? null,
      previousCatalogEntries: Array.isArray(parsed.previousCatalogEntries)
        ? parsed.previousCatalogEntries
        : [],
      recentlyRemoved: Array.isArray(parsed.recentlyRemoved)
        ? parsed.recentlyRemoved.slice(0, MAX_RECENTLY_REMOVED)
        : [],
      ignoredIds: sanitizedIgnored,
      manualMappings: sanitizedMappings,
      lastError: parsed.lastError ?? null,
    };
    return inMemoryCache;
  }
  inMemoryCache = {
    report: null,
    lastCatalog: null,
    previousCatalogEntries: [],
    recentlyRemoved: [],
    ignoredIds: [],
    manualMappings: {},
    lastError: null,
  };
  return inMemoryCache;
}

async function writeCache(cache: PersistedFreeApiCache): Promise<void> {
  inMemoryCache = cache;
  await writeJsonCacheFile(CACHE_FILE_PATH, cache, 'Free-API monitor cache');
}

export async function getFreeApiMonitorStatus(): Promise<FreeApiMonitorStatusResponse> {
  const cache = await readCache();
  return {
    report: cache.report,
    isDue: isTimestampDue(cache.report?.checkedAt),
    isRunning: inFlightCheck !== null,
    checkIntervalHours: 24,
    lastError: cache.lastError,
  };
}

export async function runFreeApiCheck(options?: {
  models?: FreeApiSheetModelSnapshot[];
  trigger?: 'manual' | 'daily_auto';
  replaceAll?: boolean;
  ignoredIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
}): Promise<FreeApiCheckReport> {
  const trigger = options?.trigger || 'manual';
  const sheetModels = Array.isArray(options?.models) ? options.models : [];
  const requestKey = crypto
    .createHash('sha1')
    .update(
      JSON.stringify({
        modelCount: sheetModels.length,
        replaceAll: Boolean(options?.replaceAll),
        ignoredIds: options?.replaceAll ? sanitizeIgnoredIds(options.ignoredIds ?? []) : null,
        manualMappings: options?.replaceAll
          ? sanitizeManualMappings(options.manualMappings ?? {})
          : null,
      })
    )
    .digest('hex');

  if (inFlightCheck) {
    if (inFlightCheck.key === requestKey) {
      return inFlightCheck.promise;
    }
    await inFlightCheck.promise.catch(() => {});
  }

  const task = (async () => {
    const cache = await readCache();
    const effectiveIgnoredIds = options?.replaceAll
      ? sanitizeIgnoredIds(options.ignoredIds ?? [])
      : cache.ignoredIds;
    const effectiveIgnoredSet = new Set(effectiveIgnoredIds);
    const effectiveBaseMappings = options?.replaceAll
      ? sanitizeManualMappings(options.manualMappings ?? {})
      : { ...cache.manualMappings };
    for (const id of effectiveIgnoredSet) {
      delete effectiveBaseMappings[id];
    }

    try {
      const catalog = await fetchLiveFreeApiCatalog({ forceRefresh: trigger === 'manual' });
      if (catalog.nvidiaAllPreview.length === 0 && catalog.openRouterFreeChat.length === 0) {
        throw new Error('Could not fetch live free endpoints from NVIDIA NIM or OpenRouter.');
      }

      const now = new Date();
      const nowIso = now.toISOString();
      const nextDueIso = new Date(now.getTime() + CHECK_INTERVAL_MS).toISOString();

      const previousIds = new Set(cache.previousCatalogEntries.map((e) => e.id));
      const { diffs, healedMappings } =
        sheetModels.length > 0
          ? buildFreeApiDiffs(catalog, sheetModels, {
              ignoredIds: effectiveIgnoredIds,
              manualMappings: effectiveBaseMappings,
              previousCatalogIds: previousIds,
              nowMs: now.getTime(),
            })
          : { diffs: [], healedMappings: effectiveBaseMappings };

      const recentlyRemoved = computeRecentlyRemovedFreeEndpoints(
        cache.previousCatalogEntries,
        catalog,
        cache.recentlyRemoved,
        sheetModels,
        nowIso
      );

      const summary = summarizeFreeApiReport(catalog, diffs, sheetModels.length > 0);
      const report: FreeApiCheckReport = {
        checkedAt: nowIso,
        nextCheckDueAt: nextDueIso,
        trigger,
        ...summary,
        diffs,
        recentlyRemoved,
        ignoredIds: effectiveIgnoredIds,
        manualMappings: healedMappings,
        ...(sheetModels.length > 0
          ? { sheetSnapshotsFingerprint: computeSheetSnapshotsFingerprint(sheetModels) }
          : {}),
      };

      // Update baseline catalog entries only for providers that returned data
      const nextBaseline = [
        ...(catalog.nvidiaAllPreview.length >= 5
          ? catalog.nvidiaChatFree
          : cache.previousCatalogEntries.filter((e) => e.provider === 'nvidia_nim')),
        ...(catalog.openRouterFreeChat.length >= 3
          ? catalog.openRouterFreeChat
          : cache.previousCatalogEntries.filter((e) => e.provider === 'openrouter_free')),
      ];

      await writeCache({
        report: sheetModels.length > 0 || !cache.report ? report : cache.report,
        lastCatalog: catalog,
        previousCatalogEntries: nextBaseline,
        recentlyRemoved,
        ignoredIds: effectiveIgnoredIds,
        manualMappings: healedMappings,
        lastError: null,
      });

      return report;
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Free-API check failed.';
      await writeCache({
        ...cache,
        ignoredIds: effectiveIgnoredIds,
        manualMappings: effectiveBaseMappings,
        lastError: message,
      });
      throw err;
    }
  })();

  const entry = { key: requestKey, promise: task };
  inFlightCheck = entry;
  try {
    return await task;
  } finally {
    if (inFlightCheck === entry) {
      inFlightCheck = null;
    }
  }
}

export async function updateFreeApiPreferences(options: {
  replaceAll?: boolean;
  ignoredIds?: string[];
  ignoreIds?: string[];
  unignoreIds?: string[];
  manualMappings?: Record<string, ManualRowMapping>;
  unmapIds?: string[];
  models?: FreeApiSheetModelSnapshot[];
}): Promise<FreeApiCheckReport | null> {
  const cache = await readCache();
  const nextIgnored = new Set(
    options.replaceAll ? sanitizeIgnoredIds(options.ignoredIds ?? []) : cache.ignoredIds
  );
  const nextMappings: Record<string, ManualRowMapping> = options.replaceAll
    ? sanitizeManualMappings(options.manualMappings ?? {})
    : { ...cache.manualMappings };

  for (const id of nextIgnored) delete nextMappings[id];

  if (Array.isArray(options.ignoreIds)) {
    for (const id of options.ignoreIds) {
      const clean = String(id || '').trim();
      if (clean && clean.length <= 160) {
        nextIgnored.add(clean);
        delete nextMappings[clean];
      }
    }
  }
  if (Array.isArray(options.unignoreIds)) {
    for (const id of options.unignoreIds) {
      nextIgnored.delete(String(id || '').trim());
    }
  }
  if (!options.replaceAll && options.manualMappings && typeof options.manualMappings === 'object') {
    for (const [id, m] of Object.entries(sanitizeManualMappings(options.manualMappings))) {
      nextMappings[id] = m;
      nextIgnored.delete(id);
    }
  }
  if (Array.isArray(options.unmapIds)) {
    for (const id of options.unmapIds) {
      delete nextMappings[String(id || '').trim()];
    }
  }

  const ignoredIds = Array.from(nextIgnored).slice(0, 500);
  const sheetModels = Array.isArray(options.models) ? options.models : [];

  let updatedReport = cache.report;
  let effectiveMappings = nextMappings;

  if (updatedReport && cache.lastCatalog) {
    if (sheetModels.length > 0) {
      const rebuilt = buildFreeApiDiffs(cache.lastCatalog, sheetModels, {
        ignoredIds,
        manualMappings: nextMappings,
      });
      effectiveMappings = rebuilt.healedMappings;
      const summary = summarizeFreeApiReport(cache.lastCatalog, rebuilt.diffs, true);
      updatedReport = {
        ...updatedReport,
        ...summary,
        diffs: rebuilt.diffs,
        ignoredIds,
        manualMappings: effectiveMappings,
        sheetSnapshotsFingerprint: computeSheetSnapshotsFingerprint(sheetModels),
      };
    } else {
      const nextDiffs = updatedReport.diffs.map((d) => {
        if (nextIgnored.has(d.entryId)) {
          return {
            ...d,
            status: 'ignored' as const,
            matchedModelId: null,
            matchedDisplayName: null,
            sheetRowNumber: null,
            reason: 'Vom Benutzer ignoriert.',
          };
        }
        return d;
      });
      const summary = summarizeFreeApiReport(cache.lastCatalog, nextDiffs, nextDiffs.length > 0);
      updatedReport = {
        ...updatedReport,
        ...summary,
        diffs: nextDiffs,
        ignoredIds,
        manualMappings: effectiveMappings,
      };
    }
  }

  await writeCache({
    ...cache,
    report: updatedReport,
    ignoredIds,
    manualMappings: effectiveMappings,
  });

  return updatedReport;
}
