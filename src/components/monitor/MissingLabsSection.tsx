import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  Building2,
  ChevronDown,
  ChevronRight,
  EyeOff,
  Loader2,
  RotateCcw,
  Save,
  X,
} from 'lucide-react';
import { CheckerRunButton, CheckerSourcesBar } from './CheckerRowPrimitives';
import { LabEntry, ModelRecord, SheetColumnLayout } from '../../types';
import { Language } from '../../utils/i18n';
import { expandCompanyLookupCandidates, getCompanyMeta } from '../../data/companies';
import { normalizePricingLabKey } from '../../utils/labMatrixPricing';
import { buildAuthJsonHeaders, parseMonitorJsonResponse } from '../../services/monitorApiClient';
import { fetchWithTimeout } from '../../utils/fetchWithTimeout';
import {
  appendLabColumnsToEcosystemSheet,
  columnIndexToA1,
  EcosystemInsertGroup,
  EcosystemLabColumnDraft,
  EcosystemSizeTier,
  LookupTableEntry,
  upsertLookupTableEntriesSorted,
} from '../../services/googleSheetsService';

interface MissingLabCandidate {
  key: string;
  companyName: string;
  matchedEcosystemCreator?: string;
  sampleModels: string[];
  sampleUrls: string[];
  latestReleaseDate: string;
  existingDomain: string;
  existingFlag: string;
  existingCountry: string;
  missingInLookup: boolean;
  missingInEcosystem: boolean;
}

interface MissingLabDraftRow {
  companyName: string;
  domain: string;
  flag: string;
  country: string;
  group: EcosystemInsertGroup;
  engineName: string;
  isOpenWeights: boolean;
  sizeTier: EcosystemSizeTier;
  modelLabel: string;
  notes: string;
  basedOn: string;
  writeLookup: boolean;
  writeEcosystem: boolean;
}

interface MissingLabsSectionProps {
  lang: Language;
  models: ModelRecord[];
  labs: LabEntry[];
  rawRows?: string[][];
  columnLayout?: SheetColumnLayout;
  activeSpreadsheetId: string;
  activeSheetTitle?: string;
  accessToken: string | null;
  apiAvailable?: boolean;
  onRefreshFromSheets: (spreadsheetIdOverride?: string) => Promise<void>;
  onWriteSuccess: (message: string) => void;
  onWriteError: (message: string) => void;
}

interface CountryOption {
  flag: string;
  country: string;
  labelDe: string;
  labelEn: string;
  aliases: RegExp;
}

const COUNTRY_OPTIONS: CountryOption[] = [
  { flag: '🇨🇳', country: 'China', labelDe: '🇨🇳 China', labelEn: '🇨🇳 China', aliases: /\b(china|chinese|prc|hong kong)\b/i },
  { flag: '🇺🇸', country: 'America (US)', labelDe: '🇺🇸 USA', labelEn: '🇺🇸 America (US)', aliases: /\b(america|usa|u\.s\.a?\.|united states|us)\b/i },
  { flag: '🇦🇪', country: 'UAE', labelDe: '🇦🇪 VAE (UAE)', labelEn: '🇦🇪 UAE', aliases: /\b(uae|u\.a\.e\.|united arab emirates|vae|emirates|abu dhabi|dubai)\b/i },
  { flag: '🇩🇪', country: 'Germany', labelDe: '🇩🇪 Deutschland', labelEn: '🇩🇪 Germany', aliases: /\b(germany|german|deutschland)\b/i },
  { flag: '🇫🇷', country: 'France', labelDe: '🇫🇷 Frankreich', labelEn: '🇫🇷 France', aliases: /\b(france|french|frankreich)\b/i },
  { flag: '🇬🇧', country: 'UK', labelDe: '🇬🇧 Großbritannien', labelEn: '🇬🇧 UK', aliases: /\b(uk|u\.k\.|united kingdom|britain|british|england|großbritannien)\b/i },
  { flag: '🇨🇦', country: 'Canada', labelDe: '🇨🇦 Kanada', labelEn: '🇨🇦 Canada', aliases: /\b(canada|canadian|kanada)\b/i },
  { flag: '🇰🇷', country: 'South Korea', labelDe: '🇰🇷 Südkorea', labelEn: '🇰🇷 South Korea', aliases: /\b(south korea|korea|korean|südkorea)\b/i },
  { flag: '🇯🇵', country: 'Japan', labelDe: '🇯🇵 Japan', labelEn: '🇯🇵 Japan', aliases: /\b(japan|japanese)\b/i },
  { flag: '🇸🇬', country: 'Singapore', labelDe: '🇸🇬 Singapur', labelEn: '🇸🇬 Singapore', aliases: /\b(singapore|singapur)\b/i },
  { flag: '🇮🇱', country: 'Israel', labelDe: '🇮🇱 Israel', labelEn: '🇮🇱 Israel', aliases: /\b(israel|israeli)\b/i },
  { flag: '🇮🇳', country: 'India', labelDe: '🇮🇳 Indien', labelEn: '🇮🇳 India', aliases: /\b(india|indian|indien)\b/i },
  { flag: '🇪🇸', country: 'Spain', labelDe: '🇪🇸 Spanien', labelEn: '🇪🇸 Spain', aliases: /\b(spain|spanish|spanien)\b/i },
  { flag: '🇸🇦', country: 'Saudi Arabia', labelDe: '🇸🇦 Saudi-Arabien', labelEn: '🇸🇦 Saudi Arabia', aliases: /\b(saudi arabia|saudi|saudi-arabien)\b/i },
  { flag: '🇨🇭', country: 'Switzerland', labelDe: '🇨🇭 Schweiz', labelEn: '🇨🇭 Switzerland', aliases: /\b(switzerland|swiss|schweiz)\b/i },
  { flag: '🇳🇱', country: 'Netherlands', labelDe: '🇳🇱 Niederlande', labelEn: '🇳🇱 Netherlands', aliases: /\b(netherlands|dutch|niederlande)\b/i },
  { flag: '🇸🇪', country: 'Sweden', labelDe: '🇸🇪 Schweden', labelEn: '🇸🇪 Sweden', aliases: /\b(sweden|swedish|schweden)\b/i },
  { flag: '🇹🇼', country: 'Taiwan', labelDe: '🇹🇼 Taiwan', labelEn: '🇹🇼 Taiwan', aliases: /\b(taiwan|taiwanese)\b/i },
  { flag: '🇦🇺', country: 'Australia', labelDe: '🇦🇺 Australien', labelEn: '🇦🇺 Australia', aliases: /\b(australia|australian|australien)\b/i },
  { flag: '🇮🇹', country: 'Italy', labelDe: '🇮🇹 Italien', labelEn: '🇮🇹 Italy', aliases: /\b(italy|italian|italien)\b/i },
  { flag: '🇵🇱', country: 'Poland', labelDe: '🇵🇱 Polen', labelEn: '🇵🇱 Poland', aliases: /\b(poland|polish|polen)\b/i },
  { flag: '🇷🇺', country: 'Russia', labelDe: '🇷🇺 Russland', labelEn: '🇷🇺 Russia', aliases: /\b(russia|russian|russland)\b/i },
  { flag: '🇧🇷', country: 'Brazil', labelDe: '🇧🇷 Brasilien', labelEn: '🇧🇷 Brazil', aliases: /\b(brazil|brazilian|brasilien)\b/i },
  { flag: '🇫🇮', country: 'Finland', labelDe: '🇫🇮 Finnland', labelEn: '🇫🇮 Finland', aliases: /\b(finland|finnish|finnland)\b/i },
  { flag: '🇳🇴', country: 'Norway', labelDe: '🇳🇴 Norwegen', labelEn: '🇳🇴 Norway', aliases: /\b(norway|norwegian|norwegen)\b/i },
  { flag: '🇦🇹', country: 'Austria', labelDe: '🇦🇹 Österreich', labelEn: '🇦🇹 Austria', aliases: /\b(austria|austrian|österreich)\b/i },
];

