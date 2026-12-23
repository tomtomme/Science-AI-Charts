import type { LabPlanInfo, MonitoredLab } from '../types/pricingMonitor';
import {
  DEFAULT_API_TOKEN_PRICES,
  DEFAULT_API_TOKEN_SNAPSHOT_DATE,
  DEFAULT_LAB_PLANS,
  DEFAULT_PRICING_SNAPSHOT_DATE,
  DEFAULT_PRICING_SOURCES,
} from './pricingSnapshotData';

export {
  DEFAULT_API_TOKEN_PRICES,
  DEFAULT_API_TOKEN_SNAPSHOT_DATE,
  DEFAULT_LAB_PLANS,
  DEFAULT_PRICING_SNAPSHOT_DATE,
  DEFAULT_PRICING_SOURCES,
};

export const MONITORED_LAB_ORDER: MonitoredLab[] = [
  'OpenAI',
  'Anthropic',
  'Google',
  'Microsoft',
  'Meta',
  'SpaceXSI',
  'Alibaba',
  'Mistral',
  'Moonshot',
  'Z.ai',
  'MiniMax',
  'Perplexity',
  'Proton',
  'Kagi',
  'Poe',
];

export interface MonitoredLabMeta {
  displayLabelDe: string;
  displayLabelEn: string;
  accentClass: string;
  badgeClass: string;
  bookingUrlDe: string;
  bookingUrlEn: string;
}

