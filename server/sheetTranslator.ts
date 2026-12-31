import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { type GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { writeFileAtomic } from './utils/atomicFileWrite.ts';
import {
  areAllGeminiModelsCoolingDown,
  FREE_TIER_GEMINI_MODELS,
  getOptionalGeminiClient as getGeminiClient,
  isGeminiModelCoolingDown,
  isGeminiRateLimitError,
  markGeminiModelRateLimited,
} from './utils/geminiPolicy.ts';
import { readJsonCacheFile } from './utils/monitorBase.ts';

const CACHE_FILE_PATH = path.join(os.tmpdir(), 'science-iq-weekly-translations-v4.json');
const REPO_SNAPSHOT_PATH = path.resolve(process.cwd(), 'src/data/sheetTranslationSnapshot.json');
const WEEKLY_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Heuristic guard ensuring translated German prose actually contains German
 * instead of an untranslated English passthrough from an LLM glitch.
 */
export function looksLikeGermanText(text: string | undefined, sourceEn?: string): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;
  const srcTrimmed = (sourceEn || '').trim();
  if (srcTrimmed.length > 40 && trimmed.toLowerCase() === srcTrimmed.toLowerCase()) {
    return false;
  }
  if (trimmed.length < 80) return true;

  const withoutUrls = trimmed.replace(/https?:\/\/\S+/gi, ' ');
  const deWords =
    withoutUrls.match(
      /\b(der|die|das|und|ist|sind|für|mit|auf|nicht|wird|werden|ein|eine|einer|einem|einen|oder|auch|sich|bei|wie|über|dass|durch|nur|noch|aber|wenn|als|von|zu|zum|zur|dieser|diese|dieses|welche|welcher|können|kann|sowie|jedoch)\b/gi
    )?.length ?? 0;
  const umlauts = withoutUrls.match(/[äöüßÄÖÜ]/g)?.length ?? 0;
  const enWords =
    withoutUrls.match(
      /\b(the|and|is|are|for|with|this|that|from|which|have|has|not|can|more|than|into|only|also|about|because|however|while|when|where|their|these|those|they|your|you|above|below|measured|scores)\b/gi
    )?.length ?? 0;

  const deSignal = deWords + umlauts * 0.4;
  return deSignal >= 4 && deSignal >= enWords * 1.15;
}

function isTranslatedCacheUsable(
  translated: TranslatedSheetContent | undefined,
  sourceC34?: string
): boolean {
  if (!translated?.titleDe) return false;
  if (translated.section1ContentDe && !looksLikeGermanText(translated.section1ContentDe, sourceC34)) {
    return false;
  }
  if (translated.subtitleDe && translated.subtitleDe.length > 80 && !looksLikeGermanText(translated.subtitleDe)) {
    return false;
  }
  return true;
}

export interface SheetTranslationPayload {
  a1: string;
  c1: string;
  categoryNames: string[];
  compositeScoreNames?: string[];
  retiredCategoryNames?: string[];
  b34: string;
  c34: string;
  n34: string;
  o34: string;
}

export interface TranslatedSheetContent {
  titleDe: string;
  subtitleDe: string;
  categoryNamesDe: string[];
  compositeScoreNamesDe?: string[];
  retiredCategoryNamesDe?: string[];
  section1TitleDe: string;
  section1ContentDe: string;
  section2TitleDe: string;
  section2ContentDe: string;
  section2ContentEn: string;
}

interface PersistedTranslationCache {
  translatedAt: string;
  sourceHash?: string;
  translated: TranslatedSheetContent;
}

let inMemoryCache: PersistedTranslationCache | null = null;
let inFlightTranslation: Promise<PersistedTranslationCache | null> | null = null;

async function readCacheFile(filePath: string): Promise<PersistedTranslationCache | null> {
  const parsed = await readJsonCacheFile<PersistedTranslationCache>(filePath);
  if (!parsed?.translatedAt || !isTranslatedCacheUsable(parsed.translated)) {
    return null;
  }
  return parsed;
}

async function readCache(): Promise<PersistedTranslationCache | null> {
  if (inMemoryCache && isTranslatedCacheUsable(inMemoryCache.translated)) {
    return inMemoryCache;
  }
  const parsed = (await readCacheFile(CACHE_FILE_PATH)) || (await readCacheFile(REPO_SNAPSHOT_PATH));
  if (parsed) {
    inMemoryCache = parsed;
    return parsed;
  }
  return null;
}

