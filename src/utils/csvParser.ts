import { BENCHMARK_COMPONENTS } from '../data/benchmarks';
import {
  expandCompanyLookupCandidates,
  getCompanyMeta,
  getFaviconUrl,
  isDirectFaviconImageUrl,
} from '../data/companies';
import { AuthorHeadlineSegment, AuthorSocialLink, BenchmarkArchiveColumn, BenchmarkArchiveGroupKey, BenchmarkWeights, ComponentBreakdown, ModelRecord, RawBenchmarkScores, ScoreMode, CsvNotesMetadata, Row33Metadata, SheetAuthorMeta, SheetColumnLayout } from '../types';
import type { ReasoningLevel } from '../types/aaMonitor';
import type {
  ArchitectureAttention,
  ArchitectureDecoding,
  ArchitectureDepth,
  ArchitectureRouting,
  ModelArchitecture,
} from '../types/architectureAudit';
import { computeWeightedBreakdown, isCustomWeighted } from './weighting';
import {
  hasPaidChatPrice,
  isExplicitApiOrLegacyPriceMarker,
  isFreeStarterPriceValue,
  isNonFreeChatLinkOrText,
  isPaidApiConsoleChatLink,
} from './priceFormat';

/**
 * Robust RFC-4180 CSV line parser handling quotes, embedded commas, and escaped quotes.
 */
export function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let insideQuotes = false;
  
  for (let i = 0; i < csvText.length; i++) {
    const char = csvText[i];
    const nextChar = csvText[i + 1];

    if (insideQuotes) {
      if (char === '"') {
        if (nextChar === '"') {
          currentField += '"';
          i++; // skip escaped quote
        } else {
          insideQuotes = false;
        }
      } else {
        currentField += char;
      }
    } else {
      if (char === '"') {
        insideQuotes = true;
      } else if (char === ',') {
        currentRow.push(currentField);
        currentField = '';
      } else if (char === '\r') {
        if (nextChar === '\n') i++;
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else if (char === '\n') {
        currentRow.push(currentField);
        rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += char;
      }
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField);
    rows.push(currentRow);
  }

  return rows;
}

/**
 * Extracts sheet date (e.g. "2026-10-11") from a 2D row matrix.
 */
export function extractSheetDateFromRows(rows: string[][]): string | null {
  for (let r = 0; r < Math.min(5, rows.length); r++) {
    for (const cell of rows[r] || []) {
      const match = String(cell || '').match(/(\d{4}-\d{2}-\d{2})/);
      if (match) return match[1];
    }
  }
  return null;
}

/**
 * Extracts sheet date (e.g. "2026-10-11") from the first lines of the CSV.
 */
export function extractSheetDate(csvText: string): string | null {
  return extractSheetDateFromRows(parseCsvRows(csvText.slice(0, 1500)));
}

export interface CsvHeaderMetadata {
  cellA1: string;
  cellC1: string;
  cellO1?: string;
  authorMeta?: SheetAuthorMeta;
  combinedTitle: string;
  subtitle: string;
  titleDe?: string;
  subtitleDe?: string;
  categoryNames?: string[];
  categoryNamesDe?: string[];
  compositeScoreNames?: string[];
  compositeScoreNamesDe?: string[];
  retiredCategoryNames?: string[];
  retiredCategoryNamesDe?: string[];
  translatedAt?: string;
  translationSource?: 'gemini_weekly' | 'local_fallback';
  row33?: Row33Metadata;
}

const KNOWN_AUTHOR_SOCIAL_URLS: Record<string, string> = {
  youtube: 'https://www.youtube.com/@StatisticsSupreme',
  github: 'https://github.com/tomtomme',
  orcid: 'https://orcid.org/0000-0001-5867-4997',
  zotero: 'https://www.zotero.org/thomas_langkamp',
  'google scholar': 'https://scholar.google.com/citations?user=aedKy9AAAAAJ&hl=de',
  scholar: 'https://scholar.google.com/citations?user=aedKy9AAAAAJ&hl=de',
  researchgate: 'https://www.researchgate.net/profile/Thomas-Langkamp',
};

const KNOWN_HEADLINE_URLS: Record<string, string> = {
  app: 'https://tomtomme.github.io/Science-AI-Charts/',
  table: 'https://docs.google.com/spreadsheets/d/1Meep9uT4Q2qRWaBM1Bwu4ZnYNB0J51ib-hP1OsOOCuI/edit?gid=170267419#gid=170267419',
  tabelle: 'https://docs.google.com/spreadsheets/d/1Meep9uT4Q2qRWaBM1Bwu4ZnYNB0J51ib-hP1OsOOCuI/edit?gid=170267419#gid=170267419',
};