export const MONITORED_LAB_META: Record<MonitoredLab, MonitoredLabMeta> = {
  OpenAI: {
    displayLabelDe: 'OpenAI - ChatGPT',
    displayLabelEn: 'OpenAI - ChatGPT',
    accentClass:
      'border-emerald-200 dark:border-emerald-900/70 bg-emerald-50/60 dark:bg-emerald-950/20',
    badgeClass: 'bg-emerald-100 dark:bg-emerald-900/60 text-emerald-800 dark:text-emerald-300',
    bookingUrlDe: 'https://chatgpt.com/pricing',
    bookingUrlEn: 'https://chatgpt.com/pricing',
  },
  Anthropic: {
    displayLabelDe: 'Anthropic - Claude',
    displayLabelEn: 'Anthropic - Claude',
    accentClass: 'border-amber-200 dark:border-amber-900/70 bg-amber-50/60 dark:bg-amber-950/20',
    badgeClass: 'bg-amber-100 dark:bg-amber-900/60 text-amber-800 dark:text-amber-300',
    bookingUrlDe: 'https://claude.com/pricing',
    bookingUrlEn: 'https://claude.com/pricing',
  },
  Google: {
    displayLabelDe: 'Google - Gemini',
    displayLabelEn: 'Google - Gemini',
    accentClass: 'border-blue-200 dark:border-blue-900/70 bg-blue-50/60 dark:bg-blue-950/20',
    badgeClass: 'bg-blue-100 dark:bg-blue-900/60 text-blue-800 dark:text-blue-300',
    bookingUrlDe: 'https://gemini.google/de/subscriptions/?hl=de',
    bookingUrlEn: 'https://gemini.google/us/subscriptions/?hl=en',
  },
  Meta: {
    displayLabelDe: 'Meta - Muse',
    displayLabelEn: 'Meta - Muse',
    accentClass:
      'border-indigo-200 dark:border-indigo-900/70 bg-indigo-50/60 dark:bg-indigo-950/20',
    badgeClass: 'bg-indigo-100 dark:bg-indigo-900/60 text-indigo-800 dark:text-indigo-300',
    bookingUrlDe: 'https://muse.ai/',
    bookingUrlEn: 'https://muse.ai/',
  },
  SpaceXSI: {
    displayLabelDe: 'SpaceXSI - Grok',
    displayLabelEn: 'SpaceXSI - Grok',
    accentClass: 'border-slate-300 dark:border-slate-700 bg-slate-100/70 dark:bg-slate-800/40',
    badgeClass: 'bg-slate-200 dark:bg-slate-700 text-slate-900 dark:text-slate-100',
    bookingUrlDe: 'https://grok.com/plans',
    bookingUrlEn: 'https://grok.com/plans',
  },
  Alibaba: {
    displayLabelDe: 'Alibaba - Qwen (App / Work)',
    displayLabelEn: 'Alibaba - Qwen (App / Work)',
    accentClass: 'border-fuchsia-200 dark:border-fuchsia-900/70 bg-fuchsia-50/60 dark:bg-fuchsia-950/20',
    badgeClass: 'bg-fuchsia-100 dark:bg-fuchsia-900/60 text-fuchsia-800 dark:text-fuchsia-300',
    bookingUrlDe: 'https://qwen.ai/',
    bookingUrlEn: 'https://qwen.ai/',
  },
  Moonshot: {
    displayLabelDe: 'Moonshot - Kimi',
    displayLabelEn: 'Moonshot - Kimi',
    accentClass: 'border-cyan-200 dark:border-cyan-900/70 bg-cyan-50/60 dark:bg-cyan-950/20',
    badgeClass: 'bg-cyan-100 dark:bg-cyan-900/60 text-cyan-800 dark:text-cyan-300',
    bookingUrlDe: 'https://www.kimi.com/membership/pricing',
    bookingUrlEn: 'https://www.kimi.com/membership/pricing',
  },
  'Z.ai': {
    displayLabelDe: 'Z.ai - GLM (Coding-Plan)',
    displayLabelEn: 'Z.ai - GLM (Coding Plan)',
    accentClass: 'border-lime-200 dark:border-lime-900/70 bg-lime-50/60 dark:bg-lime-950/20',
    badgeClass: 'bg-lime-100 dark:bg-lime-900/60 text-lime-800 dark:text-lime-300',
    bookingUrlDe: 'https://z.ai/subscribe',
    bookingUrlEn: 'https://z.ai/subscribe',
  },
  Mistral: {
    displayLabelDe: 'Mistral - Vibe (Le Chat)',
    displayLabelEn: 'Mistral - Vibe (Le Chat)',
    accentClass:
      'border-orange-200 dark:border-orange-900/70 bg-orange-50/60 dark:bg-orange-950/20',
    badgeClass: 'bg-orange-100 dark:bg-orange-900/60 text-orange-800 dark:text-orange-300',
    bookingUrlDe: 'https://mistral.ai/pricing',
    bookingUrlEn: 'https://mistral.ai/pricing',
  },
  MiniMax: {
    displayLabelDe: 'MiniMax - M Plan (App / Coding)',
    displayLabelEn: 'MiniMax - M Plan (App / Coding)',
    accentClass: 'border-pink-200 dark:border-pink-900/70 bg-pink-50/60 dark:bg-pink-950/20',
    badgeClass: 'bg-pink-100 dark:bg-pink-900/60 text-pink-800 dark:text-pink-300',
    bookingUrlDe: 'https://www.minimax.io/m-plan',
    bookingUrlEn: 'https://www.minimax.io/m-plan',
  },
  Microsoft: {
    displayLabelDe: 'Microsoft - Copilot (M365)',
    displayLabelEn: 'Microsoft - Copilot (M365)',
    accentClass: 'border-sky-200 dark:border-sky-900/70 bg-sky-50/60 dark:bg-sky-950/20',
    badgeClass: 'bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-300',
    bookingUrlDe: 'https://www.microsoft.com/de-de/copilot/pricing/individuals',
    bookingUrlEn: 'https://www.microsoft.com/en-us/copilot/pricing/individuals',
  },
  Proton: {
    displayLabelDe: 'Proton - Lumo (Proton Mail)',
    displayLabelEn: 'Proton - Lumo (Proton Mail)',
    accentClass:
      'border-purple-200 dark:border-purple-900/70 bg-purple-50/60 dark:bg-purple-950/20',
    badgeClass: 'bg-purple-100 dark:bg-purple-900/60 text-purple-800 dark:text-purple-300',
    bookingUrlDe: 'https://proton.me/de/lumo/pricing',
    bookingUrlEn: 'https://proton.me/lumo/pricing',
  },
  Perplexity: {
    displayLabelDe: 'Perplexity (Multi-Modell)',
    displayLabelEn: 'Perplexity (Multi-Model)',
    accentClass: 'border-teal-200 dark:border-teal-900/70 bg-teal-50/60 dark:bg-teal-950/20',
    badgeClass: 'bg-teal-100 dark:bg-teal-900/60 text-teal-800 dark:text-teal-300',
    bookingUrlDe: 'https://www.perplexity.ai/hub/pricing',
    bookingUrlEn: 'https://www.perplexity.ai/hub/pricing',
  },
  Poe: {
    displayLabelDe: 'Poe - Quora (Multi-Modell)',
    displayLabelEn: 'Poe - Quora (Multi-Model)',
    accentClass:
      'border-violet-200 dark:border-violet-900/70 bg-violet-50/60 dark:bg-violet-950/20',
    badgeClass: 'bg-violet-100 dark:bg-violet-900/60 text-violet-800 dark:text-violet-300',
    bookingUrlDe: 'https://poe.com/subscriptions',
    bookingUrlEn: 'https://poe.com/subscriptions',
  },
  Kagi: {
    displayLabelDe: 'Kagi - Assistant (Multi-Modell)',
    displayLabelEn: 'Kagi - Assistant (Multi-Model)',
    accentClass: 'border-rose-200 dark:border-rose-900/70 bg-rose-50/60 dark:bg-rose-950/20',
    badgeClass: 'bg-rose-100 dark:bg-rose-900/60 text-rose-800 dark:text-rose-300',
    bookingUrlDe: 'https://help.kagi.com/kagi/plans/plan-types.html',
    bookingUrlEn: 'https://help.kagi.com/kagi/plans/plan-types.html',
  },
};