async function writeCache(cache: PersistedTranslationCache): Promise<void> {
  inMemoryCache = cache;
  const serialized = JSON.stringify(cache, null, 2) + '\n';
  try {
    await writeFileAtomic(CACHE_FILE_PATH, serialized);
  } catch (err) {
    console.warn('Could not persist weekly sheet translation cache:', err);
  }
  // Also mirror into src/data/sheetTranslationSnapshot.json so static builds (GitHub Pages)
  // automatically receive the latest Gemini backend translations when synced to GitHub.
  try {
    await fs.access(path.dirname(REPO_SNAPSHOT_PATH));
    await writeFileAtomic(REPO_SNAPSHOT_PATH, serialized);
  } catch {
    // Ignore on read-only production filesystems
  }
}

function computePayloadHash(payload: SheetTranslationPayload): string {
  return crypto
    .createHash('sha256')
    .update(JSON.stringify(payload))
    .digest('hex')
    .slice(0, 16);
}

function isCacheFreshWeekly(cache: PersistedTranslationCache | null, sourceHash: string): boolean {
  if (!cache?.translatedAt) return false;
  if (cache.sourceHash && cache.sourceHash !== sourceHash) return false;
  const ts = new Date(cache.translatedAt).getTime();
  if (!Number.isFinite(ts)) return false;
  return Date.now() - ts < WEEKLY_INTERVAL_MS;
}

function normalizeTranslatedTitleDe(sourceA1: string, titleDe: string): string {
  if (/^\s*AI\s+for\s+Science\s*$/i.test(sourceA1)) {
    return 'KI für die Wissenschaft';
  }
  if (/^\s*Science[\s-]+IQ\s+of\s+AI\s*\/\s*Chat[bB]ots\s*:\s*An\s+Interactive\s+Info[\s-]*Graph\s*$/i.test(sourceA1)) {
    return 'Wissenschaftlicher IQ von KI bzw. Chatbots: Eine Interaktive Infografik';
  }
  return titleDe;
}

function normalizeSection1TitleDe(sourceB34: string, section1TitleDe: string): string {
  if (/^\s*how\s+to\s+read\s+this\s*$/i.test(sourceB34 || '')) {
    return 'Lesehilfe';
  }
  return section1TitleDe;
}

