import { BenchmarkComponent, Row33Metadata } from '../types';
import { toSafeHttpUrl } from '../utils/urlSafety';

/**
 * Benchmark components sorted in the active order of the Final Score (total weight = 7.5):
 * 1. Col D: IQ (AA-II v5) — 0.5× (6.67%)
 * 2. Col E: Non-Hallucination-Rate (Faktentreue) — 1.0× (13.33%)
 * 3. Col F: Science Knowledge (Faktenwissen) — 1.0× (13.33%)
 * 4. Col G: Integrity & Honesty (Integrität & Ehrlichkeit) — 1.0× (13.33%)
 * 5. Col H: Diagnostics (MLCR-AA) — 1.0× (13.33%)
 * 6. Col I: Data Analysis (ExcelAgent) — 0.5× (6.67%)
 * 7. Col J: Experimenting & Engineering (GDPx) — 1.0× (13.33%)
 * 8. Col K: Economic & Legal Work (Vals.ai) — 0.5× (6.67%)
 * 9. Col AR: Plot Reading (MMMU-Pro, x²/100 power stretch) — 1.0× (13.33%)
 */
/**
 * Shared concise explanation for the "Final Score" / "Standard" weighting pop-ups across
 * ScoreSlider, ExplodedBarChart, TimelineScatterplot, and WeightingPanel.
 */
export const FINAL_SCORE_TOOLTIP_DESCRIPTION = {
  de: 'Gewichteter Durchschnitt aus 9 unabhängigen Benchmarks (Gesamtgewicht 7,5: IQ, Datenanalyse/Excel & Wirtschaft/Recht je 0,5× gegen Doppelzählung des allgemeinen g-Faktors; MMMU-Pro quadratisch gestreckt via x²/100, damit jeder Prozentpunkt näher an 100 % überproportional stark zählt und blinde Textmodelle bei 0 bleiben) — ausgelegt auf verlässliche wissenschaftliche und berufliche Nutzung.',
  en: 'Weighted average of 9 independent benchmarks (total weight 7.5: IQ, Data Analysis/Excel & Econ/Legal each 0.5× to avoid double-counting the general g-factor; MMMU-Pro quadratically stretched via x²/100 so every percentage point closer to 100% carries disproportionately more weight while blind text-only models stay at 0) — built for reliable scientific and professional utility.',
} as const;

