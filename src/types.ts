export interface BenchmarkComponent {
  id: string;
  key: keyof RawBenchmarkScores;
  nameDe: string;
  nameEn: string;
  sourceName: string;
  sourceUrl?: string;
  color: string;
  darkColor: string;
  lightBg: string;
  descriptionDe: string;
  descriptionEn: string;
  formulaDesc: string;
  weightPct: number; // 12.5% (1/8)
  transform: (val: number) => number;
}

export interface RawBenchmarkScores {
  actCodeReason: number | null; // Col D (10 Evals)
  nonHallucination: number | null; // Col E
  scienceKnowledge: number | null; // Col F (0 to 100 %)
  integrity: number | null; // Col G (Integrity / Anti-Arrogance, pre-rescaled 0 to 100 %)
  medReasoning: number | null; // Col H (MLCR-AA)
  excelAgent: number | null; // Col I (ExcelAgent)
  trickQuestions: number | null; // Col J (GDPx / Exp & Eng)
  econLegal: number | null; // Col K (Vals.ai)
  // Retired benchmark scores from Columns V-Z (used historically for old score, available in timeline & correlations)
  iqOld?: number | null; // Col V (IQ_old AA-II v4.3)
  nonHalluOld?: number | null; // Col W (Non-Hallu-Rate_old)
  scienceKnowledgeOld?: number | null; // Col X (Science Knowledge_old Omniscience)
  trickQuestionsOld?: number | null; // Col Y (Trick Questions_old SimpleBench)
  visionPlotOld?: number | null; // Col Z (Plot Reading / MMMU-Pro)
}

export type ActiveBenchmarkKey =
  | 'actCodeReason'
  | 'nonHallucination'
  | 'scienceKnowledge'
  | 'integrity'
  | 'medReasoning'
  | 'excelAgent'
  | 'trickQuestions'
  | 'econLegal';

export type BenchmarkWeights = Record<ActiveBenchmarkKey, number>;

export interface ComponentBreakdown {
  id: string;
  name: string;
  color: string;
  rawValue: number;
  transformedValue: number;
  pointsContribution: number; // transformedValue / 8
  percentageOfTotal: number;
}

export interface ModelRecord {
  id: string;
  rank: number;
  flag: string;
  name: string;
  displayName: string;
  isPaid: boolean;
  isFreeApi: boolean;
  isNew: boolean;
  isBlind?: boolean;
  creator: string;
  creatorClean: string;
  companyName: string;
  releaseDate: string;
  hasConcreteReleaseDate?: boolean;
  releaseText: string;
  
  // Raw scores from sheet
  rawScores: RawBenchmarkScores;
  hasAll8Benchmarks: boolean;
  
  // Computed components
  breakdown: ComponentBreakdown[];
  
  // Final scores
  score: number;
  scoreOld: number | null;
  scoreOldReported?: number | null;
  scoreOldCalculated?: number | null;
  hasAll5OldBenchmarks?: boolean;
  scoreNew: number | null;
  scoreNewCalculated: number;
  scoreNewReported: number | null;
  scoreWorstCase: number | null;
  scoreWorstCaseReported?: number | null;
  scoreWorstCaseCalculated?: number | null;
  
  // Meta
  storyline: string;
  chatLink?: string;
  apiLink?: string;
  apiModelName?: string; // Col AO: canonical API model identifier (e.g. gemini-3.1-flash-lite)
  apiModelSource?: string; // Col AP: API provider / source (e.g. NVIDIA NIM, OpenRouter, Official API)
  apiEndpointUrl?: string; // Col AQ: OpenAI-compatible API endpoint URL
  modelUrl?: string;
  isAvailable: boolean;
  isFuture?: boolean;
  era: ModelEra;
  expectedRelease?: string;
  companyDomain: string;
  faviconUrl: string;
  priceDeMonthly?: string; // Col T: min. Abokosten/Monat für Chatzugriff in DE (or availability note like 'US only')
  priceUsMonthly?: string; // Col U: monthly cost for chat in US (if paid for 1 year vs. if paid monthly)
  sheetRowNumber?: number; // 1-based row index in Google Sheet for direct cell updates
}