export async function getOrRefreshWeeklyTranslation(
  payload: SheetTranslationPayload,
  force = false,
  allowWriteAndAi = false
): Promise<{
  available: boolean;
  translatedAt: string | null;
  translation: TranslatedSheetContent | null;
}> {
  const sourceHash = computePayloadHash(payload);
  const cached = await readCache();
  if (!force && isCacheFreshWeekly(cached, sourceHash)) {
    return {
      available: true,
      translatedAt: cached!.translatedAt,
      translation: {
        ...cached!.translated,
        titleDe: normalizeTranslatedTitleDe(payload.a1, cached!.translated.titleDe),
        section1TitleDe: normalizeSection1TitleDe(payload.b34, cached!.translated.section1TitleDe),
      },
    };
  }

  // Unauthenticated callers can always read the server's cached translation,
  // but must never trigger Gemini API calls or overwrite global caches/snapshots.
  if (!allowWriteAndAi) {
    return {
      available: Boolean(cached?.translated),
      translatedAt: cached?.translatedAt ?? null,
      translation: cached?.translated
        ? {
            ...cached.translated,
            titleDe: normalizeTranslatedTitleDe(payload.a1, cached.translated.titleDe),
            section1TitleDe: normalizeSection1TitleDe(payload.b34, cached.translated.section1TitleDe),
          }
        : null,
    };
  }

  const ai = getGeminiClient();
  if (!ai || areAllGeminiModelsCoolingDown(FREE_TIER_GEMINI_MODELS)) {
    return {
      available: Boolean(cached?.translated),
      translatedAt: cached?.translatedAt ?? null,
      translation: cached?.translated
        ? {
            ...cached.translated,
            titleDe: normalizeTranslatedTitleDe(payload.a1, cached.translated.titleDe),
            section1TitleDe: normalizeSection1TitleDe(payload.b34, cached.translated.section1TitleDe),
          }
        : null,
    };
  }

  if (inFlightTranslation) {
    const result = await inFlightTranslation;
    return {
      available: Boolean(result?.translated),
      translatedAt: result?.translatedAt ?? null,
      translation: result?.translated ?? null,
    };
  }

  inFlightTranslation = (async () => {
    try {
      const prompt = `Translate the following spreadsheet header, category labels, and explanatory notes for a scientific AI chatbot benchmark dashboard.

RULES:
1. Translate a1, c1, categoryNames (exact same array length: ${payload.categoryNames.length}; prefer concise established German dashboard labels like "IQ-Punktzahl", "Faktentreue", "Faktenwissen", "Integrität & Ehrlichkeit", "Diagnostik", "Datenanalyse", "Experimentieren & Engineering", "Wirtschaft & Recht", "Diagrammanalyse"), compositeScoreNames (exact same array length: ${(payload.compositeScoreNames || []).length}, concise German slider label like "Finale Punktzahl"), retiredCategoryNames (exact same array length: ${(payload.retiredCategoryNames || []).length}), b34, c34, and n34 from English into clear, natural, idiomatic German without unnecessary Denglisch/Anglicisms. ALWAYS translate English "Score"/"Scores" as "Punktzahl"/"Punktzahlen" (never "Score"/"Gesamt-Score"), and translate "Final Score"/"NEW Score" as "Finale Punktzahl". Prefer natural German equivalents over Denglisch (e.g., "Denkschritte"/"Gedankengänge" instead of "Reasoning-Ketten", "Schlussfolgern"/"logisches Denken" instead of "Reasoning", "Arbeitsabläufe" instead of "Workflows", "Veröffentlichung" instead of "Release", "Schaltfläche" instead of "Button", "Zeitreihe" for Timeline). If a1 is "AI For Science", translate titleDe verbatim as "KI für die Wissenschaft". If a1 is "Science IQ of AI / Chatbots: An Interactive Info Graph", translate titleDe verbatim as "Wissenschaftlicher IQ von KI bzw. Chatbots: Eine Interaktive Infografik". If b34 is "How to read this", translate section1TitleDe verbatim as "Lesehilfe".
2. CRITICAL: section1ContentDe MUST be translated completely from English into German. NEVER copy the English source text of c34 verbatim into section1ContentDe.
3. For o34: keep/ensure a natural German version in section2ContentDe (if o34 is already German, keep it verbatim without rewriting/shortening it), AND provide a natural English translation in section2ContentEn (if o34 is already English, keep it verbatim).
4. CRITICAL STRUCTURE PRESERVATION for c34 and o34:
   - Keep ALL line breaks, dashed divider lines ("---" / "------------------"), and "- " bullet prefixes intact.
   - Keep every URL (https://..., http://...) completely unchanged.
   - Keep recognizable label/column cues before ":" on bullet lines in c34 (e.g., "- IQ:", "- Faktentreue:", "- Faktenwissen:", "- Integrität / Anti-Arroganz:", "- Diagnostik:", "- Datenanalyse:", "- Experimentieren & Engineering:", "- Wirtschaft & Recht:", "- Diagrammanalyse:", "- SimpleBench:", "- Finale Punktzahl:", "- Storyline:", "- Gegenwart:", "- Zeitreihe:").
   - Do not summarize or omit any paragraphs, bullet points, or links.

INPUT DATA (JSON):
${JSON.stringify(payload, null, 2)}`;

      const runTranslationModel = async (model: string, useThinking: boolean) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...(useThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                titleDe: { type: Type.STRING },
                subtitleDe: { type: Type.STRING },
                categoryNamesDe: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                compositeScoreNamesDe: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                retiredCategoryNamesDe: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                section1TitleDe: { type: Type.STRING },
                section1ContentDe: { type: Type.STRING },
                section2TitleDe: { type: Type.STRING },
                section2ContentDe: { type: Type.STRING },
                section2ContentEn: { type: Type.STRING },
              },
              required: [
                'titleDe',
                'subtitleDe',
                'categoryNamesDe',
                'compositeScoreNamesDe',
                'retiredCategoryNamesDe',
                'section1TitleDe',
                'section1ContentDe',
                'section2TitleDe',
                'section2ContentDe',
                'section2ContentEn',
              ],
            },
          },
        });

      const translationAttempts: Array<{ model: string; useThinking: boolean; delayMs: number }> = [
        { model: 'gemini-helium', useThinking: true, delayMs: 0 },
        { model: 'gemini-4-hydrogen', useThinking: true, delayMs: 1200 },
      ];

      let parsed: TranslatedSheetContent | null = null;
      let lastTranslationErr: unknown;
      for (const attempt of translationAttempts) {
        if (isGeminiModelCoolingDown(attempt.model)) continue;
        if (attempt.delayMs > 0) {
          await new Promise((r) => setTimeout(r, attempt.delayMs));
        }
        try {
          const response = await runTranslationModel(attempt.model, attempt.useThinking);
          const rawJson = (response.text || '').trim();
          if (!rawJson) continue;
          const candidate = JSON.parse(rawJson) as TranslatedSheetContent;
          if (
            !candidate.titleDe ||
            !Array.isArray(candidate.categoryNamesDe) ||
            candidate.categoryNamesDe.length !== payload.categoryNames.length ||
            !isTranslatedCacheUsable(candidate, payload.c34)
          ) {
            console.warn(
              `[SheetTranslator] Rejecting invalid/untranslated response from ${attempt.model}; trying fallback model.`
            );
            continue;
          }
          parsed = candidate;
          break;
        } catch (err) {
          lastTranslationErr = err;
          if (isGeminiRateLimitError(err)) {
            markGeminiModelRateLimited(attempt.model, err);
            continue;
          }
          const msg = err instanceof Error ? err.message : String(err || '');
          if (!/503|UNAVAILABLE|high demand|overloaded|500|404/i.test(msg)) {
            throw err;
          }
        }
      }
      if (!parsed) {
        if (lastTranslationErr) throw lastTranslationErr;
        return cached;
      }

      parsed.titleDe = normalizeTranslatedTitleDe(payload.a1, parsed.titleDe);
      parsed.section1TitleDe = normalizeSection1TitleDe(payload.b34, parsed.section1TitleDe);

      const nextCache: PersistedTranslationCache = {
        translatedAt: new Date().toISOString(),
        sourceHash,
        translated: parsed,
      };
      await writeCache(nextCache);
      return nextCache;
    } catch (err) {
      if (isGeminiRateLimitError(err)) {
        console.info('[SheetTranslator] Weekly sheet translation paused (Gemini quota/rate limit) – using cache.');
      } else {
        console.warn('Weekly sheet translation skipped/failed:', err instanceof Error ? err.message : err);
      }
      return cached;
    } finally {
      inFlightTranslation = null;
    }
  })();

  const finalResult = await inFlightTranslation;
  return {
    available: Boolean(finalResult?.translated),
    translatedAt: finalResult?.translatedAt ?? null,
    translation: finalResult?.translated ?? null,
  };
}