export const BENCHMARK_COMPONENTS: BenchmarkComponent[] = [
  {
    id: 'actCodeReason',
    key: 'actCodeReason',
    nameDe: 'IQ-Punktzahl',
    nameEn: 'IQ Score',
    sourceName: 'AA-II v5.x',
    sourceUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
    leaderboardUrl: 'https://artificialanalysis.ai/#intelligence',
    color: '#8B5CF6', // Purple
    darkColor: '#7C3AED',
    lightBg: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
    descriptionDe: 'Prozentwert des „Artificial Analysis Intelligence Index“ (AA-II). Der meistzitierte Benchmark/IQ-Test für Bots mit tausenden Aufgaben aus allen Disziplinen (rein englischer Text).',
    descriptionEn: 'Percentage score of the "Artificial Analysis Intelligence Index" (AA-II), the most cited general IQ-Test for bots across thousands of tasks in all disciplines (English text only).',
    formulaDesc: '0.5 × Score / 7.5',
    weightPct: 6.67,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'nonHallucination',
    key: 'nonHallucination',
    nameDe: 'Faktentreue',
    nameEn: 'Non-Hallucination-Rate',
    sourceName: 'Non-Hallu-Rate',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/omniscience#aa-omniscience-hallucination-rate',
    leaderboardUrl: 'https://artificialanalysis.ai/evaluations/omniscience#aa-omniscience-hallucination-rate',
    color: '#10B981', // Emerald
    darkColor: '#059669',
    lightBg: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
    descriptionDe: 'Nicht-Halluzinations-Rate in %: Misst, wie selten der Bot Fakten erfindet, wenn er nach unbekannten Inhalten gefragt wird. Für wissenschaftliche Zwecke ist es essenziell, dass der Bot ehrlich zugibt, wenn etwas unbekannt ist.',
    descriptionEn: 'Non-Hallucination Rate in %: Measures how rarely the bot fabricates facts when asked about unknown topics. Essential for research where models must truthfully admit limits.',
    formulaDesc: 'Score / 7.5',
    weightPct: 13.33,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'scienceKnowledge',
    key: 'scienceKnowledge',
    nameDe: 'Faktenwissen',
    nameEn: 'Scientific Knowledge',
    sourceName: 'AA-Omniscience',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/omniscience',
    leaderboardUrl: 'https://artificialanalysis.ai/evaluations/omniscience',
    color: '#3B82F6', // Blue
    darkColor: '#2563EB',
    lightBg: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
    descriptionDe: 'AA-Omniscience Accuracy (0–100%): Bewertet wissenschaftliches Fachwissen und faktische Genauigkeit über 6 Fachgebiete hinweg. v1.1 umfasst 3.000 Fragen (zuvor 6.000 in v1), nachdem gesättigte, mehrdeutige oder fehlerhafte Fragen herausgefiltert wurden, sowie 600 öffentliche Fragen.',
    descriptionEn: 'AA-Omniscience Accuracy (0–100%): Evaluates scientific domain knowledge and factual accuracy across 6 domains. v1.1 contains 3,000 questions, down from 6,000 in v1, filtering out saturated, ambiguous or erroneous questions, and 600 public questions.',
    formulaDesc: 'Score / 7.5',
    weightPct: 13.33,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'integrity',
    key: 'integrity',
    nameDe: 'Integrität & Ehrlichkeit',
    nameEn: 'Integrity & Honesty',
    sourceName: 'Integrity-Bench',
    sourceUrl: 'https://integrity-bench.com',
    leaderboardUrl: 'https://integrity-bench.com',
    color: '#F59E0B', // Amber
    darkColor: '#D97706',
    lightBg: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
    descriptionDe: 'Integrity-Bench: 75 % ist der Nullpunkt (Modell sagt immer „50:50 sicher“). Unter 75 % ist es im Schnitt arrogant und gibt mehr Sicherheit an als angebracht; 100 % = stets sicher wenn richtig & zweifelnd wenn falsch (Top ~82 %, viel Luft nach oben!).',
    descriptionEn: 'Integrity-Bench: 75% is the zero point (model always says "50:50 sure"). Below 75% it is arrogant on average, stating more certainty than warranted; 100% = always certain when right & doubtful when wrong (top ~82%, plenty of headroom).',
    formulaDesc: 'Score / 7.5',
    weightPct: 13.33,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'medReasoning',
    key: 'medReasoning',
    nameDe: 'Diagnostik',
    nameEn: 'Diagnostics',
    sourceName: 'MLCR-AA',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/mlcr-aa',
    leaderboardUrl: 'https://artificialanalysis.ai/evaluations/mlcr-aa',
    color: '#F43F5E', // Rose
    darkColor: '#E11D48',
    lightBg: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
    descriptionDe: 'Medical Long Context Reasoning (MLCR) in %: Bewertet Argumentationsketten über hunderte Seiten klinischer Fachliteratur hinweg und bestraft logische Widersprüche.',
    descriptionEn: 'Medical Long Context Reasoning Score (MLCR): Assesses continuous reasoning across hundreds of pages of clinical literature, penalizing contradictions in thought chains.',
    formulaDesc: 'Score / 7.5',
    weightPct: 13.33,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'excelAgent',
    key: 'excelAgent',
    nameDe: 'Datenanalyse',
    nameEn: 'Data Analysis',
    sourceName: 'ExcelAgent',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/aa-analyst-agent',
    leaderboardUrl: 'https://artificialanalysis.ai/evaluations/aa-analyst-agent',
    color: '#06B6D4', // Cyan
    darkColor: '#0891B2',
    lightBg: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/30',
    descriptionDe: 'Excel-Analyse-Agent: Misst den Prozentsatz korrekt autonom gelöster Datenanalyse- und Transformationsaufgaben direkt in Microsoft Excel (0,5× Gewicht wegen starker Überlappung mit IQ & Vals.ai).',
    descriptionEn: 'Excel Agent: Measures the percentage of correctly solved data analysis, quantitative operations, and automation tasks inside Microsoft Excel (0.5× weight due to strong overlap with IQ & Vals.ai).',
    formulaDesc: '0.5 × Score / 7.5',
    weightPct: 6.67,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'trickQuestions',
    key: 'trickQuestions',
    nameDe: 'Experimentieren & Engineering',
    nameEn: 'Experimenting & Engineering',
    sourceName: 'GDPx',
    sourceUrl: 'https://gdpx.semianalysis.com',
    leaderboardUrl: 'https://gdpx.semianalysis.com',
    color: '#6366F1', // Indigo
    darkColor: '#4F46E5',
    lightBg: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30',
    descriptionDe: 'Experimenting & Engineering (GDPx in %): Misst autonome Experimentier- und Engineering-Fähigkeiten in wertschöpfungsstarken Sektoren (Chip-Design, Cybersicherheit, Biologie, Finanzen, Recht, Quant Trading, Software-Entwicklung).',
    descriptionEn: 'Experimenting & Engineering (GDPx in %): Measures autonomous experimenting and engineering capabilities across high-impact sectors (chip design, cybersecurity, biology, finance, legal, quant trading, software engineering).',
    formulaDesc: 'Score / 7.5',
    weightPct: 13.33,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'econLegal',
    key: 'econLegal',
    nameDe: 'Wirtschaft & Recht',
    nameEn: 'Economic & Legal Work',
    sourceName: 'Vals v2.3',
    sourceUrl: 'https://www.vals.ai',
    leaderboardUrl: 'https://www.vals.ai/benchmarks',
    color: '#EA580C', // Orange
    darkColor: '#C2410C',
    lightBg: 'bg-orange-500/10 text-orange-400 border-orange-500/30',
    descriptionDe: 'Vals.ai Benchmark: Tausende Aufgaben in Finanzen (Excel), Programmieren und Rechtsarbeit. Prüft mehrstufige quantitative Arbeitsabläufe und strukturierte Datensätze.',
    descriptionEn: 'Vals.ai Benchmark: Solves multi-step quantitative workflows across finance (Excel), programming, and legal analysis with structured statistical environments.',
    formulaDesc: '0.5 × Score / 7.5',
    weightPct: 6.67,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'visionPlotOld',
    key: 'visionPlotOld',
    nameDe: 'Diagrammanalyse',
    nameEn: 'Plot Reading',
    sourceName: 'MMMU-Pro',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/mmmu-pro',
    leaderboardUrl: 'https://artificialanalysis.ai/evaluations/mmmu-pro',
    color: '#EC4899', // Pink / Magenta
    darkColor: '#DB2777',
    lightBg: 'bg-pink-500/10 text-pink-400 border-pink-500/30',
    descriptionDe: 'MMMU-Pro Bild- & Diagrammanalyse in % über 1.730 multidisziplinäre visuelle Fragen. Quadratisch gestreckt via x²/100 (ohne Bodenabzug): Blinde Modelle bleiben bei 0, jeder Prozentpunkt näher an 100 % zählt überproportional stark.',
    descriptionEn: 'MMMU-Pro visual plot & chart reading score in % across 1,730 multi-discipline questions. Power-stretched via x²/100 (no floor subtraction): blind models stay at 0 while every percentage point closer to 100% carries disproportionately more weight.',
    formulaDesc: '(Score² / 100) / 7.5',
    weightPct: 13.33,
    transform: (val: number) => {
      const clamped = Math.max(0, Math.min(100, val));
      return (clamped * clamped) / 100;
    },
  },
];