export interface SheetColumnLayout {
  historyStartRow: number; // 1-based row where history models start (default 36)
  colNameLabel: number; // default 1 (Col B: Flag + Model + Free/Paid badges)
  colCreatorYear: number; // default 2 (Col C: Creator | Release)
  colActCodeReason: number; // default 3 (Col D: IQ)
  colActCodeReasonImp?: number; // IQ Imp (formula test column)
  colActCodeReasonRaw?: number; // IQ Raw (confirmed measured values written by Checker)
  colNonHallucination: number; // default 4 (Col E)
  colNonHallucinationImp?: number; // Non-Hallu Imp
  colNonHallucinationRaw?: number; // Non-Hallu Raw
  colScienceKnowledge: number; // default 5 (Col F)
  colScienceKnowledgeImp?: number; // Scientific Knowledge Imp
  colScienceKnowledgeRaw?: number; // Scientific Knowledge Raw
  colIntegrity: number; // default 6 (Col M: 0-100 display/formula column)
  colIntegrityImp?: number; // Integrity & Honesty Imp (formula test column)
  colIntegrityRaw: number; // default 14 (Col O: raw Integrity-Bench -300..+100 written by Checker)
  colMedReasoning: number; // default 7 (Col H: MLCR-AA / Diagnostics)
  colMedReasoningImp?: number; // Diagnostics Imp
  colMedReasoningRaw?: number; // Diagnostics Raw
  colExcelAgent: number; // default 8 (Col I: Data Analysis / ExcelAgent)
  colExcelAgentImp?: number; // Data Analysis Imp
  colExcelAgentRaw?: number; // Data Analysis Raw
  colTrickQuestions: number; // default 9 (Col J: GDPx / Exp & Eng)
  colTrickQuestionsImp?: number; // GDPx Imp
  colTrickQuestionsRaw?: number; // GDPx Raw
  colEconLegal: number; // default 10 (Col K: Vals.ai)
  colEconLegalImp?: number; // Vals Imp
  colEconLegalRaw?: number; // Vals Raw
  colOldScore: number; // default 11 (Col L)
  colNewScore: number; // default 12 (Col M)
  colWorstCaseScore: number; // default 13 (Col N)
  colStoryline: number; // default 14 (Col O)
  colChatLink: number; // default 15 (Col P)
  colApiLink: number; // default 16 (Col Q)
  colModelName: number; // default 18 (Col S: Canonical Model Name & Version)
  colAuthorMeta: number; // default 14 (Row 1 O1 author cell)
  hasUsPriceCol: boolean;
  colDePrice: number;
  colUsPrice: number | null;
  colIqOld: number;
  colNonHalluOld: number;
  colScienceOld: number;
  colTrickOld: number;
  colTrickOldImp?: number; // Col Z: Trick Questions Imp (SimpleBench imputation formula column)
  colTrickOldRaw: number; // Col AA: Trick Questions Raw / SimpleBench confirmed values written by Checker
  colMmmuProOld: number; // Col AB: Plot Reading (old column with manual estimates)
  colMmmuProOldImp?: number; // Col AC: Plot Reading Imp (MMMU-Pro imputation formula column)
  colMmmuProOldRaw: number; // Col AD: Plot Reading Raw / MMMU-Pro confirmed values written by Checker
  colReleaseDate: number;
  colModelCreator: number;
  colValsV2?: number; // Vals Index v2
  colValsV21?: number; // Vals Index v2.1
  colValsV22?: number; // Vals Index v2.2
  colCompany: number;
  colDomain: number;
  colFlag: number;
  colAaModelName?: number; // default 33/34 (exact Artificial Analysis model name)
  colApiModelName?: number; // Col AO: API model name / identifier
  colApiModelSource?: number; // Col AP: API provider / source
  colApiEndpointUrl?: number; // Col AQ: API endpoint URL
}

export interface CompanyInfo {
  name: string;
  domain: string;
  flag: string;
}

export type ViewFilter = 'all' | 'free' | 'paid' | 'top10' | 'top25';
export type SortOption = 'newScore' | 'nonHallu' | 'vision' | 'science' | 'worstCase' | 'rank';
export type SortField = 'score' | 'date';
export type ScoreMode = 'new' | 'old' | 'worstCase';
export type ModelEra = 'past' | 'present' | 'future';
export type ModelScope = ModelEra[];
export type PriceFilter = 'free_api' | 'free_chat' | 'paid' | 'all' | 'free';
export type ExplosionMode = 'on' | 'hover' | 'off';