const LAB_TIERS_CACHE_FILE_PATH = path.join(os.tmpdir(), 'science-iq-lab-tiers-en-v1.json');
const REPO_LAB_TIERS_SNAPSHOT_PATH = path.resolve(
  process.cwd(),
  'src/data/labTiersTranslationSnapshot.json'
);

interface PersistedLabTiersCache {
  translatedAt: string;
  sourceHash: string;
  sources?: Record<string, string>;
  translations: Record<string, string>;
}

let inMemoryLabTiersCache: PersistedLabTiersCache | null = null;
let inFlightLabTiersTranslation: Promise<PersistedLabTiersCache | null> | null = null;

async function readLabTiersCacheFile(filePath: string): Promise<PersistedLabTiersCache | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as PersistedLabTiersCache;
    if (
      parsed &&
      parsed.sourceHash &&
      parsed.translations &&
      typeof parsed.translations === 'object' &&
      Object.keys(parsed.translations).length > 0
    ) {
      return parsed;
    }
  } catch {
    // Cache file may not exist yet
  }
  return null;
}

async function readLabTiersCache(): Promise<PersistedLabTiersCache | null> {
  if (inMemoryLabTiersCache) return inMemoryLabTiersCache;
  const parsed =
    (await readLabTiersCacheFile(LAB_TIERS_CACHE_FILE_PATH)) ||
    (await readLabTiersCacheFile(REPO_LAB_TIERS_SNAPSHOT_PATH));
  if (parsed) {
    inMemoryLabTiersCache = parsed;
    return parsed;
  }
  return null;
}

async function writeLabTiersCache(cache: PersistedLabTiersCache): Promise<void> {
  inMemoryLabTiersCache = cache;
  const serialized = JSON.stringify(cache, null, 2) + '\n';
  try {
    await writeFileAtomic(LAB_TIERS_CACHE_FILE_PATH, serialized);
  } catch (err) {
    console.warn('Could not persist lab tiers EN translation cache:', err);
  }
  try {
    await fs.access(path.dirname(REPO_LAB_TIERS_SNAPSHOT_PATH));
    await writeFileAtomic(REPO_LAB_TIERS_SNAPSHOT_PATH, serialized);
  } catch {
    // Ignore on read-only production filesystems
  }
}

