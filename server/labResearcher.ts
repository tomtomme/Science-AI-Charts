import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export type EcosystemInsertGroup = 'contender' | 'small' | 'tweakers';
export type EcosystemSizeTier =
  | 'micro'
  | 'mini'
  | 'tiny'
  | 'small'
  | 'medium'
  | 'large'
  | 'massive'
  | 'colossal'
  | 'planetary';

export interface MissingLabResearchInput {
  companyName: string;
  sampleModels: string[];
  sampleUrls?: string[];
  existingDomain?: string;
  existingFlag?: string;
  knownCountry?: string;
}

export interface ResearchedLabDraft {
  companyName: string;
  domain: string;
  flag: string;
  country: string;
  group: EcosystemInsertGroup;
  engineName: string;
  weightsType: 'open' | 'closed' | 'hybrid';
  sizeTier: EcosystemSizeTier;
  modelLabel: string;
  notes: string;
  basedOn: string;
}

function getGeminiApiKey(): string {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key || key === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return key;
}

const VALID_GROUPS = new Set<EcosystemInsertGroup>(['contender', 'small', 'tweakers']);
const VALID_TIERS = new Set<EcosystemSizeTier>([
  'micro',
  'mini',
  'tiny',
  'small',
  'medium',
  'large',
  'massive',
  'colossal',
  'planetary',
]);
const VALID_WEIGHTS = new Set<'open' | 'closed' | 'hybrid'>(['open', 'closed', 'hybrid']);

const REGIONAL_FLAG_REGEX = /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/;

const COUNTRY_NAME_TO_FLAG: Array<{ match: RegExp; flag: string; canonicalCountry: string }> = [
  { match: /\b(china|chinese|prc|hong kong|beijing|shanghai|shenzhen|hangzhou)\b/i, flag: '🇨🇳', canonicalCountry: 'China' },
  { match: /\b(america|usa|u\.s\.a?\.|united states|us)\b/i, flag: '🇺🇸', canonicalCountry: 'America (US)' },
  { match: /\b(uae|u\.a\.e\.|united arab emirates|abu dhabi|dubai|emirates|mbzuai)\b/i, flag: '🇦🇪', canonicalCountry: 'UAE' },
  { match: /\b(france|french|paris)\b/i, flag: '🇫🇷', canonicalCountry: 'France' },
  { match: /\b(germany|german|deutschland|berlin|munich|cologne)\b/i, flag: '🇩🇪', canonicalCountry: 'Germany' },
  { match: /\b(uk|u\.k\.|united kingdom|britain|british|london|england)\b/i, flag: '🇬🇧', canonicalCountry: 'UK' },
  { match: /\b(canada|canadian|toronto|montreal)\b/i, flag: '🇨🇦', canonicalCountry: 'Canada' },
  { match: /\b(japan|japanese|tokyo)\b/i, flag: '🇯🇵', canonicalCountry: 'Japan' },
  { match: /\b(south korea|korea|korean|seoul)\b/i, flag: '🇰🇷', canonicalCountry: 'South Korea' },
  { match: /\b(singapore|singaporean)\b/i, flag: '🇸🇬', canonicalCountry: 'Singapore' },
  { match: /\b(israel|israeli|tel aviv)\b/i, flag: '🇮🇱', canonicalCountry: 'Israel' },
  { match: /\b(india|indian|bengaluru|bangalore|mumbai)\b/i, flag: '🇮🇳', canonicalCountry: 'India' },
  { match: /\b(spain|spanish|madrid|barcelona)\b/i, flag: '🇪🇸', canonicalCountry: 'Spain' },
  { match: /\b(saudi arabia|saudi|riyadh)\b/i, flag: '🇸🇦', canonicalCountry: 'Saudi Arabia' },
  { match: /\b(switzerland|swiss|zurich)\b/i, flag: '🇨🇭', canonicalCountry: 'Switzerland' },
  { match: /\b(netherlands|dutch|amsterdam)\b/i, flag: '🇳🇱', canonicalCountry: 'Netherlands' },
  { match: /\b(sweden|swedish|stockholm)\b/i, flag: '🇸🇪', canonicalCountry: 'Sweden' },
  { match: /\b(taiwan|taiwanese|taipei)\b/i, flag: '🇹🇼', canonicalCountry: 'Taiwan' },
  { match: /\b(australia|australian|sydney|melbourne)\b/i, flag: '🇦🇺', canonicalCountry: 'Australia' },
  { match: /\b(italy|italian|milan|rome)\b/i, flag: '🇮🇹', canonicalCountry: 'Italy' },
  { match: /\b(poland|polish|warsaw)\b/i, flag: '🇵🇱', canonicalCountry: 'Poland' },
  { match: /\b(russia|russian|moscow)\b/i, flag: '🇷🇺', canonicalCountry: 'Russia' },
  { match: /\b(brazil|brazilian)\b/i, flag: '🇧🇷', canonicalCountry: 'Brazil' },
  { match: /\b(finland|finnish|helsinki)\b/i, flag: '🇫🇮', canonicalCountry: 'Finland' },
  { match: /\b(norway|norwegian|oslo)\b/i, flag: '🇳🇴', canonicalCountry: 'Norway' },
  { match: /\b(austria|austrian|vienna)\b/i, flag: '🇦🇹', canonicalCountry: 'Austria' },
];