export const LAB_ACCENT: Record<MonitoredLab, string> = MONITORED_LAB_ORDER.reduce(
  (acc, lab) => {
    acc[lab] = MONITORED_LAB_META[lab].accentClass;
    return acc;
  },
  {} as Record<MonitoredLab, string>
);

export const LAB_BADGE: Record<MonitoredLab, string> = MONITORED_LAB_ORDER.reduce(
  (acc, lab) => {
    acc[lab] = MONITORED_LAB_META[lab].badgeClass;
    return acc;
  },
  {} as Record<MonitoredLab, string>
);

export function getMonitoredLabDisplayLabel(lab: MonitoredLab, lang: 'de' | 'en'): string {
  const meta = MONITORED_LAB_META[lab];
  if (!meta) return lab;
  return lang === 'de' ? meta.displayLabelDe : meta.displayLabelEn;
}

export function matchMonitoredLabKey(creatorOrId: string): MonitoredLab | null {
  const low = (creatorOrId || '').toLowerCase();
  if (!low) return null;
  if (low.includes('openai') || low.includes('chatgpt')) return 'OpenAI';
  if (low.includes('anthropic') || low.includes('claude')) return 'Anthropic';
  if (low.includes('google') || low.includes('gemini')) return 'Google';
  if (low.includes('meta') || low.includes('muse')) return 'Meta';
  if (low.includes('xai') || low.includes('spacex') || low.includes('grok')) return 'SpaceXSI';
  if (low.includes('alibaba') || low.includes('qwen')) return 'Alibaba';
  if (low.includes('moonshot') || low.includes('kimi')) return 'Moonshot';
  if (low.includes('z.ai') || low.includes('z ai') || low.includes('zhipu') || /\bglm\b/.test(low)) return 'Z.ai';
  if (low.includes('mistral')) return 'Mistral';
  if (low.includes('minimax') || low.includes('hailuo')) return 'MiniMax';
  if (low.includes('microsoft') || low.includes('copilot') || low.includes('m365')) return 'Microsoft';
  if (low.includes('proton') || low.includes('lumo')) return 'Proton';
  if (low.includes('perplexity')) return 'Perplexity';
  if (low === 'poe' || low.includes('quora') || /\bpoe\b/.test(low)) return 'Poe';
  if (low.includes('kagi')) return 'Kagi';
  return null;
}

export function normalizeMonitoredLab(rawLab: string): MonitoredLab {
  return matchMonitoredLabKey(rawLab) || (rawLab as MonitoredLab);
}

