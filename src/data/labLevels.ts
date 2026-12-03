export interface TimelineLabLevel {
  id: string;
  /** Model family display name (consistent across SearchBar and History tab) */
  label: string;
  /** Underlying lab / company name for tooltips and matching context */
  companyLabel: string;
  /** Backwards-compatible alias for company/family hint */
  familyHint: string;
  /** Brand color inspired by the company/model logo, tuned for light & dark mode legibility */
  color: string;
  match: (m: {
    companyName?: string;
    company?: string;
    displayName: string;
    name?: string;
  }) => boolean;
}

/**
 * 12 main model families — single source of truth shared between SearchBar pills
 * and TimelineScatterplot multi-level buttons/curves, sorted alphabetically by family name.
 * Brand colors mirror each company/family logo while remaining distinct in light & dark mode.
 */
export const TIMELINE_MAIN_LAB_LEVELS: TimelineLabLevel[] = [
  {
    id: 'ChatGPT',
    label: 'ChatGPT',
    companyLabel: 'OpenAI',
    familyHint: 'OpenAI',
    color: '#10a37f', // OpenAI Emerald Teal
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return (
        comp === 'openai' ||
        raw.includes('openai') ||
        raw.includes('chatgpt') ||
        /\bgpt[-\s]?\d|\bo[134](?:\s|$|-)/i.test(raw)
      );
    },
  },
  {
    id: 'Claude',
    label: 'Claude',
    companyLabel: 'Anthropic',
    familyHint: 'Anthropic',
    color: '#d97757', // Anthropic Terracotta Coral
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return comp === 'anthropic' || raw.includes('claude') || raw.includes('anthropic');
    },
  },
  {
    id: 'DeepSeek',
    label: 'DeepSeek',
    companyLabel: 'DeepSeek',
    familyHint: 'DeepSeek',
    color: '#4f46e5', // DeepSeek Whale Indigo-Blue
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return comp === 'deepseek' || raw.includes('deepseek');
    },
  },
  {
    id: 'Gemini',
    label: 'Gemini',
    companyLabel: 'Google',
    familyHint: 'Google',
    color: '#2563eb', // Google Gemini Royal Blue
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return comp === 'google' || raw.includes('gemini') || raw.includes('google');
    },
  },
  {
    id: 'GLM',
    label: 'GLM',
    companyLabel: 'Z.ai',
    familyHint: 'Z.ai',
    color: '#65a30d', // Z.ai Crisp Lime Green
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return comp === 'z ai' || comp === 'z.ai' || raw.includes('glm') || raw.includes('z.ai') || raw.includes('z ai');
    },
  },
  {
    id: 'Grok',
    label: 'Grok',
    companyLabel: 'SpaceXSI',
    familyHint: 'SpaceXSI',
    color: '#64748b', // SpaceXSI / Grok Monochrome Titanium Slate
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return (
        comp === 'spacexsi' ||
        comp === 'spacexai' ||
        comp === 'xai' ||
        raw.includes('spacexsi') ||
        raw.includes('spacexai') ||
        raw.includes('grok') ||
        /\bxai\b/.test(raw)
      );
    },
  },
  {
    id: 'Kimi',
    label: 'Kimi',
    companyLabel: 'Moonshot',
    familyHint: 'Moonshot',
    color: '#0891b2', // Kimi Cyan
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return comp === 'kimi' || comp === 'moonshot' || raw.includes('kimi') || raw.includes('moonshot');
    },
  },
  {
    id: 'MiMo',
    label: 'MiMo',
    companyLabel: 'Xiaomi',
    familyHint: 'Xiaomi',
    color: '#ea580c', // Xiaomi Signature Mi Orange
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return comp === 'xiaomi' || raw.includes('mimo') || raw.includes('xiaomi');
    },
  },
  {
    id: 'MiniMax',
    label: 'MiniMax',
    companyLabel: 'MiniMax',
    familyHint: 'MiniMax',
    color: '#db2777', // MiniMax Magenta-Pink
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return comp === 'minimax' || raw.includes('minimax');
    },
  },
  {
    id: 'Mistral',
    label: 'Mistral',
    companyLabel: 'Mistral',
    familyHint: 'Mistral',
    color: '#dc2626', // Mistral Crimson Red
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return comp === 'mistral' || comp === 'mistralai' || raw.includes('mistral');
    },
  },
  {
    id: 'Muse',
    label: 'Muse',
    companyLabel: 'Meta',
    familyHint: 'Meta',
    color: '#0284c7', // Meta Sky Blue
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return comp === 'meta' || raw.includes('muse') || raw.includes('llama') || /\bmeta\b/.test(raw);
    },
  },
  {
    id: 'Qwen',
    label: 'Qwen',
    companyLabel: 'Alibaba',
    familyHint: 'Alibaba',
    color: '#7c3aed', // Qwen Brand Purple
    match: (m) => {
      const comp = (m.companyName || '').toLowerCase();
      const raw = `${m.company || ''} ${m.displayName} ${m.name || ''}`.toLowerCase();
      return comp === 'alibaba' || raw.includes('qwen') || raw.includes('alibaba');
    },
  },
];

export const ALPHABETICAL_FAMILIES: string[] = TIMELINE_MAIN_LAB_LEVELS.map((l) => l.label);

export const DEFAULT_TIMELINE_LAB_LEVELS: string[] = ['ChatGPT', 'Claude', 'Gemini'];

/**
 * Resolves the unified brand color for any model family name, company name, or model record.
 */
export function getBrandColorForEntity(
  entity:
    | string
    | { companyName?: string; company?: string; displayName: string; name?: string }
    | null
    | undefined
): string | null {
  if (!entity) return null;
  if (typeof entity === 'string') {
    const clean = entity.trim();
    if (!clean) return null;
    const byId = TIMELINE_MAIN_LAB_LEVELS.find(
      (l) =>
        l.id.toLowerCase() === clean.toLowerCase() ||
        l.label.toLowerCase() === clean.toLowerCase() ||
        l.companyLabel.toLowerCase() === clean.toLowerCase()
    );
    if (byId) return byId.color;
    const matched = TIMELINE_MAIN_LAB_LEVELS.find((l) =>
      l.match({ companyName: clean, company: clean, displayName: clean, name: clean })
    );
    return matched ? matched.color : null;
  }
  const matched = TIMELINE_MAIN_LAB_LEVELS.find((l) => l.match(entity));
  return matched ? matched.color : null;
}
