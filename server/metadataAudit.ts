import {
  fetchLiveAaLeaderboard,
  getAaMonitorStatus,
  selectHighestReasoningVariantPerRelease,
} from './aaMonitor.ts';
import { fetchArtificialAnalysisReleaseDate } from './modelRowResearcher.ts';
import {
  buildDatedLookupKeys,
  buildLookupKeys,
  combineDateHints,
  doesDateMatchHint,
  extractModelNameDateHint,
  getSharedExternalCatalogs,
  parseIsoDateFlexible,
  type ModelNameDateHint,
  type SharedExternalCatalog,
  type SharedModelsDevEntry,
  type SharedOpenRouterEntry,
} from './utils/modelEvidence.ts';
import type { AaLeaderboardModel } from '../src/types/aaMonitor.ts';
import type {
  BasicsAuditRequestRow,
  BasicsAuditResponse,
  BasicsColumnKind,
  MetadataAuditInputRow,
  MetadataAuditItem,
  MetadataAuditKind,
  MetadataAuditResponse,
  MetadataAuditSource,
} from '../src/types/metadataAudit.ts';

const METADATA_AUDIT_DEADLINE_MS = 48_000;
const AA_RELEASE_DATE_CONCURRENCY = 5;

function daysBetweenIso(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (!Number.isFinite(ta) || !Number.isFinite(tb)) return 9999;
  return Math.abs(Math.round((ta - tb) / (24 * 60 * 60 * 1000)));
}

async function getAaModelsSafe(): Promise<AaLeaderboardModel[]> {
  try {
    const status = await getAaMonitorStatus();
    if (status.report?.models && status.report.models.length > 0) {
      return status.report.models;
    }
  } catch {
    // fallback to live fetch
  }
  try {
    const live = await fetchLiveAaLeaderboard();
    return live.models || [];
  } catch {
    return [];
  }
}

function emptySourceBreakdown(): Record<MetadataAuditSource, number> {
  return {
    aa_leaderboard: 0,
    models_dev: 0,
    openrouter: 0,
    huggingface: 0,
    sheet_lookup: 0,
    provider_rule: 0,
    gemini_llm: 0,
  };
}

function buildResponse(
  kind: MetadataAuditKind,
  items: MetadataAuditItem[],
  usedGemini: boolean
): MetadataAuditResponse {
  const sourceBreakdown = emptySourceBreakdown();
  let missingCount = 0;
  let changedCount = 0;
  let unchangedCount = 0;
  let unverifiedCount = 0;
  for (const item of items) {
    sourceBreakdown[item.source] = (sourceBreakdown[item.source] || 0) + 1;
    if (item.status === 'missing') missingCount += 1;
    else if (item.status === 'changed') changedCount += 1;
    else if (item.status === 'unchanged') unchangedCount += 1;
    else unverifiedCount += 1;
  }
  return {
    kind,
    checkedAt: new Date().toISOString(),
    totalRows: items.length,
    missingCount,
    changedCount,
    unchangedCount,
    unverifiedCount,
    sourceBreakdown,
    usedGemini,
    items,
  };
}

function getRowNameDateHint(row: MetadataAuditInputRow): ModelNameDateHint | null {
  return combineDateHints(
    extractModelNameDateHint(row.aaModelName || ''),
    extractModelNameDateHint(row.displayName || '')
  );
}

function getRowApiDateHint(row: MetadataAuditInputRow): ModelNameDateHint | null {
  return extractModelNameDateHint(row.apiModelName || '');
}

function getRowFullDateHint(row: MetadataAuditInputRow): ModelNameDateHint | null {
  return combineDateHints(getRowNameDateHint(row), getRowApiDateHint(row));
}

function areDateHintsCompatible(
  a: ModelNameDateHint | null,
  b: ModelNameDateHint | null
): boolean {
  if (!a || !b) return true;
  if (a.year && b.year && a.year !== b.year) return false;
  if (a.month && b.month && a.month !== b.month) return false;
  if (a.day && b.day && a.month === b.month && Math.abs(a.day - b.day) > 14) return false;
  return true;
}

function formatDateHintLabel(hint: ModelNameDateHint): string {
  if (hint.iso) return hint.iso;
  if (hint.ym) return hint.ym;
  if (hint.md) return hint.md;
  if (hint.month) return `Monat ${String(hint.month).padStart(2, '0')}`;
  if (hint.year) return String(hint.year);
  return '';
}

function lookupModelsDev(
  row: MetadataAuditInputRow,
  catalog: SharedExternalCatalog,
  options?: {
    nameDateHint?: ModelNameDateHint | null;
    fullDateHint?: ModelNameDateHint | null;
    requireDateMatch?: boolean;
  }
): SharedModelsDevEntry | null {
  const nameHint = options?.nameDateHint ?? null;
  const effectiveHint = options?.fullDateHint ?? nameHint;
  const requireDateMatch = options?.requireDateMatch ?? false;
  const isAcceptable = (entry: SharedModelsDevEntry): boolean => {
    if (!requireDateMatch || !nameHint) return true;
    if (!entry.releaseDate) return false;
    return doesDateMatchHint(entry.releaseDate, nameHint);
  };

  if (effectiveHint) {
    for (const dk of buildDatedLookupKeys([row.aaModelName, row.displayName], effectiveHint)) {
      const hit = catalog.modelsDevByDatedKey.get(dk);
      if (hit && isAcceptable(hit)) return hit;
    }
    for (const dk of buildDatedLookupKeys([row.apiModelName], effectiveHint)) {
      const hit = catalog.modelsDevByDatedKey.get(dk);
      if (hit && isAcceptable(hit)) return hit;
    }
  }

  for (const k of buildLookupKeys([row.aaModelName, row.displayName])) {
    const hit = catalog.modelsDevByKey.get(k);
    if (hit && isAcceptable(hit)) return hit;
  }
  for (const k of buildLookupKeys([row.apiModelName])) {
    const hit = catalog.modelsDevByKey.get(k);
    if (hit && isAcceptable(hit)) return hit;
  }
  return null;
}