const TLD_TO_FLAG: Record<string, { flag: string; country: string }> = {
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
]);

function cleanDomain(raw: string): string {
  const cleaned = String(raw || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/^www\./i, '')
    .split('/')[0]
    .split('?')[0]
    .split('#')[0]
    .trim()
    .toLowerCase();
  if (!cleaned || !cleaned.includes('.') || /\s/.test(cleaned)) return '';
  if (AGGREGATOR_DOMAINS.has(cleaned)) return '';
  return cleaned;
}

function extractRealFlag(raw: string | undefined): string {
  if (!raw) return '';
  const m = String(raw).match(REGIONAL_FLAG_REGEX);
  return m ? m[0] : '';
}

function countryToFlagAndCanonical(countryRaw: string): { flag: string; country: string } | null {
  const trimmed = String(countryRaw || '').trim();
  if (!trimmed) return null;
  for (const entry of COUNTRY_NAME_TO_FLAG) {
    if (entry.match.test(trimmed)) {
      return { flag: entry.flag, country: entry.canonicalCountry };
    }
  }
  return null;
}

function domainTldToCountryFlag(domain: string): { flag: string; country: string } | null {
  if (!domain) return null;
  const parts = domain.toLowerCase().split('.');
  const tld = parts[parts.length - 1];
  return TLD_TO_FLAG[tld] || null;
}

function extractJsonPayload(raw: string): { drafts?: Array<Partial<ResearchedLabDraft>> } | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const objStart = candidate.indexOf('{');
  const objEnd = candidate.lastIndexOf('}');
  if (objStart !== -1 && objEnd > objStart) {
    try {
      const parsed = JSON.parse(candidate.slice(objStart, objEnd + 1));
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray((parsed as { drafts?: unknown }).drafts)) {
          return parsed as { drafts: Array<Partial<ResearchedLabDraft>> };
        }
      }
    } catch {
      // fall through
    }
  }
  const arrStart = candidate.indexOf('[');
  const arrEnd = candidate.lastIndexOf(']');
  if (arrStart !== -1 && arrEnd > arrStart) {
    try {
      const parsed = JSON.parse(candidate.slice(arrStart, arrEnd + 1));
      if (Array.isArray(parsed)) {
        return { drafts: parsed as Array<Partial<ResearchedLabDraft>> };
      }
    } catch {
      // fall through
    }
  }
  return null;
}

function formatFriendlyGeminiError(errMsg: string): string {
  const msg = String(errMsg || '');
  if (/GEMINI_API_KEY|API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(msg)) {
    return 'Gemini API key error (401/403). Please verify GEMINI_API_KEY in Settings > Secrets.';
  }
  if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
    return 'Gemini API quota temporarily exhausted (429). Please retry shortly.';
  }
  if (/503|UNAVAILABLE|high demand|overloaded|timed out/i.test(msg)) {
    return 'Gemini API is temporarily experiencing high demand (503). Please try again in a few seconds.';
  }
  return msg.length > 260 ? `${msg.slice(0, 260)}…` : msg;
}

const RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    drafts: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          companyName: { type: Type.STRING },
          domain: { type: Type.STRING },
          flag: { type: Type.STRING },
          country: { type: Type.STRING },
          group: {
            type: Type.STRING,
            enum: ['contender', 'small', 'tweakers'],
          },
          engineName: { type: Type.STRING },
          weightsType: {
            type: Type.STRING,
            enum: ['open', 'closed', 'hybrid'],
          },
          sizeTier: {
            type: Type.STRING,
            enum: [
              'micro',
              'mini',
              'tiny',
              'small',
              'medium',
              'large',
              'massive',
              'colossal',
              'planetary',
            ],
          },
          modelLabel: { type: Type.STRING },
          notes: { type: Type.STRING },
          basedOn: { type: Type.STRING },
        },
        required: [
          'companyName',
          'domain',
          'flag',
          'country',
          'group',
          'engineName',
          'weightsType',
          'sizeTier',
          'modelLabel',
          'notes',
          'basedOn',
        ],
      },
    },
  },
  required: ['drafts'],
};

export async function researchMissingLabs(
  missingLabs: MissingLabResearchInput[]
): Promise<ResearchedLabDraft[]> {
  if (!Array.isArray(missingLabs) || missingLabs.length === 0) {
    return [];
  }

  const apiKey = getGeminiApiKey();
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  const labsListText = missingLabs
    .map((lab, idx) => {
      const modelsStr = lab.sampleModels.slice(0, 6).join(', ');
      const urlsStr = (lab.sampleUrls || []).slice(0, 4).join(', ');
      const existingHints = [
        lab.existingDomain ? `knownDomain=${lab.existingDomain}` : '',
        extractRealFlag(lab.existingFlag) ? `knownFlag=${extractRealFlag(lab.existingFlag)}` : '',
        lab.knownCountry ? `knownCountry=${lab.knownCountry}` : '',
        urlsStr ? `sheetUrls=[${urlsStr}]` : '',
      ]
        .filter(Boolean)
        .join(' | ');
      return `${idx + 1}. Company: "${lab.companyName}" | Models: [${modelsStr}]${
        existingHints ? ` | ${existingHints}` : ''
      }`;
    })
    .join('\n');

  const prompt = `You are maintaining a scientific AI benchmarks spreadsheet with two tables:
1) "Favicon & Link Lookup Table" with columns: Company, Domain (bare official domain without https:// or www, e.g. "joyfuture.ai", "ifm.ai", "zhipin.com", "chinamobileltd.com"), Flag (exact country flag emoji like "🇨🇳", "🇦🇪", "🇺🇸", "🇩🇪", "🇰🇷" — NEVER output "🌐" when the lab's headquarters country is known!).
2) "AI Ecosystem Matrix" categorizing AI labs outside the Top 10 into three groups:
   - "contender": Top Contenders — labs training capable mid-to-large or frontier foundation LLMs from scratch (e.g. Nanbeige / Boss Zhipin, Joy Future Academy / JoyAI, China Mobile, MiniMax, StepFun, Baidu, Tencent, MBZUAI / Institute of Foundation Models).
   - "small": Small Model Labs — labs primarily focused on compact/edge/small models (<30B parameters).
   - "tweakers": Model Tweakers — teams primarily fine-tuning / post-training existing base models (e.g., Llama, Qwen, DeepSeek) rather than pre-training from scratch.

Important notes on specific labs if present:
- "Institute of Foundation Models" is the AI foundation-model institute of MBZUAI (Mohamed bin Zayed University of Artificial Intelligence) in Abu Dhabi, UAE (flag "🇦🇪", country "UAE", domain "ifm.ai" or "mbzuai.ac.ae").
- "Joy Future Academy" is the developer of JoyAI (use their official domain from sheetUrls/search such as "joyfuture.ai", determine headquarters country accurately).
- "Nanbeige" is the LLM research lab behind Nanbeige models (China, "🇨🇳").
- Never return aggregator domains like "huggingface.co", "github.com", or "play.google.com" as the official domain; find the organization's own domain.

Return ONLY valid JSON matching this exact structure:
{
  "drafts": [
    {
      "companyName": "EXACT companyName string from input",
      "domain": "bare.domain.com",
      "flag": "🇨🇳",
      "country": "China",
      "group": "contender",
      "engineName": "Short chatbot/model family name (e.g. JoyAI, JT, Nanbeige, K2 — distinct from multi-word org name)",
      "weightsType": "open",
      "sizeTier": "large",
      "modelLabel": "Short version/variant WITHOUT repeating engineName or parameter size (e.g. 4.3, 4.1 Flash, VL-Preview)",
      "notes": "Short 1-phrase English description (max 70 chars)",
      "basedOn": ""
    }
  ]
}

Valid enum values:
- group: "contender" | "small" | "tweakers"
- weightsType: "open" | "closed" | "hybrid"
- sizeTier: "micro" (<0.5B) | "mini" (<2B) | "tiny" (<8B) | "small" (<32B) | "medium" (<128B) | "large" (<256B) | "massive" (<512B) | "colossal" (<1.5T) | "planetary" (<5T)
- country: match sheet convention ("America (US)", "China", "UAE", "France", "Germany", "Japan", "South Korea", "UK", "Canada", "Singapore", "Israel", "India", "Spain", "Saudi Arabia", etc.)
- engineName: use the distinct chatbot/model family brand derived from the model names (e.g. "JoyAI" for "Joy Future Academy", "JT" or "Jiutian" for "China Mobile", "Nanbeige" for "Nanbeige") — do not repeat a multi-word organization name when the models have a distinct brand.
- modelLabel: omit the engineName prefix and omit parameter counts like "236B", "A21B", or "-33B" because the row already indicates the parameter size tier (e.g. "4.3", "4.1 Flash", "VL-Preview", "v1").

Input labs:
${labsListText}`;

  const attempts: Array<{
    model: string;
    useSearch: boolean;
    thinkingLevel?: ThinkingLevel;
    timeoutMs: number;
    delayMs: number;
  }> = [
    { model: 'gemini-3.1-flash-lite', useSearch: true, timeoutMs: 25000, delayMs: 0 },
    {
      model: 'gemini-4-hydrogen',
      useSearch: true,
      thinkingLevel: ThinkingLevel.LOW,
      timeoutMs: 30000,
      delayMs: 1000,
    },
    { model: 'gemini-3.1-flash-lite', useSearch: false, timeoutMs: 20000, delayMs: 1200 },
    {
      model: 'gemini-4-hydrogen',
      useSearch: false,
      thinkingLevel: ThinkingLevel.LOW,
      timeoutMs: 25000,
      delayMs: 1800,
    },
  ];

  let parsed: { drafts?: Array<Partial<ResearchedLabDraft>> } | null = null;
  let lastErrorMsg = '';

  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, attempt.delayMs));
    }

    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => reject(new Error(`${attempt.model} timed out after ${attempt.timeoutMs / 1000}s`)),
        attempt.timeoutMs
      );
    });

    try {
      const response = await Promise.race([
        ai.models.generateContent({
          model: attempt.model,
          contents: prompt,
          config: attempt.useSearch
            ? {
                tools: [{ googleSearch: {} }],
                ...(attempt.thinkingLevel
                  ? { thinkingConfig: { thinkingLevel: attempt.thinkingLevel } }
                  : {}),
              }
            : {
                responseMimeType: 'application/json',
                responseSchema: RESPONSE_SCHEMA,
                ...(attempt.thinkingLevel
                  ? { thinkingConfig: { thinkingLevel: attempt.thinkingLevel } }
                  : {}),
              },
        }),
        timeoutPromise,
      ]);

      const rawText = (response.text || '').trim();
      const extracted = extractJsonPayload(rawText);
      if (extracted && Array.isArray(extracted.drafts) && extracted.drafts.length > 0) {
        parsed = extracted;
        break;
      }
      lastErrorMsg = `${attempt.model} returned empty or unparseable JSON.`;
    } catch (err) {
      lastErrorMsg = err instanceof Error ? err.message : String(err || '');
      if (/GEMINI_API_KEY|API_KEY_INVALID|PERMISSION_DENIED|401|403/i.test(lastErrorMsg)) {
        break;
      }
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  if (!parsed || !Array.isArray(parsed.drafts)) {
    throw new Error(formatFriendlyGeminiError(lastErrorMsg || 'Missing lab research failed.'));
  }

  const returnedList = parsed.drafts;
  const byLowerName = new Map<string, Partial<ResearchedLabDraft>>();
  for (const item of returnedList) {
    const key = String(item?.companyName || '').trim().toLowerCase();
    if (key) byLowerName.set(key, item);
  }

  return missingLabs.map((input, idx) => {
    const found =
      byLowerName.get(input.companyName.trim().toLowerCase()) || returnedList[idx] || {};
    const group: EcosystemInsertGroup = VALID_GROUPS.has(found.group as EcosystemInsertGroup)
      ? (found.group as EcosystemInsertGroup)
      : 'contender';
    const sizeTier: EcosystemSizeTier = VALID_TIERS.has(found.sizeTier as EcosystemSizeTier)
      ? (found.sizeTier as EcosystemSizeTier)
      : 'medium';
    const weightsType: 'open' | 'closed' | 'hybrid' = VALID_WEIGHTS.has(
      found.weightsType as 'open' | 'closed' | 'hybrid'
    )
      ? (found.weightsType as 'open' | 'closed' | 'hybrid')
      : 'open';

    const resolvedDomain =
      cleanDomain(found.domain || '') || cleanDomain(input.existingDomain || '');

    const rawCountry = String(found.country || input.knownCountry || '').trim();
    const mappedFromCountry = countryToFlagAndCanonical(rawCountry);
    const mappedFromTld = domainTldToCountryFlag(resolvedDomain);

    const resolvedFlag =
      extractRealFlag(found.flag) ||
      mappedFromCountry?.flag ||
      extractRealFlag(input.existingFlag) ||
      mappedFromTld?.flag ||
      '';

    const resolvedCountry =
      mappedFromCountry?.country ||
      rawCountry ||
      mappedFromTld?.country ||
      '';

    const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const inferFamilyFromSample = (): string => {
      const sample = (input.sampleModels[0] || '').trim();
      if (!sample) return input.companyName;
      const stripped = sample
        .replace(new RegExp(`^${escapeRe(input.companyName.trim())}[\\s:\\-_/]+`, 'i'), '')
        .trim() || sample;
      const m = stripped.match(
        /^([A-Za-z][A-Za-z0-9]{1,18}?)(?=(?:[\s\-_]+(?:\d|v\d|vl\b|pro\b|flash\b|mini\b|max\b|lite\b|turbo\b|think\b|chat\b|instruct\b|preview\b|reason|coder|math|base\b)|\d+(?:\.\d+)?(?:[\s\-_]|$)))/i
      );
      if (m && m[1].length >= 2) return m[1];
      const tok = stripped.split(/[\s\-_]+/)[0] || '';
      if (tok.length >= 2 && /[A-Za-z]/.test(tok) && !/^\d+(?:\.\d+)?[bmt]$/i.test(tok)) return tok;
      return input.companyName;
    };

    const rawEngine = String(found.engineName || '').trim();
    const isMultiWordOrgEcho =
      rawEngine.toLowerCase() === input.companyName.trim().toLowerCase() &&
      input.companyName.trim().includes(' ');
    const resolvedEngineName =
      !rawEngine || isMultiWordOrgEcho ? inferFamilyFromSample() : rawEngine;

    const cleanShortModelLabel = (rawVal: string): string => {
      let lbl = (rawVal || '').trim();
      if (!lbl) return input.sampleModels[0] || input.companyName;
      for (const prefix of [input.companyName, resolvedEngineName]) {
        const p = (prefix || '').trim();
        if (!p) continue;
        const stripped = lbl.replace(new RegExp(`^${escapeRe(p)}(?:[\\s:\\-_/]+|(?=\\d))`, 'i'), '').trim();
        if (stripped) lbl = stripped;
      }
      const withoutParams = lbl
        .replace(/\(\s*\d+(?:\.\d+)?\s*[bmt](?:\s*[-/]\s*a?\d+(?:\.\d+)?\s*[bm])?\s*\)/gi, '')
        .replace(/(?:^|[\s\-_])\d+(?:\.\d+)?\s*[bmt](?:[\s\-_]*a\d+(?:\.\d+)?\s*[bm])?(?=$|[\s\-_])/gi, ' ')
        .replace(/(?:^|[\s\-_])a\d+(?:\.\d+)?\s*[bm](?=$|[\s\-_])/gi, ' ')
        .replace(/^[\s\-_:/]+|[\s\-_:/]+$/g, '')
        .replace(/\s{2,}/g, ' ')
        .trim();
      return withoutParams || lbl;
    };

    return {
      companyName: input.companyName,
      domain: resolvedDomain,
      flag: resolvedFlag,
      country: resolvedCountry,
      group,
      engineName: resolvedEngineName,
      weightsType,
      sizeTier,
      modelLabel: cleanShortModelLabel(
        String(found.modelLabel || input.sampleModels[0] || input.companyName)
      ),
      notes: String(found.notes || '').trim(),
      basedOn: group === 'tweakers' ? String(found.basedOn || '').trim() : '',
    };
  });
}