const FLAG_TO_COUNTRY: Record<string, string> = Object.fromEntries(
  COUNTRY_OPTIONS.map((c) => [c.flag, c.country])
);

const TLD_TO_COUNTRY: Record<string, { flag: string; country: string }> = {
  cn: { flag: '🇨🇳', country: 'China' },
  ae: { flag: '🇦🇪', country: 'UAE' },
  de: { flag: '🇩🇪', country: 'Germany' },
  fr: { flag: '🇫🇷', country: 'France' },
  uk: { flag: '🇬🇧', country: 'UK' },
  ca: { flag: '🇨🇦', country: 'Canada' },
  jp: { flag: '🇯🇵', country: 'Japan' },
  kr: { flag: '🇰🇷', country: 'South Korea' },
  sg: { flag: '🇸🇬', country: 'Singapore' },
  il: { flag: '🇮🇱', country: 'Israel' },
  in: { flag: '🇮🇳', country: 'India' },
  es: { flag: '🇪🇸', country: 'Spain' },
  sa: { flag: '🇸🇦', country: 'Saudi Arabia' },
  ch: { flag: '🇨🇭', country: 'Switzerland' },
  nl: { flag: '🇳🇱', country: 'Netherlands' },
  se: { flag: '🇸🇪', country: 'Sweden' },
  tw: { flag: '🇹🇼', country: 'Taiwan' },
  au: { flag: '🇦🇺', country: 'Australia' },
  it: { flag: '🇮🇹', country: 'Italy' },
  pl: { flag: '🇵🇱', country: 'Poland' },
};

const REGIONAL_FLAG_REGEX = /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/;

const AGGREGATOR_DOMAINS = new Set([
  'huggingface.co',
  'github.com',
  'play.google.com',
  'apps.apple.com',
  'openrouter.ai',
  'arxiv.org',
  'x.com',
  'twitter.com',
  'wikipedia.org',
  'youtube.com',
  'lmarena.ai',
  'chat.lmsys.org',
  'discord.gg',
  't.me',
]);

function extractRealFlag(raw: string | undefined): string {
  if (!raw) return '';
  const m = raw.match(REGIONAL_FLAG_REGEX);
  return m ? m[0] : '';
}

function countryToFlag(countryRaw: string | undefined): string {
  const s = (countryRaw || '').trim();
  if (!s) return '';
  const directFlag = extractRealFlag(s);
  if (directFlag) return directFlag;
  for (const opt of COUNTRY_OPTIONS) {
    if (opt.aliases.test(s)) return opt.flag;
  }
  return '';
}