function lookupOpenRouter(
  row: MetadataAuditInputRow,
  catalog: SharedExternalCatalog,
  options?: {
    nameDateHint?: ModelNameDateHint | null;
    fullDateHint?: ModelNameDateHint | null;
    requireDateMatch?: boolean;
  }
): SharedOpenRouterEntry | null {
  const nameHint = options?.nameDateHint ?? null;
  const effectiveHint = options?.fullDateHint ?? nameHint;
  const requireDateMatch = options?.requireDateMatch ?? false;
  const isAcceptable = (entry: SharedOpenRouterEntry): boolean => {
    if (!requireDateMatch || !nameHint) return true;
    if (!entry.createdDate) return false;
    return doesDateMatchHint(entry.createdDate, nameHint);
  };

  if (effectiveHint) {
    for (const dk of buildDatedLookupKeys([row.aaModelName, row.displayName], effectiveHint)) {
      const hit = catalog.openRouterByDatedKey.get(dk);
      if (hit && isAcceptable(hit)) return hit;
    }
    for (const dk of buildDatedLookupKeys([row.apiModelName], effectiveHint)) {
      const hit = catalog.openRouterByDatedKey.get(dk);
      if (hit && isAcceptable(hit)) return hit;
    }
  }

  for (const k of buildLookupKeys([row.aaModelName, row.displayName])) {
    const hit = catalog.openRouterByKey.get(k);
    if (hit && isAcceptable(hit)) return hit;
  }

  if (row.apiModelName) {
    const byId = catalog.openRouterById.get(row.apiModelName.trim().toLowerCase());
    if (byId && isAcceptable(byId)) return byId;
  }

  for (const k of buildLookupKeys([row.apiModelName])) {
    const hit = catalog.openRouterByKey.get(k);
    if (hit && isAcceptable(hit)) return hit;
  }
  return null;
}