export async function getOrRefreshLabTiersEnTranslation(
  entries: Record<string, string>,
  allowWriteAndAi = false
): Promise<{
  available: boolean;
  translatedAt: string | null;
  translations: Record<string, string>;
}> {
  const normalizedKeys = Object.keys(entries)
    .filter((k) => typeof entries[k] === 'string' && entries[k].trim().length > 0)
    .sort();
  if (normalizedKeys.length === 0) {
    return { available: true, translatedAt: null, translations: {} };
  }

  const normalizedSources: Record<string, string> = {};
  const orderedEntries: Array<{ id: string; text: string }> = normalizedKeys.map((id) => {
    const text = entries[id].trim();
    normalizedSources[id] = text;
    return { id, text };
  });

  const sourceHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(orderedEntries))
    .digest('hex')
    .slice(0, 16);

  const cached = await readLabTiersCache();
  if (
    cached &&
    cached.sourceHash === sourceHash &&
    Number.isFinite(new Date(cached.translatedAt).getTime()) &&
    Date.now() - new Date(cached.translatedAt).getTime() < WEEKLY_INTERVAL_MS
  ) {
    return {
      available: true,
      translatedAt: cached.translatedAt,
      translations: cached.translations,
    };
  }

  if (!allowWriteAndAi) {
    return {
      available: Boolean(cached?.translations && Object.keys(cached.translations).length > 0),
      translatedAt: cached?.translatedAt ?? null,
      translations: cached?.translations ?? {},
    };
  }

  // Reuse unchanged translations from cache without calling Gemini again
  const reusedTranslations: Record<string, string> = {};
  const entriesToTranslate: Array<{ id: string; text: string }> = [];
  for (const entry of orderedEntries) {
    const cachedEn = cached?.translations?.[entry.id];
    const cachedSrc = cached?.sources?.[entry.id];
    if (cachedEn && cachedSrc === entry.text) {
      reusedTranslations[entry.id] = cachedEn;
    } else {
      entriesToTranslate.push(entry);
    }
  }

  if (entriesToTranslate.length === 0) {
    const nextCache: PersistedLabTiersCache = {
      translatedAt: new Date().toISOString(),
      sourceHash,
      sources: normalizedSources,
      translations: reusedTranslations,
    };
    await writeLabTiersCache(nextCache);
    return {
      available: true,
      translatedAt: nextCache.translatedAt,
      translations: nextCache.translations,
    };
  }

  const ai = getGeminiClient();
  if (!ai || areAllGeminiModelsCoolingDown(FREE_TIER_GEMINI_MODELS)) {
    return {
      available: Object.keys(reusedTranslations).length > 0 || Boolean(cached?.translations),
      translatedAt: cached?.translatedAt ?? null,
      translations:
        Object.keys(reusedTranslations).length > 0
          ? reusedTranslations
          : cached?.translations ?? {},
    };
  }

  if (inFlightLabTiersTranslation) {
    const res = await inFlightLabTiersTranslation;
    return {
      available: Boolean(res?.translations),
      translatedAt: res?.translatedAt ?? null,
      translations: res?.translations ?? {},
    };
  }

  inFlightLabTiersTranslation = (async () => {
    try {
      const prompt = `Translate the following German AI lab subscription-tier and API-billing summary strings into concise, natural English.

RULES:
1. Keep every product name, tier name, model name, domain/URL (e.g. build.nvidia.com, chat.qwen.ai, api.meta.ai, JASP, Hydrogen, Claude Console, Qoder), and pipe separator ("|") intact.
2. Do not omit, shorten, or summarize any details—every clause in each entry must be fully translated.
3. Keep the exact same "id" for each item.

INPUT (JSON):
${JSON.stringify(entriesToTranslate, null, 2)}`;

      const runModel = async (model: string, useThinking: boolean) =>
        ai.models.generateContent({
          model,
          contents: prompt,
          config: {
            ...(useThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                items: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      id: { type: Type.STRING },
                      en: { type: Type.STRING },
                    },
                    required: ['id', 'en'],
                  },
                },
              },
              required: ['items'],
            },
          },
        });

      const attempts: Array<{ model: string; useThinking: boolean; delayMs: number }> = [
        { model: 'gemini-helium', useThinking: true, delayMs: 0 },
        { model: 'gemini-4-hydrogen', useThinking: true, delayMs: 1000 },
      ];

      let response;
      let lastErr: unknown;
      for (const attempt of attempts) {
        if (isGeminiModelCoolingDown(attempt.model)) continue;
        if (attempt.delayMs > 0) {
          await new Promise((r) => setTimeout(r, attempt.delayMs));
        }
        try {
          response = await runModel(attempt.model, attempt.useThinking);
          break;
        } catch (err) {
          lastErr = err;
          if (isGeminiRateLimitError(err)) {
            markGeminiModelRateLimited(attempt.model, err);
            continue;
          }
          const msg = err instanceof Error ? err.message : String(err || '');
          if (!/503|UNAVAILABLE|high demand|overloaded|500|404/i.test(msg)) {
            throw err;
          }
        }
      }
      if (!response) {
        if (lastErr) throw lastErr;
        return cached;
      }

      const rawJson = (response.text || '').trim();
      if (!rawJson) return cached;

      const parsed = JSON.parse(rawJson) as { items?: Array<{ id?: string; en?: string }> };
      if (!Array.isArray(parsed.items)) return cached;

      const translations: Record<string, string> = { ...reusedTranslations };
      for (const item of parsed.items) {
        if (item?.id && typeof item.en === 'string' && item.en.trim()) {
          translations[item.id] = item.en.trim();
        }
      }
      if (Object.keys(translations).length === 0) return cached;

      const nextCache: PersistedLabTiersCache = {
        translatedAt: new Date().toISOString(),
        sourceHash,
        sources: normalizedSources,
        translations,
      };
      await writeLabTiersCache(nextCache);
      return nextCache;
    } catch (err) {
      if (isGeminiRateLimitError(err)) {
        console.info('[SheetTranslator] Lab tiers EN translation paused (Gemini quota/rate limit) – using cache.');
      } else {
        console.warn('Lab tiers EN translation skipped/failed:', err instanceof Error ? err.message : err);
      }
      return cached;
    } finally {
      inFlightLabTiersTranslation = null;
    }
  })();

  const finalResult = await inFlightLabTiersTranslation;
  return {
    available: Boolean(finalResult?.translations),
    translatedAt: finalResult?.translatedAt ?? null,
    translations: finalResult?.translations ?? {},
  };
}