/**
 * Single shared consumer plan label formatter across Checker, Ökosystem, and Rangliste.
 */
export function formatShortPlanLabel(planName: string): string {
  return (planName || '')
    .replace(
      /^(ChatGPT|Claude|Google AI|Grok|Qwen|Kimi|GLM Coding|M Plan|Mistral|Microsoft 365|Lumo|Perplexity|Poe|Kagi)\s+/i,
      ''
    )
    .trim();
}

interface PlanApiAccessMeta {
  includesApiKey: true;
  apiAccessKind: 'credits' | 'key' | 'coding-key';
  apiKeyNoteDe: string;
  apiKeyNoteEn: string;
}

const KIMI_CODE_API_META: PlanApiAccessMeta = {
  includesApiKey: true,
  apiAccessKind: 'coding-key',
  apiKeyNoteDe:
    'Inkl. Kimi-Code-API-Schlüssel für Coding-/CLI-Tools im Abo-Kontingent (allgemeine API separat)',
  apiKeyNoteEn:
    'Includes Kimi Code API key for coding/CLI tools within plan quota (general API billed separately)',
};

const POE_API_META: PlanApiAccessMeta = {
  includesApiKey: true,
  apiAccessKind: 'key',
  apiKeyNoteDe:
    'Direkter OpenAI-kompatibler API-Schlüssel (api.poe.com/v1) aus demselben Punkte-Kontingent über dutzende Modelle',
  apiKeyNoteEn:
    'Direct OpenAI-compatible API key (api.poe.com/v1) sharing the same compute-points pool across dozens of models',
};

const GLM_CODING_API_META: PlanApiAccessMeta = {
  includesApiKey: true,
  apiAccessKind: 'coding-key',
  apiKeyNoteDe:
    'Inkl. Coding-API-Schlüssel für IDEs & Agenten (Claude Code, Cursor, Cline, OpenCode; nicht als allgemeine API nutzbar)',
  apiKeyNoteEn:
    'Includes Coding API key for IDEs & agents (Claude Code, Cursor, Cline, OpenCode; separate from general pay-as-you-go API)',
};

const MINIMAX_M_PLAN_API_META: PlanApiAccessMeta = {
  includesApiKey: true,
  apiAccessKind: 'key',
  apiKeyNoteDe:
    'Inkl. API-Schlüssel für externe Coding-Tools & Agenten im M-Plan-Kontingent (neben MiniMax Code Web/Desktop/Mobile)',
  apiKeyNoteEn:
    'Includes API key for external coding tools & agents within the M Plan quota (alongside MiniMax Code web/desktop/mobile)',
};

/**
 * Authoritative curated fallback plans for labs whose pricing pages are JS SPAs or kept outside
 * the auto-generated pricingSnapshotData.ts so live snapshot syncs never overwrite them.
 */