// ---------- 1. Release Date Audit ----------
async function auditReleaseDates(
  rows: MetadataAuditInputRow[],
  deadlineMs: number,
  preloaded?: { catalog?: SharedExternalCatalog; aaModels?: AaLeaderboardModel[] }
): Promise<MetadataAuditResponse> {
  const [catalog, aaModels] = await Promise.all([
    preloaded?.catalog ?? getSharedExternalCatalogs(),
    preloaded?.aaModels ?? getAaModelsSafe(),
  ]);
  const { topVariants } = selectHighestReasoningVariantPerRelease(aaModels);
  const aaExactByLower = new Map<string, AaLeaderboardModel>();
  const aaDatedByKey = new Map<string, AaLeaderboardModel>();
  const aaByKey = new Map<string, AaLeaderboardModel>();
  for (const m of [...topVariants, ...aaModels]) {
    const aaNames = [m.name, m.shortName, m.releaseName];
    for (const rawName of aaNames) {
      const lower = (rawName || '').trim().toLowerCase();
      if (!lower) continue;
      const existingExact = aaExactByLower.get(lower);
      if (!existingExact || (existingExact.deprecated && !m.deprecated)) {
        aaExactByLower.set(lower, m);
      }
    }
    const aaExplicitHint = combineDateHints(
      extractModelNameDateHint(m.name || ''),
      combineDateHints(
        extractModelNameDateHint(m.shortName || ''),
        extractModelNameDateHint(m.releaseName || '')
      )
    );
    for (const dk of buildDatedLookupKeys(aaNames, aaExplicitHint)) {
      const existingDated = aaDatedByKey.get(dk);
      if (!existingDated || (existingDated.deprecated && !m.deprecated)) {
        aaDatedByKey.set(dk, m);
      }
    }
    const hasExplicitDate = Boolean(aaExplicitHint);
    for (const k of buildLookupKeys(aaNames)) {
      const existing = aaByKey.get(k);
      const existingHasDate = existing
        ? Boolean(
            combineDateHints(
              extractModelNameDateHint(existing.name || ''),
              combineDateHints(
                extractModelNameDateHint(existing.shortName || ''),
                extractModelNameDateHint(existing.releaseName || '')
              )
            )
          )
        : false;
      const shouldReplace =
        !existing ||
        (existingHasDate && !hasExplicitDate) ||
        ((!hasExplicitDate || existingHasDate) && existing.deprecated && !m.deprecated);
      if (shouldReplace) {
        aaByKey.set(k, m);
      }
    }
  }

  // Match rows to live AA entries first so we can fetch verified artificialanalysis.ai release dates
  const aaMatchByRow = new Map<number, AaLeaderboardModel>();
  const nameHintByRow = new Map<number, ModelNameDateHint | null>();
  const fullHintByRow = new Map<number, ModelNameDateHint | null>();
  const aaTargets: Array<{
    row: MetadataAuditInputRow;
    aaMatch?: AaLeaderboardModel;
    nameDateHint: ModelNameDateHint | null;
  }> = [];
  for (const row of rows) {
    const nameDateHint = getRowNameDateHint(row);
    const fullDateHint = getRowFullDateHint(row);
    nameHintByRow.set(row.sheetRowNumber, nameDateHint);
    fullHintByRow.set(row.sheetRowNumber, fullDateHint);

    let aaMatch: AaLeaderboardModel | undefined;
    for (const rawCandidate of [row.aaModelName, row.displayName]) {
      const lower = (rawCandidate || '').trim().toLowerCase();
      if (!lower) continue;
      const exact = aaExactByLower.get(lower);
      if (exact) {
        aaMatch = exact;
        break;
      }
    }

    if (!aaMatch && fullDateHint) {
      for (const dk of [
        ...buildDatedLookupKeys([row.aaModelName, row.displayName], fullDateHint),
        ...buildDatedLookupKeys([row.apiModelName], fullDateHint),
      ]) {
        const hit = aaDatedByKey.get(dk);
        if (hit) {
          aaMatch = hit;
          break;
        }
      }
    }

    if (!aaMatch) {
      const keys = buildLookupKeys([row.aaModelName, row.displayName, row.apiModelName]);
      for (const k of keys) {
        const hit = aaByKey.get(k);
        if (!hit) continue;
        const aaHint = combineDateHints(
          extractModelNameDateHint(hit.name || ''),
          combineDateHints(
            extractModelNameDateHint(hit.shortName || ''),
            extractModelNameDateHint(hit.releaseName || '')
          )
        );
        if (!areDateHintsCompatible(nameDateHint, aaHint)) {
          continue;
        }
        aaMatch = hit;
        break;
      }
    }

    if (aaMatch) {
      aaMatchByRow.set(row.sheetRowNumber, aaMatch);
    }
    if (aaMatch || (row.aaModelName || '').trim()) {
      aaTargets.push({ row, aaMatch, nameDateHint });
    }
  }

  const aaReleaseByRow = new Map<number, { releaseDate: string; pageUrl: string | null }>();
  if (aaTargets.length > 0) {
    let cursor = 0;
    const workers = Array.from(
      { length: Math.min(AA_RELEASE_DATE_CONCURRENCY, aaTargets.length) },
      async () => {
        while (cursor < aaTargets.length) {
          if (deadlineMs - Date.now() < 4_000) break;
          const target = aaTargets[cursor++];
          const canonical =
            target.aaMatch?.name || target.row.aaModelName || target.row.displayName;
          const hit = await fetchArtificialAnalysisReleaseDate(
            target.aaMatch?.releaseSlug || undefined,
            canonical
          );
          if (hit.releaseDate && doesDateMatchHint(hit.releaseDate, target.nameDateHint)) {
            aaReleaseByRow.set(target.row.sheetRowNumber, {
              releaseDate: hit.releaseDate,
              pageUrl: hit.pageUrl,
            });
          }
        }
      }
    );
    await Promise.all(workers);
  }

  const items: MetadataAuditItem[] = [];

  for (const row of rows) {
    const currentRaw = (row.currentValue || '').trim();
    const currentIso = parseIsoDateFlexible(currentRaw);
    const nameDateHint = nameHintByRow.get(row.sheetRowNumber) ?? getRowNameDateHint(row);
    const fullDateHint = fullHintByRow.get(row.sheetRowNumber) ?? getRowFullDateHint(row);
    const aaMatch = aaMatchByRow.get(row.sheetRowNumber);
    const aaRelease = aaReleaseByRow.get(row.sheetRowNumber);
    const lookupOpts = { nameDateHint, fullDateHint, requireDateMatch: true };
    const mdHit = lookupModelsDev(row, catalog, lookupOpts);
    const orHit = lookupOpenRouter(row, catalog, lookupOpts);

    // Priority: 1. artificialanalysis.ai -> 2. models.dev -> 3. OpenRouter -> 4. Full date in model name / API ID
    let extDate = '';
    let source: MetadataAuditSource = 'models_dev';
    let sourceLabel = 'models.dev';
    let evidenceUrl: string | undefined;
    let extConfidence: 'high' | 'medium' = 'high';

    if (aaRelease?.releaseDate) {
      extDate = aaRelease.releaseDate;
      source = 'aa_leaderboard';
      sourceLabel = 'Artificial Analysis';
      evidenceUrl = aaRelease.pageUrl || 'https://artificialanalysis.ai/leaderboards/models';
      extConfidence = 'high';
    } else if (mdHit?.releaseDate) {
      extDate = mdHit.releaseDate;
      source = 'models_dev';
      sourceLabel = `models.dev (${mdHit.provider}/${mdHit.id})`;
      evidenceUrl = 'https://models.dev/';
      extConfidence = 'high';
    } else if (orHit?.createdDate) {
      extDate = orHit.createdDate;
      source = 'openrouter';
      sourceLabel = `OpenRouter (${orHit.id})`;
      evidenceUrl = orHit.id ? `https://openrouter.ai/${orHit.id}` : undefined;
      extConfidence = 'medium';
    } else if (fullDateHint?.precision === 'ymd' && fullDateHint.iso) {
      extDate = fullDateHint.iso;
      source = 'provider_rule';
      sourceLabel = nameDateHint ? 'Modellname/API-ID' : 'API-Modellname';
      extConfidence = 'high';
    }

    if (!extDate) {
      const ymHint =
        nameDateHint?.precision === 'ym'
          ? nameDateHint
          : fullDateHint?.precision === 'ym'
            ? fullDateHint
            : null;
      if (ymHint?.ym) {
        const proposedYmDate = `${ymHint.ym}-01`;
        const hintOriginDe = nameDateHint ? 'Modellnamen' : 'API-Modellnamen';
        const hintOriginEn = nameDateHint ? 'model name' : 'API model ID';
        if (!currentIso) {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: currentRaw,
            proposedValue: proposedYmDate,
            status: 'missing',
            confidence: 'medium',
            source: 'provider_rule',
            reasonDe: `Monat/Jahr aus ${hintOriginDe} abgeleitet (${ymHint.ym}).`,
            reasonEn: `Month/year derived from ${hintOriginEn} (${ymHint.ym}).`,
          });
        } else if (doesDateMatchHint(currentIso, ymHint)) {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: currentRaw,
            proposedValue: currentRaw,
            status: 'unchanged',
            confidence: 'medium',
            source: 'provider_rule',
            reasonDe: `Vorhandenes Datum passt zu ${ymHint.ym} im ${hintOriginDe}.`,
            reasonEn: `Existing date matches ${ymHint.ym} in ${hintOriginEn}.`,
          });
        } else {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: currentRaw,
            proposedValue: proposedYmDate,
            status: 'changed',
            confidence: 'medium',
            source: 'provider_rule',
            reasonDe: `Vorhandenes Datum (${currentIso}) widerspricht ${ymHint.ym} im ${hintOriginDe}.`,
            reasonEn: `Existing date (${currentIso}) conflicts with ${ymHint.ym} in ${hintOriginEn}.`,
          });
        }
        continue;
      }

      if (nameDateHint) {
        const hintText = formatDateHintLabel(nameDateHint);
        if (currentIso) {
          if (doesDateMatchHint(currentIso, nameDateHint)) {
            items.push({
              sheetRowNumber: row.sheetRowNumber,
              displayName: row.displayName,
              currentValue: currentRaw,
              proposedValue: currentRaw,
              status: 'unchanged',
              confidence: 'medium',
              source: 'provider_rule',
              reasonDe: `Vorhandenes Datum passt zum Hinweis (${hintText}) im Modellnamen.`,
              reasonEn: `Existing date matches hint (${hintText}) in model name.`,
            });
          } else if (nameDateHint.precision === 'md' && nameDateHint.md) {
            const candidateIso = parseIsoDateFlexible(`${currentIso.slice(0, 4)}-${nameDateHint.md}`);
            if (candidateIso) {
              items.push({
                sheetRowNumber: row.sheetRowNumber,
                displayName: row.displayName,
                currentValue: currentRaw,
                proposedValue: candidateIso,
                status: 'changed',
                confidence: 'medium',
                source: 'provider_rule',
                reasonDe: `Vorhandenes Datum (${currentIso}) widerspricht MM-DD-Hinweis (${nameDateHint.md}) im Modellnamen.`,
                reasonEn: `Existing date (${currentIso}) conflicts with MM-DD hint (${nameDateHint.md}) in model name.`,
              });
            } else {
              items.push({
                sheetRowNumber: row.sheetRowNumber,
                displayName: row.displayName,
                currentValue: currentRaw,
                proposedValue: '',
                status: 'unverified',
                confidence: 'low',
                source: 'provider_rule',
                reasonDe: `Vorhandenes Datum (${currentIso}) widerspricht Hinweis (${hintText}) im Modellnamen.`,
                reasonEn: `Existing date (${currentIso}) conflicts with hint (${hintText}) in model name.`,
              });
            }
          } else {
            items.push({
              sheetRowNumber: row.sheetRowNumber,
              displayName: row.displayName,
              currentValue: currentRaw,
              proposedValue: '',
              status: 'unverified',
              confidence: 'low',
              source: 'provider_rule',
              reasonDe: `Vorhandenes Datum (${currentIso}) widerspricht Hinweis (${hintText}) im Modellnamen.`,
              reasonEn: `Existing date (${currentIso}) conflicts with hint (${hintText}) in model name.`,
            });
          }
        } else {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: currentRaw,
            proposedValue: '',
            status: 'unverified',
            confidence: 'low',
            source: 'provider_rule',
            reasonDe: `Teil-Datumshinweis (${hintText}) im Modellnamen, aber ohne Jahr/vollständiges Datum auf aa.ai, models.dev oder OpenRouter.`,
            reasonEn: `Partial date hint (${hintText}) in model name, but no full date found on aa.ai, models.dev, or OpenRouter.`,
          });
        }
        continue;
      }

      if (currentIso) {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: currentRaw,
          proposedValue: currentIso,
          status: 'unchanged',
          confidence: 'low',
          source: aaMatch ? 'aa_leaderboard' : 'models_dev',
          reasonDe: aaMatch
            ? 'Vorhandenes Datum formal gültig; kein Release-Datum auf aa.ai, models.dev oder OpenRouter.'
            : 'Vorhandenes Datum formal gültig; kein Treffer auf aa.ai, models.dev oder OpenRouter.',
          reasonEn: aaMatch
            ? 'Existing date is valid; no release date found on aa.ai, models.dev, or OpenRouter.'
            : 'Existing date is valid; no match on aa.ai, models.dev, or OpenRouter.',
        });
      } else {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: currentRaw,
          proposedValue: '',
          status: 'unverified',
          confidence: 'low',
          source: aaMatch ? 'aa_leaderboard' : 'models_dev',
          reasonDe: 'Kein verifiziertes Release-Datum auf aa.ai, models.dev oder OpenRouter gefunden.',
          reasonEn: 'No verified release date found on aa.ai, models.dev, or OpenRouter.',
        });
      }
      continue;
    }

    if (!currentIso) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: currentRaw,
        proposedValue: extDate,
        status: 'missing',
        confidence: extConfidence,
        source,
        evidenceUrl,
        reasonDe: `Release-Datum aus ${sourceLabel}.`,
        reasonEn: `Release date from ${sourceLabel}.`,
      });
      continue;
    }

    const diffDays = daysBetweenIso(currentIso, extDate);
    if (diffDays <= 14) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: currentRaw,
        proposedValue: currentRaw,
        status: 'unchanged',
        confidence: 'high',
        source,
        evidenceUrl,
        reasonDe:
          diffDays === 0
            ? `Datum stimmt exakt mit ${sourceLabel} überein.`
            : `Abweichung nur ${diffDays} Tag(e) vs. ${sourceLabel} (${extDate}) – innerhalb der Toleranz.`,
        reasonEn:
          diffDays === 0
            ? `Date matches ${sourceLabel} exactly.`
            : `Only ${diffDays} day(s) apart vs ${sourceLabel} (${extDate}) – within tolerance.`,
      });
    } else {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: currentRaw,
        proposedValue: extDate,
        status: 'changed',
        confidence: extConfidence,
        source,
        evidenceUrl,
        reasonDe: `Abweichung ${diffDays} Tage gegenüber ${sourceLabel} (${extDate}).`,
        reasonEn: `${diffDays}-day mismatch vs ${sourceLabel} (${extDate}).`,
      });
    }
  }

  items.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  return buildResponse('release_date', items, false);
}