function extractOfficialDomainFromUrl(urlRaw: string | undefined): string {
  if (!urlRaw) return '';
  const s = urlRaw.trim();
  if (!/^https?:\/\//i.test(s)) return '';
  try {
    const host = new URL(s).hostname.toLowerCase().replace(/^www\./i, '');
    if (!host || !host.includes('.')) return '';
    for (const agg of AGGREGATOR_DOMAINS) {
      if (host === agg || host.endsWith(`.${agg}`)) return '';
    }
    // Strip common subdomains like chat., api., app., docs.
    const stripped = host.replace(/^(?:chat|api|app|docs|platform|studio|cloud|console)\./i, '');
    return stripped || host;
  } catch {
    return '';
  }
}

function inferCountryFromDomain(domain: string): { flag: string; country: string } | null {
  if (!domain) return null;
  const parts = domain.toLowerCase().split('.');
  const tld = parts[parts.length - 1];
  return TLD_TO_COUNTRY[tld] || null;
}

const TIER_OPTIONS: Array<{ value: EcosystemSizeTier; labelDe: string; labelEn: string }> = [
  { value: 'micro', labelDe: 'Micro (<0.5B)', labelEn: 'Micro (<0.5B)' },
  { value: 'mini', labelDe: 'Mini (<2B)', labelEn: 'Mini (<2B)' },
  { value: 'tiny', labelDe: 'Tiny (<8B)', labelEn: 'Tiny (<8B)' },
  { value: 'small', labelDe: 'Small (<32B)', labelEn: 'Small (<32B)' },
  { value: 'medium', labelDe: 'Medium (<128B)', labelEn: 'Medium (<128B)' },
  { value: 'large', labelDe: 'Large (<256B)', labelEn: 'Large (<256B)' },
  { value: 'massive', labelDe: 'Massive (<512B)', labelEn: 'Massive (<512B)' },
  { value: 'colossal', labelDe: 'Colossal (<1.5T)', labelEn: 'Colossal (<1.5T)' },
  { value: 'planetary', labelDe: 'Planetary (<5T)', labelEn: 'Planetary (<5T)' },
];

const GROUP_OPTIONS: Array<{ value: EcosystemInsertGroup; labelDe: string; labelEn: string }> = [
  { value: 'contender', labelDe: 'Top Contenders', labelEn: 'Top Contenders' },
  { value: 'small', labelDe: 'Small Model Labs', labelEn: 'Small Model Labs' },
  { value: 'tweakers', labelDe: 'Model Tweakers', labelEn: 'Model Tweakers' },
];

function compactAlphaNum(raw: string): string {
  return (raw || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

function hasAnyBenchmarkScore(model: ModelRecord): boolean {
  if (model.scoreNew !== null) {
    return true;
  }
  return Object.values(model.rawScores || {}).some(
    (v) => typeof v === 'number' && Number.isFinite(v)
  );
}

function inferTierFromModelName(name: string): EcosystemSizeTier {
  const m = (name || '').match(/(?:^|[\s\-_(])(\d+(?:\.\d+)?)\s*([bmt])\b/i);
  if (!m) return 'medium';
  const num = parseFloat(m[1]);
  const unit = m[2].toLowerCase();
  if (!Number.isFinite(num)) return 'medium';
  const billions = unit === 't' ? num * 1000 : unit === 'm' ? num / 1000 : num;
  if (billions < 0.5) return 'micro';
  if (billions < 2) return 'mini';
  if (billions < 8) return 'tiny';
  if (billions < 32) return 'small';
  if (billions < 128) return 'medium';
  if (billions < 256) return 'large';
  if (billions < 512) return 'massive';
  if (billions < 1500) return 'colossal';
  return 'planetary';
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function inferEngineFamilyFromModels(companyName: string, sampleModels: string[]): string {
  const first = (sampleModels[0] || '').trim();
  if (!first) return companyName;

  // Strip redundant leading companyName if present (e.g."China Mobile JT-4.1" ->"JT-4.1")
  let cleaned = first;
  if (companyName.trim()) {
    const companyRe = new RegExp(`^${escapeRegExp(companyName.trim())}[\\s:\\-_/]+`, 'i');
    cleaned = cleaned.replace(companyRe, '').trim() || cleaned;
  }

  // Extract brand/family prefix before version number or hyphenated modifier
  // e.g."JoyAI-VL-Preview" ->"JoyAI", "JT-4.1 Flash" ->"JT", "Nanbeige4.3-33B" ->"Nanbeige", "K2 Think" ->"K2"
  const hyphenOrSpacePrefix = cleaned.match(/^([A-Za-z][A-Za-z0-9]{1,18}?)(?=(?:[\s\-_]+(?:\d|v\d|vl\b|pro\b|flash\b|mini\b|max\b|lite\b|turbo\b|think\b|chat\b|instruct\b|preview\b|reason|coder|math|base\b)|\d+(?:\.\d+)?(?:[\s\-_]|$)))/i);
  if (hyphenOrSpacePrefix && hyphenOrSpacePrefix[1].length >= 2) {
    return hyphenOrSpacePrefix[1];
  }

  const firstToken = cleaned.split(/[\s\-_]+/)[0] || '';
  if (firstToken.length >= 2 && /[A-Za-z]/.test(firstToken) && !/^\d+(?:\.\d+)?[bmt]$/i.test(firstToken)) {
    return firstToken;
  }

  return companyName;
}

function inferShortModelLabel(flagship: string, engineName: string, companyName: string): string {
  let label = (flagship || '').trim();
  if (!label) return flagship;

  // Strip redundant company and engine family prefixes
  for (const prefix of [companyName, engineName]) {
    const p = (prefix || '').trim();
    if (!p) continue;
    const re = new RegExp(`^${escapeRegExp(p)}(?:[\\s:\\-_/]+|(?=\\d))`, 'i');
    const stripped = label.replace(re, '').trim();
    if (stripped) {
      label = stripped;
    }
  }

  // Strip parameter counts like "236B-A21B", "-33B", "(32B)", "A3B"
  const withoutParams = label
    .replace(/\(\s*\d+(?:\.\d+)?\s*[bmt](?:\s*[-/]\s*a?\d+(?:\.\d+)?\s*[bm])?\s*\)/gi, '')
    .replace(/(?:^|[\s\-_])\d+(?:\.\d+)?\s*[bmt](?:[\s\-_]*a\d+(?:\.\d+)?\s*[bm])?(?=$|[\s\-_])/gi, ' ')
    .replace(/(?:^|[\s\-_])a\d+(?:\.\d+)?\s*[bm](?=$|[\s\-_])/gi, ' ')
    .replace(/^[\s\-_:/]+|[\s\-_:/]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  if (withoutParams) return withoutParams;
  return label || flagship;
}

export const MissingLabsSection: React.FC<MissingLabsSectionProps> = React.memo(({
  lang,
  models,
  labs,
  rawRows,
  columnLayout,
  activeSpreadsheetId,
  activeSheetTitle,
  accessToken,
  apiAvailable = true,
  onRefreshFromSheets,
  onWriteSuccess,
  onWriteError,
}) => {
  const colCompany = columnLayout?.colCompany ?? 35;
  const colDomain = columnLayout?.colDomain ?? 36;
  const colFlag = columnLayout?.colFlag ?? 37;

  // 1. Parse live Lookup Table (Company:Domain:Flag) from rawRows
  const lookupMap = useMemo(() => {
    const map = new Map<string, LookupTableEntry>();
    if (!rawRows || rawRows.length === 0) return map;

    let headerRowIdx = -1;
    for (let r = 0; r < Math.min(10, rawRows.length); r++) {
      const cell = (rawRows[r]?.[colCompany] || '').trim().toLowerCase();
      if (cell === 'company') {
        headerRowIdx = r;
        break;
      }
    }
    const startIdx = headerRowIdx >= 0 ? headerRowIdx + 1 : 2;
    for (let r = startIdx; r < rawRows.length; r++) {
      const company = (rawRows[r]?.[colCompany] || '').trim();
      const domain = (rawRows[r]?.[colDomain] || '').trim();
      const flag = (rawRows[r]?.[colFlag] || '').trim();
      if (!company) continue;
      map.set(company.toLowerCase(), { company, domain, flag });
      const compact = compactAlphaNum(company);
      if (compact && !map.has(compact)) {
        map.set(compact, { company, domain, flag });
      }
    }
    return map;
  }, [rawRows, colCompany, colDomain, colFlag]);

  // 2. Build normalized index of all labs present in Ecosystem Sheet (including footnote aliases like"*Institute of Foundation Models")
  const ecosystemLabIndex = useMemo(() => {
    const map = new Map<string, LabEntry>();
    const addTokens = (raw: string | undefined, lab: LabEntry) => {
      if (!raw) return;
      const trimmed = raw.replace(/^\*+/, '').replace(/\*+$/, '').trim();
      if (!trimmed) return;
      const setIfMissing = (token: string) => {
        if (token && token.length >= 2 && !map.has(token)) {
          map.set(token, lab);
        }
      };
      setIfMissing(normalizePricingLabKey(trimmed));
      setIfMissing(compactAlphaNum(trimmed));
      for (const cand of expandCompanyLookupCandidates(trimmed)) {
        setIfMissing(normalizePricingLabKey(cand));
        setIfMissing(compactAlphaNum(cand));
      }
      for (const part of trimmed.split(/[/&(),;]+/)) {
        const p = part.replace(/^\*+/, '').replace(/\*+$/, '').trim();
        if (p.length < 3) continue;
        setIfMissing(normalizePricingLabKey(p));
        setIfMissing(compactAlphaNum(p));
      }
    };

    for (const lab of labs) {
      addTokens(lab.creator, lab);
      addTokens(lab.engineName, lab);
      addTokens(lab.id, lab);
      // Footnote aliases like"*Institute of Foundation Models" on MBZUAI*
      if (lab.famousFor && lab.famousFor.trim().startsWith('*')) {
        addTokens(lab.famousFor, lab);
      }
      if (lab.specialties && lab.specialties.trim().startsWith('*')) {
        addTokens(lab.specialties, lab);
      }
    }
    return map;
  }, [labs]);

  // 3. Detect released, benchmarked, recent (>= 2025) companies missing from Lookup and/or Ecosystem
  const missingLabs = useMemo<MissingLabCandidate[]>(() => {
    const grouped = new Map<
      string,
      {
        companyName: string;
        models: ModelRecord[];
        latestReleaseDate: string;
        existingDomain: string;
        existingFlag: string;
        sampleUrls: Set<string>;
      }
    >();

    for (const m of models) {
      // Ignore unreleased future rumors / stealth forecasts (never add speculative or codename labs to Ecosystem)
      if (m.isFuture) continue;
      // Ignore unreleased rumors without a concrete release date in Column Z (e.g. SSI 1, GPT-7 Bel)
      if (!m.hasConcreteReleaseDate) continue;
      // Ignore very old historical entries (pre-2025) with few/no modern benchmarks
      if (!m.releaseDate || m.releaseDate < '2025-01-01') continue;
      if (!hasAnyBenchmarkScore(m)) continue;

      const companyName = (m.companyName || '').trim();
      if (!companyName) continue;
      const low = companyName.toLowerCase();
      if (
        low === 'unknown' ||
        low === 'human' ||
        low === 'unbekannt' ||
        low === 'tba' ||
        low === 'tbd' ||
        /\b(stealth|codename|suspected|mystery|unreleased|anonymous|cloaked|tarnname)\b/i.test(low)
      ) {
        continue;
      }

      const key = low;
      const realFlag = extractRealFlag(m.flag);
      const urlDomain =
        extractOfficialDomainFromUrl(m.chatLink) || extractOfficialDomainFromUrl(m.apiLink);
      const existing = grouped.get(key);
      if (!existing) {
        const urls = new Set<string>();
        if (m.chatLink) urls.add(m.chatLink);
        if (m.apiLink) urls.add(m.apiLink);
        grouped.set(key, {
          companyName,
          models: [m],
          latestReleaseDate: m.releaseDate,
          existingDomain: m.companyDomain || urlDomain || '',
          existingFlag: realFlag,
          sampleUrls: urls,
        });
      } else {
        existing.models.push(m);
        if (m.releaseDate > existing.latestReleaseDate) {
          existing.latestReleaseDate = m.releaseDate;
        }
        if (!existing.existingDomain && (m.companyDomain || urlDomain)) {
          existing.existingDomain = m.companyDomain || urlDomain;
        }
        if (!existing.existingFlag && realFlag) {
          existing.existingFlag = realFlag;
        }
        if (m.chatLink) existing.sampleUrls.add(m.chatLink);
        if (m.apiLink) existing.sampleUrls.add(m.apiLink);
      }
    }

    const hasLiveLookupData = lookupMap.size > 0;
    const hasEcosystemData = ecosystemLabIndex.size > 0;
    const results: MissingLabCandidate[] = [];

    for (const [key, group] of grouped.entries()) {
      const lookupCandidates = [
        group.companyName,
        ...expandCompanyLookupCandidates(group.companyName),
      ];

      let matchedLookupEntry: LookupTableEntry | undefined;
      for (const cand of lookupCandidates) {
        const hit =
          lookupMap.get(cand.toLowerCase()) || lookupMap.get(compactAlphaNum(cand));
        if (hit) {
          matchedLookupEntry = hit;
          break;
        }
      }

      const missingInLookup = hasLiveLookupData
        ? !matchedLookupEntry
        : !group.existingDomain || !extractRealFlag(group.existingFlag);

      let matchedEcosystemLab: LabEntry | undefined;
      if (hasEcosystemData) {
        const ecoCandidates = new Set<string>();
        for (const cand of lookupCandidates) {
          const n = normalizePricingLabKey(cand);
          if (n) ecoCandidates.add(n);
          const c = compactAlphaNum(cand);
          if (c) ecoCandidates.add(c);
        }
        for (const tok of ecoCandidates) {
          const hit = ecosystemLabIndex.get(tok);
          if (hit) {
            matchedEcosystemLab = hit;
            break;
          }
        }
      }

      const missingInEcosystem = hasEcosystemData && !matchedEcosystemLab;

      if (!missingInLookup && !missingInEcosystem) continue;

      const sortedModels = [...group.models].sort((a, b) =>
        b.releaseDate.localeCompare(a.releaseDate)
      );
      const uniqueNames = Array.from(
        new Set(sortedModels.map((m) => m.displayName || m.name).filter(Boolean))
      );

      const fallbackMeta = getCompanyMeta(group.companyName);
      const resolvedDomain =
        matchedLookupEntry?.domain ||
        group.existingDomain ||
        (fallbackMeta.domain && fallbackMeta.domain !== '' ? fallbackMeta.domain : '');

      const ecoCountry = (matchedEcosystemLab?.country || '').trim();
      const ecoFlag = countryToFlag(ecoCountry);
      const tldCountry = inferCountryFromDomain(resolvedDomain);

      const resolvedFlag =
        extractRealFlag(matchedLookupEntry?.flag) ||
        extractRealFlag(group.existingFlag) ||
        ecoFlag ||
        extractRealFlag(fallbackMeta.flag) ||
        tldCountry?.flag ||
        '';

      const resolvedCountry =
        ecoCountry || FLAG_TO_COUNTRY[resolvedFlag] || tldCountry?.country || '';

      results.push({
        key,
        companyName: group.companyName,
        matchedEcosystemCreator: matchedEcosystemLab?.creator,
        sampleModels: uniqueNames.slice(0, 6),
        sampleUrls: Array.from(group.sampleUrls).slice(0, 6),
        latestReleaseDate: group.latestReleaseDate,
        existingDomain: resolvedDomain,
        existingFlag: resolvedFlag,
        existingCountry: resolvedCountry,
        missingInLookup,
        missingInEcosystem,
      });
    }

    return results.sort((a, b) =>
      a.companyName.localeCompare(b.companyName, 'en', { sensitivity: 'base' })
    );
  }, [models, lookupMap, ecosystemLabIndex]);

  const totalTrackedLabs = useMemo(() => {
    const keys = new Set<string>();
    for (const m of models) {
      if (m.isFuture || !m.hasConcreteReleaseDate || !m.releaseDate || m.releaseDate < '2025-01-01') {
        continue;
      }
      if (!hasAnyBenchmarkScore(m)) continue;
      const companyName = (m.companyName || '').trim();
      if (!companyName) continue;
      const low = companyName.toLowerCase();
      if (
        low === 'unknown' ||
        low === 'human' ||
        low === 'unbekannt' ||
        low === 'tba' ||
        low === 'tbd' ||
        /\b(stealth|codename|suspected|mystery|unreleased|anonymous|cloaked|tarnname)\b/i.test(low)
      ) {
        continue;
      }
      keys.add(low);
    }
    return keys.size;
  }, [models]);

  const IGNORED_LABS_STORAGE_KEY = 'science-ai-charts:ignored-missing-labs-v1';
  const [ignoredLabsMap, setIgnoredLabsMap] = useState<Record<string, string>>(() => {
    try {
      const raw = window.localStorage.getItem(IGNORED_LABS_STORAGE_KEY);
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  });
  const [showIgnoredLabs, setShowIgnoredLabs] = useState(false);

  const persistIgnoredLabs = (next: Record<string, string>) => {
    setIgnoredLabsMap(next);
    try {
      window.localStorage.setItem(IGNORED_LABS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore storage quota errors
    }
  };

  const handleIgnoreLab = (lab: MissingLabCandidate) => {
    persistIgnoredLabs({ ...ignoredLabsMap, [lab.key]: lab.companyName });
  };

  const handleUnignoreLab = (key: string) => {
    const next = { ...ignoredLabsMap };
    delete next[key];
    persistIgnoredLabs(next);
  };

  const visibleMissingLabs = useMemo(
    () => missingLabs.filter((lab) => !ignoredLabsMap[lab.key]),
    [missingLabs, ignoredLabsMap]
  );

  const ignoredLabEntries = useMemo(
    () =>
      Object.entries(ignoredLabsMap)
        .map(([key, name]) => ({ key, name }))
        .sort((a, b) => a.name.localeCompare(b.name, 'en', { sensitivity: 'base' })),
    [ignoredLabsMap]
  );

  const [isExpanded, setIsExpanded] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, MissingLabDraftRow>>({});
  const [isResearching, setIsResearching] = useState(false);
  const [researchError, setResearchError] = useState<string | null>(null);
  const [showConfirmDialog, setShowConfirmDialog] = useState(false);
  const [isWriting, setIsWriting] = useState(false);

  // Initialize editable drafts only when expanded (or researching) while preserving user edits
  useEffect(() => {
    if (!isExpanded && !isResearching) return;
    setDrafts((prev) => {
      const next: Record<string, MissingLabDraftRow> = {};
      for (const lab of visibleMissingLabs) {
        const existing = prev[lab.key];
        if (existing) {
          next[lab.key] = {
            ...existing,
            domain: existing.domain || lab.existingDomain,
            flag: extractRealFlag(existing.flag) || lab.existingFlag,
            country: existing.country || lab.existingCountry,
            writeLookup: lab.missingInLookup ? existing.writeLookup : false,
            writeEcosystem: lab.missingInEcosystem ? existing.writeEcosystem : false,
          };
        } else {
          const flagship = lab.sampleModels[0] || lab.companyName;
          const inferredEngine = inferEngineFamilyFromModels(lab.companyName, lab.sampleModels);
          const inferredLabel = inferShortModelLabel(flagship, inferredEngine, lab.companyName);
          next[lab.key] = {
            companyName: lab.companyName,
            domain: lab.existingDomain,
            flag: lab.existingFlag,
            country: lab.existingCountry,
            group: 'contender',
            engineName: inferredEngine,
            isOpenWeights: true,
            sizeTier: inferTierFromModelName(flagship),
            modelLabel: inferredLabel,
            notes: '',
            basedOn: '',
            writeLookup: lab.missingInLookup,
            writeEcosystem: lab.missingInEcosystem,
          };
        }
      }
      return next;
    });
  }, [isExpanded, isResearching, visibleMissingLabs]);

  const missingLookupCount = visibleMissingLabs.filter((l) => l.missingInLookup).length;
  const missingEcosystemCount = visibleMissingLabs.filter((l) => l.missingInEcosystem).length;

  const selectedLookupEntries = useMemo<LookupTableEntry[]>(() => {
    return visibleMissingLabs
      .filter((lab) => lab.missingInLookup && drafts[lab.key]?.writeLookup)
      .map((lab) => {
        const d = drafts[lab.key];
        const resolvedFlag =
          extractRealFlag(d.flag) ||
          countryToFlag(d.country) ||
          inferCountryFromDomain(d.domain)?.flag ||
          '';
        return {
          company: d.companyName.trim(),
          domain: d.domain.trim(),
          flag: resolvedFlag,
        };
      })
      .filter((e) => Boolean(e.company));
  }, [visibleMissingLabs, drafts]);

  const selectedEcosystemDrafts = useMemo<EcosystemLabColumnDraft[]>(() => {
    return visibleMissingLabs
      .filter((lab) => lab.missingInEcosystem && drafts[lab.key]?.writeEcosystem)
      .map((lab) => {
        const d = drafts[lab.key];
        return {
          companyName: d.companyName.trim(),
          country: d.country.trim() || FLAG_TO_COUNTRY[extractRealFlag(d.flag)] || 'Unknown',
          group: d.group,
          engineName: d.engineName.trim() || d.companyName.trim(),
          isOpenWeights: d.isOpenWeights,
          sizeTier: d.sizeTier,
          modelLabel: d.modelLabel.trim() || lab.sampleModels[0] || d.companyName.trim(),
          notes: d.group !== 'tweakers' ? d.notes.trim() : undefined,
          basedOn: d.group === 'tweakers' ? d.basedOn.trim() : undefined,
        };
      })
      .filter((e) => Boolean(e.companyName));
  }, [visibleMissingLabs, drafts]);

  const totalSelectedActions =
    selectedLookupEntries.length + selectedEcosystemDrafts.length;

  const incompleteLookupEntries = useMemo(
    () => selectedLookupEntries.filter((e) => !e.domain || !extractRealFlag(e.flag)),
    [selectedLookupEntries]
  );

  const updateDraft = (key: string, patch: Partial<MissingLabDraftRow>) => {
    setDrafts((prev) => {
      const cur = prev[key];
      if (!cur) return prev;
      return {
        ...prev,
        [key]: { ...cur, ...patch },
      };
    });
  };

  const handleResearchAll = async () => {
    if (visibleMissingLabs.length === 0 || isResearching) return;
    setIsExpanded(true);
    setIsResearching(true);
    setResearchError(null);
    try {
      const headers = await buildAuthJsonHeaders();
      const res = await fetchWithTimeout(
        '/api/lab-research/missing',
        {
          method: 'POST',
          headers,
          body: JSON.stringify({
            missingLabs: visibleMissingLabs.map((l) => {
              const d = drafts[l.key];
              return {
                companyName: d?.companyName || l.companyName,
                sampleModels: l.sampleModels,
                sampleUrls: l.sampleUrls,
                existingDomain: d?.domain || l.existingDomain || undefined,
                existingFlag: extractRealFlag(d?.flag || l.existingFlag) || undefined,
                knownCountry: d?.country || l.existingCountry || undefined,
              };
            }),
          }),
        },
        65_000
      );
      const data = await parseMonitorJsonResponse<{
        drafts?: Array<{
          companyName?: string;
          country?: string;
          flag?: string;
          domain?: string;
          group?: EcosystemInsertGroup;
          engineName?: string;
          weightsType?: string;
          sizeTier?: EcosystemSizeTier;
          modelLabel?: string;
          notes?: string;
          basedOn?: string;
        }>;
        error?: string;
      }>(res);
      const researched = Array.isArray(data?.drafts) ? data.drafts : [];
      setDrafts((prev) => {
        const next = { ...prev };
        for (const item of researched) {
          const itemNameLow = String(item?.companyName || '').trim().toLowerCase();
          // Match either by lab key or current draft companyName
          const targetKey =
            next[itemNameLow]
              ? itemNameLow
              : Object.keys(next).find(
                  (k) => next[k].companyName.trim().toLowerCase() === itemNameLow
                );
          if (!targetKey) continue;
          const cur = next[targetKey];
          const nextCountry = String(item.country || '').trim() || cur.country;
          const nextFlag =
            extractRealFlag(item.flag) ||
            countryToFlag(nextCountry) ||
            extractRealFlag(cur.flag) ||
            '';
          next[targetKey] = {
            ...cur,
            domain: item.domain || cur.domain,
            flag: nextFlag,
            country: nextCountry || FLAG_TO_COUNTRY[nextFlag] || cur.country,
            group: item.group || cur.group,
            engineName: item.engineName || cur.engineName,
            isOpenWeights: item.weightsType !== 'closed',
            sizeTier: item.sizeTier || cur.sizeTier,
            modelLabel: item.modelLabel || cur.modelLabel,
            notes: item.notes ?? cur.notes,
            basedOn: item.basedOn ?? cur.basedOn,
          };
        }
        return next;
      });
    } catch (err) {
      const rawMsg = err instanceof Error ? err.message : '';
      if (/503|UNAVAILABLE|high demand|overloaded/i.test(rawMsg)) {
        setResearchError(
          lang === 'de'
            ? 'Die Gemini-KI ist gerade kurzfristig stark ausgelastet (503). Bitte in wenigen Sekunden noch einmal klicken — bekannte Domains & Flaggen aus der Tabelle wurden bereits vorausgefüllt.'
            : 'Gemini AI is experiencing a temporary demand spike (503). Please click again in a few seconds — known domains & flags from the sheet are already pre-filled.'
        );
      } else {
        setResearchError(
          rawMsg ||
            (lang === 'de'
              ? 'KI-Recherche für fehlende KI-Labore fehlgeschlagen.'
              : 'AI research for missing labs failed.')
        );
      }
    } finally {
      setIsResearching(false);
    }
  };

  const handleConfirmWrite = async () => {
    if (!accessToken || totalSelectedActions === 0) return;
    setIsWriting(true);
    setResearchError(null);
    try {
      const summaryParts: string[] = [];

      if (selectedLookupEntries.length > 0) {
        const sheetTitle = activeSheetTitle || 'Science-IQ';
        const lookupRes = await upsertLookupTableEntriesSorted(
          activeSpreadsheetId,
          sheetTitle,
          colCompany,
          colDomain,
          colFlag,
          selectedLookupEntries,
          accessToken
        );
        summaryParts.push(
          lang === 'de'
            ? `Zuordnungstabelle (${columnIndexToA1(colCompany)}:${columnIndexToA1(colFlag)}, alphabetisch): ${lookupRes.addedCount} ergänzt, ${lookupRes.updatedCount} aktualisiert`
            : `Lookup Table (${columnIndexToA1(colCompany)}:${columnIndexToA1(colFlag)}, sorted): ${lookupRes.addedCount} added, ${lookupRes.updatedCount} updated`
        );
      }

      if (selectedEcosystemDrafts.length > 0) {
        const ecoRes = await appendLabColumnsToEcosystemSheet(
          activeSpreadsheetId,
          selectedEcosystemDrafts,
          accessToken
        );
        const colSummary = ecoRes.writtenColumns
          .map((c) =>`${c.companyName} (${c.colLetter})`)
          .join(', ');
        summaryParts.push(
          lang === 'de'
            ? `Ökosystem-Tabelle („${ecoRes.tabTitle}“): ${ecoRes.addedCount} Labor(e) ergänzt (${colSummary})`
            : `Ecosystem Sheet ("${ecoRes.tabTitle}"): ${ecoRes.addedCount} lab(s) added (${colSummary})`
        );
      }

      setShowConfirmDialog(false);
      // Immediately clear written selections so the write button grays out right away
      const writtenLookupKeys = new Set(
        selectedLookupEntries.map((e) => e.company.trim().toLowerCase())
      );
      const writtenEcoKeys = new Set(
        selectedEcosystemDrafts.map((e) => e.companyName.trim().toLowerCase())
      );
      setDrafts((prev) => {
        const next = { ...prev };
        for (const [k, d] of Object.entries(prev)) {
          const norm = d.companyName.trim().toLowerCase();
          if (writtenLookupKeys.has(norm) || writtenEcoKeys.has(norm)) {
            next[k] = {
              ...d,
              writeLookup: writtenLookupKeys.has(norm) ? false : d.writeLookup,
              writeEcosystem: writtenEcoKeys.has(norm) ? false : d.writeEcosystem,
            };
          }
        }
        return next;
      });
      onWriteSuccess(summaryParts.join(' · '));
      await onRefreshFromSheets(activeSpreadsheetId);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : lang === 'de'
          ? 'Fehler beim Schreiben der fehlenden Labore in Google Sheets.'
          : 'Failed to write missing labs to Google Sheets.';
      onWriteError(msg);
      setShowConfirmDialog(false);
    } finally {
      setIsWriting(false);
    }
  };

  const colCompanyLetter = columnIndexToA1(colCompany);
  const colDomainLetter = columnIndexToA1(colDomain);
  const colFlagLetter = columnIndexToA1(colFlag);
  const lookupRangeLabel =`${colCompanyLetter}:${colFlagLetter}`;

  return (
    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/60 overflow-hidden w-full min-w-0 max-w-full">
      <div className="px-2.5 py-2 bg-slate-50/90 dark:bg-slate-900/90 flex flex-col sm:flex-row sm:flex-wrap sm:items-center sm:justify-between gap-1.5 sm:gap-2 min-w-0 max-w-full">
        <button
          type="button"
          onClick={() => setIsExpanded((prev) => !prev)}
          className="flex items-center gap-1.5 min-w-0 text-left cursor-pointer"
        >
          {isExpanded ? (
            <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-slate-400 shrink-0" />
          )}
          <Building2
            className={`w-3.5 h-3.5 shrink-0 ${
              visibleMissingLabs.length === 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-indigo-600 dark:text-indigo-400'
            }`}
          />
          <span className="text-xs font-bold text-slate-900 dark:text-white leading-snug truncate">
            {lang === 'de'
              ? 'Fehlende Labore & Ökosystem'
              : 'Missing Labs & Ecosystem'}
          </span>
        </button>

        <div className="flex flex-wrap sm:flex-nowrap items-center gap-1.5 sm:ml-auto font-mono tabular-nums text-[10px] min-w-0 max-w-full shrink-0">
          {missingLookupCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap">
              {missingLookupCount} {lang === 'de' ? 'Zuordnung fehlt' : 'missing lookup'}
            </span>
          )}
          {missingEcosystemCount > 0 && (
            <span className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 font-bold whitespace-nowrap">
              {missingEcosystemCount} {lang === 'de' ? 'Ökosystem fehlt' : 'missing ecosystem'}
            </span>
          )}
          {ignoredLabEntries.length > 0 && (
            <button
              type="button"
              onClick={() => setShowIgnoredLabs((prev) => !prev)}
              className="px-1.5 py-0.5 rounded bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-300 dark:hover:bg-slate-700 font-bold cursor-pointer whitespace-nowrap"
              title={
                lang === 'de'
                  ? 'Ignorierte Labore anzeigen / wiederherstellen'
                  : 'Show / restore ignored labs'
              }
            >
              {ignoredLabEntries.length} ign.
            </button>
          )}
          <span
            className={`px-1.5 py-0.5 rounded font-bold whitespace-nowrap ${
              visibleMissingLabs.length === 0
                ? 'bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300'
                : 'bg-slate-200/80 dark:bg-slate-800 text-slate-700 dark:text-slate-300'
            }`}
          >
            {Math.max(0, totalTrackedLabs - visibleMissingLabs.length)}/{totalTrackedLabs} OK
          </span>
          <CheckerRunButton
            lang={lang}
            isRunning={isResearching}
            disabled={!apiAvailable || !accessToken || visibleMissingLabs.length === 0}
            title={
              !accessToken
                ? lang === 'de'
                  ? 'Bitte zuerst mit Google anmelden'
                  : 'Sign in with Google first'
                : lang === 'de'
                ? 'Domain, Länderflagge, Land, Gruppe & Parameterklasse für fehlende Labore vorschlagen'
                : 'Suggest domain, country flag, country, group & size tier for missing labs'
            }
            onClick={() => void handleResearchAll()}
          />
        </div>
      </div>

      {showIgnoredLabs && ignoredLabEntries.length > 0 && (
        <div className="px-2.5 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 space-y-1.5">
          <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-400">
            {lang === 'de'
              ? 'Dauerhaft ignorierte Labore (Klick hebt Ignorier-Status wieder auf):'
              : 'Permanently ignored labs (click to restore):'}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {ignoredLabEntries.map((entry) => (
              <button
                key={entry.key}
                type="button"
                onClick={() => handleUnignoreLab(entry.key)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-[11px] font-mono text-slate-700 dark:text-slate-300 hover:border-blue-400 hover:text-blue-700 dark:hover:text-blue-300 cursor-pointer"
                title={lang === 'de' ? 'Wieder anzeigen' : 'Restore'}
              >
                <RotateCcw className="w-2.5 h-2.5 shrink-0" />
                <span>{entry.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {researchError && (
        <div className="flex items-start gap-2 px-2.5 py-1.5 border-t border-rose-300 dark:border-rose-800 bg-rose-50 dark:bg-rose-950/40 text-rose-800 dark:text-rose-200 text-xs">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
          <span>{researchError}</span>
        </div>
      )}

      {isExpanded && visibleMissingLabs.length > 0 && (
        <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 overflow-hidden">
          <CheckerSourcesBar
            lang={lang}
            sources={[
              {
                label:
                  lang === 'de'
                    ? 'Google Sheets (Lookup- & Ökosystem-Tab)'
                    : 'Google Sheets (Lookup & Ecosystem tabs)',
              },
              { label: 'Gemini' },
            ]}
          />
          <div className="divide-y divide-slate-200/80 dark:divide-slate-800/80 max-h-[55dvh] sm:max-h-[420px] overflow-y-auto overscroll-contain">
            {visibleMissingLabs.map((lab) => {
              const d = drafts[lab.key];
              if (!d) return null;
              const currentFlag = extractRealFlag(d.flag);
              const hasCustomFlag =
                Boolean(currentFlag) && !COUNTRY_OPTIONS.some((c) => c.flag === currentFlag);

              return (
                <div key={lab.key} className="p-2.5 space-y-2 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                      <span className="font-bold text-slate-900 dark:text-white">
                        {currentFlag ? `${currentFlag}` : ''}
                        {lab.companyName}
                      </span>
                      {lab.matchedEcosystemCreator && (
                        <span
                          className="px-1.5 py-0.5 rounded text-[10px] font-mono bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300"
                          title={
                            lang === 'de'
                              ? 'Bereits in der Ökosystem-Tabelle vorhanden'
                              : 'Already present in Ecosystem Sheet'
                          }
                        >
                          {lang === 'de'
                            ? `Ökosystem: ${lab.matchedEcosystemCreator}`
                            : `Ecosystem: ${lab.matchedEcosystemCreator}`}
                        </span>
                      )}
                      {lab.missingInLookup && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300">
                          {lang === 'de' ? 'Zuordnung fehlt' : 'Missing lookup'}
                        </span>
                      )}
                      {lab.missingInEcosystem && (
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-mono font-bold bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-300">
                          {lang === 'de' ? 'Ökosystem fehlt' : 'Missing Ecosystem'}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-full sm:max-w-[380px]">
                        ({lab.sampleModels.slice(0, 3).join(', ')})
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 sm:gap-3 shrink-0">
                      {lab.missingInLookup && (
                        <label className="inline-flex items-center gap-1 cursor-pointer select-none text-[11px] font-semibold text-blue-800 dark:text-blue-300">
                          <input
                            type="checkbox"
                            checked={d.writeLookup}
                            onChange={(e) => updateDraft(lab.key, { writeLookup: e.target.checked })}
                            className="rounded border-slate-300 text-blue-600 cursor-pointer"
                          />
                          <span>{lang === 'de' ? 'Zuordnung' : 'Lookup'}</span>
                        </label>
                      )}
                      {lab.missingInEcosystem && (
                        <label className="inline-flex items-center gap-1 cursor-pointer select-none text-[11px] font-semibold text-purple-800 dark:text-purple-300">
                          <input
                            type="checkbox"
                            checked={d.writeEcosystem}
                            onChange={(e) =>
                              updateDraft(lab.key, { writeEcosystem: e.target.checked })
                            }
                            className="rounded border-slate-300 text-purple-600 cursor-pointer"
                          />
                          <span>{lang === 'de' ? 'In Ökosystem' : 'To Ecosystem'}</span>
                        </label>
                      )}
                      <button
                        type="button"
                        onClick={() => handleIgnoreLab(lab)}
                        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800/80 text-[11px] text-slate-600 dark:text-slate-300 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 dark:hover:border-rose-800 dark:hover:bg-rose-950/40 dark:hover:text-rose-300 cursor-pointer"
                        title={
                          lang === 'de'
                            ? 'Labor dauerhaft ignorieren (kann oben über „ign.“ wiederhergestellt werden)'
                            : 'Permanently ignore lab (can be restored via "ign." above)'
                        }
                      >
                        <EyeOff className="w-3 h-3 shrink-0" />
                        <span>{lang === 'de' ? 'Ignorieren' : 'Ignore'}</span>
                      </button>
                    </div>
                  </div>

                  {/* Editable fields */}
                  <div className="grid grid-cols-1 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                    {lab.missingInLookup && (
                      <>
                        <label className="space-y-0.5 sm:col-span-2">
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {lang === 'de'
                              ? `Unternehmen (${colCompanyLetter})`
                              : `Company (${colCompanyLetter})`}
                          </span>
                          <input
                            type="text"
                            value={d.companyName}
                            onChange={(e) => updateDraft(lab.key, { companyName: e.target.value })}
                            className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                          />
                        </label>

                        <label className="space-y-0.5">
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            Domain ({colDomainLetter})
                          </span>
                          <input
                            type="text"
                            value={d.domain}
                            onChange={(e) => {
                              const nextDomain = e.target.value;
                              const tldHint = inferCountryFromDomain(nextDomain);
                              updateDraft(lab.key, {
                                domain: nextDomain,
                                ...(!currentFlag && tldHint
                                  ? {
                                      flag: tldHint.flag,
                                      country: d.country || tldHint.country,
                                    }
                                  : {}),
                              });
                            }}
                            placeholder={lang === 'de' ? 'z. B. joyfuture.ai' : 'e.g. joyfuture.ai'}
                            className={`w-full px-2 py-1 rounded border bg-white dark:bg-slate-800 font-mono text-xs text-slate-900 dark:text-white ${
                              d.writeLookup && !d.domain.trim()
                                ? 'border-amber-400 dark:border-amber-600'
                                : 'border-slate-300 dark:border-slate-700'
                            }`}
                          />
                        </label>

                        <label className="space-y-0.5">
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {lang === 'de'
                              ? `Länderflagge (${colFlagLetter})`
                              : `Country Flag (${colFlagLetter})`}
                          </span>
                          <select
                            value={currentFlag}
                            onChange={(e) => {
                              const nextFlag = e.target.value;
                              const mappedCountry = FLAG_TO_COUNTRY[nextFlag];
                              updateDraft(lab.key, {
                                flag: nextFlag,
                                ...(mappedCountry ? { country: mappedCountry } : {}),
                              });
                            }}
                            className={`w-full px-1.5 py-1 rounded border bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white ${
                              d.writeLookup && !currentFlag
                                ? 'border-amber-400 dark:border-amber-600'
                                : 'border-slate-300 dark:border-slate-700'
                            }`}
                          >
                            <option value="">
                              {lang === 'de' ? '— Flagge wählen —' : '— Select flag —'}
                            </option>
                            {hasCustomFlag && (
                              <option value={currentFlag}>
                                {currentFlag} {d.country || ''}
                              </option>
                            )}
                            {COUNTRY_OPTIONS.map((opt) => (
                              <option key={opt.flag} value={opt.flag}>
                                {lang === 'de' ? opt.labelDe : opt.labelEn}
                              </option>
                            ))}
                          </select>
                        </label>
                      </>
                    )}

                    {lab.missingInEcosystem && (
                      <>
                        <label className="space-y-0.5">
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {lang === 'de' ? 'Land' : 'Country'}
                          </span>
                          <input
                            type="text"
                            value={d.country}
                            onChange={(e) => {
                              const nextCountry = e.target.value;
                              const mappedFlag = countryToFlag(nextCountry);
                              updateDraft(lab.key, {
                                country: nextCountry,
                                ...(mappedFlag ? { flag: mappedFlag } : {}),
                              });
                            }}
                            placeholder="China"
                            className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                          />
                        </label>

                        <label className="space-y-0.5">
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {lang === 'de' ? 'Gruppe' : 'Group'}
                          </span>
                          <select
                            value={d.group}
                            onChange={(e) =>
                              updateDraft(lab.key, {
                                group: e.target.value as EcosystemInsertGroup,
                              })
                            }
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                          >
                            {GROUP_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {lang === 'de' ? opt.labelDe : opt.labelEn}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="space-y-0.5">
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {lang === 'de' ? 'Chatbot-Familie' : 'Chatbot Family'}
                          </span>
                          <input
                            type="text"
                            value={d.engineName}
                            onChange={(e) => updateDraft(lab.key, { engineName: e.target.value })}
                            className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                          />
                        </label>

                        <label className="space-y-0.5">
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {lang === 'de' ? 'Größenklasse' : 'Size Tier'}
                          </span>
                          <select
                            value={d.sizeTier}
                            onChange={(e) =>
                              updateDraft(lab.key, {
                                sizeTier: e.target.value as EcosystemSizeTier,
                              })
                            }
                            className="w-full px-1.5 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                          >
                            {TIER_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {lang === 'de' ? opt.labelDe : opt.labelEn}
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="space-y-0.5 sm:col-span-2">
                          <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                            {lang === 'de' ? 'Flaggschiff-Modell' : 'Flagship Model'}
                          </span>
                          <input
                            type="text"
                            value={d.modelLabel}
                            onChange={(e) => updateDraft(lab.key, { modelLabel: e.target.value })}
                            className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                          />
                        </label>

                        {d.group === 'tweakers' ? (
                          <label className="space-y-0.5 sm:col-span-2">
                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              {lang === 'de' ? 'Basiert auf' : 'Based on'}
                            </span>
                            <input
                              type="text"
                              value={d.basedOn}
                              onChange={(e) => updateDraft(lab.key, { basedOn: e.target.value })}
                              placeholder="Qwen / Llama"
                              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                            />
                          </label>
                        ) : (
                          <label className="space-y-0.5 sm:col-span-2">
                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              {lang === 'de' ? 'Notiz (EN)' : 'Notes'}
                            </span>
                            <input
                              type="text"
                              value={d.notes}
                              onChange={(e) => updateDraft(lab.key, { notes: e.target.value })}
                              placeholder={
                                lang === 'de' ? 'Kurze Beschreibung…' : 'Short description…'
                              }
                              className="w-full px-2 py-1 rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-800 text-xs text-slate-900 dark:text-white"
                            />
                          </label>
                        )}

                        <div className="flex items-end pb-1">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer select-none text-[11px] font-medium text-emerald-800 dark:text-emerald-300">
                            <input
                              type="checkbox"
                              checked={d.isOpenWeights}
                              onChange={(e) =>
                                updateDraft(lab.key, { isOpenWeights: e.target.checked })
                              }
                              className="rounded border-slate-300 text-emerald-600 cursor-pointer"
                            />
                            <span>Open Weights</span>
                          </label>
                        </div>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="px-3 py-2 border-t border-slate-200 dark:border-slate-800 bg-slate-50/90 dark:bg-slate-950/70 flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-mono text-slate-600 dark:text-slate-400">
              {selectedLookupEntries.length}{' '}
              {lang === 'de' ? 'Zuordnung' : 'Lookup'} · {selectedEcosystemDrafts.length}{' '}
              {lang === 'de' ? 'Ökosystem ausgewählt' : 'Ecosystem selected'}
              {incompleteLookupEntries.length > 0 && (
                <span className="ml-2 text-amber-700 dark:text-amber-400 font-semibold">
                  ({incompleteLookupEntries.length}{' '}
                  {lang === 'de' ? 'ohne Domain/Flagge' : 'missing domain/flag'})
                </span>
              )}
            </span>
            <button
              type="button"
              disabled={!accessToken || totalSelectedActions === 0 || isWriting}
              onClick={() => setShowConfirmDialog(true)}
              title={
                !accessToken
                  ? lang === 'de'
                    ? 'Bitte zuerst mit Google anmelden'
                    : 'Sign in with Google first'
                  : undefined
              }
              className="inline-flex items-center gap-1.5 px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:bg-slate-200 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-400 disabled:cursor-not-allowed"
            >
              <Save className="w-3.5 h-3.5" />
              <span>
                {lang === 'de'
                  ? 'Prüfen & in Google Sheets schreiben'
                  : 'Review & Write to Google Sheets'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Explicit Confirmation Dialog before writing to Main Sheet Lookup Table or Ecosystem Sheet */}
      {showConfirmDialog && (() => {
        const dialogNode = (
        <div
          className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-slate-950/80 p-2 sm:p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !isWriting) setShowConfirmDialog(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-2xl bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-2xl overflow-hidden flex flex-col max-h-[92dvh]"
          >
            <div className="px-4 sm:px-5 py-3 sm:py-3.5 border-b border-slate-200 dark:border-slate-800 bg-amber-50/80 dark:bg-amber-950/30 flex items-start justify-between gap-2.5 shrink-0">
              <div className="flex items-start gap-2.5 min-w-0">
                <AlertTriangle className="w-5 h-5 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                    {lang === 'de'
                      ? 'Fehlende Labore in Google Sheets schreiben?'
                      : 'Write missing labs to Google Sheets?'}
                  </h3>
                </div>
              </div>
              <button
                type="button"
                disabled={isWriting}
                onClick={() => setShowConfirmDialog(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white cursor-pointer shrink-0"
                aria-label={lang === 'de' ? 'Schließen' : 'Close'}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-h-0 p-3.5 sm:p-4 overflow-y-auto overscroll-contain space-y-3 text-xs">
              {incompleteLookupEntries.length > 0 && (
                <div className="flex items-start gap-2 px-3 py-2 rounded-lg border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>
                    {lang === 'de'
                      ? 'Mindestens ein Zuordnungseintrag hat noch keine Domain oder Länderflagge. Du kannst abbrechen und sie zuerst ergänzen (oder per „Mit KI ausfüllen“ recherchieren).'
                      : 'At least one lookup entry is still missing a domain or country flag. You can cancel and fill them in first (or click "Fill with AI").'}
                  </span>
                </div>
              )}

              {selectedLookupEntries.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-bold text-blue-800 dark:text-blue-300">
                    {lang === 'de'
                      ? `Favicon- & Link-Zuordnungstabelle (${lookupRangeLabel}, alphabetisch einsortiert): `
                      : `Favicon & Link Lookup Table (${lookupRangeLabel}, sorted alphabetically): `}
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-200/70 dark:divide-slate-800/70 bg-slate-50 dark:bg-slate-950/60">
                    {selectedLookupEntries.map((entry) => (
                      <div
                        key={entry.company}
                        className="px-3 py-1.5 flex items-center justify-between gap-2 font-mono"
                      >
                        <span className="font-bold text-slate-900 dark:text-white">
                          {entry.flag ? (
`${entry.flag}`
                          ) : (
                            <span className="text-amber-600 dark:text-amber-400 mr-1">
                              [{lang === 'de' ? 'Flagge fehlt' : 'no flag'}]
                            </span>
                          )}
                          {entry.company}
                        </span>
                        <span
                          className={
                            entry.domain
                              ? 'text-slate-600 dark:text-slate-300'
                              : 'text-amber-600 dark:text-amber-400'
                          }
                        >
                          {entry.domain || (lang === 'de' ? 'Domain fehlt' : 'no domain')}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {selectedEcosystemDrafts.length > 0 && (
                <div className="space-y-1.5">
                  <div className="font-bold text-purple-800 dark:text-purple-300">
                    {lang === 'de'
                      ? 'Ökosystem-Tabelle (neue Labor-Spalten anhängen):'
                      : 'Ecosystem Sheet (append new lab columns):'}
                  </div>
                  <div className="rounded-lg border border-slate-200 dark:border-slate-800 divide-y divide-slate-200/70 dark:divide-slate-800/70 bg-slate-50 dark:bg-slate-950/60">
                    {selectedEcosystemDrafts.map((entry) => (
                      <div key={entry.companyName} className="px-3 py-2 space-y-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-slate-900 dark:text-white">
                            {entry.companyName} · {entry.country}
                          </span>
                          <span className="px-1.5 py-0.5 rounded bg-purple-100 dark:bg-purple-900/50 text-purple-800 dark:text-purple-300 font-mono text-[10px] font-bold">
                            {GROUP_OPTIONS.find((g) => g.value === entry.group)?.labelEn}
                          </span>
                        </div>
                        <div className="text-[11px] font-mono text-slate-600 dark:text-slate-300">
                          {entry.engineName} · {entry.sizeTier}: <strong>{entry.modelLabel}</strong>
                          {entry.isOpenWeights && (
                            <span className="ml-1.5 px-1 py-0.2 rounded bg-emerald-100 dark:bg-emerald-900/50 text-emerald-800 dark:text-emerald-300">
                              Open Weights (#d9ead3)
                            </span>
                          )}
                        </div>
                        {(entry.notes || entry.basedOn) && (
                          <div className="text-[11px] text-slate-500 dark:text-slate-400">
                            {entry.basedOn
                              ? `${lang === 'de' ? 'Basiert auf' : 'Based on'}: ${entry.basedOn}`
                              : entry.notes}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-4 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/80 flex flex-col-reverse sm:flex-row sm:items-center sm:justify-end gap-2 shrink-0">
              <button
                type="button"
                disabled={isWriting}
                onClick={() => setShowConfirmDialog(false)}
                className="w-full sm:w-auto px-3 py-2 sm:py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
              >
                {lang === 'de' ? 'Abbrechen' : 'Cancel'}
              </button>
              <button
                type="button"
                disabled={isWriting}
                onClick={() => void handleConfirmWrite()}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer disabled:opacity-60"
              >
                {isWriting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Save className="w-3.5 h-3.5" />
                )}
                <span>
                  {isWriting
                    ? lang === 'de'
                      ? 'Schreibe…'
                      : 'Writing…'
                    : lang === 'de'
                    ? 'Jetzt in Google Sheets schreiben'
                    : 'Write to Google Sheets now'}
                </span>
              </button>
            </div>
          </div>
        </div>
        );
        return typeof document !== 'undefined' ? createPortal(dialogNode, document.body) : dialogNode;
      })()}
    </div>
  );
});