function normalizeSocialKey(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

function linkifyHeadlineText(
  text: string,
  headlineLinksMap: Map<string, AuthorSocialLink>
): AuthorHeadlineSegment[] {
  if (!text) return [];
  if (headlineLinksMap.size === 0) return [{ text }];

  const escapedTerms = Array.from(headlineLinksMap.values())
    .map((item) => item.label.trim())
    .filter(Boolean)
    .sort((a, b) => b.length - a.length)
    .map((label) => label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

  if (escapedTerms.length === 0) return [{ text }];

  const regex = new RegExp(`\\b(${escapedTerms.join('|')})\\b`, 'gi');
  const segments: AuthorHeadlineSegment[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(regex)) {
    const idx = match.index ?? 0;
    if (idx > lastIndex) {
      segments.push({ text: text.slice(lastIndex, idx) });
    }
    const matchedText = match[0];
    const matchedLink = headlineLinksMap.get(normalizeSocialKey(matchedText));
    segments.push({
      text: matchedText,
      url: matchedLink?.url,
    });
    lastIndex = idx + matchedText.length;
  }

  if (lastIndex < text.length) {
    segments.push({ text: text.slice(lastIndex) });
  }

  return segments.length > 0 ? segments : [{ text }];
}

export function parseCellO1(
  rawCellO1: string,
  extractedLinks?: AuthorSocialLink[]
): SheetAuthorMeta | undefined {
  const trimmed = (rawCellO1 || '').replace(/\s+/g, ' ').trim();
  const hasExtracted = Array.isArray(extractedLinks) && extractedLinks.length > 0;
  if (!trimmed && !hasExtracted) return undefined;

  const colonIdx = trimmed.indexOf(':');
  const headline = (colonIdx !== -1 ? trimmed.slice(0, colonIdx) : trimmed).trim();
  const linksRaw = colonIdx !== -1 ? trimmed.slice(colonIdx + 1).trim() : '';

  const extractedByKey = new Map<string, AuthorSocialLink>();
  if (hasExtracted) {
    for (const item of extractedLinks!) {
      if (item.label && item.url) {
        extractedByKey.set(normalizeSocialKey(item.label), item);
      }
    }
  }

  const linkTokens = linksRaw
    ? linksRaw
        .split(/\s*[,;|·]\s*/)
        .map((s) => s.trim())
        .filter(Boolean)
    : [];
  const linkTokenKeys = new Set(linkTokens.map((t) => normalizeSocialKey(t)));

  // Separate extracted links into inline headline links (e.g. App, Table) vs. social icon links
  const headlineLinksMap = new Map<string, AuthorSocialLink>();
  const headlineKeySet = new Set<string>();

  if (hasExtracted) {
    for (const item of extractedLinks!) {
      const key = normalizeSocialKey(item.label);
      if (!key) continue;
      const appearsInHeadline =
        headline &&
        new RegExp(`\\b${item.label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(headline);
      const isExplicitHeadlineWord = key === 'app' || key === 'table' || key === 'tabelle';
      if ((appearsInHeadline && !linkTokenKeys.has(key)) || isExplicitHeadlineWord) {
        headlineLinksMap.set(key, item);
        headlineKeySet.add(key);
      }
    }
  }

  if (!headlineLinksMap.has('app') && /\bapp\b/i.test(headline)) {
    headlineLinksMap.set('app', { label: 'App', url: KNOWN_HEADLINE_URLS.app });
    headlineKeySet.add('app');
  }
  if (!headlineLinksMap.has('table') && !headlineLinksMap.has('tabelle') && /\b(table|tabelle)\b/i.test(headline)) {
    headlineLinksMap.set('table', { label: 'Table', url: KNOWN_HEADLINE_URLS.table });
    headlineKeySet.add('table');
  }

  let prefixEn = '';
  let prefixDe = '';
  let authorName = headline;
  let headlineSegmentsEn: AuthorHeadlineSegment[] | undefined;
  let headlineSegmentsDe: AuthorHeadlineSegment[] | undefined;

  const appTableMatch = headline.match(
    /^(App)\s*(&|and|und)\s*(Table|Tabelle)\s+(by|from|von)\s+(.+)$/i
  );

  if (appTableMatch) {
    const appTerm = appTableMatch[1];
    const tableTerm = appTableMatch[3];
    authorName = appTableMatch[5].trim();
    const appUrl =
      headlineLinksMap.get('app')?.url ||
      extractedByKey.get('app')?.url ||
      KNOWN_HEADLINE_URLS.app;
    const tableUrl =
      headlineLinksMap.get('table')?.url ||
      headlineLinksMap.get('tabelle')?.url ||
      extractedByKey.get('table')?.url ||
      extractedByKey.get('tabelle')?.url ||
      KNOWN_HEADLINE_URLS.table;

    prefixEn = `${appTerm} & ${tableTerm === 'Tabelle' ? 'Table' : tableTerm} by`;
    prefixDe = `${appTerm} & Tabelle von`;
    headlineSegmentsEn = [
      { text: appTerm, url: appUrl },
      { text: ' & ' },
      { text: tableTerm === 'Tabelle' ? 'Table' : tableTerm, url: tableUrl },
      { text: ' by' },
    ];
    headlineSegmentsDe = [
      { text: appTerm, url: appUrl },
      { text: ' & ' },
      { text: 'Tabelle', url: tableUrl },
      { text: ' von' },
    ];
  } else {
    const prefixMatch = headline.match(
      /^(A table from|Table by|Created by|By|Eine Tabelle von|Tabelle von|Erstellt von|Von)\s+(.+)$/i
    );
    if (prefixMatch) {
      const rawPrefix = prefixMatch[1].trim();
      authorName = prefixMatch[2].trim();
      const low = rawPrefix.toLowerCase();
      if (low === 'a table from' || low === 'eine tabelle von') {
        prefixEn = 'A table from';
        prefixDe = 'Eine Tabelle von';
      } else if (low === 'table by' || low === 'tabelle von') {
        prefixEn = 'Table by';
        prefixDe = 'Tabelle von';
      } else if (low === 'created by' || low === 'erstellt von') {
        prefixEn = 'Created by';
        prefixDe = 'Erstellt von';
      } else {
        prefixEn = 'By';
        prefixDe = 'Von';
      }
      const deMap = new Map(headlineLinksMap);
      const tblLink = deMap.get('table');
      if (tblLink) {
        deMap.set('tabelle', { label: 'Tabelle', url: tblLink.url });
      }
      headlineSegmentsEn = linkifyHeadlineText(prefixEn, headlineLinksMap);
      headlineSegmentsDe = linkifyHeadlineText(prefixDe, deMap);
    } else if (headline) {
      authorName = '';
      headlineSegmentsEn = linkifyHeadlineText(headline, headlineLinksMap);
      headlineSegmentsDe = headlineSegmentsEn;
    }
  }

  const links: AuthorSocialLink[] = [];
  const seenKeys = new Set<string>();

  for (const token of linkTokens) {
    const key = normalizeSocialKey(token);
    if (!key || seenKeys.has(key) || headlineKeySet.has(key)) continue;
    const matched = extractedByKey.get(key);
    const url = matched?.url || KNOWN_AUTHOR_SOCIAL_URLS[key];
    if (url) {
      links.push({ label: matched?.label || token, url });
      seenKeys.add(key);
    }
  }

  if (hasExtracted) {
    for (const item of extractedLinks!) {
      const key = normalizeSocialKey(item.label);
      if (key && !seenKeys.has(key) && !headlineKeySet.has(key) && item.url) {
        links.push(item);
        seenKeys.add(key);
      }
    }
  }

  if (!authorName && !headline && links.length === 0) return undefined;

  return {
    rawText: trimmed,
    prefixEn,
    prefixDe,
    authorName,
    headlineSegmentsEn,
    headlineSegmentsDe,
    links,
  };
}

/**
 * Translates header title and subtitle dynamically from English to German
 */
export function translateHeaderToDe(titleEn: string, subtitleEn: string): { titleDe: string; subtitleDe: string } {
  let titleDe = titleEn;
  titleDe = titleDe.replace(/\bAI\s+for\s+Science\b/gi, 'KI für die Wissenschaft');
  titleDe = titleDe.replace(/Science[\s-]+IQ\s+of\s+AI\s*\/\s*Chat[bB]ots/gi, 'Wissenschaftlicher IQ von KI bzw. Chatbots');
  titleDe = titleDe.replace(/Science[\s-]+IQ\s+of\s+Chat[bB]ots/gi, 'Wissenschafts-IQ von Chatbots');
  titleDe = titleDe.replace(/Science[\s-]+IQ\s+von\s+Chat[bB]ots/gi, 'Wissenschafts-IQ von Chatbots');
  titleDe = titleDe.replace(/Science[\s-]+IQ/gi, 'Wissenschafts-IQ');
  titleDe = titleDe.replace(/Ranking\s+of\s+chatbots(?:'|\s+)?\s*science\s+capabilities/gi, 'Ranking der wissenschaftlichen Fähigkeiten von Chatbots');
  titleDe = titleDe.replace(/with\s+scores\s+from\s+three\s+different\s+sources\s+for\s+robustness/gi, 'mit Punktzahlen aus drei verschiedenen Quellen für höhere Robustheit');
  titleDe = titleDe.replace(/An\s+Interactive\s+Info[\s-]*Graph/gi, 'Eine Interaktive Infografik');
  titleDe = titleDe.replace(/Interactive\s+Info[\s-]*Graph/gi, 'Interaktive Infografik');
  titleDe = titleDe.replace(/An\s+Interactive\s+Dashboard/gi, 'Ein interaktives Dashboard');
  titleDe = titleDe.replace(/Interactive\s+Dashboard/gi, 'Interaktives Dashboard');
  titleDe = titleDe.replace(/An\s+Interactive\s+Chart/gi, 'Ein interaktives Diagramm');
  titleDe = titleDe.replace(/Interactive\s+Chart/gi, 'Interaktives Diagramm');
  titleDe = titleDe.replace(/An\s+Interactive\s+Graph/gi, 'Ein interaktiver Graph');
  titleDe = titleDe.replace(/Interactive\s+Graph/gi, 'Interaktiver Graph');
  titleDe = titleDe.replace(/An\s+Interactive\s+Comparison/gi, 'Ein interaktiver Vergleich');
  titleDe = titleDe.replace(/Interactive\s+Comparison/gi, 'Interaktiver Vergleich');
  titleDe = titleDe.replace(/An\s+Interactive\s+Ranking/gi, 'Ein interaktives Ranking');
  titleDe = titleDe.replace(/Interactive\s+Ranking/gi, 'Interaktives Ranking');
  titleDe = titleDe.replace(/An\s+Interactive\s+Overview/gi, 'Eine interaktive Übersicht');
  titleDe = titleDe.replace(/Interactive\s+Overview/gi, 'Interaktive Übersicht');
  titleDe = titleDe.replace(/update to AA-Index version 5 in progress/gi, 'Umstellung auf AA-Index Version 5 in Arbeit');
  titleDe = titleDe.replace(/update to AA-Index v5 in progress/gi, 'Umstellung auf AA-Index v5 in Arbeit');
  titleDe = titleDe.replace(/\bupdate to\b/gi, 'Umstellung auf');
  titleDe = titleDe.replace(/\bin progress\b/gi, 'in Arbeit');
  titleDe = titleDe.replace(/\bScience\s+Capabilities\b/gi, 'Wissenschaftliche Fähigkeiten');
  titleDe = titleDe.replace(/\bfor\s+Science\b/gi, 'für die Wissenschaft');
  titleDe = titleDe.replace(/\band\s+Research\b/gi, 'und Forschung');
  titleDe = titleDe.replace(/\band\s+Analytics\b/gi, 'und Datenanalyse');
  titleDe = titleDe.replace(/\bUpdated\s+Weekly\b/gi, 'Wöchentlich aktualisiert');
  titleDe = titleDe.replace(/\bUpdated\s+Hourly\b/gi, 'Stündlich aktualisiert');

  let subtitleDe = subtitleEn;
  if (subtitleEn) {
    let s = subtitleEn;
    // Full replacement for the current / audited late-2026 Sheet C1 subtitle
    s = s.replace(
      /Unlike many tests that foremost measure coding skills of AI \/ chatbots,?\s*here we focus on factual accuracy, integrity, sincerity \(non-hallucination\), data analysis, diagnostics, (?:and experimenting|experimenting, and economic\/legal work)\.\s*To counter potential dependencies of AI test-suite developers on AI companies,\s*(?:parcours|independent benchmarks) from different providers are included\./i,
      'Im Gegensatz zu vielen Tests, die vor allem Programmierfähigkeiten von KI / Chatbots messen, liegt der Fokus hier auf faktischer Genauigkeit, Integrität, Ehrlichkeit (Nicht-Halluzination), Datenanalyse, Diagnostik, Experimentieren sowie Wirtschafts- und Rechtsaufgaben. Um möglichen Abhängigkeiten von Testentwicklern zu KI-Unternehmen entgegenzuwirken, werden unabhängige Benchmarks verschiedener Anbieter einbezogen.'
    );
    // Full replacement for the earlier live Sheet C1 subtitle
    s = s.replace(
      /Unlike many tests that measure coding skills and pure language the composite scores here focus on capabilities important for science like factual accuracy \(non-hallucination\), data analysis, plot-reading, and automated multi-step workflows like diagnostics?\.\s*To counter potential dependencies of test-suite developers on AI companies,\s*benchmarks from different providers are included\.\s*The final composite scores \(old, new, worst case\) are averages,\s*with some sub-scores adjusted for guessing probability\.\s*More details below\./i,
      'Im Gegensatz zu vielen Tests, die Programmierfähigkeiten und reine Sprachleistung messen, konzentrieren sich die Gesamtpunktzahlen hier auf wissenschaftlich relevante Fähigkeiten wie faktische Genauigkeit (Nicht-Halluzination), Datenanalyse, Diagrammverständnis und automatisierte mehrstufige Arbeitsabläufe wie Diagnostik. Um möglichen Abhängigkeiten von Testentwicklern zu KI-Unternehmen entgegenzuwirken, werden Benchmarks verschiedener Anbieter einbezogen. Die finalen Gesamtpunktzahlen (Alt, Final, Worst Case) sind Durchschnitte, wobei einige Teilwerte an die Ratewahrscheinlichkeit angepasst wurden. Weitere Details unten.'
    );
    // Full replacement for the earlier long subtitle
    s = s.replace(
      /Unlike conventional tests that primarily measure text-based coding tasks or pure language skills,\s*this composite scoring focusses on capabilities important for science like factual accuracy \(non-hallucination\),\s*data analysis,\s*plot-reading,\s*and automated multi-step workflows like diagnostic\.\s*To counter potential dependencies of test-suite developers on major AI companies,\s*benchmarks from at least 3 different providers are included\.\s*The 3 final composite scores \(old, new, worst case\) are simple averages,\s*with some sub-scores adjusted for guessing probability\.\s*More details below\./i,
      'Im Gegensatz zu herkömmlichen Tests, die primär textbasierte Programmieraufgaben oder reine Sprachfähigkeiten messen, konzentriert sich diese Gesamtpunktzahl auf wissenschaftlich relevante Fähigkeiten wie faktische Genauigkeit (Nicht-Halluzination), Datenanalyse, Diagrammverständnis und automatisierte mehrstufige Arbeitsabläufe wie Diagnostik. Um möglichen Abhängigkeiten von Testentwicklern zu großen KI-Unternehmen entgegenzuwirken, werden Benchmarks von mindestens 3 verschiedenen Anbietern einbezogen. Die 3 finalen Gesamtpunktzahlen (Alt, Final, Worst-Case) sind einfache Durchschnitte, wobei einige Teilwerte an die Ratewahrscheinlichkeit angepasst wurden. Weitere Details unten.'
    );
    // Legacy subtitle replacement
    s = s.replace(/The scoring focusses on factual accuracy \(non-hallucination\), scientific expertise, and data analysis skills instead of coding\./i, 'Die Bewertung konzentriert sich auf faktische Genauigkeit (Nicht-Halluzination), wissenschaftliche Expertise und Datenanalysefähigkeiten statt Programmieren.');
    s = s.replace(/The bots completed tests from ArtificialAnalysis\.ai, Simple-Bench\.com, and Vals\.ai\./i, 'Die Bots absolvierten Tests von ArtificialAnalysis.ai, Simple-Bench.com und Vals.ai.');
    // Component phrases for robustness
    s = s.replace(/Unlike many tests that measure coding skills and pure language the composite scores here focus on capabilities important for science/i, 'Im Gegensatz zu vielen Tests, die Programmierfähigkeiten und reine Sprachleistung messen, konzentrieren sich die Gesamtpunktzahlen hier auf wissenschaftlich relevante Fähigkeiten');
    s = s.replace(/Unlike conventional tests that primarily measure text-based coding tasks or pure language skills/i, 'Im Gegensatz zu herkömmlichen Tests, die primär textbasierte Programmieraufgaben oder reine Sprachfähigkeiten messen');
    s = s.replace(/this composite scoring focusses on capabilities important for science/i, 'konzentriert sich diese Gesamtpunktzahl auf wissenschaftlich relevante Fähigkeiten');
    s = s.replace(/like factual accuracy \(non-hallucination\), data analysis, (?:integrity\s*\/\s*anti-arrogance|calibration\s*&\s*honesty|plot-reading), and automated multi-step workflows like diagnostics?/i, 'wie faktische Genauigkeit (Nicht-Halluzination), Datenanalyse, Integrität / Anti-Arroganz und automatisierte mehrstufige Arbeitsabläufe wie Diagnostik');
    s = s.replace(/To counter potential dependencies of test-suite developers on major AI companies/i, 'Um möglichen Abhängigkeiten von Testentwicklern zu großen KI-Unternehmen entgegenzuwirken');
    s = s.replace(/To counter potential dependencies of test-suite developers on AI companies/i, 'Um möglichen Abhängigkeiten von Testentwicklern zu KI-Unternehmen entgegenzuwirken');
    s = s.replace(/benchmarks from at least 3 different providers are included/i, 'werden Benchmarks von mindestens 3 verschiedenen Anbietern einbezogen');
    s = s.replace(/benchmarks from different providers are included/i, 'werden Benchmarks verschiedener Anbieter einbezogen');
    s = s.replace(/The 3 final composite scores \(old, new, worst case\) are simple averages/i, 'Die 3 finalen Gesamtpunktzahlen (Alt, Final, Worst-Case) sind einfache Durchschnitte');
    s = s.replace(/The final composite scores \(old, new, worst case\) are averages/i, 'Die finalen Gesamtpunktzahlen (Alt, Final, Worst Case) sind Durchschnitte');
    s = s.replace(/3 different benchmark providers/i, '3 verschiedenen Benchmark-Anbietern');
    s = s.replace(/from 3 different benchmark providers/i, 'von 3 verschiedenen Benchmark-Anbietern');
    s = s.replace(/Final scores are averages, with some sub-scores adjusted for guessing probability/i, 'Finale Punktzahlen sind Durchschnitte, wobei einige Teilwerte an die Ratewahrscheinlichkeit angepasst wurden');
    s = s.replace(/The scoring focusses on/i, 'Die Bewertung konzentriert sich auf');
    s = s.replace(/factual accuracy/i, 'faktische Genauigkeit');
    s = s.replace(/scientific expertise/i, 'wissenschaftliche Expertise');
    s = s.replace(/and data analysis skills instead of coding/i, 'und Datenanalysefähigkeiten statt Programmieren');
    s = s.replace(/The bots completed tests from/i, 'Die Bots absolvierten Tests von');
    s = s.replace(/Final scores are averages/i, 'Finale Punktzahlen sind Durchschnitte');
    s = s.replace(/with some sub-scores adjusted for guessing probability/i, 'wobei einige Teilwerte an die Ratewahrscheinlichkeit angepasst wurden');
    s = s.replace(/More details below\./i, 'Weitere Details unten.');
    subtitleDe = s;
  }

  return { titleDe, subtitleDe };
}

function findSourcesHeaderRowIndex(rows: string[][]): number {
  for (let r = 0; r < Math.min(120, rows.length); r++) {
    const row = rows[r];
    if (!row) continue;
    let rowText = '';
    for (let c = 0; c < Math.min(6, row.length); c++) {
      rowText += ` ${row[c] || ''}`;
    }
    const low = rowText.toLowerCase();
    if (
      low.includes('sources & notes') ||
      (low.includes('current') && low.includes('history'))
    ) {
      return r;
    }
  }
  return rows.length > 32 ? 32 : -1;
}

/**
 * Dynamically detects all column indices and structural rows across arbitrary
 * column insertions, deletions, and moves in the Google Sheet.
 */
export function detectSheetColumns(rows: string[][]): SheetColumnLayout {
  const structure = findSheetStructuralRows(rows);
  const sourcesIdx = findSourcesHeaderRowIndex(rows);
  const row0 = rows[0] || [];
  const row1 = rows[1] || [];
  const row2 = rows[2] || [];
  const sourcesRow = (sourcesIdx >= 0 ? rows[sourcesIdx] : rows[32]) || [];
  const maxCols = Math.max(row0.length, row1.length, row2.length, sourcesRow.length, 42);

  const norm = (s: string | undefined) => (s || '').replace(/\s+/g, ' ').trim();
  const getCombined = (c: number) =>
    `${norm(row0[c])} ${norm(row1[c])} ${norm(sourcesRow[c])}`.trim().toLowerCase();

  // 1. Detect core structural anchor columns across the entire header row
  let colNameLabel: number | null = null;
  let colCreatorYear: number | null = null;
  let colOldScore: number | null = null;
  let colNewScore: number | null = null;
  let colWorstCaseScore: number | null = null;
  let colStoryline: number | null = null;
  let colChatLink: number | null = null;
  let colApiLink: number | null = null;
  let colModelName: number | null = null;
  let colAuthorMeta: number | null = null;

  for (let c = 0; c < maxCols; c++) {
    const h0 = norm(row0[c]).toLowerCase();
    const h1 = norm(row1[c]).toLowerCase();

    if (
      colAuthorMeta === null &&
      h0 &&
      (h0.includes('app &') ||
        h0.includes('table by') ||
        h0.includes('table from') ||
        h0.includes('tabelle von') ||
        (h0.includes('thomas') && (h0.includes('youtube') || h0.includes('github') || h0.includes('orcid'))))
    ) {
      colAuthorMeta = c;
    }

    if (
      colNameLabel === null &&
      h1.includes('free') &&
      (h1.includes('paid') || h1.includes('api') || h1.includes('chat'))
    ) {
      colNameLabel = c;
    } else if (
      colCreatorYear === null &&
      ((h1.includes('creator') && h1.includes('release')) || h1.includes('creator |'))
    ) {
      colCreatorYear = c;
    } else if (colOldScore === null && (h1 === 'old' || h1 === 'old score')) {
      colOldScore = c;
    } else if (
      colNewScore === null &&
      (h1 === 'new' || h1 === 'new score' || h1 === 'final score' || h1 === 'final')
    ) {
      colNewScore = c;
    } else if (colWorstCaseScore === null && /^worst\s*case(\s*score)?$/.test(h1)) {
      colWorstCaseScore = c;
    } else if (colStoryline === null && h1 === 'storyline') {
      colStoryline = c;
    } else if (colChatLink === null && h1.includes('link to chat')) {
      colChatLink = c;
    } else if (colApiLink === null && h1.includes('link to api')) {
      colApiLink = c;
    } else if (colModelName === null && h1.includes('model name')) {
      colModelName = c;
    }
  }

  const resolvedNameLabel = colNameLabel ?? 1;
  const resolvedCreatorYear = colCreatorYear ?? 2;
  const resolvedNewScore = colNewScore ?? 12;
  const resolvedWorstCaseScore = colWorstCaseScore ?? resolvedNewScore + 1;
  const resolvedStoryline = colStoryline ?? 14;
  const resolvedChatLink = colChatLink ?? 15;
  const resolvedApiLink = colApiLink ?? 16;
  const resolvedModelName = colModelName ?? 18;
  const resolvedAuthorMeta = colAuthorMeta ?? resolvedStoryline;

  const reservedAnchorCols = new Set<number>([
    resolvedNameLabel,
    resolvedCreatorYear,
    ...(colOldScore !== null ? [colOldScore] : []),
    resolvedNewScore,
    ...(colWorstCaseScore !== null ? [colWorstCaseScore] : []),
    resolvedStoryline,
    resolvedChatLink,
    resolvedApiLink,
    resolvedModelName,
  ]);

  // 2. Detect the 8 active benchmark columns (+ optional Imp/Raw sidecar columns) before Model Name & Version
  let colActCodeReason: number | null = null;
  let colActCodeReasonImp: number | null = null;
  let colActCodeReasonRaw: number | null = null;
  let colNonHallucination: number | null = null;
  let colNonHallucinationImp: number | null = null;
  let colNonHallucinationRaw: number | null = null;
  let colScienceKnowledge: number | null = null;
  let colScienceKnowledgeImp: number | null = null;
  let colScienceKnowledgeRaw: number | null = null;
  let colIntegrityActive: number | null = null;
  let colIntegrityImp: number | null = null;
  let colIntegrityRawActive: number | null = null;
  let colMedReasoning: number | null = null;
  let colMedReasoningImp: number | null = null;
  let colMedReasoningRaw: number | null = null;
  let colExcelAgent: number | null = null;
  let colExcelAgentImp: number | null = null;
  let colExcelAgentRaw: number | null = null;
  let colTrickQuestions: number | null = null;
  let colTrickQuestionsImp: number | null = null;
  let colTrickQuestionsRaw: number | null = null;
  let colEconLegal: number | null = null;
  let colEconLegalImp: number | null = null;
  let colEconLegalRaw: number | null = null;

  const activeScanLimit = Math.max(resolvedModelName, resolvedNewScore + 1, resolvedWorstCaseScore + 1);
  for (let c = 0; c < activeScanLimit; c++) {
    if (reservedAnchorCols.has(c)) continue;
    const h0 = norm(row0[c]).toLowerCase();
    if (h0.includes('used for old score')) continue;
    const h1 = norm(row1[c]).toLowerCase();
    const hAll = getCombined(c);
    if (!h1 && !hAll) continue;

    const isRawCol = /\braw\b/i.test(h1);
    const isImpCol = /\b(imp|imput(?:ed|ation)?)\b/i.test(h1);
    const baseH1 = h1.replace(/\b(raw|imp|imput(?:ed|ation)?)\b/gi, '').replace(/\s+/g, ' ').trim();

    const isIqMatch =
      baseH1 === 'iq' ||
      baseH1 === 'iq score' ||
      (!isRawCol && !isImpCol && (hAll.includes('aa-intel') || hAll.includes('aa-int-index')));
    const isNonHalluMatch =
      baseH1.includes('non-hallu') || (!isRawCol && !isImpCol && hAll.includes('non-hallu'));
    const isScienceMatch =
      baseH1.includes('scientific knowledge') ||
      baseH1.includes('science knowledge') ||
      baseH1.includes('scientific know') ||
      baseH1.includes('science know') ||
      (!isRawCol &&
        !isImpCol &&
        (hAll.includes('accuracy v1') || (hAll.includes('omniscience') && !hAll.includes('hallu'))));
    const isIntegrityMatch =
      baseH1.includes('integrity') ||
      baseH1.includes('anti-arrog') ||
      baseH1.includes('anti arrog') ||
      (!isRawCol &&
        !isImpCol &&
        (hAll.includes('integrity-bench') || hAll.includes('integrity_bench')));
    const isDiagMatch =
      baseH1.includes('diagnostics') ||
      baseH1.includes('mlcr') ||
      (!isRawCol && !isImpCol && hAll.includes('mlcr'));
    const isDataAnalysisMatch =
      baseH1.includes('data analysis') ||
      baseH1.includes('excel') ||
      baseH1.includes('analyst') ||
      (!isRawCol && !isImpCol && hAll.includes('analyst'));
    const isGdpxMatch =
      baseH1.includes('experiment') ||
      baseH1.includes('gdpx') ||
      (!isRawCol && !isImpCol && hAll.includes('gdpx'));
    const isValsMatch =
      baseH1.includes('econ') ||
      baseH1.includes('legal') ||
      baseH1 === 'vals' ||
      baseH1.startsWith('vals ') ||
      (!isRawCol && !isImpCol && hAll.includes('vals'));

    if (isIqMatch) {
      if (isRawCol) {
        if (colActCodeReasonRaw === null) colActCodeReasonRaw = c;
      } else if (isImpCol) {
        if (colActCodeReasonImp === null) colActCodeReasonImp = c;
      } else if (colActCodeReason === null) {
        colActCodeReason = c;
      }
    } else if (isNonHalluMatch) {
      if (isRawCol) {
        if (colNonHallucinationRaw === null) colNonHallucinationRaw = c;
      } else if (isImpCol) {
        if (colNonHallucinationImp === null) colNonHallucinationImp = c;
      } else if (colNonHallucination === null) {
        colNonHallucination = c;
      }
    } else if (isScienceMatch) {
      if (isRawCol) {
        if (colScienceKnowledgeRaw === null) colScienceKnowledgeRaw = c;
      } else if (isImpCol) {
        if (colScienceKnowledgeImp === null) colScienceKnowledgeImp = c;
      } else if (colScienceKnowledge === null) {
        colScienceKnowledge = c;
      }
    } else if (isIntegrityMatch) {
      if (isRawCol) {
        if (colIntegrityRawActive === null) colIntegrityRawActive = c;
      } else if (isImpCol) {
        if (colIntegrityImp === null) colIntegrityImp = c;
      } else if (colIntegrityActive === null) {
        colIntegrityActive = c;
      }
    } else if (isDiagMatch) {
      if (isRawCol) {
        if (colMedReasoningRaw === null) colMedReasoningRaw = c;
      } else if (isImpCol) {
        if (colMedReasoningImp === null) colMedReasoningImp = c;
      } else if (colMedReasoning === null) {
        colMedReasoning = c;
      }
    } else if (isDataAnalysisMatch) {
      if (isRawCol) {
        if (colExcelAgentRaw === null) colExcelAgentRaw = c;
      } else if (isImpCol) {
        if (colExcelAgentImp === null) colExcelAgentImp = c;
      } else if (colExcelAgent === null) {
        colExcelAgent = c;
      }
    } else if (isGdpxMatch) {
      if (isRawCol) {
        if (colTrickQuestionsRaw === null) colTrickQuestionsRaw = c;
      } else if (isImpCol) {
        if (colTrickQuestionsImp === null) colTrickQuestionsImp = c;
      } else if (colTrickQuestions === null) {
        colTrickQuestions = c;
      }
    } else if (isValsMatch) {
      if (isRawCol) {
        if (colEconLegalRaw === null) colEconLegalRaw = c;
      } else if (isImpCol) {
        if (colEconLegalImp === null) colEconLegalImp = c;
      } else if (colEconLegal === null) {
        colEconLegal = c;
      }
    }
  }

  const benchBase = resolvedCreatorYear;
  const resolvedActCodeReason = colActCodeReason ?? colActCodeReasonImp ?? colActCodeReasonRaw ?? benchBase + 1;
  const resolvedNonHallucination = colNonHallucination ?? colNonHallucinationImp ?? colNonHallucinationRaw ?? benchBase + 2;
  const resolvedScienceKnowledge = colScienceKnowledge ?? colScienceKnowledgeImp ?? colScienceKnowledgeRaw ?? benchBase + 3;
  const resolvedMedReasoning = colMedReasoning ?? colMedReasoningImp ?? colMedReasoningRaw ?? benchBase + 5;
  const resolvedExcelAgent = colExcelAgent ?? colExcelAgentImp ?? colExcelAgentRaw ?? benchBase + 6;
  const resolvedTrickQuestions = colTrickQuestions ?? colTrickQuestionsImp ?? colTrickQuestionsRaw ?? benchBase + 7;
  const resolvedEconLegal = colEconLegal ?? colEconLegalImp ?? colEconLegalRaw ?? benchBase + 8;

  // 3. Detect post-Model-Name columns (pricing, retired benchmarks, release date, creator, auxiliary benchmarks)
  let colDePrice: number | null = null;
  let colUsPrice: number | null = null;
  let colIqOld: number | null = null;
  let colNonHalluOld: number | null = null;
  let colScienceOld: number | null = null;
  let colTrickOld: number | null = null;
  let colTrickOldImp: number | null = null;
  let colTrickOldRaw: number | null = null;
  let colMmmuProRetired: number | null = null;
  let colMmmuProImp: number | null = null;
  let colMmmuProRaw: number | null = null;
  let colReleaseDate: number | null = null;
  let colModelCreator: number | null = null;
  let colValsV2: number | null = null;
  let colValsV21: number | null = null;
  let colValsV22: number | null = null;
  const archiveColumns: Partial<Record<BenchmarkArchiveGroupKey, BenchmarkArchiveColumn[]>> = {};

  const parseVersionSortOrder = (verTag: string): number => {
    const clean = verTag.replace(/^v/i, '');
    const parts = clean.split('.').map((p) => Number(p));
    if (parts.length === 0 || !Number.isFinite(parts[0])) return 0;
    const major = parts[0] || 0;
    const minor = parts[1] || 0;
    const patch = parts[2] || 0;
    return major * 10000 + minor * 100 + patch;
  };
  const addArchiveCol = (key: BenchmarkArchiveGroupKey, colIndex: number, header: string, versionTag: string) => {
    const list = archiveColumns[key] ?? [];
    if (list.some((item) => item.colIndex === colIndex)) return;
    list.push({
      colIndex,
      header: header.trim(),
      versionTag: versionTag.toLowerCase(),
      sortOrder: parseVersionSortOrder(versionTag),
    });
    archiveColumns[key] = list;
  };

  let carriedRow0 = '';
  let carriedRow0Age = 0;

  const postScanStart = Math.max(resolvedModelName + 1, resolvedApiLink + 1, 17);
  for (let c = postScanStart; c < maxCols; c++) {
    const rawRow0 = norm(row0[c]);
    if (rawRow0) {
      carriedRow0 = rawRow0;
      carriedRow0Age = 0;
    } else if (carriedRow0 && carriedRow0Age < 3) {
      carriedRow0Age += 1;
    } else {
      carriedRow0 = '';
    }

    const effectiveRow0 = rawRow0 || carriedRow0;
    const h01 = `${effectiveRow0} ${norm(row1[c])}`.trim().toLowerCase();
    const hAll = getCombined(c);
    const h1 = norm(row1[c]).toLowerCase();
    const hasPricingContext =
      h01.includes('cost') ||
      h01.includes('abokosten') ||
      h01.includes('paid') ||
      h01.includes('chat') ||
      h01.includes('monthly');

    if (
      hasPricingContext &&
      (h1 === 'us' || h1 === 'usa' || /\b(us|usa|united states)\b/i.test(h01))
    ) {
      if (colUsPrice === null) colUsPrice = c;
      continue;
    }

    if (
      hasPricingContext &&
      (h1 === 'de' ||
        h01.includes('germany') ||
        h01.includes('deutschland') ||
        /\b(in de|de)\b/.test(h1) ||
        /\bin de\b/.test(h01) ||
        h01.includes('abokosten'))
    ) {
      if (colDePrice === null) colDePrice = c;
      continue;
    }

    const rawHeaderCell = norm(row1[c]);
    const iqVerMatch = rawHeaderCell.match(/^iq\s+(v\d+(?:\.\d+)*)$/i);
    if (
      colIqOld === null &&
      (h1 === 'iq' ||
        h1 === 'iq old' ||
        /^iq\s+v4(?:\.\d+)*$/i.test(h1) ||
        (h01.includes('old score') && h01.includes('iq')) ||
        hAll.includes('aa-int-index in % v4') ||
        /aa-intel+igence-index\s+v4/i.test(hAll))
    ) {
      colIqOld = c;
      if (iqVerMatch?.[1]) {
        addArchiveCol('iq', c, rawHeaderCell, iqVerMatch[1]);
      }
      continue;
    }
    const nhVerMatch = rawHeaderCell.match(/^non[-\s]?hallu(?:cination(?:[-\s]?rate)?)?\s+(v\d+(?:\.\d+)*)$/i);
    if (colNonHalluOld === null && (h01.includes('non-hallu') || hAll.includes('non-hallu-rate v1 in %'))) {
      colNonHalluOld = c;
      if (nhVerMatch?.[1]) {
        addArchiveCol('nonHallu', c, rawHeaderCell, nhVerMatch[1]);
      }
      continue;
    }
    const sciVerMatch = rawHeaderCell.match(/^sci(?:ence|entific)?(?:\s*know(?:ledge)?)?\s+(v\d+(?:\.\d+)*)$/i);
    if (colScienceOld === null && (h01.includes('science knowledge') || hAll.includes('omniscience v1 in pts'))) {
      colScienceOld = c;
      if (sciVerMatch?.[1]) {
        addArchiveCol('science', c, rawHeaderCell, sciVerMatch[1]);
      }
      continue;
    }
    const isRawBenchCol = /\braw\b/i.test(h1) || /\braw\b/i.test(h01);
    const isImpBenchCol = !isRawBenchCol && (/\bimp(ut\w*)?\b/i.test(h1) || /\bimp(ut\w*)?\b/i.test(h01));
    if (
      isRawBenchCol &&
      colTrickOldRaw === null &&
      (h01.includes('trick questions') || hAll.includes('simple-bench in %') || hAll.includes('simplebench'))
    ) {
      colTrickOldRaw = c;
      continue;
    }
    if (
      isImpBenchCol &&
      colTrickOldImp === null &&
      (h01.includes('trick questions') || hAll.includes('simple-bench in %') || hAll.includes('simplebench'))
    ) {
      colTrickOldImp = c;
      continue;
    }
    if (
      !isRawBenchCol &&
      !isImpBenchCol &&
      colTrickOld === null &&
      (h01.includes('trick questions') || hAll.includes('simple-bench in %') || hAll.includes('simplebench'))
    ) {
      colTrickOld = c;
      continue;
    }
    if (
      isRawBenchCol &&
      colMmmuProRaw === null &&
      (h1.includes('plot') || h01.includes('plot reading') || hAll.includes('mmmu'))
    ) {
      colMmmuProRaw = c;
      continue;
    }
    if (
      isImpBenchCol &&
      colMmmuProImp === null &&
      (h1.includes('plot') || h01.includes('plot reading') || hAll.includes('mmmu'))
    ) {
      colMmmuProImp = c;
      continue;
    }
    if (
      !isRawBenchCol &&
      !isImpBenchCol &&
      colMmmuProRetired === null &&
      (h1.includes('plot') || h01.includes('plot reading') || hAll.includes('mmmu'))
    ) {
      colMmmuProRetired = c;
      continue;
    }
    if (
      colReleaseDate === null &&
      (h1 === 'release' ||
        h1 === 'release date' ||
        h1 === 'veröffentlichung' ||
        (!h1.includes('creator') && /\brelease\b/i.test(h1)))
    ) {
      colReleaseDate = c;
      continue;
    }
    if (colModelCreator === null && (h1 === 'model creator' || h01.includes('model creator'))) {
      colModelCreator = c;
      continue;
    }
    if (colValsV2 === null && h1 === 'v2') {
      colValsV2 = c;
      addArchiveCol('vals', c, norm(row1[c]), 'v2');
      continue;
    }
    if (colValsV21 === null && h1 === 'v2.1') {
      colValsV21 = c;
      addArchiveCol('vals', c, norm(row1[c]), 'v2.1');
      continue;
    }
    if (colValsV22 === null && h1 === 'v2.2') {
      colValsV22 = c;
      addArchiveCol('vals', c, norm(row1[c]), 'v2.2');
      continue;
    }
    // Generic versioned archive column detection (supports future v2.3, v3.0, IQ v5.0, Non-Hallu v1.1, GDPx v1, etc.)
    const rawH1 = norm(row1[c]);
    const pureValsVer = rawH1.match(/^(?:vals\s+)?(v\d+(?:\.\d+)*)$/i);
    if (pureValsVer && (h01.includes('vals') || /^v\d+(?:\.\d+)*$/i.test(rawH1))) {
      addArchiveCol('vals', c, rawH1, pureValsVer[1]);
      continue;
    }
    const archivePatterns: Array<[BenchmarkArchiveGroupKey, RegExp]> = [
      ['iq', /^iq\s+(v\d+(?:\.\d+)*)$/i],
      ['nonHallu', /^non[-\s]?hallu(?:cination(?:[-\s]*rate)?)?\s+(v\d+(?:\.\d+)*)$/i],
      ['science', /^sci(?:ence|entific)?(?:[-\s]*know(?:ledge)?)?\s+(v\d+(?:\.\d+)*)$/i],
      ['integrity', /^integrity(?:[-\s]*(?:&[-\s]*honesty|bench))?\s+(v\d+(?:\.\d+)*)$/i],
      ['diagnostics', /^(?:diag(?:nostics)?|mlcr(?:[-\s]?aa)?)\s+(v\d+(?:\.\d+)*)$/i],
      ['dataAnalysis', /^(?:data[-\s]*analysis|excel(?:[-\s]*agent)?|analyst(?:[-\s]*agent)?)\s+(v\d+(?:\.\d+)*)$/i],
      ['gdpx', /^(?:gdpx|exp(?:erimenting)?)\s+(v\d+(?:\.\d+)*)$/i],
      ['trickQuestionsOld', /^(?:simple[-\s]*bench|trick(?:[-\s]*questions)?)\s+(v\d+(?:\.\d+)*)$/i],
      ['plotReadingOld', /^(?:mmmu(?:[-\s]*pro)?|plot(?:[-\s]*reading)?)\s+(v\d+(?:\.\d+)*)$/i],
    ];
    for (const [archKey, pat] of archivePatterns) {
      const m = rawH1.match(pat);
      if (m?.[1]) {
        addArchiveCol(archKey, c, rawH1, m[1]);
        break;
      }
    }
  }

  // Sort every benchmark's archive columns newest-version-first (e.g. v2.3 -> v2.2 -> v2.1 -> v2)
  for (const key of Object.keys(archiveColumns) as BenchmarkArchiveGroupKey[]) {
    archiveColumns[key]?.sort((a, b) => b.sortOrder - a.sortOrder || b.colIndex - a.colIndex);
  }

  const hasUsPriceCol = colUsPrice !== null;
  const priceShift = hasUsPriceCol ? 1 : 0;
  const modelColShift = resolvedModelName - 18;
  const resolvedDePrice = colDePrice ?? resolvedModelName + 1;

  // 4. Detect Lookup Table (Company, Domain, Flag) & Integrity-Bench raw column across ALL columns
  let colCompany = 35 + priceShift + modelColShift;
  let colDomain = 36 + priceShift + modelColShift;
  let colFlag = 37 + priceShift + modelColShift;
  let colIntegrityRawHeader: number | null = null;
  let colIntegrityRawAny: number | null = null;
  let colAaModelName: number | null = null;
  let colReasoning: number | null = null;
  let colArchitecture: number | null = null;
  let colArchitectureDepth: number | null = null;
  let colArchitectureDecoding: number | null = null;
  let colArchitectureAttention: number | null = null;
  let colOpenWeights: number | null = null;
  let colApiModelName: number | null = null;
  let colApiModelSource: number | null = null;
  let colApiEndpointUrl: number | null = null;

  for (let r = 0; r < Math.min(5, rows.length); r++) {
    const headerRow = rows[r];
    if (!headerRow) continue;
    for (let c = 0; c < headerRow.length; c++) {
      const cell = norm(headerRow[c]).toLowerCase();
      if (cell === 'company') colCompany = c;
      else if (cell === 'domain') colDomain = c;
      else if (cell === 'flag') colFlag = c;
    }
  }

  // Detect AA.ai model name column (header "Model Name & Reasoning Level" or "name" right after "economics")
  const candidateHeaderRows: string[][] = [row0, row1, row2];
  const histHeaderIdx = Math.max(0, structure.historyStartRow - 2);
  const histHeaderRow = rows[histHeaderIdx] || [];
  for (let r = Math.max(0, histHeaderIdx - 2); r <= Math.min(rows.length - 1, histHeaderIdx + 1); r++) {
    if (rows[r]) candidateHeaderRows.push(rows[r]);
  }
  for (const hRow of candidateHeaderRows) {
    for (let c = Math.max(20, (colModelCreator ?? 27) + 1); c < hRow.length; c++) {
      const cell = norm(hRow[c]).toLowerCase();
      const prevCell = c > 0 ? norm(hRow[c - 1]).toLowerCase() : '';
      if (
        cell === 'aa name' ||
        cell === 'aa_name' ||
        cell === 'artificial analysis name' ||
        (cell.includes('model name') && cell.includes('reasoning')) ||
        (cell === 'name' && (prevCell === 'economics' || c === 34 + modelColShift))
      ) {
        colAaModelName = c;
        break;
      }
    }
    if (colAaModelName !== null) break;
  }

  // Detect dedicated Reasoning / Reasoning Level column ("Reasoning Level" / "Reasoning" / "Is Reasoning"),
  // explicitly ignoring "Model Name & Reasoning Level" (colAaModelName).
  for (const hRow of [row1, row2, row0, histHeaderRow]) {
    for (let c = 20; c < hRow.length; c++) {
      if (c === colAaModelName) continue;
      const cell = norm(hRow[c]).toLowerCase();
      if (
        cell === 'reasoning level' ||
        cell === 'reasoning_level' ||
        cell === 'reasoning effort' ||
        cell === 'reasoning' ||
        cell === 'is reasoning' ||
        cell === 'reasoning model' ||
        cell === 'reasoning?'
      ) {
        colReasoning = c;
        break;
      }
    }
    if (colReasoning !== null) break;
  }

  // Detect dedicated Model Architecture column ("Architecture" / "Model Architecture" / "Architektur")
  for (const hRow of [row1, row2, row0, histHeaderRow]) {
    for (let c = 10; c < hRow.length; c++) {
      if (c === colAaModelName || c === colReasoning) continue;
      const cell = norm(hRow[c]).toLowerCase();
      if (
        cell === 'architecture' ||
        cell === 'model architecture' ||
        cell === 'architektur' ||
        cell === 'moe / dense' ||
        cell === 'dense / moe' ||
        cell === 'dense/moe' ||
        cell === 'moe/dense'
      ) {
        colArchitecture = c;
        break;
      }
    }
    if (colArchitecture !== null) break;
  }

  // Detect dedicated Depth / Decoding / Attention architecture columns
  for (const hRow of [row1, row2, row0, histHeaderRow]) {
    for (let c = 10; c < hRow.length; c++) {
      if (c === colAaModelName || c === colReasoning || c === colArchitecture) continue;
      const cell = norm(hRow[c]).toLowerCase();
      if (
        colArchitectureDepth === null &&
        (cell === 'depth' || cell === 'tiefe' || cell === 'looped' || cell === 'recurrent depth' || cell === 'arch depth')
      ) {
        colArchitectureDepth = c;
      } else if (
        colArchitectureDecoding === null &&
        (cell === 'decoding' || cell === 'dekodierung' || cell === 'paradigm' || cell === 'decoding paradigm')
      ) {
        colArchitectureDecoding = c;
      } else if (
        colArchitectureAttention === null &&
        (cell === 'attention' || cell === 'seq mixer' || cell === 'sequence mixer' || cell === 'attention type')
      ) {
        colArchitectureAttention = c;
      }
    }
  }

  // Detect dedicated Open/Closed Weights column ("Weights" / "Open Weights" / "Open/Closed Weights" / "Model Weights")
  for (const hRow of [row1, row2, row0, histHeaderRow]) {
    for (let c = 10; c < hRow.length; c++) {
      if (
        c === colAaModelName ||
        c === colReasoning ||
        c === colArchitecture ||
        c === colArchitectureDepth ||
        c === colArchitectureDecoding ||
        c === colArchitectureAttention
      ) {
        continue;
      }
      const cell = norm(hRow[c]).toLowerCase();
      if (
        cell === 'weights' ||
        cell === 'open weights' ||
        cell === 'open_weights' ||
        cell === 'open-weights' ||
        cell === 'open/closed weights' ||
        cell === 'model weights' ||
        cell === 'weights status' ||
        cell === 'open weights?'
      ) {
        colOpenWeights = c;
        break;
      }
    }
    if (colOpenWeights !== null) break;
  }

  const isIntegrityHeaderMatch = (text: string) =>
    text.includes('integrity-bench') ||
    text.includes('integrity_bench') ||
    text.includes('anti-arrog') ||
    text.includes('anti arrog') ||
    /\bintegrity\b/.test(text);

  for (let c = 0; c < maxCols; c++) {
    const coreHeaderText = `${norm(row1[c])} ${norm(row2[c])} ${norm(sourcesRow[c])} ${norm(histHeaderRow[c])}`.toLowerCase();
    const fullHeaderText = `${norm(row0[c])} ${coreHeaderText}`.toLowerCase();
    if (c >= postScanStart) {
      if (colIntegrityRawHeader === null && isIntegrityHeaderMatch(coreHeaderText)) {
        colIntegrityRawHeader = c;
      }
      if (colIntegrityRawAny === null && isIntegrityHeaderMatch(fullHeaderText)) {
        colIntegrityRawAny = c;
      }
    }
    if (
      colApiModelName === null &&
      (fullHeaderText.includes('api model name') ||
        fullHeaderText.includes('api_model_name') ||
        fullHeaderText.includes('api model id') ||
        fullHeaderText.includes('api-modellname') ||
        fullHeaderText.includes('api-kennung'))
    ) {
      colApiModelName = c;
    }
    if (
      colApiModelSource === null &&
      (fullHeaderText.includes('provider / source') ||
        fullHeaderText.includes('provider/source') ||
        fullHeaderText.includes('api provider') ||
        fullHeaderText.includes('api source') ||
        fullHeaderText.includes('api-quelle'))
    ) {
      colApiModelSource = c;
    }
    if (
      colApiEndpointUrl === null &&
      (fullHeaderText.includes('endpoint url') ||
        fullHeaderText.includes('api endpoint') ||
        fullHeaderText.includes('api-endpunkt'))
    ) {
      colApiEndpointUrl = c;
    }
  }

  const colIntegrityRaw = colIntegrityRawHeader ?? colIntegrityRawAny;

  const resolvedTrickOld = colTrickOld ?? colTrickOldImp ?? (resolvedDePrice + 4 + priceShift);
  const resolvedTrickOldRaw = colTrickOldRaw ?? resolvedTrickOld;
  if (
    colTrickOldImp === null &&
    colTrickOld !== null &&
    colTrickOldRaw !== null &&
    colTrickOldRaw === colTrickOld + 2
  ) {
    const midHeader = norm(row1[colTrickOld + 1]).toLowerCase();
    if (!midHeader || /\bimp(ut\w*)?\b/i.test(midHeader)) {
      colTrickOldImp = colTrickOld + 1;
    }
  }
  const resolvedMmmuProOld = colMmmuProRetired ?? colMmmuProImp ?? (resolvedTrickOldRaw + 1);
  const resolvedMmmuProOldRaw = colMmmuProRaw ?? resolvedMmmuProOld;
  if (
    colMmmuProImp === null &&
    colMmmuProRetired !== null &&
    colMmmuProRaw !== null &&
    colMmmuProRaw === colMmmuProRetired + 2
  ) {
    const midHeader = norm(row1[colMmmuProRetired + 1]).toLowerCase();
    if (!midHeader || /\bimp(ut\w*)?\b/i.test(midHeader)) {
      colMmmuProImp = colMmmuProRetired + 1;
    }
  }
  const resolvedIntegrityRaw =
    colIntegrityRawActive ?? colIntegrityRaw ?? Math.max(40 + modelColShift, colFlag + 2);
  const resolvedIntegrity = colIntegrityActive ?? (benchBase + 4);
  const resolvedApiModelName =
    colApiModelName ?? Math.max(41 + modelColShift, colFlag + 2);

  return {
    historyStartRow: structure.historyStartRow,
    colNameLabel: resolvedNameLabel,
    colCreatorYear: resolvedCreatorYear,
    colActCodeReason: resolvedActCodeReason,
    ...(colActCodeReasonImp !== null ? { colActCodeReasonImp } : {}),
    ...(colActCodeReasonRaw !== null ? { colActCodeReasonRaw } : {}),
    colNonHallucination: resolvedNonHallucination,
    ...(colNonHallucinationImp !== null ? { colNonHallucinationImp } : {}),
    ...(colNonHallucinationRaw !== null ? { colNonHallucinationRaw } : {}),
    colScienceKnowledge: resolvedScienceKnowledge,
    ...(colScienceKnowledgeImp !== null ? { colScienceKnowledgeImp } : {}),
    ...(colScienceKnowledgeRaw !== null ? { colScienceKnowledgeRaw } : {}),
    colIntegrity: resolvedIntegrity,
    ...(colIntegrityImp !== null ? { colIntegrityImp } : {}),
    colIntegrityRaw: resolvedIntegrityRaw,
    colMedReasoning: resolvedMedReasoning,
    ...(colMedReasoningImp !== null ? { colMedReasoningImp } : {}),
    ...(colMedReasoningRaw !== null ? { colMedReasoningRaw } : {}),
    colExcelAgent: resolvedExcelAgent,
    ...(colExcelAgentImp !== null ? { colExcelAgentImp } : {}),
    ...(colExcelAgentRaw !== null ? { colExcelAgentRaw } : {}),
    colTrickQuestions: resolvedTrickQuestions,
    ...(colTrickQuestionsImp !== null ? { colTrickQuestionsImp } : {}),
    ...(colTrickQuestionsRaw !== null ? { colTrickQuestionsRaw } : {}),
    colEconLegal: resolvedEconLegal,
    ...(colEconLegalImp !== null ? { colEconLegalImp } : {}),
    ...(colEconLegalRaw !== null ? { colEconLegalRaw } : {}),
    ...(colOldScore !== null ? { colOldScore } : {}),
    colNewScore: resolvedNewScore,
    colWorstCaseScore: resolvedWorstCaseScore,
    colStoryline: resolvedStoryline,
    colChatLink: resolvedChatLink,
    colApiLink: resolvedApiLink,
    colModelName: resolvedModelName,
    colAuthorMeta: resolvedAuthorMeta,
    hasUsPriceCol,
    colDePrice: resolvedDePrice,
    colUsPrice,
    colIqOld:
      colIqOld ??
      archiveColumns.iq?.[archiveColumns.iq.length - 1]?.colIndex ??
      (resolvedDePrice + 1 + priceShift),
    colNonHalluOld:
      colNonHalluOld ??
      archiveColumns.nonHallu?.[archiveColumns.nonHallu.length - 1]?.colIndex ??
      (resolvedDePrice + 2 + priceShift),
    colScienceOld:
      colScienceOld ??
      archiveColumns.science?.[archiveColumns.science.length - 1]?.colIndex ??
      (resolvedDePrice + 3 + priceShift),
    colTrickOld: resolvedTrickOld,
    ...(colTrickOldImp !== null ? { colTrickOldImp } : {}),
    colTrickOldRaw: resolvedTrickOldRaw,
    colMmmuProOld: resolvedMmmuProOld,
    ...(colMmmuProImp !== null ? { colMmmuProOldImp: colMmmuProImp } : {}),
    colMmmuProOldRaw: resolvedMmmuProOldRaw,
    colReleaseDate: colReleaseDate ?? (resolvedMmmuProOldRaw + 1),
    colModelCreator: colModelCreator ?? (resolvedMmmuProOldRaw + 2),
    ...(colValsV2 !== null ? { colValsV2 } : {}),
    ...(colValsV21 !== null ? { colValsV21 } : {}),
    ...(colValsV22 !== null ? { colValsV22 } : {}),
    ...(Object.keys(archiveColumns).length > 0 ? { archiveColumns } : {}),
    colCompany,
    colDomain,
    colFlag,
    colAaModelName: colAaModelName ?? (34 + modelColShift),
    ...(colReasoning !== null ? { colReasoning } : {}),
    ...(colArchitecture !== null ? { colArchitecture } : {}),
    ...(colArchitectureDepth !== null ? { colArchitectureDepth } : {}),
    ...(colArchitectureDecoding !== null ? { colArchitectureDecoding } : {}),
    ...(colArchitectureAttention !== null ? { colArchitectureAttention } : {}),
    ...(colOpenWeights !== null ? { colOpenWeights } : {}),
    colApiModelName: resolvedApiModelName,
    colApiModelSource: colApiModelSource ?? resolvedApiModelName + 1,
    colApiEndpointUrl: colApiEndpointUrl ?? resolvedApiModelName + 2,
  };
}

/**
 * Finds the best existing empty column strictly BETWEEN existing Sheet columns (never appending far-right
 * and never touching the Lookup Table boundary BE:BH or the Final Score / Storyline visual spacer AD).
 * In the standard sheet layout this resolves directly to Col AH (index 33, between AG API Link and AI Model Name).
 */
export function resolveTargetOpenWeightsColumn(
  rows: string[][],
  layout?: SheetColumnLayout
): { colIndex: number; alreadyHasHeader: boolean } {
  if (typeof layout?.colOpenWeights === 'number' && layout.colOpenWeights >= 0) {
    return { colIndex: layout.colOpenWeights, alreadyHasHeader: true };
  }

  const isColCompletelyEmpty = (colIdx: number): boolean => {
    if (colIdx < 0) return false;
    for (let r = 0; r < rows.length; r++) {
      const val = (rows[r]?.[colIdx] || '').trim();
      if (val) return false;
    }
    return true;
  };

  // Preferred interior slot: directly after Col AG (Link to API key) and strictly before Col AI (Model Name)
  const preferredCol =
    typeof layout?.colApiLink === 'number' ? layout.colApiLink + 1 : 33;
  const modelNameCol =
    typeof layout?.colModelName === 'number' ? layout.colModelName : 34;
  if (preferredCol < modelNameCol && isColCompletelyEmpty(preferredCol)) {
    return { colIndex: preferredCol, alreadyHasHeader: false };
  }

  // Fallback scan: any completely empty interior column between Storyline and (colCompany - 2)
  // Explicitly skips (colCompany - 1) which is the Lookup Table counter-shift buffer (BE) and (colNewScore + 1) spacer (AD).
  const minScan = typeof layout?.colStoryline === 'number' ? layout.colStoryline + 1 : 31;
  const maxScan =
    typeof layout?.colCompany === 'number' ? layout.colCompany - 2 : 55;
  const scoreSpacerCol = typeof layout?.colNewScore === 'number' ? layout.colNewScore + 1 : 29;
  for (let c = minScan; c <= maxScan; c++) {
    if (c === scoreSpacerCol) continue;
    if (isColCompletelyEmpty(c)) {
      return { colIndex: c, alreadyHasHeader: false };
    }
  }

  // Last resort: check scoreSpacerCol if no other interior empty column exists
  if (isColCompletelyEmpty(scoreSpacerCol)) {
    return { colIndex: scoreSpacerCol, alreadyHasHeader: false };
  }

  return { colIndex: preferredCol, alreadyHasHeader: false };
}

/**
 * Normalizes a raw cell string from the Architecture (Routing) column.
 * Supports '?' estimate markers and legacy combined '-Looped' tags.
 */
export function normalizeModelArchitecture(raw: string | undefined | null): '' | ModelArchitecture {
  const s = (raw || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!s) return '';
  if (s === 'dense') return 'Dense';
  if (s === 'dense?' || s === 'dense-?') return 'Dense?';
  if (s === 'dense-looped' || s === 'looped-dense') return 'Dense-Looped';
  if (s === 'moe' || s === 'mixture-of-experts' || s === 'sparse-moe') return 'MoE';
  if (s === 'moe?' || s === 'moe-?' || s === 'sparse-moe?') return 'MoE?';
  if (s === 'moe-looped' || s === 'looped-moe' || s === 'sparse-moe-looped') return 'MoE-Looped';
  return '';
}

export function splitLegacyArchitectureCell(raw: string | undefined | null): {
  routing: '' | ArchitectureRouting;
  impliedDepth: '' | ArchitectureDepth;
} {
  const norm = normalizeModelArchitecture(raw);
  if (norm === 'Dense-Looped') return { routing: 'Dense', impliedDepth: 'Looped' };
  if (norm === 'MoE-Looped') return { routing: 'MoE', impliedDepth: 'Looped' };
  if (norm === 'Dense' || norm === 'Dense?' || norm === 'MoE' || norm === 'MoE?') {
    return { routing: norm, impliedDepth: '' };
  }
  return { routing: '', impliedDepth: '' };
}

export function normalizeArchitectureDepth(raw: string | undefined | null): '' | ArchitectureDepth {
  const s = (raw || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!s) return '';
  if (s === 'looped' || s === 'recurrent' || s === 'recurrent-depth') return 'Looped';
  if (s === 'looped?') return 'Looped?';
  if (s === 'standard' || s === 'non-looped' || s === 'nonlooped' || s === 'not-looped' || s === 'flat') {
    return 'Standard';
  }
  if (s === 'standard?' || s === 'non-looped?' || s === 'nonlooped?') return 'Standard?';
  return '';
}

export function normalizeArchitectureDecoding(raw: string | undefined | null): '' | ArchitectureDecoding {
  const s = (raw || '').trim().toLowerCase().replace(/[_\s]+/g, '-');
  if (!s) return '';
  if (s === 'ar' || s === 'autoregressive' || s === 'auto-regressive') return 'AR';
  if (s === 'ar?' || s === 'autoregressive?') return 'AR?';
  if (s === 'diffusion' || s === 'dllm' || s === 'masked-diffusion' || s === 'discrete-diffusion') {
    return 'Diffusion';
  }
  if (s === 'diffusion?' || s === 'dllm?') return 'Diffusion?';
  if (
    s === 'hybrid' ||
    s === 'block-diff' ||
    s === 'block-diffusion' ||
    s === 'blockdiffusion' ||
    s === 'semi-ar' ||
    s === 'semi-autoregressive' ||
    s === 'bd3-lm' ||
    s === 'bd3lm' ||
    s === 'ar-diffusion'
  ) {
    return 'Hybrid';
  }
  if (
    s === 'hybrid?' ||
    s === 'block-diff?' ||
    s === 'block-diffusion?' ||
    s === 'semi-ar?'
  ) {
    return 'Hybrid?';
  }
  return '';
}

export function normalizeArchitectureAttention(raw: string | undefined | null): '' | ArchitectureAttention {
  const s = (raw || '').trim().toLowerCase().replace(/[_\s]+/g, '');
  if (!s) return '';
  if (s === 'full' || s === 'standard' || s === 'softmax' || s === 'gqa' || s === 'mha' || s === 'mqa') return 'Full';
  if (s === 'full?' || s === 'standard?') return 'Full?';
  if (s === 'mla' || s === 'latent' || s === 'multiheadlatent') return 'MLA';
  if (s === 'mla?') return 'MLA?';
  if (s === 'sparse' || s === 'sliding' || s === 'slidingwindow' || s === 'swa' || s === 'nsa' || s === 'irope') {
    return 'Sparse';
  }
  if (s === 'sparse?' || s === 'sliding?' || s === 'swa?') return 'Sparse?';
  if (
    s === 'linear/hybrid' ||
    s === 'linear' ||
    s === 'hybrid' ||
    s === 'ssm' ||
    s === 'mamba' ||
    s === 'deltanet' ||
    s === 'lightning'
  ) {
    return 'Linear/Hybrid';
  }
  if (s === 'linear/hybrid?' || s === 'linear?' || s === 'hybrid?' || s === 'ssm?') {
    return 'Linear/Hybrid?';
  }
  return '';
}

export interface TargetArchitectureColumnSpec {
  colIndex: number;
  alreadyHasHeader: boolean;
  needsInsert: boolean;
  header: string;
}

export interface TargetArchitectureColumnsMap {
  routing: TargetArchitectureColumnSpec;
  depth: TargetArchitectureColumnSpec;
  decoding: TargetArchitectureColumnSpec;
  attention: TargetArchitectureColumnSpec;
  insertAtColIndex: number | null;
  insertCount: number;
}

/**
 * Resolves the target column for the primary Architecture (Routing) column ("Architecture"):
 * - Reuses `layout.colArchitecture` if already present.
 * - Otherwise places it directly to the right of `layout.colReasoning` (`colReasoning + 1`).
 */
export function resolveTargetArchitectureColumn(
  rows: string[][],
  layout?: SheetColumnLayout
): { colIndex: number; alreadyHasHeader: boolean; needsInsert: boolean } {
  if (typeof layout?.colArchitecture === 'number' && layout.colArchitecture >= 0) {
    return { colIndex: layout.colArchitecture, alreadyHasHeader: true, needsInsert: false };
  }

  const isColCompletelyEmpty = (colIdx: number): boolean => {
    if (colIdx < 0) return false;
    for (let r = 0; r < rows.length; r++) {
      const val = (rows[r]?.[colIdx] || '').trim();
      if (val) return false;
    }
    return true;
  };

  const preferredCol =
    typeof layout?.colReasoning === 'number' && layout.colReasoning >= 0
      ? layout.colReasoning + 1
      : typeof layout?.colAaModelName === 'number' && layout.colAaModelName >= 0
      ? layout.colAaModelName + 1
      : 41;

  if (isColCompletelyEmpty(preferredCol)) {
    return { colIndex: preferredCol, alreadyHasHeader: false, needsInsert: false };
  }

  return { colIndex: preferredCol, alreadyHasHeader: false, needsInsert: true };
}

/**
 * Resolves all 4 orthogonal architecture columns (Routing, Depth, Decoding, Attention)
 * in a single contiguous block immediately after `colReasoning` / `colArchitecture`.
 * Any missing columns are planned for insertion in one atomic `insertDimension` batch.
 */
export function resolveTargetArchitectureColumns(
  rows: string[][],
  layout?: SheetColumnLayout
): TargetArchitectureColumnsMap {
  const routingBase = resolveTargetArchitectureColumn(rows, layout);
  const routing: TargetArchitectureColumnSpec = {
    ...routingBase,
    header: 'Architecture',
  };

  const existingDepth =
    typeof layout?.colArchitectureDepth === 'number' && layout.colArchitectureDepth >= 0
      ? layout.colArchitectureDepth
      : null;
  const existingDecoding =
    typeof layout?.colArchitectureDecoding === 'number' && layout.colArchitectureDecoding >= 0
      ? layout.colArchitectureDecoding
      : null;
  const existingAttention =
    typeof layout?.colArchitectureAttention === 'number' && layout.colArchitectureAttention >= 0
      ? layout.colArchitectureAttention
      : null;

  // Place any missing architecture columns contiguously after the rightmost existing architecture column
  const existingCols = [
    ...(routingBase.alreadyHasHeader ? [routingBase.colIndex] : []),
    ...(existingDepth !== null ? [existingDepth] : []),
    ...(existingDecoding !== null ? [existingDecoding] : []),
    ...(existingAttention !== null ? [existingAttention] : []),
  ];
  const insertAnchor =
    existingCols.length > 0 ? Math.max(...existingCols) + 1 : routingBase.colIndex;

  let nextNewCol = insertAnchor;
  let insertCount = 0;
  if (!routingBase.alreadyHasHeader) {
    routing.colIndex = nextNewCol++;
    if (routingBase.needsInsert) insertCount++;
  }

  const depth: TargetArchitectureColumnSpec =
    existingDepth !== null
      ? { colIndex: existingDepth, alreadyHasHeader: true, needsInsert: false, header: 'Depth' }
      : { colIndex: nextNewCol++, alreadyHasHeader: false, needsInsert: true, header: 'Depth' };
  if (existingDepth === null) insertCount++;

  const decoding: TargetArchitectureColumnSpec =
    existingDecoding !== null
      ? { colIndex: existingDecoding, alreadyHasHeader: true, needsInsert: false, header: 'Decoding' }
      : { colIndex: nextNewCol++, alreadyHasHeader: false, needsInsert: true, header: 'Decoding' };
  if (existingDecoding === null) insertCount++;

  const attention: TargetArchitectureColumnSpec =
    existingAttention !== null
      ? { colIndex: existingAttention, alreadyHasHeader: true, needsInsert: false, header: 'Attention' }
      : { colIndex: nextNewCol++, alreadyHasHeader: false, needsInsert: true, header: 'Attention' };
  if (existingAttention === null) insertCount++;

  return {
    routing,
    depth,
    decoding,
    attention,
    insertAtColIndex: insertCount > 0 ? insertAnchor : null,
    insertCount,
  };
}

/**
 * Extracts Row 33 (Sources & Notes) synced text and source URLs from the CSV dynamically.
 */
export function extractRow33Metadata(rows: string[][]): Row33Metadata {
  const layout = detectSheetColumns(rows);
  const sourcesIdx = findSourcesHeaderRowIndex(rows);
  const targetRow = sourcesIdx >= 0 ? rows[sourcesIdx] : null;

  const getCell = (colIdx: number, fallback: string) => {
    if (!targetRow || colIdx < 0 || !targetRow[colIdx]) return fallback;
    const text = targetRow[colIdx].trim();
    return text || fallback;
  };

  const resolveUrl = (text: string, defaultUrl: string) => {
    const trimmed = text.trim();
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    if (trimmed.includes('semianalysis.com') || trimmed.includes('gdpx')) return 'https://gdpx.semianalysis.com';
    if (trimmed.includes('simplebench.com') || trimmed.includes('simple-bench')) return 'https://epoch.ai/benchmarks/simplebench?view=graph&tab=leaderboard';
    if (trimmed.includes('vals.ai')) return 'https://www.vals.ai';
    if (trimmed.includes('artificialanalysis.ai')) return 'https://artificialanalysis.ai';
    if (trimmed.includes('integrity-bench') || /\bintegrity\b/i.test(trimmed)) return 'https://integrity-bench.com';
    if (trimmed.includes('mmmu')) return 'https://artificialanalysis.ai/evaluations/mmmu-pro';
    return defaultUrl;
  };

  const moreSourcesText = targetRow?.[layout.colStoryline]?.trim() || '';
  const urlMatches = moreSourcesText.match(/https?:\/\/[^\s]+/g) || [];

  const colD = getCell(layout.colActCodeReason, 'AA-Int-Index in % v5');
  const colE = getCell(layout.colNonHallucination, 'Non-Hallu-Rate v1.1 in %');
  const colF = getCell(layout.colScienceKnowledge, 'Accuracy v1.1 in %');
  const colG = getCell(layout.colIntegrity, 'integrity-bench.com');
  const colH = getCell(layout.colMedReasoning, 'MLCR-AA in %');
  const colI = getCell(layout.colExcelAgent, 'ExcelAgent in %');
  const colJ = getCell(layout.colTrickQuestions, 'gdpx.semianalysis.com');
  const colK = getCell(layout.colEconLegal, 'Vals Econ Index 2.2 in %');

  const colM = getCell(layout.colNewScore, 'if hallus are a small problem');

  const colY = getCell(layout.colTrickOld, 'simple-bench in %');
  const colZ = getCell(layout.colMmmuProOld, 'AA-MMMU-Pro');

  return {
    scoreNewColM: {
      text: colM,
      sourceUrl: '#final-scores-section',
    },
    benchmarks: {
      actCodeReason: {
        text: colD,
        sourceUrl: resolveUrl(colD, 'https://artificialanalysis.ai/methodology/intelligence-benchmarking'),
      },
      nonHallucination: {
        text: colE,
        sourceUrl: resolveUrl(colE, 'https://artificialanalysis.ai/evaluations/omniscience#aa-omniscience-hallucination-rate'),
      },
      scienceKnowledge: {
        text: colF,
        sourceUrl: resolveUrl(colF, 'https://artificialanalysis.ai/evaluations/omniscience'),
      },
      integrity: {
        text: colG,
        sourceUrl: resolveUrl(colG, 'https://integrity-bench.com'),
      },
      medReasoning: {
        text: colH,
        sourceUrl: resolveUrl(colH, 'https://artificialanalysis.ai/evaluations/mlcr-aa'),
      },
      excelAgent: {
        text: colI,
        sourceUrl: resolveUrl(colI, 'https://artificialanalysis.ai/evaluations/aa-analyst-agent'),
      },
      trickQuestions: {
        text: colJ,
        sourceUrl: resolveUrl(colJ, 'https://gdpx.semianalysis.com'),
      },
      econLegal: {
        text: colK,
        sourceUrl: resolveUrl(colK, 'https://www.vals.ai'),
      },
      visionPlotOld: {
        text: colZ,
        sourceUrl: resolveUrl(colZ, 'https://artificialanalysis.ai/evaluations/mmmu-pro'),
      },
    },
    retiredBenchmarks: {
      trickQuestionsOld: {
        text: colY,
        sourceUrl: resolveUrl(colY, 'https://epoch.ai/benchmarks/simplebench?view=graph&tab=leaderboard'),
      },
    },
    moreSourcesText,
    moreSourcesUrls: urlMatches,
  };
}

/**
 * Extracts Title, Subtitle, Author & Social Links, Category Names,
 * and Sources & Notes synced benchmark metadata dynamically from a 2D row matrix.
 */
export function extractHeaderMetadataFromRows(
  rows: string[][],
  authorLinks?: AuthorSocialLink[]
): CsvHeaderMetadata {
  const layout = detectSheetColumns(rows);
  const cellA1 = (rows[0]?.[0] || 'Science-IQ of ChatBots').trim();
  const cellC1 = (rows[0]?.[layout.colCreatorYear] || rows[0]?.[2] || '').trim();
  const cellO1 = (rows[0]?.[layout.colAuthorMeta] || '').trim();
  const authorMeta = parseCellO1(cellO1, authorLinks);
  const combinedTitle = cellA1;

  const row1 = rows[1] || [];
  const cleanHeader = (colIdx: number, fallback: string) => {
    const val = (row1[colIdx] || '').replace(/\s+/g, ' ').trim();
    return val || fallback;
  };

  const activeCols = [
    layout.colActCodeReason,
    layout.colNonHallucination,
    layout.colScienceKnowledge,
    layout.colIntegrity,
    layout.colMedReasoning,
    layout.colExcelAgent,
    layout.colTrickQuestions,
    layout.colEconLegal,
    layout.colMmmuProOld,
  ];
  const categoryNames = activeCols
    .map((colIdx) => (row1[colIdx] || '').replace(/\s+/g, ' ').trim())
    .filter(Boolean);

  // Slider index 0 maps to Final Score
  const compositeScoreNames = [
    cleanHeader(layout.colNewScore, 'Final Score'),
  ];

  // Additional historical benchmark kept for Timeline, Compare & Correlations (SimpleBench)
  const retiredCategoryNames = [
    cleanHeader(layout.colTrickOld, 'SimpleBench'),
  ];

  const { titleDe, subtitleDe } = translateHeaderToDe(combinedTitle, cellC1);
  const row33 = extractRow33Metadata(rows);

  return {
    cellA1,
    cellC1,
    cellO1: cellO1 || undefined,
    authorMeta,
    combinedTitle,
    subtitle: cellC1,
    titleDe,
    subtitleDe,
    categoryNames: categoryNames.length === 9 ? categoryNames : undefined,
    compositeScoreNames,
    retiredCategoryNames,
    translationSource: 'local_fallback',
    row33,
  };
}

/**
 * Extracts Title, Subtitle, Author, Category Names, and Sources metadata directly from CSV.
 */
export function extractHeaderMetadata(
  csvText: string,
  authorLinks?: AuthorSocialLink[]
): CsvHeaderMetadata {
  return extractHeaderMetadataFromRows(parseCsvRows(csvText), authorLinks);
}

/**
 * Extracts documentation notes sections ("How to read this" & "What Bots can & can't do")
 * dynamically even if rows or columns are shifted.
 */
export function extractCsvNotesMetadataFromRows(rows: string[][]): CsvNotesMetadata {
  const layout = detectSheetColumns(rows);
  let notesRow: string[] | null = null;

  // 1. Scan rows from index 10 onward (skipping top header rows) for documentation cues
  for (let i = 10; i < Math.min(140, rows.length); i++) {
    const r = rows[i] || [];
    let rowIntro = '';
    for (let c = 0; c < Math.min(6, r.length); c++) {
      rowIntro += ` ${r[c] || ''}`;
    }
    const low = rowIntro.toLowerCase();
    const longCellIdx = r.findIndex((cell, cIdx) => cIdx <= 6 && (cell || '').length > 400);
    if (
      low.includes('how to read') ||
      low.includes('what bot') ||
      longCellIdx !== -1
    ) {
      notesRow = r;
      break;
    }
  }

  // 2. Fallback scan between row 20 and 140 for any cell with long documentation text
  if (!notesRow) {
    for (let i = 20; i < Math.min(140, rows.length); i++) {
      const cand = rows[i] || [];
      if (cand.some((cell) => (cell || '').length > 300)) {
        notesRow = cand;
        break;
      }
    }
  }

  let section1Title = (
    notesRow?.[layout.colNameLabel] ||
    notesRow?.[layout.colNameLabel - 1] ||
    notesRow?.[1] ||
    notesRow?.[0] ||
    'How to read this'
  ).trim();
  let section1Content = (
    notesRow?.[layout.colCreatorYear] ||
    notesRow?.[2] ||
    ''
  ).trim();

  if (notesRow && section1Content.length < 150) {
    const longColIdx = notesRow.findIndex(
      (cell, idx) => idx < layout.colWorstCaseScore && (cell || '').length > 150
    );
    if (longColIdx !== -1) {
      section1Content = notesRow[longColIdx].trim();
      if (longColIdx > 0 && notesRow[longColIdx - 1] && notesRow[longColIdx - 1].length < 80) {
        section1Title = notesRow[longColIdx - 1].trim();
      }
    }
  }

  const rawTitleAtNewScore = (notesRow?.[layout.colNewScore] || '').trim();
  const rawTitleAtLegacyWorstCase = (notesRow?.[layout.colWorstCaseScore] || '').trim();
  let section2Title = (
    (rawTitleAtNewScore.length > 0 && rawTitleAtNewScore.length < 120 ? rawTitleAtNewScore : '') ||
    (rawTitleAtLegacyWorstCase.length > 0 && rawTitleAtLegacyWorstCase.length < 120 ? rawTitleAtLegacyWorstCase : '') ||
    notesRow?.[13] ||
    "What Bots can & can't do for you"
  ).trim();
  let section2Content = (notesRow?.[layout.colStoryline] || notesRow?.[14] || '').trim();

  // If section 2 content is empty at detected colStoryline, scan adjacent columns in notesRow
  if (notesRow && section2Content.length < 50) {
    const minSearch = Math.max(layout.colOldScore ?? layout.colNewScore, 8);
    const maxSearch = Math.min(notesRow.length, Math.max(layout.colModelName + 2, 36));
    for (let c = minSearch; c < maxSearch; c++) {
      if (notesRow[c] && notesRow[c].length > 150) {
        section2Content = notesRow[c].trim();
        if (c > 0 && notesRow[c - 1] && notesRow[c - 1].length < 120) {
          section2Title = notesRow[c - 1].trim();
        } else if (c > 1 && notesRow[c - 2] && notesRow[c - 2].length < 120) {
          section2Title = notesRow[c - 2].trim();
        }
        break;
      }
    }
  }

  return {
    section1Title: section1Title || 'How To Read',
    section1Content,
    section2Title: section2Title || "What Bots can & can't do for you",
    section2Content,
  };
}

export function extractCsvNotesMetadata(csvText: string): CsvNotesMetadata {
  return extractCsvNotesMetadataFromRows(parseCsvRows(csvText));
}

/**
 * Locates key 1-based structural row numbers in the main sheet dynamically.
 */
export function findSheetStructuralRows(rows: string[][]): {
  historyStartRow: number;
  sourcesNotesRow: number | null;
  notesRow: number;
} {
  // 1. Locate the top "Sources & Notes" divider row (typically Row 33) and the "How to read this" notes row (typically Row 34) FIRST,
  //    so Row 33's "↑Present↑ | ↓Full Timeline↓" label is NEVER mistaken for the History Header Row (Row 35).
  let topDividerRowIdx = -1;
  for (let i = 5; i < Math.min(120, rows.length); i++) {
    const r = rows[i] || [];
    const joined = r.slice(0, 6).join(' ').toLowerCase();
    if (
      joined.includes('sources & notes') ||
      (joined.includes('present') && joined.includes('timeline')) ||
      (joined.includes('current') && joined.includes('history'))
    ) {
      topDividerRowIdx = i;
      break;
    }
  }

  let notesRow = 34;
  let foundNotesRow = false;
  for (let i = Math.max(10, topDividerRowIdx + 1); i < Math.min(140, rows.length); i++) {
    const r = rows[i] || [];
    let hasCue = false;
    for (let c = 0; c < Math.min(6, r.length); c++) {
      const cell = r[c] || '';
      if (cell.toLowerCase().includes('how to read') || cell.length > 450) {
        hasCue = true;
        break;
      }
    }
    if (hasCue) {
      notesRow = i + 1;
      foundNotesRow = true;
      break;
    }
  }

  // 2. Locate the History Header Row (typically Row 35) strictly AFTER notesRow (never Row 33 or Row 34!).
  const row2Headers = new Set<string>(
    (rows[1] || [])
      .map((cell) => (cell || '').replace(/\s+/g, ' ').trim().toLowerCase())
      .filter((h) => h.length >= 4 && h !== 'logo')
  );

  const minHeaderSearchIdx = foundNotesRow
    ? notesRow // 0-based index of notesRow + 1 (e.g. Row 35 => idx 34)
    : topDividerRowIdx >= 0
    ? topDividerRowIdx + 2
    : 34;

  let historyStartIndex = Math.max(35, minHeaderSearchIdx + 1);
  let matchedHistoryLabel = false;

  for (let r = minHeaderSearchIdx; r < Math.min(minHeaderSearchIdx + 8, rows.length); r++) {
    const row = rows[r];
    if (!row) continue;

    let isExplicitHeader = false;
    let row2HeaderMatchCount = 0;

    for (let c = 0; c < Math.min(45, row.length); c++) {
      const val = (row[c] || '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (!val) continue;
      if (
        c < 5 &&
        (val === 'history' ||
          val === 'full ai timeline' ||
          val === 'creator | release' ||
          (val.includes('full timeline') && !val.includes('present') && val.length < 80))
      ) {
        isExplicitHeader = true;
        break;
      }
      if (val === 'model name & version') {
        isExplicitHeader = true;
        break;
      }
      if (row2Headers.has(val)) {
        row2HeaderMatchCount += 1;
      }
    }

    if (isExplicitHeader || row2HeaderMatchCount >= 2) {
      historyStartIndex = r + 1; // 0-based index of first data row below the History Header Row
      matchedHistoryLabel = true;
      break;
    }
  }

  // Fallback: if Row 35's header text was temporarily cleared, keep Row 35 (minHeaderSearchIdx) as the header row
  // so history models still begin at Row 36 (minHeaderSearchIdx + 1) and Row 35 is never treated as a model row.
  if (!matchedHistoryLabel) {
    historyStartIndex = minHeaderSearchIdx + 1;
  }

  let sourcesNotesRow: number | null = null;
  for (let r = historyStartIndex; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;
    let hit = false;
    for (let c = 0; c < Math.min(5, row.length); c++) {
      const val = (row[c] || '').trim();
      if (val.includes('Sources & Notes') || val === 'min') {
        hit = true;
        break;
      }
    }
    if (hit) {
      sourcesNotesRow = r + 1;
      break;
    }
  }

  return {
    historyStartRow: historyStartIndex + 1,
    sourcesNotesRow,
    notesRow,
  };
}

/**
 * Parse numeric string safely, supporting European commas like "81,6" or "-40"
 */
function parseNum(val: string | undefined): number | null {
  if (!val) return null;
  const clean = val.trim().replace(',', '.').replace(/%/g, '');
  if (clean === '' || clean === '-' || clean.toLowerCase() === 'max' || clean.toLowerCase() === 'min') {
    return null;
  }
  const num = parseFloat(clean);
  return isNaN(num) ? null : num;
}

/**
 * Extracts flag emoji from text if present
 */
function extractFlag(text: string): { flag: string; cleanText: string } {
  const flagRegex = /[\uD83C][\uDDE6-\uDDFF][\uD83C][\uDDE6-\uDDFF]/;
  const match = text.match(flagRegex);
  if (match) {
    return {
      flag: match[0],
      cleanText: text.replace(flagRegex, '').trim()
    };
  }
  return { flag: '', cleanText: text.trim() };
}

/**
 * Parses raw CSV into structured model records.
 * Supports distinct score modes:
 * - 'new': strictly models with Col M ("NEW Score").
 * - 'old': strictly models with Col L ("OLD Score").
 * - 'worstCase': strictly models with Col N ("Worst Case Score").
 */
/**
 * Parses all LLM model records by scanning from Row 36 down to where Column S ends.
 * - Collects the 29 current bots from rows 2-31 to identify active chatbots.
 * - Scans from row 36 (index 35) downwards, dynamically expanding as new LLMs are added.
 * - Stops at summary / notes rows (Sources & Notes, min, mean, median, max, count).
 * - Treats empty cells as missing (null) rather than zero.
 */
export function parseAllModelsFromRows(rows: string[][]): ModelRecord[] {
  if (rows.length < 3) return [];

  const layout = detectSheetColumns(rows);
  const startIndex = Math.max(2, layout.historyStartRow - 1);

  // 1. Current Top-30 bot names from top table (rows 3..32, above Sources & Notes / History)
  const currentBotNames = new Set<string>();
  const isSheetFormulaError = (val: string): boolean =>
    /^#(?:N\/A|REF!|VALUE!|NAME\?|ERROR!|DIV\/0!|NUM!)$/i.test(val.trim());

  for (let r = 2; r < Math.min(startIndex - 1, rows.length); r++) {
    const row = rows[r];
    if (!row) continue;
    const rawB = (row[layout.colNameLabel] || '').trim();
    const rawC = (row[layout.colCreatorYear] || '').trim();
    if (
      rawB.includes('Sources & Notes') ||
      rawC.includes('Sources & Notes') ||
      rawB.includes('↑Current↑') ||
      rawB.includes('↑Present↑') ||
      rawB.toLowerCase().includes('how to read this')
    ) {
      break;
    }
    const rawS = (row[layout.colModelName] || '').trim();
    const s = isSheetFormulaError(rawS) ? '' : rawS.toLowerCase();
    const b = isSheetFormulaError(rawB) ? '' : rawB.toLowerCase();
    const { cleanText: cleanB } = extractFlag(isSheetFormulaError(rawB) ? '' : rawB);
    const cleanBLow = cleanB.replace(/^[🔮✨✦★⭐🌐\s]+/, '').trim().toLowerCase();
    if (s) currentBotNames.add(s);
    if (b) currentBotNames.add(b);
    if (cleanBLow && !isSheetFormulaError(cleanBLow)) currentBotNames.add(cleanBLow);
  }

  // 2. Parse dynamic company lookup table (Company, Domain, Flag)
  const colCompany = layout.colCompany;
  const colDomain = layout.colDomain;
  const colFlag = layout.colFlag;

  // Helper to extract clean domain: strip http://, https://, www., and trailing slashes/paths
  const sanitizeDomain = (rawDomain: string): string => {
    let d = rawDomain.trim();
    d = d.replace(/^https?:\/\//i, '');
    d = d.replace(/^www\./i, '');
    d = d.split('/')[0].split('?')[0].split('#')[0].trim().toLowerCase();
    return d;
  };

  const companyLookupMap: Record<
    string,
    { name: string; domain: string; flag: string; directFaviconUrl?: string }
  > = {};
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    if (row && row.length > colCompany && row[colCompany]) {
      const comp = row[colCompany].trim();
      if (!comp || comp.toLowerCase().includes('lookup') || comp.toLowerCase() === 'company') continue;
      const rawDomain = (row[colDomain] || '').trim();
      const domain = sanitizeDomain(rawDomain);
      const directFaviconUrl = isDirectFaviconImageUrl(rawDomain) ? rawDomain : undefined;
      const flag = (row[colFlag] || '').trim();
      if (domain || flag || directFaviconUrl) {
        companyLookupMap[comp.toLowerCase()] = { name: comp, domain, flag, directFaviconUrl };
      }
    }
  }

  // 3. Pre-collect DE pricing and US pricing (when present) across top & history tables
  const colDeHeader = `${rows[0]?.[layout.colDePrice] || ''} ${rows[1]?.[layout.colDePrice] || ''}`.toLowerCase();
  const useColDePricing = colDeHeader.includes('cost') || colDeHeader.includes('abokosten') || colDeHeader.includes('paid') || !colDeHeader.includes('creator');

  const isPriceHeaderText = (v: string) => {
    const low = v.toLowerCase();
    return low.includes('abokosten') || low.includes('creator') || low.includes('release') || low.includes('monthly cost') || low.includes('if paid');
  };

  const isApiModelHeaderText = (v: string) => {
    const low = v.toLowerCase().trim();
    return (
      low === 'api' ||
      low.includes('api model') ||
      low.includes('api-model') ||
      low.includes('api modell') ||
      low.includes('api-modell') ||
      low.includes('model id') ||
      low.includes('model-id') ||
      low.includes('modell-id') ||
      low.includes('api id') ||
      low.includes('api-id') ||
      low.includes('api name') ||
      low.includes('api-name') ||
      low.includes('api kennung') ||
      low.includes('api-kennung')
    );
  };

  const isApiSourceHeaderText = (v: string) => {
    const low = v.toLowerCase().trim();
    return (
      low === 'provider' ||
      low === 'source' ||
      low.includes('provider / source') ||
      low.includes('provider/source') ||
      low.includes('api provider') ||
      low.includes('api source') ||
      low.includes('api-quelle')
    );
  };

  const isApiEndpointHeaderText = (v: string) => {
    const low = v.toLowerCase().trim();
    return (
      low === 'endpoint' ||
      low === 'endpoint url' ||
      low.includes('api endpoint') ||
      low.includes('api-endpunkt')
    );
  };

  const colDePriceMap = new Map<string, string>();
  const colUsPriceMap = new Map<string, string>();
  const colApiModelNameMap = new Map<string, string>();
  const colApiModelSourceMap = new Map<string, string>();
  const colApiEndpointUrlMap = new Map<string, string>();
  const colApiModelIdx = layout.colApiModelName ?? 40;
  const colApiSourceIdx = layout.colApiModelSource ?? colApiModelIdx + 1;
  const colApiEndpointIdx = layout.colApiEndpointUrl ?? colApiModelIdx + 2;

  for (let r = 2; r < rows.length; r++) {
    const row = rows[r];
    if (!row) continue;

    const s = (row[layout.colModelName] || '').trim().toLowerCase();
    const b = (row[layout.colNameLabel] || '').trim().toLowerCase();
    const { cleanText: cleanB } = extractFlag(b);

    const valDePrimary = useColDePricing ? (row[layout.colDePrice] || '').trim() : '';
    const valDe = (valDePrimary && !isPriceHeaderText(valDePrimary)) ? valDePrimary : '';
    if (valDe) {
      if (s) colDePriceMap.set(s, valDe);
      if (cleanB) colDePriceMap.set(cleanB.toLowerCase(), valDe);
    }

    if (layout.colUsPrice !== null) {
      const valUsRaw = (row[layout.colUsPrice] || '').trim();
      if (valUsRaw && !isPriceHeaderText(valUsRaw)) {
        if (s) colUsPriceMap.set(s, valUsRaw);
        if (cleanB) colUsPriceMap.set(cleanB.toLowerCase(), valUsRaw);
      }
    }

    const valApiModelRaw = (row[colApiModelIdx] || '').trim();
    if (valApiModelRaw && !isApiModelHeaderText(valApiModelRaw)) {
      if (s) colApiModelNameMap.set(s, valApiModelRaw);
      if (cleanB) colApiModelNameMap.set(cleanB.toLowerCase(), valApiModelRaw);
    }

    const valApiSourceRaw = (row[colApiSourceIdx] || '').trim();
    if (valApiSourceRaw && !isApiSourceHeaderText(valApiSourceRaw)) {
      if (s) colApiModelSourceMap.set(s, valApiSourceRaw);
      if (cleanB) colApiModelSourceMap.set(cleanB.toLowerCase(), valApiSourceRaw);
    }

    const valApiEndpointRaw = (row[colApiEndpointIdx] || '').trim();
    if (valApiEndpointRaw && !isApiEndpointHeaderText(valApiEndpointRaw)) {
      if (s) colApiEndpointUrlMap.set(s, valApiEndpointRaw);
      if (cleanB) colApiEndpointUrlMap.set(cleanB.toLowerCase(), valApiEndpointRaw);
    }
  }

  const allModels: ModelRecord[] = [];
  const seenModelIds = new Map<string, number>();

  for (let r = startIndex; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.length < 5) continue;

    const rawNameCell = (row[layout.colNameLabel] || '').trim();
    const rawCreatorCell = (row[layout.colCreatorYear] || '').trim();
    const colS = (row[layout.colModelName] || '').trim();

    // Termination: when hitting summary rows, min/mean/median/max/count, or notes
    if (
      rawNameCell.includes('Sources & Notes') ||
      rawCreatorCell.includes('Sources & Notes') ||
      rawCreatorCell === 'min' ||
      rawCreatorCell === 'mean' ||
      rawCreatorCell === 'median' ||
      rawCreatorCell === 'max' ||
      rawCreatorCell.startsWith('count') ||
      rawNameCell === 'min' ||
      rawNameCell === 'mean' ||
      rawNameCell === 'median' ||
      rawNameCell === 'max' ||
      rawNameCell.startsWith('count')
    ) {
      break;
    }

    // Skip section placeholders, header rows, and summary note rows where canonical Model Name column is empty or a header title
    const rawNameLower = rawNameCell.toLowerCase();
    const colSLower = colS.toLowerCase();
    const rawCreatorLower = rawCreatorCell.toLowerCase();
    if (
      !colS ||
      colSLower === 'model name & version' ||
      rawNameLower === 'full ai timeline' ||
      rawNameLower === 'history' ||
      rawNameLower === 'how to read this' ||
      rawCreatorLower === 'creator | release' ||
      rawNameLower.includes('expectations') ||
      colSLower.includes('expectations') ||
      rawNameLower.includes('next months') ||
      colSLower.includes('next months') ||
      rawNameLower.includes('placeholder') ||
      colSLower.includes('placeholder') ||
      rawNameLower.includes('platzhalter') ||
      colSLower.includes('platzhalter') ||
      rawNameLower === 'rumors' ||
      colSLower === 'rumors' ||
      rawNameLower === 'future rumors' ||
      colSLower === 'future rumors'
    ) {
      continue;
    }

    // Extract Flag and Name
    const { flag: nameFlag, cleanText: cleanedName } = extractFlag(rawNameCell);
    const { flag: creatorFlag, cleanText: cleanedCreator } = extractFlag(rawCreatorCell);

    // Lookup company info (domain, direct icon URL, flag, name) dynamically from Google Sheets lookup table
    let lookupFlag = '';
    let lookupDomain = '';
    let lookupFaviconUrl = '';
    let lookupCompName = '';
    const creatorLow = cleanedCreator.toLowerCase().trim();
    const rawModelCreator = (row[layout.colModelCreator] || '').trim();
    const colZLow = rawModelCreator.toLowerCase(); // Dynamic model creator column (Z or AA)
    const nameLow = cleanedName.toLowerCase().trim();

    const normalizedCandidates = Array.from(
      new Set([
        ...expandCompanyLookupCandidates(colZLow),
        ...expandCompanyLookupCandidates(creatorLow),
        ...expandCompanyLookupCandidates(nameLow),
      ])
    );

    for (const candidate of normalizedCandidates) {
      if (companyLookupMap[candidate]) {
        const info = companyLookupMap[candidate];
        lookupFlag = info.flag;
        lookupDomain = info.domain;
        lookupFaviconUrl = info.directFaviconUrl || '';
        lookupCompName = info.name;
        break;
      }
    }

    if (!lookupDomain && !lookupCompName && !lookupFaviconUrl) {
      for (const [key, info] of Object.entries(companyLookupMap)) {
        if (
          normalizedCandidates.some(
            (cand) =>
              cand === key ||
              (key.length >= 4 && cand.includes(key)) ||
              (cand.length >= 4 && key.includes(cand))
          )
        ) {
          if (info.flag && !lookupFlag) lookupFlag = info.flag;
          if (info.domain && !lookupDomain) lookupDomain = info.domain;
          if (info.directFaviconUrl && !lookupFaviconUrl) lookupFaviconUrl = info.directFaviconUrl;
          if (info.name && !lookupCompName) lookupCompName = info.name;
          if (lookupFlag && (lookupDomain || lookupFaviconUrl)) break;
        }
      }
    }

    const fallbackCompany = getCompanyMeta(rawModelCreator || cleanedCreator);
    const company = {
      name: lookupCompName || fallbackCompany.name,
      domain: lookupDomain || fallbackCompany.domain,
      flag: lookupFlag || fallbackCompany.flag,
    };
    const flag = nameFlag || creatorFlag || lookupFlag || company.flag || '🌐';

    // Canonical display name from Column S
    const displayName = colS;

    // Parse DE / US monthly chat subscription prices (Columns T & U) first so Paid status is driven directly by price cells
    const rawColDe = useColDePricing ? (row[layout.colDePrice] || '').trim() : '';
    const priceDeMonthly = (rawColDe && !isPriceHeaderText(rawColDe))
      ? rawColDe
      : colDePriceMap.get(displayName.toLowerCase()) || colDePriceMap.get(cleanedName.toLowerCase()) || undefined;

    let priceUsMonthly: string | undefined;
    if (layout.colUsPrice !== null) {
      const rawColUs = (row[layout.colUsPrice] || '').trim();
      priceUsMonthly = (rawColUs && !isPriceHeaderText(rawColUs))
        ? rawColUs
        : colUsPriceMap.get(displayName.toLowerCase()) || colUsPriceMap.get(cleanedName.toLowerCase()) || undefined;
    }

    // Model badges — isPaid is driven by actual paid subscription prices in DE/US price cells (excluding free-starter ranges like 0-8€ / $0-8)
    const isPaid = hasPaidChatPrice(priceDeMonthly, priceUsMonthly);
    const isNew =
      rawNameCell.includes('🆕') ||
      rawNameCell.includes('✦') ||
      rawNameCell.includes('✧') ||
      rawNameCell.includes('★') ||
      rawNameCell.includes('⭐') ||
      /\bNEW\b/i.test(rawNameCell);

    // Parse Active Benchmark Columns dynamically - Empty cells remain null (missing)
    const valD = parseNum(row[layout.colActCodeReason]);
    const valE = parseNum(row[layout.colNonHallucination]);
    const valF = parseNum(row[layout.colScienceKnowledge]);
    const valG = parseNum(row[layout.colIntegrity]);
    const valH = parseNum(row[layout.colMedReasoning]);
    const valI = parseNum(row[layout.colExcelAgent]);
    const valJ = parseNum(row[layout.colTrickQuestions]);
    const valK = parseNum(row[layout.colEconLegal]);

    // Parse Plot Reading / MMMU-Pro (active #9) and SimpleBench (retired)
    const valX = parseNum(row[layout.colTrickOld]);
    const valZPrimary = parseNum(row[layout.colMmmuProOld]);
    const valZImp =
      layout.colMmmuProOldImp !== undefined ? parseNum(row[layout.colMmmuProOldImp]) : null;
    const valZ = valZPrimary ?? valZImp;
    const valZRaw =
      layout.colMmmuProOldRaw !== layout.colMmmuProOld
        ? parseNum(row[layout.colMmmuProOldRaw])
        : null;
    const isBlind = valZ === 0 || valZRaw === 0;

    // Parse dedicated un-imputed Raw columns (only when distinct from main display columns)
    const parseRawCol = (rawColIdx: number | undefined, mainColIdx: number): number | null =>
      rawColIdx !== undefined && rawColIdx !== mainColIdx ? parseNum(row[rawColIdx]) : null;

    const valDRaw = parseRawCol(layout.colActCodeReasonRaw, layout.colActCodeReason);
    const valERaw = parseRawCol(layout.colNonHallucinationRaw, layout.colNonHallucination);
    const valFRaw = parseRawCol(layout.colScienceKnowledgeRaw, layout.colScienceKnowledge);
    const valGRawSheet = parseRawCol(layout.colIntegrityRaw, layout.colIntegrity);
    // Raw Integrity-Bench lives on [-300, +100]; linear rescale (x + 300) / 4 maps onto [0, 100]
    const valGRaw =
      valGRawSheet !== null
        ? Math.round(Math.min(100, Math.max(0, (valGRawSheet + 300) / 4)) * 10) / 10
        : null;
    const valHRaw = parseRawCol(layout.colMedReasoningRaw, layout.colMedReasoning);
    const valIRaw = parseRawCol(layout.colExcelAgentRaw, layout.colExcelAgent);
    const valJRaw = parseRawCol(layout.colTrickQuestionsRaw, layout.colTrickQuestions);
    const valKRaw = parseRawCol(layout.colEconLegalRaw, layout.colEconLegal);
    const valXRaw = parseRawCol(layout.colTrickOldRaw, layout.colTrickOld);

    // Benchmark scores (main columns including imputed values)
    const rawScores: RawBenchmarkScores = {
      actCodeReason: valD,
      nonHallucination: valE,
      scienceKnowledge: valF,
      integrity: valG,
      medReasoning: valH,
      excelAgent: valI,
      trickQuestions: valJ,
      econLegal: valK,
      visionPlotOld: valZ,
      trickQuestionsOld: valX,
    };

    // Un-imputed measured scores from dedicated Raw columns
    const unimputedScores: RawBenchmarkScores = {
      actCodeReason: valDRaw,
      nonHallucination: valERaw,
      scienceKnowledge: valFRaw,
      integrity: valGRaw,
      medReasoning: valHRaw,
      excelAgent: valIRaw,
      trickQuestions: valJRaw,
      econLegal: valKRaw,
      visionPlotOld: valZRaw,
      trickQuestionsOld: valXRaw,
    };

    // Transformed benchmark values (0-100 scale)
    const tD = valD !== null ? Math.max(0, Math.min(100, valD)) : null;
    const tE = valE !== null ? Math.max(0, Math.min(100, valE)) : null;
    const tF = valF !== null ? Math.max(0, Math.min(100, valF)) : null;
    const tG = valG !== null ? Math.max(0, Math.min(100, valG)) : null;
    const tH = valH !== null ? Math.max(0, Math.min(100, valH)) : null;
    const tI = valI !== null ? Math.max(0, Math.min(100, valI)) : null;
    const tJ = valJ !== null ? Math.max(0, Math.min(100, valJ)) : null;
    const tK = valK !== null ? Math.max(0, Math.min(100, valK)) : null;
    const tZ = valZ !== null ? (Math.max(0, Math.min(100, valZ)) ** 2) / 100 : null;

    const hasAll9 =
      tD !== null && tE !== null && tF !== null && tG !== null &&
      tH !== null && tI !== null && tJ !== null && tK !== null && tZ !== null;

    // Dynamically calculate Final Score from all 9 active benchmarks:
    // 0.5x IQ, Integrity, Excel & Vals; 1.0x Non-Hallu, Science, Diagnostics, GDPx & MMMU-Pro (x²/100) -> / 7.0
    const scoreNewCalculated = hasAll9
      ? Math.round(((0.5 * tD! + tE! + tF! + 0.5 * tG! + tH! + 0.5 * tI! + tJ! + 0.5 * tK! + tZ!) / 7.0) * 10) / 10
      : null;

    const scoreNewReported = parseNum(row[layout.colNewScore]);

    // When score cells in the CSV are emptied, keep them strictly null rather than synthesizing.
    // Otherwise prefer the recalculated 7.0 score so the UI matches the new default immediately even before Sheet formula update.
    const finalScoreNew = scoreNewReported !== null ? (scoreNewCalculated ?? scoreNewReported) : null;

    const activeScore = finalScoreNew ?? 0;

    const breakdown = createModelBreakdown(rawScores, activeScore, 'new');

    const storyline = (row[layout.colStoryline] || '').trim();
    const chatLinkRaw = (row[layout.colChatLink] || '').trim();
    const apiLinkRaw = (row[layout.colApiLink] || '').trim();

    // Helper to extract first valid http/https URL (or schemeless domain URL) from a cell string
    const extractHttpUrl = (str: string): string | undefined => {
      if (!str) return undefined;
      const trimmed = str.trim();
      const httpMatch = trimmed.match(/https?:\/\/[^\s,\])>]+/i);
      if (httpMatch) return httpMatch[0].replace(/[.;,]+$/, '').trim();
      const wwwMatch = trimmed.match(/\bwww\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s,\])>]*)?/i);
      if (wwwMatch) return `https://${wwwMatch[0].replace(/[.;,]+$/, '').trim()}`;
      if (/^[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s,\])>]*)?$/i.test(trimmed)) {
        return `https://${trimmed}`;
      }
      return undefined;
    };

    const parsedChatLink = extractHttpUrl(chatLinkRaw);
    const parsedApiLink = extractHttpUrl(apiLinkRaw);
    const parsedStorylineUrl = extractHttpUrl(storyline);

    const faviconUrl = lookupFaviconUrl || getFaviconUrl(company.domain);

    // Release date from dynamic release column (Col Y or Col Z) with concrete-date tracking
    const rawReleaseDate = (row[layout.colReleaseDate] || '').trim();
    let normalizedRawRelease = '';
    if (/^\d{4}-\d{2}-\d{2}$/.test(rawReleaseDate)) {
      normalizedRawRelease = rawReleaseDate;
    } else if (/^\d{4}[/-]\d{1,2}[/-]\d{1,2}$/.test(rawReleaseDate)) {
      const parts = rawReleaseDate.split(/[/-]/);
      normalizedRawRelease = `${parts[0]}-${parts[1].padStart(2, '0')}-${parts[2].padStart(2, '0')}`;
    } else if (/^\d{1,2}\.\d{1,2}\.\d{4}$/.test(rawReleaseDate)) {
      const parts = rawReleaseDate.split('.');
      normalizedRawRelease = `${parts[2]}-${parts[1].padStart(2, '0')}-${parts[0].padStart(2, '0')}`;
    }

    const hasConcreteReleaseDate = /^\d{4}-\d{2}-\d{2}$/.test(normalizedRawRelease);
    const todayIso = new Date().toISOString().slice(0, 10);
    const isFutureReleaseDate = hasConcreteReleaseDate && normalizedRawRelease > todayIso;

    const hasExplicitFutureMarker =
      rawNameCell.includes('🔮') ||
      /^\[(prognose|forecast|rumor|gerücht)\]/i.test(storyline) ||
      /\b(rumor|rumoured|rumored|gerücht|upcoming|unreleased|tba|expected|forecast|prognose|est\.)\b/i.test(
        `${rawNameCell} ${rawCreatorCell} ${rawReleaseDate}`
      );

    const isFuture = hasExplicitFutureMarker || isFutureReleaseDate;

    // Leading 🌐 is a country-flag placeholder (e.g. stealth/unknown-origin models), NOT automatically a Free API badge.
    // However, live-switched stealth/future models with explicit trailing 🌐 or a free endpoint slug (-free / :free / OpenRouter Free)
    // ARE genuinely usable via Free API right now and should show the Free API globe.
    const rawApiModelPreview = (row[colApiModelIdx] || '').trim();
    const rawApiSourcePreview = (row[colApiSourceIdx] || '').trim();
    const hasFreeEndpointSignal =
      /:free\b|-free\b|\(free\)|\bfree\s+(?:api|endpoint|tier|access|preview|model)\b|\bkostenlos/i.test(
        `${rawApiModelPreview} ${rawApiSourcePreview} ${parsedApiLink || ''} ${storyline}`
      );
    const hasExplicitTrailingGlobe = rawNameCell.replace(/^\s*🌐\s*/, '').includes('🌐');
    const isFreeApi = isFuture
      ? hasExplicitTrailingGlobe || hasFreeEndpointSignal
      : hasExplicitTrailingGlobe;

    // For Future rows (whose Chat/API columns stay blank to protect Google Sheets' Top-30 ISURL formula),
    // fall back to the embedded rumor source URL inside Storyline so clicking the bar/dot still opens the source!
    const modelUrl = parsedChatLink || parsedApiLink || (isFuture ? parsedStorylineUrl : undefined);

    let expectedRelease: string | undefined;
    let releaseDate = normalizedRawRelease;
    if (isFuture) {
      // Preserve estimated ISO release date if present so Timeline & Date sort can place Future forecasts chronologically
      releaseDate = hasConcreteReleaseDate ? normalizedRawRelease : '';
      const sepMatch = rawCreatorCell.match(/[·|•]\s*(.+)$/);
      if (sepMatch && sepMatch[1].trim()) {
        expectedRelease = sepMatch[1].trim();
      } else if (rawReleaseDate) {
        expectedRelease = rawReleaseDate;
      } else {
        const windowMatch = rawCreatorCell.match(
          /\b((?:Jan|Feb|Mär|März|Mar|Apr|Mai|May|Jun|Jul|Aug|Sep|Sept|Okt|Oct|Nov|Dez|Dec)\s*\d{2}|Q[1-4]\s*(?:20)?\d{2}|H[12]\s*(?:20)?\d{2}|(?:Early|Mid|Late|Frühjahr|Sommer|Herbst|Winter)\s+20\d{2}|202[6-9]|203\d|TBA)\b/i
        );
        if (windowMatch) {
          expectedRelease = windowMatch[1].trim();
        }
      }
    } else if (!hasConcreteReleaseDate) {
      const combined = `${rawCreatorCell} ${rawNameCell}`;
      const m = combined.match(/(Jan|Feb|Mär|Mar|Apr|Mai|May|Jun|Jul|Aug|Sep|Sept|Okt|Oct|Nov|Dez|Dec)\s*(\d{2})/i);
      if (m) {
        const monthMap: Record<string, string> = {
          jan: '01', feb: '02', mär: '03', mar: '03', apr: '04', mai: '05', may: '05',
          jun: '06', jul: '07', aug: '08', sep: '09', sept: '09', okt: '10', oct: '10',
          nov: '11', dez: '12', dec: '12'
        };
        const month = monthMap[m[1].toLowerCase()] || '01';
        const year = '20' + m[2];
        releaseDate = `${year}-${month}-01`;
      } else {
        releaseDate = '2024-01-01';
      }
    }

    const hasExplicitFreeStarterPrice =
      isFreeStarterPriceValue(priceDeMonthly) || isFreeStarterPriceValue(priceUsMonthly);
    const hasExplicitApiOrLegacyMarker =
      !isPaid && isExplicitApiOrLegacyPriceMarker(priceDeMonthly, priceUsMonthly);
    const hasNonFreeChatLink = isNonFreeChatLinkOrText(chatLinkRaw, parsedChatLink);
    const hasPaidConsoleLink = isPaidApiConsoleChatLink(chatLinkRaw, parsedChatLink);
    const isApiOnlyOrArchived = isFuture
      ? !isPaid && !hasExplicitFreeStarterPrice && hasExplicitApiOrLegacyMarker
      : !isPaid && (hasExplicitApiOrLegacyMarker || hasNonFreeChatLink);
    const isPaidApiOrConsoleOnly =
      !isFuture && !isPaid && !isFreeApi && (hasExplicitApiOrLegacyMarker || hasPaidConsoleLink);
    const hasFreeChat = isFuture
      ? !isPaid && !isApiOnlyOrArchived && (!isFreeApi || hasExplicitFreeStarterPrice || Boolean(parsedChatLink))
      : !isPaid && !isApiOnlyOrArchived;

    const normalizedCleanedName = cleanedName.replace(/^[🔮✨✦★⭐🌐\s]+/, '').trim().toLowerCase();
    const inCurrentTop30 =
      currentBotNames.has(colS.toLowerCase()) ||
      currentBotNames.has(normalizedCleanedName) ||
      currentBotNames.has(cleanedName.toLowerCase()) ||
      currentBotNames.has(rawNameCell.toLowerCase());

    const isAvailable = isFuture
      ? false
      : currentBotNames.size > 0
      ? inCurrentTop30
      : false;

    const era: 'past' | 'present' | 'future' = isFuture
      ? 'future'
      : isAvailable
      ? 'present'
      : 'past';

    const rawApiModelName = (row[colApiModelIdx] || '').trim();
    const apiModelName = (rawApiModelName && !isApiModelHeaderText(rawApiModelName))
      ? rawApiModelName
      : colApiModelNameMap.get(displayName.toLowerCase()) || colApiModelNameMap.get(cleanedName.toLowerCase()) || undefined;

    const rawApiModelSource = (row[colApiSourceIdx] || '').trim();
    const apiModelSource = (rawApiModelSource && !isApiSourceHeaderText(rawApiModelSource))
      ? rawApiModelSource
      : colApiModelSourceMap.get(displayName.toLowerCase()) || colApiModelSourceMap.get(cleanedName.toLowerCase()) || undefined;

    const rawApiEndpointUrl = (row[colApiEndpointIdx] || '').trim();
    const apiEndpointUrl = (rawApiEndpointUrl && !isApiEndpointHeaderText(rawApiEndpointUrl))
      ? rawApiEndpointUrl
      : colApiEndpointUrlMap.get(displayName.toLowerCase()) || colApiEndpointUrlMap.get(cleanedName.toLowerCase()) || undefined;

    const baseSlug =
      displayName
        .replace(/[^a-zA-Z0-9_-]/g, '_')
        .replace(/^_+|_+$/g, '') || `row_${r + 1}`;
    const baseId = `model-${baseSlug}`;
    const dupIdx = seenModelIds.get(baseId) ?? 0;
    seenModelIds.set(baseId, dupIdx + 1);
    const stableId = dupIdx === 0 ? baseId : `${baseId}__${dupIdx + 1}`;

    const rawOpenWeightsCell =
      typeof layout.colOpenWeights === 'number' && layout.colOpenWeights >= 0
        ? (row[layout.colOpenWeights] || '').trim().toLowerCase()
        : '';
    const parsedOpenWeights: boolean | undefined =
      /^(open|yes|true|ja|1|open[\s-]*weights?|offen)$/i.test(rawOpenWeightsCell)
        ? true
        : /^(closed|no|false|nein|0|closed[\s-]*weights?|proprietary|geschlossen)$/i.test(
            rawOpenWeightsCell
          )
        ? false
        : undefined;

    const rawReasoningCell =
      typeof layout.colReasoning === 'number' && layout.colReasoning >= 0
        ? (row[layout.colReasoning] || '').trim().toLowerCase()
        : '';
    const parsedReasoningLevel: ReasoningLevel | undefined =
      rawReasoningCell === 'none' || rawReasoningCell === 'non-reasoning' || rawReasoningCell === 'no' || rawReasoningCell === 'nein' || rawReasoningCell === 'false' || rawReasoningCell === '0'
        ? 'None'
        : rawReasoningCell === 'minimal' || rawReasoningCell === 'min'
        ? 'Minimal'
        : rawReasoningCell === 'low'
        ? 'Low'
        : rawReasoningCell === 'medium' || rawReasoningCell === 'med'
        ? 'Medium'
        : rawReasoningCell === 'high'
        ? 'High'
        : rawReasoningCell === 'xhigh' || rawReasoningCell === 'extra high' || rawReasoningCell === 'extra-high'
        ? 'Xhigh'
        : rawReasoningCell === 'max' || rawReasoningCell === 'maximum'
        ? 'Max'
        : rawReasoningCell === 'reasoning' || rawReasoningCell === 'thinking' || rawReasoningCell === 'yes' || rawReasoningCell === 'ja' || rawReasoningCell === 'true' || rawReasoningCell === '1'
        ? 'Reasoning'
        : undefined;

    const legacyArch =
      typeof layout.colArchitecture === 'number' && layout.colArchitecture >= 0
        ? splitLegacyArchitectureCell(row[layout.colArchitecture])
        : { routing: '' as const, impliedDepth: '' as const };
    const parsedArchitecture: ModelArchitecture | undefined = legacyArch.routing || undefined;
    const parsedArchDepth: ArchitectureDepth | undefined =
      (typeof layout.colArchitectureDepth === 'number' && layout.colArchitectureDepth >= 0
        ? normalizeArchitectureDepth(row[layout.colArchitectureDepth])
        : '') ||
      legacyArch.impliedDepth ||
      undefined;
    const parsedArchDecoding: ArchitectureDecoding | undefined =
      typeof layout.colArchitectureDecoding === 'number' && layout.colArchitectureDecoding >= 0
        ? normalizeArchitectureDecoding(row[layout.colArchitectureDecoding]) || undefined
        : undefined;
    const parsedArchAttention: ArchitectureAttention | undefined =
      typeof layout.colArchitectureAttention === 'number' && layout.colArchitectureAttention >= 0
        ? normalizeArchitectureAttention(row[layout.colArchitectureAttention]) || undefined
        : undefined;

    allModels.push({
      id: stableId,
      rank: 0,
      flag,
      name: rawNameCell,
      displayName: displayName.replace(/^🔮\s*/, '').trim(),
      isPaid,
      isFreeApi,
      hasFreeChat,
      isApiOnlyOrArchived,
      isPaidApiOrConsoleOnly,
      isNew,
      isBlind,
      ...(typeof parsedOpenWeights === 'boolean' ? { openWeights: parsedOpenWeights } : {}),
      ...(parsedReasoningLevel ? { reasoningLevel: parsedReasoningLevel } : {}),
      ...(parsedArchitecture ? { architecture: parsedArchitecture } : {}),
      ...(parsedArchDepth ? { architectureDepth: parsedArchDepth } : {}),
      ...(parsedArchDecoding ? { architectureDecoding: parsedArchDecoding } : {}),
      ...(parsedArchAttention ? { architectureAttention: parsedArchAttention } : {}),
      creator: rawCreatorCell,
      creatorClean: cleanedCreator,
      companyName: company.name,
      releaseDate,
      hasConcreteReleaseDate,
      releaseText: cleanedCreator,
      rawScores,
      unimputedScores,
      hasAll9Benchmarks: hasAll9,
      breakdown,
      score: activeScore,
      scoreNew: finalScoreNew,
      scoreNewCalculated: scoreNewCalculated ?? activeScore,
      scoreNewReported,
      storyline,
      chatLink: parsedChatLink,
      apiLink: parsedApiLink,
      apiModelName: apiModelName || undefined,
      apiModelSource: apiModelSource || undefined,
      apiEndpointUrl: apiEndpointUrl || undefined,
      modelUrl,
      isAvailable,
      isFuture,
      era,
      expectedRelease,
      companyDomain: company.domain,
      faviconUrl,
      priceDeMonthly: priceDeMonthly || undefined,
      priceUsMonthly: priceUsMonthly || undefined,
      sheetRowNumber: r + 1,
    });
  }

  // Safe Top-30 fallback if the Sheet's Top-30 table (rows 3..32) is temporarily empty or errored (#N/A):
  // strictly cap "present" to the top 30 scored released models with active chat/paid/free-API access
  // instead of marking all ~200 historical rows as "present".
  if (currentBotNames.size === 0) {
    const fallbackTop30 = allModels
      .filter(
        (m) =>
          !m.isFuture &&
          typeof m.scoreNew === 'number' &&
          m.scoreNew > 0 &&
          (m.isPaid || m.hasFreeChat || m.isFreeApi)
      )
      .sort((a, b) => (b.scoreNew ?? 0) - (a.scoreNew ?? 0))
      .slice(0, 30);
    for (const m of fallbackTop30) {
      m.isAvailable = true;
      m.era = 'present';
    }
  }

  return allModels;
}