// ---------- 2. API Link Audit ----------
const OFFICIAL_API_KEY_URLS: Array<{ patterns: RegExp[]; url: string; label: string }> = [
  { patterns: [/^openai$/i], url: 'https://platform.openai.com/api-keys', label: 'OpenAI Platform' },
  { patterns: [/^anthropic$/i], url: 'https://platform.claude.com/keys/api-keys', label: 'Anthropic Console' },
  { patterns: [/^google$/i, /deepmind/i], url: 'https://aistudio.google.com/app/api-keys', label: 'Google AI Studio' },
  { patterns: [/^xai$/i, /^spacexsi$/i, /grok/i], url: 'https://console.x.ai/', label: 'xAI Console' },
  { patterns: [/^deepseek$/i], url: 'https://platform.deepseek.com', label: 'DeepSeek Platform' },
  { patterns: [/^mistral/i], url: 'https://console.mistral.ai/api-keys', label: 'Mistral Console' },
  { patterns: [/^moonshot/i, /kimi/i], url: 'https://platform.kimi.ai/console/api-keys', label: 'Moonshot Platform' },
  { patterns: [/^z\s*ai$/i, /zhipu/i, /^glm/i], url: 'https://z.ai/manage-apikey/apikey-list', label: 'Z.ai Console' },
  { patterns: [/^minimax$/i], url: 'https://platform.minimax.io/user-center/basic-information/interface-key', label: 'MiniMax Platform' },
  { patterns: [/^meta$/i], url: 'https://llama.developer.meta.com/api-keys', label: 'Meta Llama API' },
  { patterns: [/^cohere$/i], url: 'https://dashboard.cohere.com/api-keys', label: 'Cohere Dashboard' },
  { patterns: [/^upstage$/i], url: 'https://console.upstage.ai/api-keys', label: 'Upstage Console' },
  { patterns: [/^nvidia$/i], url: 'https://build.nvidia.com/', label: 'NVIDIA Build' },
  { patterns: [/^stepfun$/i], url: 'https://platform.stepfun.com/', label: 'StepFun Platform' },
  { patterns: [/^alibaba$/i, /^qwen$/i], url: 'https://dashscope.console.aliyun.com/apiKey', label: 'Alibaba DashScope' },
  { patterns: [/^inception$/i], url: 'https://platform.inceptionlabs.ai/', label: 'Inception Platform' },
  { patterns: [/^liquid\s*ai$/i], url: 'https://playground.liquid.ai/', label: 'Liquid AI' },
  { patterns: [/^inclusionai$/i], url: 'https://chat.ant-ling.com/open', label: 'InclusionAI Open' },
  { patterns: [/^amazon$/i, /bedrock/i], url: 'https://aws.amazon.com/bedrock/', label: 'Amazon Bedrock' },
  { patterns: [/^microsoft$/i], url: 'https://ai.azure.com/', label: 'Azure AI Foundry' },
  { patterns: [/^ibm$/i], url: 'https://www.ibm.com/products/watsonx-ai', label: 'IBM watsonx.ai' },
  { patterns: [/^bytedance$/i], url: 'https://www.volcengine.com/product/ark', label: 'ByteDance Ark' },
  { patterns: [/^baidu$/i], url: 'https://console.bce.baidu.com/qianfan/ais/console/applicationConsole/application', label: 'Baidu Qianfan' },
  { patterns: [/^tencent$/i], url: 'https://console.cloud.tencent.com/hunyuan', label: 'Tencent Hunyuan' },
];