export interface CsvParagraph {
  heading?: string;
  isMajor?: boolean;
  text: string;
  link?: { url: string; label: string };
}

export interface CsvNotesMetadata {
  section1Title: string; // cell B34 (e.g. "How to read this", legacy fallback A34)
  section1Content: string; // cell C34
  section2Title: string; // cell N34 (e.g. "What Bots can & cannot do for you")
  section2Content: string; // cell O34
  section1TitleDe?: string;
  section1ContentDe?: string;
  section2TitleDe?: string;
  section2ContentDe?: string;
  section2ContentEn?: string;
  section1Paragraphs?: CsvParagraph[];
  section2Paragraphs?: CsvParagraph[];
}

export interface Row33Item {
  text: string;
  sourceUrl?: string;
}

export interface Row33Metadata {
  scoreNewColM: Row33Item;
  scoreOldColL: Row33Item;
  scoreWorstCaseColN: Row33Item;
  benchmarks: {
    actCodeReason: Row33Item; // Col D
    nonHallucination: Row33Item; // Col E
    scienceKnowledge: Row33Item; // Col F
    integrity: Row33Item; // Col G
    medReasoning: Row33Item; // Col H
    excelAgent: Row33Item; // Col I
    trickQuestions: Row33Item; // Col J
    econLegal: Row33Item; // Col K
  };
  retiredBenchmarks: {
    iqOld: Row33Item; // Col V
    nonHalluOld: Row33Item; // Col W
    scienceKnowledgeOld: Row33Item; // Col X
    trickQuestionsOld: Row33Item; // Col Y
    visionPlotOld: Row33Item; // Col Z
  };
  moreSourcesText?: string;
  moreSourcesUrls?: string[];
}

export interface AuthorSocialLink {
  label: string;
  url: string;
}

export interface AuthorHeadlineSegment {
  text: string;
  url?: string;
}

export interface SheetAuthorMeta {
  rawText: string;
  prefixEn: string;
  prefixDe: string;
  authorName: string;
  headlineSegmentsEn?: AuthorHeadlineSegment[];
  headlineSegmentsDe?: AuthorHeadlineSegment[];
  links: AuthorSocialLink[];
}

export interface LabEntry {
  id: string;
  group: 'top10' | 'contender' | 'tweakers' | 'small' | 'harness';
  country: string;
  countryFlag: string;
  creator: string;
  famousFor: string;
  notesLabel?: string;
  engineName: string;
  basedOn?: string;
  harness?: string;
  form?: string;
  note?: string;
  weightsType?: 'open' | 'closed' | 'hybrid';
  openWeights?: {
    micro?: boolean;
    mini?: boolean;
    tiny?: boolean;
    small?: boolean;
    medium?: boolean;
    large?: boolean;
    massive?: boolean;
    colossal?: boolean;
    planetary?: boolean;
    singularity?: boolean;
    godTier?: boolean;
  };
  parameterSizes: {
    micro?: string;
    mini?: string;
    tiny?: string;
    small?: string;
    medium?: string;
    large?: string;
    massive?: string;
    colossal?: string;
    planetary?: string;
    singularity?: string;
    godTier?: string;
  };
  subscriptionTiers?: string;
  harnessSdk?: string;
  dailyAgent?: string;
  codingAgent?: string;
  specialties?: string;
}

export type RegressionType =
  | 'linear'
  | 'exponential'
  | 'power'
  | 'polynomial'
  | 'movingAverage'
  | 'logistic'
  | 'loess'
  | 'frontier';

export interface TimelineDataPoint {
  id: string;
  name: string;
  displayName: string;
  company: string;
  companyName?: string;
  releaseDate: string;
  timestamp: number;
  score: number;
  chatUrl?: string;
  isPaid?: boolean;
  isBlind?: boolean;
  flag?: string;
  isFuture?: boolean;
  expectedRelease?: string;
}

export interface RegressionPoint {
  x: number;
  y: number;
  lower?: number;
  upper?: number;
}

export interface RegressionResult {
  type: RegressionType;
  name: string;
  r2: number;
  formula: string;
  points: RegressionPoint[];
  residualStdDev?: number;
}

export interface MultiLevelCurveResult {
  levelId: string;
  label: string;
  color: string;
  count: number;
  regression: RegressionResult;
}



