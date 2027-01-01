import type { ReasoningLevel } from './types/aaMonitor';
import type {
  ArchitectureAttention,
  ArchitectureDecoding,
  ArchitectureDepth,
  ModelArchitecture,
} from './types/architectureAudit';

export interface BenchmarkComponent {
  id: string;
  key: keyof RawBenchmarkScores;
  nameDe: string;
  nameEn: string;
  sourceName: string;
  sourceUrl?: string;
  leaderboardUrl?: string;
  color: string;
  darkColor: string;
  lightBg: string;
  descriptionDe: string;
  descriptionEn: string;
  formulaDesc: string;
  weightPct: number; // e.g. 14.29% (1/7.0) or 7.14% (0.5/7.0)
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
  // Active #9 benchmark (MMMU-Pro / Plot Reading, transformed via x²/100)
  visionPlotOld?: number | null; // Col AR (Plot Reading / MMMU-Pro)
  // Additional historical benchmark kept for Timeline, Compare & Correlations
  trickQuestionsOld?: number | null; // Col AO (Trick Questions_old SimpleBench)
}

export type ActiveBenchmarkKey =
  | 'actCodeReason'
  | 'nonHallucination'
  | 'scienceKnowledge'
  | 'integrity'
  | 'medReasoning'
  | 'excelAgent'
  | 'trickQuestions'
  | 'econLegal'
  | 'visionPlotOld';

export type WeightableBenchmarkKey = ActiveBenchmarkKey | 'trickQuestionsOld';

export type BenchmarkWeights = Record<WeightableBenchmarkKey, number>;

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
  hasFreeChat?: boolean;
  isApiOnlyOrArchived?: boolean;
  isPaidApiOrConsoleOnly?: boolean;
  isNew: boolean;
  isBlind?: boolean;
  openWeights?: boolean; // true = Open Weights, false = Closed Weights (undefined if column empty/absent)
  reasoningLevel?: ReasoningLevel; // Parsed from colReasoning (e.g. Col AX): None, Minimal, Low, Medium, High, Xhigh, Max, Reasoning
  architecture?: ModelArchitecture; // Routing column: Dense, Dense?, MoE, MoE? (legacy: Dense-Looped, MoE-Looped)
  architectureDepth?: ArchitectureDepth; // Depth column: Standard, Standard?, Looped, Looped?
  architectureDecoding?: ArchitectureDecoding; // Decoding column: AR, AR?, Diffusion, Diffusion?, Hybrid, Hybrid?
  architectureAttention?: ArchitectureAttention; // Attention column: Full, Full?, MLA, MLA?, Sparse, Sparse?, Linear/Hybrid, Linear/Hybrid?
  creator: string;
  creatorClean: string;
  companyName: string;
  releaseDate: string;
  hasConcreteReleaseDate?: boolean;
  releaseText: string;
  
  // Raw scores from sheet (main display columns, including imputed values)
  rawScores: RawBenchmarkScores;
  // Strictly un-imputed measured values from the dedicated Raw columns (Integrity rescaled to 0-100)
  unimputedScores?: RawBenchmarkScores;
  hasAll9Benchmarks: boolean;
  
  // Computed components
  breakdown: ComponentBreakdown[];
  
  // Final scores
  score: number;
  scoreNew: number | null;
  scoreNewCalculated: number;
  scoreNewReported: number | null;
  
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
  colOldScore?: number; // optional legacy column (deleted from Google Sheet)
  colNewScore: number; // default 11/12 (NEW)
  colWorstCaseScore: number; // default 12/13 (Worst Case)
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
  archiveColumns?: Partial<Record<BenchmarkArchiveGroupKey, BenchmarkArchiveColumn[]>>;
  colCompany: number;
  colDomain: number;
  colFlag: number;
  colAaModelName?: number; // default 33/34 (exact Artificial Analysis model name)
  colReasoning?: number; // Reasoning Level column ("None" / "Minimal" / "Low" / "Medium" / "High" / "Xhigh" / "Max" / "Reasoning", legacy "Yes"/"No")
  colArchitecture?: number; // Routing column ("Architecture": Dense / Dense? / MoE / MoE?)
  colArchitectureDepth?: number; // Depth column ("Depth": Standard / Standard? / Looped / Looped?)
  colArchitectureDecoding?: number; // Decoding column ("Decoding": AR / AR? / Diffusion / Diffusion?)
  colArchitectureAttention?: number; // Attention column ("Attention": Full / MLA / Sparse / Linear/Hybrid + ?)
  colOpenWeights?: number; // Open/Closed Weights column ("Open" / "Closed", placed in interior empty col e.g. AH)
  colApiModelName?: number; // Col AO: API model name / identifier
  colApiModelSource?: number; // Col AP: API provider / source
  colApiEndpointUrl?: number; // Col AQ: API endpoint URL
}

export type BenchmarkArchiveGroupKey =
  | 'vals'
  | 'iq'
  | 'nonHallu'
  | 'science'
  | 'integrity'
  | 'diagnostics'
  | 'dataAnalysis'
  | 'gdpx'
  | 'trickQuestionsOld'
  | 'plotReadingOld';

export interface BenchmarkArchiveColumn {
  colIndex: number;
  header: string;
  versionTag: string;
  sortOrder: number;
}

export interface CompanyInfo {
  name: string;
  domain: string;
  flag: string;
}

export type ViewFilter = 'all' | 'free' | 'paid' | 'top10' | 'top25';
export type SortOption = 'newScore' | 'nonHallu' | 'vision' | 'science' | 'rank';
export type SortField = 'score' | 'date';
export type ScoreMode = 'new';
export type ModelEra = 'past' | 'present' | 'future';
export type ModelScope = ModelEra[];
export type PriceFilter = 'free_api' | 'free_chat' | 'paid' | 'all' | 'free';
export type ReasoningFilter = 'all' | 'yes' | 'no';
export type WeightsFilter = 'all' | 'open' | 'closed';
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
  benchmarks: {
    actCodeReason: Row33Item; // Col D
    nonHallucination: Row33Item; // Col E
    scienceKnowledge: Row33Item; // Col F
    integrity: Row33Item; // Col G
    medReasoning: Row33Item; // Col H
    excelAgent: Row33Item; // Col I
    trickQuestions: Row33Item; // Col J
    econLegal: Row33Item; // Col K
    visionPlotOld: Row33Item; // Col AR (Plot Reading / MMMU-Pro)
  };
  retiredBenchmarks: {
    trickQuestionsOld: Row33Item; // Col AO (SimpleBench)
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
  isImputed?: boolean;
  measuredCount?: number;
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