function isValidHttpLink(raw: string): boolean {
  const s = (raw || '').trim();
  if (!s || s === '-' || s === 'n/a' || s === 'N/A') return false;
  return /^https?:\/\/[^\s]+\.[^\s]+/i.test(s);
}

function matchOfficialApiUrl(company: string, displayName: string): { url: string; label: string } | null {
  const comp = (company || '').trim();
  for (const rule of OFFICIAL_API_KEY_URLS) {
    if (rule.patterns.some((p) => p.test(comp))) {
      return { url: rule.url, label: rule.label };
    }
  }
  const dn = (displayName || '').trim();
  for (const rule of OFFICIAL_API_KEY_URLS) {
    if (rule.patterns.some((p) => p.test(dn))) {
      return { url: rule.url, label: rule.label };
    }
  }
  return null;
}

async function auditApiLinks(
  rows: MetadataAuditInputRow[],
  preloadedCatalog?: SharedExternalCatalog
): Promise<MetadataAuditResponse> {
  const catalog = preloadedCatalog ?? (await getSharedExternalCatalogs());
  const items: MetadataAuditItem[] = [];
  const unresolved: MetadataAuditInputRow[] = [];

  for (const row of rows) {
    const cur = (row.currentValue || '').trim();
    const isPlaceholder = cur === '-' || cur.toLowerCase() === 'n/a';
    if (isValidHttpLink(cur)) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: cur,
        status: 'unchanged',
        confidence: 'high',
        source: 'provider_rule',
        evidenceUrl: cur,
        reasonDe: 'Gültiger HTTP/HTTPS-API-Link vorhanden.',
        reasonEn: 'Valid HTTP/HTTPS API link present.',
      });
      continue;
    }

    const nameDateHint = getRowNameDateHint(row);
    const fullDateHint = getRowFullDateHint(row);
    const orHit = lookupOpenRouter(row, catalog, { nameDateHint, fullDateHint });
    const official = matchOfficialApiUrl(row.companyName || '', row.displayName);
    const mdHit = lookupModelsDev(row, catalog, { nameDateHint, fullDateHint });

    if (official && (!orHit || !orHit.huggingFaceId)) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: official.url,
        status: isPlaceholder ? 'changed' : 'missing',
        confidence: 'high',
        source: 'provider_rule',
        evidenceUrl: official.url,
        reasonDe: `Offizielle API-Konsole von ${official.label}.`,
        reasonEn: `Official API console for ${official.label}.`,
      });
      continue;
    }

    if (orHit?.huggingFaceId && row.openWeights?.toLowerCase() === 'open') {
      const hfUrl = `https://huggingface.co/${orHit.huggingFaceId}`;
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: hfUrl,
        status: isPlaceholder ? 'changed' : 'missing',
        confidence: 'high',
        source: 'huggingface',
        evidenceUrl: hfUrl,
        reasonDe: `Open-Weights-Repo über OpenRouter (${orHit.huggingFaceId}).`,
        reasonEn: `Open-weights repo via OpenRouter (${orHit.huggingFaceId}).`,
      });
      continue;
    }

    if (orHit?.id) {
      const orUrl = `https://openrouter.ai/${orHit.id}`;
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: orUrl,
        status: isPlaceholder ? 'changed' : 'missing',
        confidence: 'medium',
        source: 'openrouter',
        evidenceUrl: orUrl,
        reasonDe: `Kein direkter Konsolen-Link; OpenRouter-Modellseite gefunden (${orHit.id}).`,
        reasonEn: `No direct console rule; OpenRouter model page found (${orHit.id}).`,
      });
      continue;
    }

    if (official) {
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: official.url,
        status: isPlaceholder ? 'changed' : 'missing',
        confidence: 'high',
        source: 'provider_rule',
        evidenceUrl: official.url,
        reasonDe: `Offizielle API-Konsole von ${official.label}.`,
        reasonEn: `Official API console for ${official.label}.`,
      });
      continue;
    }

    if (mdHit) {
      const mdOfficial = matchOfficialApiUrl(mdHit.provider, mdHit.name);
      if (mdOfficial) {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: cur,
          proposedValue: mdOfficial.url,
          status: isPlaceholder ? 'changed' : 'missing',
          confidence: 'medium',
          source: 'models_dev',
          evidenceUrl: mdOfficial.url,
          reasonDe: `Über models.dev-Provider „${mdHit.provider}“ auf ${mdOfficial.label} zugeordnet.`,
          reasonEn: `Mapped via models.dev provider "${mdHit.provider}" to ${mdOfficial.label}.`,
        });
        continue;
      }
    }

    unresolved.push(row);
  }

  for (const row of unresolved) {
    items.push({
      sheetRowNumber: row.sheetRowNumber,
      displayName: row.displayName,
      currentValue: (row.currentValue || '').trim(),
      proposedValue: '',
      status: 'unverified',
      confidence: 'low',
      source: 'provider_rule',
      reasonDe: 'Kein API-Link in Regeln, OpenRouter oder models.dev gefunden.',
      reasonEn: 'No API link found in rules, OpenRouter, or models.dev.',
    });
  }

  items.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  return buildResponse('api_link', items, false);
}