export interface StorylineTranslationEntry {
  de: string;
  en: string;
}

export type StorylineTranslationMap = Record<string, StorylineTranslationEntry>;

const STORYLINES_CACHE_FILE_PATH = path.join(os.tmpdir(), 'science-iq-weekly-storylines-v1.json');
const REPO_STORYLINES_SNAPSHOT_PATH = path.resolve(
  process.cwd(),
  'src/data/storylinesTranslationSnapshot.json'
);
const STORYLINES_BATCH_SIZE = 80;

interface PersistedStorylinesCache {
  translatedAt: string;
  sourceHash: string;
  translations: StorylineTranslationMap;
}

let inMemoryStorylinesCache: PersistedStorylinesCache | null = null;
let inFlightStorylinesTranslation: Promise<PersistedStorylinesCache | null> | null = null;

async function readStorylinesCacheFile(filePath: string): Promise<PersistedStorylinesCache | null> {
  try {
    const raw = await fs.readFile(filePath, 'utf-8');
    const parsed = JSON.parse(raw) as PersistedStorylinesCache;
    if (
      parsed &&
      parsed.translations &&
      typeof parsed.translations === 'object' &&
      Object.keys(parsed.translations).length > 0
    ) {
      return parsed;
    }
  } catch {
    // Cache file may not exist yet
  }
  return null;
}

async function readStorylinesCache(): Promise<PersistedStorylinesCache | null> {
  if (inMemoryStorylinesCache) return inMemoryStorylinesCache;
  const parsed =
    (await readStorylinesCacheFile(STORYLINES_CACHE_FILE_PATH)) ||
    (await readStorylinesCacheFile(REPO_STORYLINES_SNAPSHOT_PATH));
  if (parsed) {
    inMemoryStorylinesCache = parsed;
    return parsed;
  }
  return null;
}

async function writeStorylinesCache(cache: PersistedStorylinesCache): Promise<void> {
  inMemoryStorylinesCache = cache;
  const serialized = JSON.stringify(cache, null, 2) + '\n';
  try {
    await writeFileAtomic(STORYLINES_CACHE_FILE_PATH, serialized);
  } catch (err) {
    console.warn('Could not persist weekly storyline translation cache:', err);
  }
  try {
    await fs.access(path.dirname(REPO_STORYLINES_SNAPSHOT_PATH));
    await writeFileAtomic(REPO_STORYLINES_SNAPSHOT_PATH, serialized);
  } catch {
    // Ignore on read-only production filesystems
  }
}