/**
 * Additional historical benchmark component (SimpleBench)
 * preserved for Timeline, Compare, and Correlations.
 */
export const RETIRED_TIMELINE_BENCHMARKS: BenchmarkComponent[] = [
  {
    id: 'trickQuestionsOld',
    key: 'trickQuestionsOld',
    nameDe: 'SimpleBench',
    nameEn: 'SimpleBench',
    sourceName: 'SimpleBench',
    sourceUrl: 'https://simple-bench.com',
    leaderboardUrl: 'https://simple-bench.com',
    color: '#6366F1',
    darkColor: '#4F46E5',
    lightBg: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30',
    descriptionDe: 'SimpleBench (200 Einfachauswahl-Fangfragen, 1 aus 6): Prüft räumliches (3D) Vorstellungsvermögen, gesunden Menschenverstand und soziale Intuition — für Menschen leicht, für Bots ohne physische Welterfahrung schwer. Ratewahrscheinlichkeit (16,67 %) wird auf 0 % umskaliert (1,2 × (Wert − 16,67)); fließt nicht mehr in die Finale Punktzahl ein.',
    descriptionEn: 'SimpleBench (200 single-choice trick questions, 1 of 6): Tests 3D spatial reasoning, common sense, and social intuition — easy for humans, notoriously hard for bots without physical-world experience. Rescaled so random guessing (16.67%) equals 0% (1.2 × (Score − 16.67)); no longer included in the Final Score.',
    formulaDesc: '1.2 × (Score − 16.67)',
    weightPct: 0,
    transform: (val: number) => Math.max(0, Math.min(100, 1.2 * (val - 16.6666))),
  },
];

