import { CompanyInfo } from '../types';

/**
 * Alias normalization helpers mapping alternate creator/model brand strings
 * (e.g. "xAI", "ChatGPT", "Moonshot", "Z.ai") onto the canonical Company names
 * synced dynamically from Google Sheets Columns AJ-AL.
 */
export const COMPANY_LOOKUP_ALIASES: Record<string, string> = {
  chatgpt: 'openai',
  xai: 'spacexsi',
  spacexai: 'spacexsi',
  'z.ai': 'z ai',
  'z ai': 'z ai',
  moonshot: 'kimi',
  mimo: 'xiaomi',
  ling: 'inclusionai',
  'ant group': 'inclusionai',
  'ant-ling': 'inclusionai',
  bailing: 'inclusionai',
  hunyuan: 'tencent',
  mistralai: 'mistral',
  deepl: 'deepl se',
  sapiens: 'sapiens ai',
  motif: 'motif technologies',
  multiverse: 'multiverse computing',
  'china mobile': 'china mobile',
  chinamobile: 'china mobile',
  'thinking machines': 'thinking machines',
  thinking: 'thinking machines',
  'institute of foundation models': 'mbzuai',
  mbzuai: 'mbzuai',
  'joy future academy': 'joy future academy',
  joyai: 'joy future academy',
};

export function stripCreatorDateSuffix(raw: string): string {
  return (raw || '')
    .trim()
    .replace(
      /\s+(?:Jan|Feb|Mär|Mar|Apr|Mai|May|Jun|Juni|Jul|Juli|Aug|Sep|Sept|Okt|Oct|Nov|Dez|Dec)\.?\s*['’]?\d{2,4}$/i,
      ''
    )
    .replace(/\s+\d{4}$/, '')
    .trim();
}

export function normalizeCompanyLookupKey(raw: string): string {
  const norm = raw.toLowerCase().trim();
  for (const [alias, canonical] of Object.entries(COMPANY_LOOKUP_ALIASES)) {
    if (norm === alias || norm.includes(alias)) {
      return canonical;
    }
  }
  return norm;
}

export function expandCompanyLookupCandidates(raw: string): string[] {
  const norm = stripCreatorDateSuffix(raw).toLowerCase().trim();
  const rawLow = (raw || '').toLowerCase().trim();
  if (!norm && !rawLow) return [];
  const primary = normalizeCompanyLookupKey(norm || rawLow);
  const out = [primary, norm, rawLow];
  if (primary === 'spacexsi' || norm === 'spacexsi' || norm === 'spacexai' || norm === 'xai') {
    out.push('spacexsi', 'spacexai', 'xai');
  }
  if (
    primary === 'inclusionai' ||
    norm.includes('inclusionai') ||
    norm.includes('ant group') ||
    norm.includes('bailing')
  ) {
    out.push('inclusionai', 'ant group', 'bailing', 'ling');
  }
  if (
    primary === 'mbzuai' ||
    norm.includes('mbzuai') ||
    norm.includes('institute of foundation models')
  ) {
    out.push('mbzuai', 'institute of foundation models', 'ifm');
  }
  if (
    primary === 'joy future academy' ||
    norm.includes('joy future') ||
    norm.includes('joyai')
  ) {
    out.push('joy future academy', 'joyai');
  }
  if (primary === 'china mobile' || norm.includes('chinamobile')) {
    out.push('china mobile', 'chinamobile');
  }
  return Array.from(new Set(out.filter(Boolean)));
}

export function getCompanyMeta(creatorStr: string): CompanyInfo {
  const clean = stripCreatorDateSuffix(creatorStr);
  return {
    name: clean || 'Unknown',
    domain: '',
    flag: '🌐',
  };
}

export function isDirectFaviconImageUrl(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!/^https?:\/\//i.test(trimmed)) return false;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return (
      /\.(?:png|jpe?g|svg|webp|ico|gif|avif)$/i.test(parsed.pathname) ||
      /\/favicons?\b/i.test(parsed.pathname)
    );
  } catch {
    return false;
  }
}

export function getFaviconUrl(domainOrUrl: string): string {
  const trimmed = (domainOrUrl || '').trim();
  if (!trimmed) return '';
  if (isDirectFaviconImageUrl(trimmed)) {
    return trimmed;
  }
  const cleanDomain = trimmed
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .trim()
    .toLowerCase();
  if (!cleanDomain) return '';
  return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(cleanDomain)}&sz=64`;
}