// ---------- 4. Model Creator Audit ----------
const PROVIDER_PREFIX_TO_CREATOR: Record<string, string> = {
  openai: 'OpenAI',
  anthropic: 'Anthropic',
  google: 'Google',
  'google-vertex': 'Google',
  deepseek: 'DeepSeek',
  xai: 'xAI',
  'x-ai': 'xAI',
  mistral: 'Mistral',
  mistralai: 'Mistral',
  qwen: 'Alibaba',
  alibaba: 'Alibaba',
  meta: 'Meta',
  'meta-llama': 'Meta',
  minimax: 'MiniMax',
  zhipuai: 'Z AI',
  'z-ai': 'Z AI',
  zai: 'Z AI',
  moonshotai: 'Moonshot AI',
  moonshot: 'Moonshot AI',
  cohere: 'Cohere',
  amazon: 'Amazon',
  'amazon-bedrock': 'Amazon',
  nvidia: 'NVIDIA',
  microsoft: 'Microsoft',
  ibm: 'IBM',
  upstage: 'Upstage',
  stepfun: 'StepFun',
  inception: 'Inception',
  bytedance: 'ByteDance',
  'bytedance-seed': 'ByteDance',
  baidu: 'Baidu',
  tencent: 'Tencent',
  allenai: 'Allen Institute for AI',
  openbmb: 'OpenBMB',
  xiaomi: 'Xiaomi',
  liquid: 'Liquid AI',
  deepmind: 'Google',
};