async function translateStorylineBatch(
  ai: GoogleGenAI,
  batch: Array<{ id: number; text: string }>
): Promise<StorylineTranslationMap> {
  const prompt = `Translate the following short commentary/storyline notes for an AI chatbot benchmark ranking table into concise, natural German ("de") and natural English ("en").

RULES:
1. Keep the punchy, informal-factual editorial tone and approximate brevity of each comment. Do not pad or explain.
2. For "de": translate English (or mixed-language) comments into idiomatic German. If an entry is already purely German, preserve its meaning and tone naturally in German. Translate "+free JASP API use" consistently as "+ kostenlose JASP-API-Nutzung".
3. For "en": if an entry is already natural English, keep it verbatim (fixing only glaring typos). If an entry is German or mixed German/English, translate it into concise, natural English.
4. Keep model names, company names, abbreviations, numbers, symbols, and emoticons (e.g., GPT, Claude, Gemini, Opus, Sonnet, GLM, Kimi, Qwen, JASP, VRAM, OpenWeight, AI Studio, :P) intact.
5. Preserve the exact numeric "id" for every item.

INPUT (JSON):
${JSON.stringify(batch, null, 2)}`;

  const runModel = async (model: string, useThinking: boolean) =>
    ai.models.generateContent({
      model,
      contents: prompt,
      config: {
        ...(useThinking ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            items: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.INTEGER },
                  de: { type: Type.STRING },
                  en: { type: Type.STRING },
                },
                required: ['id', 'de', 'en'],
              },
            },
          },
          required: ['items'],
        },
      },
    });

  const attempts: Array<{ model: string; useThinking: boolean; delayMs: number }> = [
    { model: 'gemini-helium', useThinking: true, delayMs: 0 },
    { model: 'gemini-4-hydrogen', useThinking: true, delayMs: 1000 },
  ];

  let response;
  let lastErr: unknown;
  for (const attempt of attempts) {
    if (isGeminiModelCoolingDown(attempt.model)) continue;
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
    }
    try {
      response = await runModel(attempt.model, attempt.useThinking);
      break;
    } catch (err) {
      lastErr = err;
      if (isGeminiRateLimitError(err)) {
        markGeminiModelRateLimited(attempt.model, err);
        continue;
      }
      const msg = err instanceof Error ? err.message : String(err || '');
      if (!/503|UNAVAILABLE|high demand|overloaded|500|404/i.test(msg)) {
        throw err;
      }
    }
  }
  if (!response) {
    if (lastErr) throw lastErr;
    throw new Error('All Gemini models are currently cooling down due to rate limits.');
  }

  const rawJson = (response.text || '').trim();
  if (!rawJson) return {};

  const parsed = JSON.parse(rawJson) as {
    items?: Array<{ id?: number; de?: string; en?: string }>;
  };
  if (!Array.isArray(parsed.items)) return {};

  const byId = new Map<number, string>(batch.map((b) => [b.id, b.text]));
  const result: StorylineTranslationMap = {};
  for (const item of parsed.items) {
    if (typeof item?.id !== 'number') continue;
    const sourceText = byId.get(item.id);
    if (!sourceText) continue;
    const de = typeof item.de === 'string' ? item.de.trim() : '';
    const en = typeof item.en === 'string' ? item.en.trim() : '';
    if (de || en) {
      result[sourceText] = {
        de: de || sourceText,
        en: en || sourceText,
      };
    }
  }
  return result;
}

