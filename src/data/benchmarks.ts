import { BenchmarkComponent } from '../types';

/**
 * Benchmark components sorted exactly in the column order of the raw table:
 * Col D: Act Code Reason Research (IQ)
 * Col E: Non-Hallucination-Rate (Faktentreue)
 * Col F: Science Knowledge (Faktenwissen)
 * Col G: Integrity / Anti-Arrogance (Integrität / Anti-Arroganz, 0–100 %)
 * Col H: Medical Long Cont. Reasoning (Diagnostik)
 * Col I: Analysis Excel Agent (Excel)
 * Col J: Experimenting & Engineering (GDPx)
 * Col K: 7 Evals: Econ Excel Code Legal (Wirtschaft & Recht)
 */
export const BENCHMARK_COMPONENTS: BenchmarkComponent[] = [
  {
    id: 'actCodeReason',
    key: 'actCodeReason',
    nameDe: 'IQ',
    nameEn: 'IQ',
    sourceName: 'AA-II v5.x',
    sourceUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
    color: '#8B5CF6', // Purple
    darkColor: '#7C3AED',
    lightBg: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
    descriptionDe: 'Prozentwert des „Artificial Analysis Intelligence Index“ (AA-II). Der meistzitierte Benchmark/IQ-Test für Bots mit tausenden Aufgaben aus allen Disziplinen (rein englischer Text).',
    descriptionEn: 'Percentage score of the "Artificial Analysis Intelligence Index" (AA-II), the most cited general IQ-Test for bots across thousands of tasks in all disciplines (English text only).',
    formulaDesc: 'Score / 8',
    weightPct: 12.5,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'nonHallucination',
    key: 'nonHallucination',
    nameDe: 'Faktentreue',
    nameEn: 'Non-Hallu-Rate',
    sourceName: 'Non-Hallu-Rate',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/omniscience#aa-omniscience-hallucination-rate',
    color: '#10B981', // Emerald
    darkColor: '#059669',
    lightBg: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
    descriptionDe: 'Nicht-Halluzinations-Rate in %: Misst, wie selten der Bot Fakten erfindet, wenn er nach unbekannten Inhalten gefragt wird. Für wissenschaftliche Zwecke ist es essenziell, dass der Bot ehrlich zugibt, wenn etwas unbekannt ist.',
    descriptionEn: 'Non-Hallucination Rate in %: Measures how rarely the bot fabricates facts when asked about unknown topics. Essential for research where models must truthfully admit limits.',
    formulaDesc: 'Score / 8',
    weightPct: 12.5,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'scienceKnowledge',
    key: 'scienceKnowledge',
    nameDe: 'Faktenwissen',
    nameEn: 'Science Knowledge',
    sourceName: 'AA-Omniscience',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/omniscience',
    color: '#3B82F6', // Blue
    darkColor: '#2563EB',
    lightBg: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
    descriptionDe: 'AA-Omniscience Accuracy (0–100%): Bewertet wissenschaftliches Fachwissen und faktische Genauigkeit über 6 Fachgebiete hinweg. v1.1 umfasst 3.000 Fragen (zuvor 6.000 in v1), nachdem gesättigte, mehrdeutige oder fehlerhafte Fragen herausgefiltert wurden, sowie 600 öffentliche Fragen.',
    descriptionEn: 'AA-Omniscience Accuracy (0–100%): Evaluates scientific domain knowledge and factual accuracy across 6 domains. v1.1 contains 3,000 questions, down from 6,000 in v1, filtering out saturated, ambiguous or erroneous questions, and 600 public questions.',
    formulaDesc: 'Score / 8',
    weightPct: 12.5,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'integrity',
    key: 'integrity',
    nameDe: 'Integrität / Anti-Arroganz',
    nameEn: 'Integrity / Anti-Arrogance',
    sourceName: 'Integrity-Bench',
    sourceUrl: 'https://integrity-bench.com',
    color: '#F59E0B', // Amber
    darkColor: '#D97706',
    lightBg: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
    descriptionDe: 'Integrity-Bench: 75 % ist der Nullpunkt (Modell sagt immer „50:50 sicher“). Unter 75 % ist es im Schnitt arrogant und gibt mehr Sicherheit an als angebracht; 100 % = stets sicher wenn richtig & zweifelnd wenn falsch (Top ~82 %, viel Luft nach oben!).',
    descriptionEn: 'Integrity-Bench: 75% is the zero point (model always says "50:50 sure"). Below 75% it is arrogant on average, stating more certainty than warranted; 100% = always certain when right & doubtful when wrong (top ~82%, plenty of headroom).',
    formulaDesc: 'Score / 8',
    weightPct: 12.5,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'medReasoning',
    key: 'medReasoning',
    nameDe: 'Diagnostik',
    nameEn: 'Diagnostics',
    sourceName: 'MLCR-AA',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/mlcr-aa',
    color: '#F43F5E', // Rose
    darkColor: '#E11D48',
    lightBg: 'bg-rose-500/10 text-rose-400 border-rose-500/30',
    descriptionDe: 'Medical Long Context Reasoning (MLCR) in %: Bewertet Argumentationsketten über hunderte Seiten klinischer Fachliteratur hinweg und bestraft logische Widersprüche.',
    descriptionEn: 'Medical Long Context Reasoning Score (MLCR): Assesses continuous reasoning across hundreds of pages of clinical literature, penalizing contradictions in thought chains.',
    formulaDesc: 'Score / 8',
    weightPct: 12.5,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'excelAgent',
    key: 'excelAgent',
    nameDe: 'Excel-Analyst',
    nameEn: 'Excel Analyst',
    sourceName: 'ExcelAgent',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/aa-analyst-agent',
    color: '#06B6D4', // Cyan
    darkColor: '#0891B2',
    lightBg: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/30',
    descriptionDe: 'Excel-Analyse-Agent: Misst den Prozentsatz korrekt autonom gelöster Datenanalyse- und Transformationsaufgaben direkt in Microsoft Excel.',
    descriptionEn: 'Excel Agent: Measures the percentage of correctly solved data analysis, quantitative operations, and automation tasks inside Microsoft Excel.',
    formulaDesc: 'Score / 8',
    weightPct: 12.5,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'trickQuestions',
    key: 'trickQuestions',
    nameDe: 'Experimenting & Engineering',
    nameEn: 'Experimenting & Engineering',
    sourceName: 'GDPx',
    sourceUrl: 'https://gdpx.semianalysis.com',
    color: '#6366F1', // Indigo
    darkColor: '#4F46E5',
    lightBg: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30',
    descriptionDe: 'Experimenting & Engineering (GDPx in %): Misst autonome Experimentier- und Engineering-Fähigkeiten in wertschöpfungsstarken Sektoren (Chip-Design, Cybersicherheit, Biologie, Finanzen, Recht, Quant Trading, Software-Entwicklung).',
    descriptionEn: 'Experimenting & Engineering (GDPx in %): Measures autonomous experimenting and engineering capabilities across high-impact sectors (chip design, cybersecurity, biology, finance, legal, quant trading, software engineering).',
    formulaDesc: 'Score / 8',
    weightPct: 12.5,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'econLegal',
    key: 'econLegal',
    nameDe: 'Wirtschaft & Recht',
    nameEn: 'Real Econ & Legal Work',
    sourceName: 'Vals v2.2',
    sourceUrl: 'https://www.vals.ai',
    color: '#EA580C', // Orange
    darkColor: '#C2410C',
    lightBg: 'bg-orange-500/10 text-orange-400 border-orange-500/30',
    descriptionDe: 'Vals.ai Benchmark: Tausende Aufgaben in Finanzen (Excel), Coding und Rechtsarbeit. Prüft mehrstufige quantitative Workflows und strukturierte Datensätze.',
    descriptionEn: 'Vals.ai Benchmark: Solves multi-step quantitative workflows across finance (Excel), programming, and legal analysis with structured statistical environments.',
    formulaDesc: 'Score / 8',
    weightPct: 12.5,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
];

/**
 * Historical/retired benchmark components from Columns V through Z.
 * Used for the OLD score and available in Timeline, Compare (OLD), and Correlations.
 * Col V: IQ_old (AA-II v4.3)
 * Col W: Non-Hallu-Rate_old (Non-Hallucination Rate v1)
 * Col X: Science Knowledge_old (Omniscience v1)
 * Col Y: Trick Questions_old (SimpleBench)
 * Col Z: Plot Reading_old (MMMU-Pro)
 */
export const RETIRED_TIMELINE_BENCHMARKS: BenchmarkComponent[] = [
  {
    id: 'iqOld',
    key: 'iqOld',
    nameDe: 'IQ',
    nameEn: 'IQ',
    sourceName: 'AA-II v4.3',
    sourceUrl: 'https://artificialanalysis.ai/methodology/intelligence-benchmarking',
    color: '#8B5CF6',
    darkColor: '#7C3AED',
    lightBg: 'bg-purple-500/10 text-purple-400 border-purple-500/30',
    descriptionDe: 'Historischer IQ-Score (AA-II v4.3). Aktiv im OLD-Score, Zeitreihen- und Korrelations-Tab.',
    descriptionEn: 'Historical IQ score (AA-II v4.3). Active in OLD score, Timeline & Correlations.',
    formulaDesc: 'Score',
    weightPct: 0,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'nonHalluOld',
    key: 'nonHalluOld',
    nameDe: 'Faktentreue',
    nameEn: 'Non-Hallu-Rate',
    sourceName: 'Non-Hallu-Rate v1',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/omniscience#aa-omniscience-hallucination-rate',
    color: '#10B981',
    darkColor: '#059669',
    lightBg: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/30',
    descriptionDe: 'Historische Nicht-Halluzinations-Rate v1. Aktiv im OLD-Score, Zeitreihen- und Korrelations-Tab.',
    descriptionEn: 'Historical Non-Hallucination Rate v1. Active in OLD score, Timeline & Correlations.',
    formulaDesc: 'Score',
    weightPct: 0,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'scienceKnowledgeOld',
    key: 'scienceKnowledgeOld',
    nameDe: 'Faktenwissen',
    nameEn: 'Science Knowledge',
    sourceName: 'Omniscience v1',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/omniscience',
    color: '#3B82F6',
    darkColor: '#2563EB',
    lightBg: 'bg-blue-500/10 text-blue-400 border-blue-500/30',
    descriptionDe: 'Historisches Faktenwissen (AA-Omniscience v1). Aktiv im OLD-Score, Zeitreihen- und Korrelations-Tab.',
    descriptionEn: 'Historical Science Knowledge (AA-Omniscience v1). Active in OLD score, Timeline & Correlations.',
    formulaDesc: 'Score',
    weightPct: 0,
    transform: (val: number) => Math.max(0, Math.min(100, val)),
  },
  {
    id: 'trickQuestionsOld',
    key: 'trickQuestionsOld',
    nameDe: 'SimpleBench',
    nameEn: 'SimpleBench',
    sourceName: 'SimpleBench',
    sourceUrl: 'https://simple-bench.com',
    color: '#6366F1',
    darkColor: '#4F46E5',
    lightBg: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/30',
    descriptionDe: 'SimpleBench Fangfragen (umskaliert: 1,2 × (Score − 16,67)). Aktiv im OLD-Score, Zeitreihen- und Korrelations-Tab.',
    descriptionEn: 'SimpleBench trick questions (rescaled: 1.2 × (Score − 16.67)). Active in OLD score, Timeline & Correlations.',
    formulaDesc: '1.2 × (Score − 16.67)',
    weightPct: 0,
    transform: (val: number) => Math.max(0, Math.min(100, 1.2 * (val - 16.6666))),
  },
  {
    id: 'visionPlotOld',
    key: 'visionPlotOld',
    nameDe: 'Diagrammanalyse',
    nameEn: 'Plot Reading',
    sourceName: 'MMMU-Pro',
    sourceUrl: 'https://artificialanalysis.ai/evaluations/mmmu-pro',
    color: '#F59E0B',
    darkColor: '#D97706',
    lightBg: 'bg-amber-500/10 text-amber-400 border-amber-500/30',
    descriptionDe: 'Historischer MMMU-Pro Bild-/Plot-Score in % (umskaliert: 1,4085 × (Score − 29)). Ehemaliges Kriterium #4, weiterhin aktiv im OLD-Score, Zeitreihen- und Korrelations-Tab.',
    descriptionEn: 'Historical MMMU-Pro visual plot & chart reading score in % (rescaled: 1.4085 × (Score − 29)). Formerly Criterion #4, preserved for OLD score, Timeline & Correlations.',
    formulaDesc: '1.4085 × (Score − 29)',
    weightPct: 0,
    transform: (val: number) => Math.max(0, Math.min(100, 1.4085 * (val - 29))),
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
  const isInternalOldKey = /^(iqold|nonhalluold|scienceknowledgeold|trickquestionsold|visionplotold)$/i.test(raw);

  if (lang === 'en') {
    // English: return raw CSV Row-2 string verbatim whenever present
    if (raw && raw !== '-' && !raw.startsWith('Col ') && !isInternalOldKey) {
      return raw.replace(/_old\b/i, ' old');
    }
    return compFallback?.nameEn || raw;
  }

  // German: if already translated via weekly AI sync of Row 2, preserve directly
  if (isPreTranslatedDe && raw && raw !== '-' && !raw.startsWith('Col ') && !isInternalOldKey) {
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
  if (
    lower.includes('visionplotold') ||
    lower.includes('plot reading_old') ||
    lower.includes('plot reading old') ||
    lower.includes('diagrammanalyse (alt') ||
    lower.includes('plot reading (old') ||
    lower.includes('plot reading (mmmu')
  ) {
    return 'Diagrammanalyse (alt)';
  }

  if (compFallback && (compFallback.id.endsWith('Old') || compFallback.key.endsWith('Old'))) {
    if (lower.includes('trick questions')) return 'Trickfragen (alt)';
    if (lower.includes('plot') || lower.includes('mmmu')) return 'Diagrammanalyse (alt)';
    return `${compFallback.nameDe} (alt)`;
  }

  // German: translate standard score labels into German
  if (lower.includes('iq') || lower.includes('aa-ii')) return 'IQ';
  if (lower.includes('non-hallu') || lower.includes('faktentreue')) return 'Faktentreue';
  if (lower.includes('science knowledge') || lower.includes('faktenwissen') || lower.includes('omniscience')) return 'Faktenwissen';
  if (lower.includes('integrity') || lower.includes('anti-arrog') || lower.includes('anti arrog') || lower.includes('integrität')) return 'Integrität / Anti-Arroganz';
  if (lower.includes('plot reading') || lower.includes('plot') || lower.includes('diagramm') || lower.includes('vision') || lower.includes('mmmu')) return 'Diagrammanalyse';
  if (lower.includes('diagnostic') || lower.includes('diagnostik') || lower.includes('medical') || lower.includes('mlcr')) return 'Diagnostik';
  if (lower.includes('excel')) return 'Excel-Analyst';
  if (lower.includes('experimenting') || lower.includes('engineering') || lower.includes('agentic') || lower.includes('gdpx')) return 'Experimenting & Engineering';
  if (lower.includes('trick') || lower.includes('simplebench') || lower.includes('(3d)')) return 'SimpleBench';
  if (lower.includes('econ') || lower.includes('legal') || lower.includes('wirtschaft') || lower.includes('recht') || lower.includes('vals')) return 'Wirtschaft & Recht';

  if (compFallback) {
    return compFallback.nameDe;
  }
  return raw;
}

/**
 * Resolves a composite score label (slider indices 0=New, 1=Old, 2=WorstCase)
 * synced from Google Sheet Row 2 (Cols M2, L2, N2).
 */
export function getCompositeScoreLabel(
  _index: 0 | 1 | 2,
  rawCsvName: string | undefined,
  lang: 'de' | 'en',
  fallbackLabel: string,
  isPreTranslatedDe = false
): string {
  const raw = (rawCsvName || '').replace(/\s+/g, ' ').trim();
  if (!raw) return fallbackLabel;

  if (lang === 'en') {
    return raw;
  }

  if (isPreTranslatedDe) {
    return raw;
  }

  const lower = raw.toLowerCase();
  if (lower === 'new') return 'Neuer Score';
  if (lower === 'old') return 'Alter Score';
  if (lower.includes('worst')) return 'Worst-Case';
  return raw;
}