function canonicalizeViaLookup(raw: string, lookupByLower: Map<string, string>): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return '';
  const exact = lookupByLower.get(trimmed.toLowerCase());
  if (exact) return exact;
  const compact = trimmed.toLowerCase().replace(/[^a-z0-9]/g, '');
  for (const [k, v] of lookupByLower.entries()) {
    if (k.replace(/[^a-z0-9]/g, '') === compact) return v;
  }
  // Special handling for known dual naming (e.g. xAI vs SpaceXSI in the Sheet)
  if (/^x\.?ai$/i.test(trimmed)) {
    return lookupByLower.get('spacexsi') || lookupByLower.get('xai') || trimmed;
  }
  if (/^z\.?ai$|^zhipu/i.test(trimmed)) {
    return lookupByLower.get('z ai') || lookupByLower.get('zai') || 'Z AI';
  }
  return trimmed;
}

async function auditModelCreators(
  rows: MetadataAuditInputRow[],
  lookupCompanies: string[],
  preloadedCatalog?: SharedExternalCatalog
): Promise<MetadataAuditResponse> {
  const catalog = preloadedCatalog ?? (await getSharedExternalCatalogs());
  const lookupByLower = new Map<string, string>();
  for (const c of lookupCompanies) {
    const t = (c || '').trim();
    if (t) lookupByLower.set(t.toLowerCase(), t);
  }

  const items: MetadataAuditItem[] = [];
  const unresolved: MetadataAuditInputRow[] = [];

  for (const row of rows) {
    const cur = (row.currentValue || '').trim();

    if (cur) {
      const exactLookup = lookupByLower.get(cur.toLowerCase());
      if (exactLookup && exactLookup !== cur) {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: cur,
          proposedValue: exactLookup,
          status: 'changed',
          confidence: 'high',
          source: 'sheet_lookup',
          reasonDe: `Schreibweise an Lookup-Tabelle angepasst („${cur}“ → „${exactLookup}“).`,
          reasonEn: `Case/spelling normalized to Lookup Table ("${cur}" → "${exactLookup}").`,
        });
        continue;
      }
      if (exactLookup) {
        items.push({
          sheetRowNumber: row.sheetRowNumber,
          displayName: row.displayName,
          currentValue: cur,
          proposedValue: cur,
          status: 'unchanged',
          confidence: 'high',
          source: 'sheet_lookup',
          reasonDe: 'Exakt in der Lookup-Tabelle (Company) vorhanden.',
          reasonEn: 'Exact match in Lookup Table (Company).',
        });
        continue;
      }
      // If lookup is present but creator isn't listed, check models.dev / OpenRouter prefix
      const mappedFromCurrent = PROVIDER_PREFIX_TO_CREATOR[cur.toLowerCase().replace(/\s+/g, '')];
      if (mappedFromCurrent) {
        const canon = canonicalizeViaLookup(mappedFromCurrent, lookupByLower);
        if (canon !== cur) {
          items.push({
            sheetRowNumber: row.sheetRowNumber,
            displayName: row.displayName,
            currentValue: cur,
            proposedValue: canon,
            status: 'changed',
            confidence: 'high',
            source: 'sheet_lookup',
            reasonDe: `An Lookup-Tabelle vereinheitlicht („${cur}“ → „${canon}“).`,
            reasonEn: `Normalized to Lookup Table ("${cur}" → "${canon}").`,
          });
          continue;
        }
      }
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: cur,
        status: 'unchanged',
        confidence: 'medium',
        source: 'sheet_lookup',
        reasonDe: 'Wert vorhanden, aber nicht exakt in der Lookup-Tabelle gelistet.',
        reasonEn: 'Present, though not listed verbatim in the Lookup Table.',
      });
      continue;
    }

    // Empty creator: derive from OpenRouter prefix, models.dev provider, or Gemini
    const nameDateHint = getRowNameDateHint(row);
    const fullDateHint = getRowFullDateHint(row);
    const orHit = lookupOpenRouter(row, catalog, { nameDateHint, fullDateHint });
    const mdHit = lookupModelsDev(row, catalog, { nameDateHint, fullDateHint });

    if (orHit?.providerPrefix && PROVIDER_PREFIX_TO_CREATOR[orHit.providerPrefix]) {
      const prop = canonicalizeViaLookup(
        PROVIDER_PREFIX_TO_CREATOR[orHit.providerPrefix],
        lookupByLower
      );
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: prop,
        status: 'missing',
        confidence: 'high',
        source: 'openrouter',
        evidenceUrl: `https://openrouter.ai/${orHit.id}`,
        reasonDe: `Aus OpenRouter-ID „${orHit.id}“ abgeleitet.`,
        reasonEn: `Derived from OpenRouter ID "${orHit.id}".`,
      });
      continue;
    }

    if (mdHit?.provider && PROVIDER_PREFIX_TO_CREATOR[mdHit.provider.toLowerCase()]) {
      const prop = canonicalizeViaLookup(
        PROVIDER_PREFIX_TO_CREATOR[mdHit.provider.toLowerCase()],
        lookupByLower
      );
      items.push({
        sheetRowNumber: row.sheetRowNumber,
        displayName: row.displayName,
        currentValue: cur,
        proposedValue: prop,
        status: 'missing',
        confidence: 'medium',
        source: 'models_dev',
        evidenceUrl: 'https://models.dev/',
        reasonDe: `Aus models.dev-Provider „${mdHit.provider}“ abgeleitet.`,
        reasonEn: `Derived from models.dev provider "${mdHit.provider}".`,
      });
      continue;
    }

    unresolved.push(row);
  }

  for (const row of unresolved) {
    items.push({
      sheetRowNumber: row.sheetRowNumber,
      displayName: row.displayName,
      currentValue: '',
      proposedValue: '',
      status: 'unverified',
      confidence: 'low',
      source: 'sheet_lookup',
      reasonDe: 'Kein Hersteller in OpenRouter oder models.dev gefunden.',
      reasonEn: 'No creator found in OpenRouter or models.dev.',
    });
  }

  items.sort((a, b) => a.sheetRowNumber - b.sheetRowNumber);
  return buildResponse('model_creator', items, false);
}