export async function getOrRefreshStorylinesTranslation(
  storylines: string[],
  force = false,
  allowWriteAndAi = false
): Promise<{
  available: boolean;
  complete: boolean;
  translatedAt: string | null;
  translations: StorylineTranslationMap;
}> {
  const orderedUnique = Array.from(
    new Set(
      storylines
        .map((s) => (typeof s === 'string' ? s.trim() : ''))
        .filter((s) => s.length > 0)
    )
  ).sort();

  if (orderedUnique.length === 0) {
    return { available: true, complete: true, translatedAt: null, translations: {} };
  }

  const sourceHash = crypto
    .createHash('sha256')
    .update(JSON.stringify(orderedUnique))
    .digest('hex')
    .slice(0, 16);

  const cached = await readStorylinesCache();
  const cachedTs = cached?.translatedAt ? new Date(cached.translatedAt).getTime() : NaN;
  const isWithinWeeklyWindow =
    Number.isFinite(cachedTs) && Date.now() - cachedTs < WEEKLY_INTERVAL_MS;
  const cachedMap = cached?.translations ?? {};
  const allCoveredInCache = orderedUnique.every((text) => Boolean(cachedMap[text]?.de));

  // Fresh weekly cache matching the exact live storylines
  if (!force && isWithinWeeklyWindow && cached?.sourceHash === sourceHash && allCoveredInCache) {
    return {
      available: true,
      complete: true,
      translatedAt: cached.translatedAt,
      translations: cachedMap,
    };
  }

  // Unauthenticated callers can always read cached translations without invoking Gemini
  if (!allowWriteAndAi) {
    return {
      available: Object.keys(cachedMap).length > 0,
      complete: isWithinWeeklyWindow && allCoveredInCache,
      translatedAt: cached?.translatedAt ?? null,
      translations: cachedMap,
    };
  }

  // Incremental translation: existing identical storyline entries are already immutable,
  // so unless `force` is requested, never wipe/re-translate all ~400 existing storylines every 7 days.
  const toTranslate = force
    ? orderedUnique
    : orderedUnique.filter((text) => !cachedMap[text]?.de);

  if (toTranslate.length === 0) {
    const refreshedCache: PersistedStorylinesCache = {
      translatedAt: new Date().toISOString(),
      sourceHash,
      translations: { ...cachedMap },
    };
    await writeStorylinesCache(refreshedCache);
    return {
      available: true,
      complete: true,
      translatedAt: refreshedCache.translatedAt,
      translations: refreshedCache.translations,
    };
  }

  const ai = getGeminiClient();
  if (!ai || areAllGeminiModelsCoolingDown(FREE_TIER_GEMINI_MODELS)) {
    return {
      available: Object.keys(cachedMap).length > 0,
      complete: false,
      translatedAt: cached?.translatedAt ?? null,
      translations: cachedMap,
    };
  }

  if (inFlightStorylinesTranslation) {
    const res = await inFlightStorylinesTranslation;
    const map = res?.translations ?? {};
    return {
      available: Object.keys(map).length > 0,
      complete: orderedUnique.every((text) => Boolean(map[text]?.de)),
      translatedAt: res?.translatedAt ?? null,
      translations: map,
    };
  }

  inFlightStorylinesTranslation = (async () => {
    const merged: StorylineTranslationMap = {};
    if (!force) {
      for (const text of Object.keys(cachedMap)) {
        if (cachedMap[text]?.de) {
          merged[text] = cachedMap[text];
        }
      }
    }
    let addedCount = 0;

    try {
      for (let i = 0; i < toTranslate.length; i += STORYLINES_BATCH_SIZE) {
        if (areAllGeminiModelsCoolingDown(FREE_TIER_GEMINI_MODELS)) {
          break;
        }
        const slice = toTranslate.slice(i, i + STORYLINES_BATCH_SIZE);
        const batchPayload = slice.map((text, idx) => ({ id: i + idx, text }));
        const batchTranslations = await translateStorylineBatch(ai, batchPayload);
        const keys = Object.keys(batchTranslations);
        if (keys.length > 0) {
          Object.assign(merged, batchTranslations);
          addedCount += keys.length;
        }
      }

      if (Object.keys(merged).length === 0) {
        return cached;
      }

      const nowComplete = orderedUnique.every((text) => Boolean(merged[text]?.de));
      const nextCache: PersistedStorylinesCache = {
        translatedAt:
          nowComplete || !cached?.translatedAt ? new Date().toISOString() : cached.translatedAt,
        sourceHash: nowComplete ? sourceHash : cached?.sourceHash || sourceHash,
        translations: merged,
      };
      await writeStorylinesCache(nextCache);
      return nextCache;
    } catch (err) {
      if (addedCount > 0) {
        const partialCache: PersistedStorylinesCache = {
          translatedAt: cached?.translatedAt || new Date().toISOString(),
          sourceHash: cached?.sourceHash || sourceHash,
          translations: merged,
        };
        await writeStorylinesCache(partialCache);
      }
      if (isGeminiRateLimitError(err)) {
        console.info(
          '[SheetTranslator] Storyline translation paused (Gemini quota/rate limit) – using cache.'
        );
      } else {
        console.warn(
          'Weekly storyline translation skipped/failed:',
          err instanceof Error ? err.message : err
        );
      }
      return addedCount > 0 ? await readStorylinesCache() : cached;
    } finally {
      inFlightStorylinesTranslation = null;
    }
  })();

  const finalResult = await inFlightStorylinesTranslation;
  const finalMap = finalResult?.translations ?? {};
  return {
    available: Object.keys(finalMap).length > 0,
    complete: orderedUnique.every((text) => Boolean(finalMap[text]?.de)),
    translatedAt: finalResult?.translatedAt ?? null,
    translations: finalMap,
  };
}