export const EXTRA_DEFAULT_LAB_PLANS: LabPlanInfo[] = [
  {
    lab: 'Alibaba',
    planName: 'Qwen Lite',
    tierKey: 'standard',
    usMonthly: '$4-7',
    deMonthly: '4-7€',
    billingNotes: 'Qwen App entry tier (~400 credits/mo; web chat at chat.qwen.ai is free)',
    sourceUrl: 'https://qwen.ai/',
  },
  {
    lab: 'Alibaba',
    planName: 'Qwen Plus',
    tierKey: 'pro',
    usMonthly: '$19-20',
    deMonthly: '19-20€',
    billingNotes: 'Qwen App / QwenWork Plus (~2,000 credits/mo; yearly discount)',
    sourceUrl: 'https://qwen.ai/',
  },
  {
    lab: 'Alibaba',
    planName: 'Qwen Pro',
    tierKey: 'ultra',
    usMonthly: '$40-99',
    deMonthly: '40-99€',
    billingNotes: 'QwenWork Pro (40 USD) / Qwen App Pro (~99 USD, ~10,500 credits/mo)',
    sourceUrl: 'https://qwen.ai/',
  },
  {
    lab: 'Z.ai',
    planName: 'GLM Coding Lite',
    tierKey: 'standard',
    usMonthly: '$18',
    deMonthly: '18€',
    billingNotes: 'Coding-agent plan (2k/5h, 10k/wk; web chat at chat.z.ai is free)',
    sourceUrl: 'https://z.ai/subscribe',
  },
  {
    lab: 'Z.ai',
    planName: 'GLM Coding Pro',
    tierKey: 'pro',
    usMonthly: '$80',
    deMonthly: '80€',
    billingNotes: 'Daily agentic coding (12k/5h, 60k/wk; GLM-5.4 / GLM-5.3)',
    sourceUrl: 'https://z.ai/subscribe',
  },
  {
    lab: 'Z.ai',
    planName: 'GLM Coding Max',
    tierKey: 'ultra',
    usMonthly: '$168',
    deMonthly: '168€',
    billingNotes: 'Heavy agentic coding (28k/5h, 140k/wk; GLM-5.4 / GLM-5.3)',
    sourceUrl: 'https://z.ai/subscribe',
  },
  {
    lab: 'MiniMax',
    planName: 'M Plan Go',
    tierKey: 'standard',
    usMonthly: '$22',
    deMonthly: '22€',
    billingNotes: 'MiniMax Code web/desktop/mobile + API key (M4, M3.1 Flash; no video)',
    sourceUrl: 'https://www.minimax.io/m-plan',
  },
  {
    lab: 'MiniMax',
    planName: 'M Plan Explore',
    tierKey: 'pro',
    usMonthly: '$55',
    deMonthly: '55€',
    billingNotes: '3x Go quota, incl. H3 Video/Image + API key',
    sourceUrl: 'https://www.minimax.io/m-plan',
  },
  {
    lab: 'MiniMax',
    planName: 'M Plan Build',
    tierKey: 'ultra',
    usMonthly: '$132',
    deMonthly: '132€',
    billingNotes: '7.5x Go quota, heavy coding & long context + API key',
    sourceUrl: 'https://www.minimax.io/m-plan',
  },
  {
    lab: 'MiniMax',
    planName: 'M Plan Scale',
    tierKey: 'ultra',
    usMonthly: '$200',
    deMonthly: '200€',
    billingNotes: '11.5x Go quota, weekly-only limits (no 5h cap) + API key',
    sourceUrl: 'https://www.minimax.io/m-plan',
  },
];

/**
 * Authoritative API-access/credits metadata per consumer plan.
 * Kept outside auto-generated pricingSnapshotData.ts so automated live syncs always preserve it.
 */