/**
 * Resolves a bilingual score/category label given an optional raw CSV string or BenchmarkComponent.
 * Keeps in sync with original CSV strings while providing precise German translations when German is active.
 */
export function getBenchmarkCategoryLabel(
  rawCsvOrKey: string | undefined,
  lang: 'de' | 'en',
  compFallback?: BenchmarkComponent | null,
  isPreTranslatedDe = false
): string {
  if (!rawCsvOrKey && !compFallback) return '';
  const raw = (rawCsvOrKey || compFallback?.key || '').trim();
  const lower = raw.toLowerCase();
  const isInternalOldKey = /^(trickquestionsold|visionplotold)$/i.test(raw);

  if (lang === 'en') {
    // English: return raw CSV Row-2 string verbatim whenever present
    if (raw && raw !== '-' && !raw.startsWith('Col ') && !isInternalOldKey) {
      if (lower.includes('plot reading')) return 'Plot Reading';
      return raw.replace(/_old\b/i, ' old');
    }
    return compFallback?.nameEn || raw;
  }

  // German: if already translated via weekly AI sync of Row 2, normalize legacy labels and preserve directly
  if (isPreTranslatedDe && raw && raw !== '-' && !raw.startsWith('Col ') && !isInternalOldKey) {
    if (lower === 'iq-score' || lower === 'iq score') return 'IQ-Punktzahl';
    if (lower.includes('diagrammanalyse (alt')) return 'Diagrammanalyse';
    return raw;
  }

  // German fallback when Row-2 string matches retired/old keys or hints
  if (lower.includes('iqold') || lower === 'iq_old' || lower === 'iq old' || lower.includes('iq (alt') || lower.includes('iq (old')) {
    return 'IQ (alt)';
  }
  if (lower.includes('nonhalluold') || lower.includes('non-hallu-rate_old') || lower.includes('non-hallu-rate old') || lower.includes('faktentreue (alt') || lower.includes('non-hallu-rate (old')) {
    return 'Faktentreue (alt)';
  }
  if (lower.includes('scienceknowledgeold') || lower.includes('science knowledge_old') || lower.includes('science knowledge old') || lower.includes('faktenwissen (alt') || lower.includes('science knowledge (old')) {
    return 'Faktenwissen (alt)';
  }
  if (lower.includes('trickquestionsold') || lower.includes('trick questions_old') || lower.includes('trick questions old') || lower.includes('trickfragen') || lower.includes('simplebench')) {
    return lower.includes('trick') ? 'Trickfragen (alt)' : 'SimpleBench';
  }
  // Plot Reading / MMMU-Pro is an active benchmark (#9), never "(alt)"
  if (
    lower.includes('visionplotold') ||
    lower.includes('plot reading') ||
    lower.includes('diagrammanalyse') ||
    lower.includes('mmmu')
  ) {
    return 'Diagrammanalyse';
  }

  if (compFallback && compFallback.id === 'trickQuestionsOld') {
    if (lower.includes('trick questions')) return lower.includes('old') ? 'Trickfragen (alt)' : 'Trickfragen';
    return lower.includes('old') ? `${compFallback.nameDe} (alt)` : compFallback.nameDe;
  }

  // German: translate standard score labels into German
  if (lower.includes('iq') || lower.includes('aa-ii')) return 'IQ-Punktzahl';
  if (lower.includes('non-hallu') || lower.includes('faktentreue')) return 'Faktentreue';
  if (lower.includes('science knowledge') || lower.includes('scientific knowledge') || lower.includes('faktenwissen') || lower.includes('omniscience')) return 'Faktenwissen';
  if (lower.includes('integrity') || lower.includes('honesty') || lower.includes('anti-arrog') || lower.includes('anti arrog') || lower.includes('integrität')) return 'Integrität & Ehrlichkeit';
  if (lower.includes('plot') || lower.includes('diagramm') || lower.includes('vision') || lower.includes('mmmu')) return 'Diagrammanalyse';
  if (lower.includes('diagnostic') || lower.includes('diagnostik') || lower.includes('medical') || lower.includes('mlcr')) return 'Diagnostik';
  if (lower.includes('data analysis') || lower.includes('datenanalyse') || lower.includes('excel')) return 'Datenanalyse';
  if (lower.includes('experimenting') || lower.includes('engineering') || lower.includes('agentic') || lower.includes('gdpx')) return 'Experimentieren & Engineering';
  if (lower.includes('trick') || lower.includes('simplebench') || lower.includes('(3d)')) return 'Fangfragen';
  if (lower.includes('econ') || lower.includes('legal') || lower.includes('wirtschaft') || lower.includes('recht') || lower.includes('vals')) return 'Wirtschaft & Recht';

  if (compFallback) {
    return compFallback.nameDe;
  }
  return raw;
}