export function parseAllModels(csvText: string): ModelRecord[] {
  return parseAllModelsFromRows(parseCsvRows(csvText));
}

/**
 * Calculates the 9-component segment breakdown for the Final Score:
 * Standard weights: 0.5x for IQ, Integrity, Excel Agent & Vals, 1.0x for the other 5 (incl. MMMU-Pro x²/100), total weight = 7.0.
 */
export function createModelBreakdown(
  rawScores: RawBenchmarkScores,
  targetScore: number,
  _mode: ScoreMode = 'new',
  weights?: BenchmarkWeights
): ComponentBreakdown[] {
  if (weights && isCustomWeighted(weights)) {
    return computeWeightedBreakdown(rawScores, targetScore, weights);
  }

  const rawContributions = BENCHMARK_COMPONENTS.map((comp) => {
    const raw = rawScores[comp.key] ?? 0;
    const transformed = comp.transform(raw);
    const stdWeight =
      comp.key === 'actCodeReason' ||
      comp.key === 'integrity' ||
      comp.key === 'excelAgent' ||
      comp.key === 'econLegal'
        ? 0.5
        : 1;
    const pts = (transformed * stdWeight) / 7.0;
    return { comp, raw, transformed, pts };
  });

  const sumTransformed = rawContributions.reduce((acc, c) => acc + c.pts, 0);
  const normFactor = sumTransformed > 0 && targetScore > 0 ? targetScore / sumTransformed : 1;

  return rawContributions.map(({ comp, raw, transformed, pts }) => {
    const normalizedContribution = parseFloat((pts * normFactor).toFixed(2));
    return {
      id: comp.id,
      name: comp.nameDe,
      color: comp.color,
      rawValue: raw,
      transformedValue: transformed,
      pointsContribution: normalizedContribution,
      percentageOfTotal: targetScore > 0 ? parseFloat(((normalizedContribution / targetScore) * 100).toFixed(1)) : 0,
    };
  });
}

/**
 * Parses models filtered and ranked by Final Score, recalculating segment breakdown to match target score.
 */
export function buildScoreDatasetFromAll(all: ModelRecord[], _mode: ScoreMode = 'new'): ModelRecord[] {
  const filtered = all
    .filter((m) => m.scoreNew !== null && m.scoreNew > 0)
    .map((m) => {
      const score = m.scoreNew as number;
      return {
        ...m,
        score,
        scoreNewCalculated: score,
        breakdown: createModelBreakdown(m.rawScores, score, 'new'),
      };
    });

  // Sort descending by target score
  filtered.sort((a, b) => b.score - a.score);

  // Assign sequential ranks 1..N
  filtered.forEach((m, idx) => {
    m.rank = idx + 1;
  });

  return filtered;
}

export function parseModelDatasetFromRows(rows: string[][], mode: ScoreMode = 'new'): ModelRecord[] {
  return buildScoreDatasetFromAll(parseAllModelsFromRows(rows), mode);
}

export function parseModelDataset(csvText: string, mode: ScoreMode = 'new'): ModelRecord[] {
  return parseModelDatasetFromRows(parseCsvRows(csvText), mode);
}