export const PLAN_API_ACCESS_DEFAULTS: Record<string, PlanApiAccessMeta> = {
  'OpenAI|chatgpt pro': {
    includesApiKey: true,
    apiAccessKind: 'credits',
    apiKeyNoteDe:
      'Inkl. monatliches API-Guthaben in Abo-Höhe (100–500 USD/Mo., ab Tag 7 per Verknüpfung aktivierbar, verfällt am Monatsende)',
    apiKeyNoteEn:
      'Includes matching monthly API credits (100–500 USD/mo after 7 active days via billing link, non-rollover)',
  },
  'Anthropic|claude max': {
    includesApiKey: true,
    apiAccessKind: 'credits',
    apiKeyNoteDe:
      'Inkl. 100 USD/Mo. allgemeine Claude-Platform-API-Credits (manuell per Console-Verknüpfung aktivierbar, verfallen am Monatsende; interaktives Claude Code läuft übers Abo-Limit)',
    apiKeyNoteEn:
      'Includes 100 USD/mo general Claude Platform API credits (claim & link to Console org, expires monthly; interactive Claude Code uses subscription limits)',
  },
  'Anthropic|claude ultra': {
    includesApiKey: true,
    apiAccessKind: 'credits',
    apiKeyNoteDe:
      'Inkl. 200 USD/Mo. allgemeine Claude-Platform-API-Credits (manuell per Console-Verknüpfung aktivierbar, verfallen am Monatsende; interaktives Claude Code läuft übers Abo-Limit)',
    apiKeyNoteEn:
      'Includes 200 USD/mo general Claude Platform API credits (claim & link to Console org, expires monthly; interactive Claude Code uses subscription limits)',
  },
  'Google|google ai pro': {
    includesApiKey: true,
    apiAccessKind: 'credits',
    apiKeyNoteDe:
      'Inkl. 10 USD/Mo. Gemini-API-Guthaben (12 Mo. gültig; manuell im Google AI Studio unter „Claim API credits“ aktivieren & Cloud-Abrechnung verknüpfen, nur persönl. Hauptkonto)',
    apiKeyNoteEn:
      'Includes 10 USD/mo Gemini API credits (valid 12 mo.; manually claim in Google AI Studio & link Cloud billing, personal primary subscriber only)',
  },
  'Google|google ai ultra': {
    includesApiKey: true,
    apiAccessKind: 'credits',
    apiKeyNoteDe:
      'Inkl. 40–100 USD/Mo. Gemini-API-Guthaben (12 Mo. gültig; manuell im Google AI Studio aktivieren & Cloud-Abrechnung verknüpfen, nur persönl. Hauptkonto)',
    apiKeyNoteEn:
      'Includes 40–100 USD/mo Gemini API credits (valid 12 mo.; manually claim in Google AI Studio & link Cloud billing, personal primary subscriber only)',
  },
  'Moonshot|kimi plus': KIMI_CODE_API_META,
  'Moonshot|kimi pro': KIMI_CODE_API_META,
  'Moonshot|kimi max': KIMI_CODE_API_META,
  'Moonshot|kimi ultra': KIMI_CODE_API_META,
  'Z.ai|glm coding lite': GLM_CODING_API_META,
  'Z.ai|glm coding pro': GLM_CODING_API_META,
  'Z.ai|glm coding max': GLM_CODING_API_META,
  'MiniMax|m plan go': MINIMAX_M_PLAN_API_META,
  'MiniMax|m plan explore': MINIMAX_M_PLAN_API_META,
  'MiniMax|m plan build': MINIMAX_M_PLAN_API_META,
  'MiniMax|m plan scale': MINIMAX_M_PLAN_API_META,
  'Mistral|mistral pro': {
    includesApiKey: true,
    apiAccessKind: 'credits',
    apiKeyNoteDe:
      'Inkl. 15 USD/Mo. eigenständiges Mistral-API-Guthaben (auch für Drittanbieter-Tools/Agenten nutzbar) zusätzlich zum separaten Vibe-Kontingent',
    apiKeyNoteEn:
      'Includes 15 USD/mo standalone Mistral API credits (usable in third-party tools/agents) alongside the separate Vibe allowance',
  },
  'Mistral|mistral team': {
    includesApiKey: true,
    apiAccessKind: 'credits',
    apiKeyNoteDe:
      'Inkl. monatliches Mistral-API-Guthaben pro Nutzer im globalen Abo zusätzlich zum separaten Vibe-Kontingent',
    apiKeyNoteEn:
      'Includes monthly standalone Mistral API credits per user under Mistral’s global subscription alongside the separate Vibe allowance',
  },
  'Mistral|mistral max': {
    includesApiKey: true,
    apiAccessKind: 'credits',
    apiKeyNoteDe:
      'Inkl. 75 USD/Mo. eigenständiges Mistral-API-Guthaben (auch für Drittanbieter-Tools/Agenten nutzbar) zusätzlich zu ca. 1.500 USD API-Äquivalent in Mistral Vibe (5x Pro)',
    apiKeyNoteEn:
      'Includes 75 USD/mo standalone Mistral API credits (usable in third-party tools/agents) alongside ~1,500 USD API-equivalent allowance in Mistral Vibe (5x Pro)',
  },
  'Proton|lumo ultra': {
    includesApiKey: true,
    apiAccessKind: 'credits',
    apiKeyNoteDe:
      'Inkl. 50 USD/Mo. API-Zugang / Guthaben für Lumo API im Ultra-Abo',
    apiKeyNoteEn:
      'Includes 50 USD/mo API access/credits in the Lumo Ultra subscription',
  },
  'Poe|poe entry': POE_API_META,
  'Poe|poe premium': POE_API_META,
  'Poe|poe premium plus': POE_API_META,
  'Poe|poe pro': POE_API_META,
  'Poe|poe pro max': POE_API_META,
};