/**
 * Resolves the composite score label (slider index 0 = Final Score)
 * synced from Google Sheet Row 2.
 */
export function getCompositeScoreLabel(
  _index: 0,
  rawCsvName: string | undefined,
  lang: 'de' | 'en',
  fallbackLabel: string,
  isPreTranslatedDe = false
): string {
  const raw = (rawCsvName || '').replace(/\s+/g, ' ').trim();
  if (!raw) return fallbackLabel;

  const lower = raw.toLowerCase();

  if (lang === 'en') {
    if (lower === 'new' || lower === 'new score') return 'Final Score';
    return raw;
  }

  // Normalize German labels even when pre-translated (guards against stale cached "Gesamt-Score" / "Neuer Score")
  if (
    lower === 'new' ||
    lower === 'new score' ||
    lower === 'final' ||
    lower === 'final score' ||
    lower === 'neuer score' ||
    lower === 'gesamt-score' ||
    lower === 'gesamtscore' ||
    lower === 'finale punktzahl'
  ) {
    return 'Finale Punktzahl';
  }

  if (isPreTranslatedDe) {
    return raw;
  }

  return raw;
}

export interface BenchmarkSourceMeta {
  label: string;
  url?: string;
}

/**
 * Resolves the display label and sanitized external http(s) source URL for a benchmark,
 * preferring live Google Sheet Row 33 metadata over built-in defaults.
 */
export function resolveBenchmarkSourceMeta(
  comp: BenchmarkComponent,
  row33Meta?: Row33Metadata
): BenchmarkSourceMeta {
  let syncedItem: { text: string; sourceUrl?: string } | undefined;
  if (row33Meta) {
    const id = comp.id;
    if (id in row33Meta.benchmarks) {
      syncedItem = row33Meta.benchmarks[id as keyof typeof row33Meta.benchmarks];
    } else if (id in row33Meta.retiredBenchmarks) {
      syncedItem = row33Meta.retiredBenchmarks[id as keyof typeof row33Meta.retiredBenchmarks];
    }
  }

  const label = (syncedItem?.text || comp.sourceName || 'Benchmark').trim();
  const safeSyncedUrl = toSafeHttpUrl(syncedItem?.sourceUrl);
  const safeDefaultUrl = toSafeHttpUrl(comp.sourceUrl);
  return {
    label,
    url: safeSyncedUrl || safeDefaultUrl,
  };
}

/**
 * Returns a compact hostname label (without leading "www.") for inline source links.
 */
export function formatSourceLinkHost(url: string, fallback = 'Source'): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '') || fallback;
  } catch {
    return fallback;
  }
}

/**
 * Resolves the direct leaderboard URL (distinct from methodology explanations) for a benchmark.
 */
export function resolveBenchmarkLeaderboardMeta(
  comp: BenchmarkComponent,
  row33Meta?: Row33Metadata
): BenchmarkSourceMeta {
  const sourceMeta = resolveBenchmarkSourceMeta(comp, row33Meta);
  const leaderboardUrl = toSafeHttpUrl(comp.leaderboardUrl);
  return {
    label: sourceMeta.label,
    url: leaderboardUrl || sourceMeta.url,
  };
}