export async function auditColumnMetadata(
  kind: MetadataAuditKind,
  rows: MetadataAuditInputRow[],
  lookupCompanies: string[] = []
): Promise<MetadataAuditResponse> {
  const deadlineMs = Date.now() + METADATA_AUDIT_DEADLINE_MS;
  switch (kind) {
    case 'release_date':
      return auditReleaseDates(rows, deadlineMs);
    case 'api_link':
      return auditApiLinks(rows);
    case 'model_creator':
      return auditModelCreators(rows, lookupCompanies);
  }
}

export async function auditBasicsCombined(
  rows: BasicsAuditRequestRow[],
  lookupCompanies: string[] = []
): Promise<BasicsAuditResponse> {
  const deadlineMs = Date.now() + METADATA_AUDIT_DEADLINE_MS;
  const releaseRows: MetadataAuditInputRow[] = [];
  const creatorRows: MetadataAuditInputRow[] = [];
  const apiLinkRows: MetadataAuditInputRow[] = [];

  for (const row of rows) {
    const requested = Array.isArray(row.requestedKinds) ? row.requestedKinds : [];
    const base = {
      sheetRowNumber: row.sheetRowNumber,
      displayName: row.displayName,
      companyName: row.companyName,
      releaseDate: row.releaseDate,
      aaModelName: row.aaModelName,
      apiModelName: row.apiModelName,
      apiLink: row.apiLink,
      chatLink: row.chatLink,
      openWeights: row.openWeights,
    };
    if (requested.includes('release_date')) {
      releaseRows.push({
        ...base,
        currentValue: row.currentReleaseDate ?? row.releaseDate ?? '',
      });
    }
    if (requested.includes('model_creator')) {
      creatorRows.push({
        ...base,
        currentValue: row.currentModelCreator ?? row.companyName ?? '',
      });
    }
    if (requested.includes('api_link')) {
      apiLinkRows.push({
        ...base,
        currentValue: row.currentApiLink ?? row.apiLink ?? '',
      });
    }
  }

  const [catalog, aaModels] = await Promise.all([
    getSharedExternalCatalogs(),
    releaseRows.length > 0 ? getAaModelsSafe() : Promise.resolve([] as AaLeaderboardModel[]),
  ]);

  const resultsByKind: Partial<Record<BasicsColumnKind, MetadataAuditResponse>> = {};
  const tasks: Array<Promise<void>> = [];

  if (releaseRows.length > 0) {
    tasks.push(
      auditReleaseDates(releaseRows, deadlineMs, { catalog, aaModels }).then((res) => {
        resultsByKind.release_date = res;
      })
    );
  }
  if (creatorRows.length > 0) {
    tasks.push(
      auditModelCreators(creatorRows, lookupCompanies, catalog).then((res) => {
        resultsByKind.model_creator = res;
      })
    );
  }
  if (apiLinkRows.length > 0) {
    tasks.push(
      auditApiLinks(apiLinkRows, catalog).then((res) => {
        resultsByKind.api_link = res;
      })
    );
  }

  await Promise.all(tasks);

  return {
    checkedAt: new Date().toISOString(),
    totalRows: rows.length,
    resultsByKind,
  };
}