export function applyPlanApiAccessDefaults(plans: LabPlanInfo[]): LabPlanInfo[] {
  return plans.map((plan) => {
    const lab = normalizeMonitoredLab(plan.lab);
    const key = `${lab}|${(plan.planName || '').trim().toLowerCase()}`;
    const meta = PLAN_API_ACCESS_DEFAULTS[key];
    if (!meta) {
      return lab === plan.lab ? plan : { ...plan, lab };
    }
    return {
      ...plan,
      lab,
      includesApiKey: plan.includesApiKey ?? meta.includesApiKey,
      apiAccessKind: plan.apiAccessKind ?? meta.apiAccessKind,
      apiKeyNoteDe: plan.apiKeyNoteDe ?? meta.apiKeyNoteDe,
      apiKeyNoteEn: plan.apiKeyNoteEn ?? meta.apiKeyNoteEn,
    };
  });
}

const ALL_DEFAULT_LAB_PLANS: LabPlanInfo[] = (() => {
  const seen = new Set<string>();
  const deduped: LabPlanInfo[] = [];
  for (const plan of [...DEFAULT_LAB_PLANS, ...EXTRA_DEFAULT_LAB_PLANS]) {
    const lab = normalizeMonitoredLab(plan.lab);
    const key = `${lab}|${(plan.planName || '').trim().toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);
    deduped.push(lab === plan.lab ? plan : { ...plan, lab });
  }
  return deduped;
})();

const DEFAULT_PLAN_BY_KEY = new Map<string, LabPlanInfo>(
  applyPlanApiAccessDefaults(ALL_DEFAULT_LAB_PLANS).map((p) => [
    `${p.lab}|${p.planName.trim().toLowerCase()}`,
    p,
  ])
);

const LAB_ORDER_INDEX = new Map<MonitoredLab, number>(
  MONITORED_LAB_ORDER.map((lab, idx) => [lab, idx])
);

export function mergePricingPlansWithDefaults(livePlans?: LabPlanInfo[] | null): LabPlanInfo[] {
  const canonicalDefaults = applyPlanApiAccessDefaults(ALL_DEFAULT_LAB_PLANS);
  if (!livePlans || livePlans.length === 0) {
    return [...canonicalDefaults].sort((a, b) => {
      const ia = LAB_ORDER_INDEX.get(a.lab) ?? 999;
      const ib = LAB_ORDER_INDEX.get(b.lab) ?? 999;
      return ia - ib;
    });
  }

  const seen = new Set<string>();
  const normalizedLive: LabPlanInfo[] = [];
  for (const plan of livePlans) {
    const lab = normalizeMonitoredLab(plan.lab);
    const dedupeKey = `${lab}|${(plan.planName || '').trim().toLowerCase()}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    const fallbackMeta = DEFAULT_PLAN_BY_KEY.get(dedupeKey);
    const apiMeta = PLAN_API_ACCESS_DEFAULTS[dedupeKey];
    normalizedLive.push({
      ...plan,
      lab,
      includesApiKey: plan.includesApiKey ?? apiMeta?.includesApiKey ?? fallbackMeta?.includesApiKey,
      apiAccessKind: plan.apiAccessKind ?? apiMeta?.apiAccessKind ?? fallbackMeta?.apiAccessKind,
      apiKeyNoteDe: plan.apiKeyNoteDe ?? apiMeta?.apiKeyNoteDe ?? fallbackMeta?.apiKeyNoteDe,
      apiKeyNoteEn: plan.apiKeyNoteEn ?? apiMeta?.apiKeyNoteEn ?? fallbackMeta?.apiKeyNoteEn,
    });
  }

  const presentLabs = new Set(normalizedLive.map((p) => p.lab));
  const missingDefaults = canonicalDefaults.filter((p) => !presentLabs.has(p.lab));
  const combined = missingDefaults.length > 0 ? [...normalizedLive, ...missingDefaults] : normalizedLive;

  return combined.sort((a, b) => {
    const ia = LAB_ORDER_INDEX.get(a.lab) ?? 999;
    const ib = LAB_ORDER_INDEX.get(b.lab) ?? 999;
    return ia - ib;
  });
}
