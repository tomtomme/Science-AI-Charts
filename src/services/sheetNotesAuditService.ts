import { readGlobalTrackedBenchmarkFallback } from './benchmarkMigrationService';

export interface NotesColumnLayout {
  colCreatorYear?: number;
  colWorstCaseScore: number;
  colOldScore?: number;
  colNewScore: number;
  colStoryline: number;
  colModelName: number;
}

export function columnIndexToLetter(colIdx: number): string {
  let n = Math.max(0, Math.floor(colIdx));
  let out = '';
  while (n >= 0) {
    out = String.fromCharCode((n % 26) + 65) + out;
    n = Math.floor(n / 26) - 1;
  }
  return out;
}

export type SheetNoteItemId = 'subtitle' | 'how_to_read' | 'what_ai_can_do';

export interface SheetNoteChangeReason {
  id: string;
  labelDe: string;
  labelEn: string;
}

export interface SheetNoteDiffLine {
  type: 'context' | 'removed' | 'added';
  text: string;
}

export interface SheetNoteAuditItem {
  id: SheetNoteItemId;
  titleDe: string;
  titleEn: string;
  cellA1: string;
  colLetter: string;
  rowNumber: number;
  currentText: string;
  proposedText: string;
  hasChanges: boolean;
  reasons: SheetNoteChangeReason[];
  diffLines: SheetNoteDiffLine[];
}

export interface SheetNotesAuditReport {
  items: SheetNoteAuditItem[];
  changedCount: number;
}

interface LocatedNoteCells {
  subtitleRow: number;
  subtitleCol: number;
  subtitleText: string;
  notesRowNumber: number | null;
  section1Col: number;
  section1Text: string;
  section2Col: number;
  section2Text: string;
}

/**
 * Dynamically locates the exact 1-based cell coordinates of:
 * 1. Subtitle (`C1`)
 * 2. "How to read this" content cell (typically `C34`)
 * 3. "What AI / Bots can & cannot do for you" content cell (typically `AE34` / `colStoryline`)
 */
function locateNoteCells(
  rawRows: string[][],
  layout: NotesColumnLayout
): LocatedNoteCells {
  const row1 = rawRows[0] || [];
  let subtitleCol = 2; // C1 default
  let subtitleText = (row1[subtitleCol] || '').trim();
  if (subtitleText.length < 25) {
    const foundCol = row1.findIndex((c, idx) => idx >= 1 && idx <= 6 && (c || '').trim().length >= 30);
    if (foundCol !== -1) {
      subtitleCol = foundCol;
      subtitleText = (row1[foundCol] || '').trim();
    }
  }

  let notesRowIndex = -1;
  for (let i = 10; i < Math.min(140, rawRows.length); i++) {
    const r = rawRows[i] || [];
    let intro = '';
    for (let c = 0; c < Math.min(6, r.length); c++) {
      intro += ` ${r[c] || ''}`;
    }
    const low = intro.toLowerCase();
    const longCellIdx = r.findIndex((cell, cIdx) => cIdx <= 6 && (cell || '').length > 400);
    if (low.includes('how to read') || low.includes('what bot') || longCellIdx !== -1) {
      notesRowIndex = i;
      break;
    }
  }

  if (notesRowIndex === -1) {
    return {
      subtitleRow: 1,
      subtitleCol,
      subtitleText,
      notesRowNumber: null,
      section1Col: 2,
      section1Text: '',
      section2Col: layout.colStoryline,
      section2Text: '',
    };
  }

  const notesRow = rawRows[notesRowIndex] || [];

  let section1Col = layout.colCreatorYear ?? 2;
  let section1Text = (notesRow[section1Col] || '').trim();
  if (section1Text.length < 150) {
    const longColIdx = notesRow.findIndex(
      (cell, idx) => idx < layout.colWorstCaseScore && (cell || '').length > 150
    );
    if (longColIdx !== -1) {
      section1Col = longColIdx;
      section1Text = (notesRow[longColIdx] || '').trim();
    }
  }

  let section2Col = layout.colStoryline;
  let section2Text = (notesRow[section2Col] || '').trim();
  if (section2Text.length < 50) {
    const minSearch = Math.max(layout.colOldScore ?? layout.colNewScore, 8);
    const maxSearch = Math.min(notesRow.length, Math.max(layout.colModelName + 2, 36));
    for (let c = minSearch; c < maxSearch; c++) {
      if ((notesRow[c] || '').length > 150) {
        section2Col = c;
        section2Text = (notesRow[c] || '').trim();
        break;
      }
    }
  }

  return {
    subtitleRow: 1,
    subtitleCol,
    subtitleText,
    notesRowNumber: notesRowIndex + 1,
    section1Col,
    section1Text,
    section2Col,
    section2Text,
  };
}

/**
 * Computes a clean line-by-line diff (preserving only changed lines + minimal 1-line context).
 */
function buildLineDiff(beforeText: string, afterText: string): SheetNoteDiffLine[] {
  if (beforeText === afterText) return [];
  const beforeLines = beforeText.replace(/\r\n/g, '\n').split('\n');
  const afterLines = afterText.replace(/\r\n/g, '\n').split('\n');

  const result: SheetNoteDiffLine[] = [];
  const maxLen = Math.max(beforeLines.length, afterLines.length);

  for (let i = 0; i < maxLen; i++) {
    const b = beforeLines[i];
    const a = afterLines[i];
    if (b === a) continue;
    if (b !== undefined) {
      result.push({ type: 'removed', text: b });
    }
    if (a !== undefined) {
      result.push({ type: 'added', text: a });
    }
  }

  return result;
}

/**
 * Surgical, idempotent audit rules for Subtitle (C1).
 * Preserves author edits to unrelated text and drops to 0 changes once applied.
 */
function auditSubtitleText(current: string): {
  proposed: string;
  reasons: SheetNoteChangeReason[];
} {
  let next = current;
  const reasons: SheetNoteChangeReason[] = [];

  // 1. Replace Germanism "parcours from different providers" & add economic/legal dimension + comma polish
  if (/parcours from different providers/i.test(next)) {
    next = next.replace(
      /parcours from different providers/gi,
      'independent benchmarks from different providers'
    );
    reasons.push({
      id: 'subtitle-parcours',
      labelDe: '„parcours“ → idiomatisches Englisch („independent benchmarks“)',
      labelEn: 'Replace Germanism "parcours" with "independent benchmarks"',
    });
  }

  if (/measure coding skills of AI \/ chatbots here we focus on/i.test(next)) {
    next = next.replace(
      /measure coding skills of AI \/ chatbots here we focus on/i,
      'measure coding skills of AI / chatbots, here we focus on'
    );
    reasons.push({
      id: 'subtitle-comma',
      labelDe: 'Kommasetzung vor „here we focus on“ korrigiert',
      labelEn: 'Add missing comma before "here we focus on"',
    });
  }

  if (
    /data analysis, diagnostics, and experimenting\./i.test(next) &&
    !/economic|legal/i.test(next)
  ) {
    next = next.replace(
      /data analysis, diagnostics, and experimenting\./i,
      'data analysis, diagnostics, experimenting, and economic/legal work.'
    );
    reasons.push({
      id: 'subtitle-vals',
      labelDe: '8. Benchmark-Dimension „economic/legal work“ ergänzt',
      labelEn: 'Include 8th benchmark dimension "economic/legal work"',
    });
  }

  return { proposed: next, reasons };
}

/**
 * Surgical, idempotent audit rules for "How to read this" (C34).
 * Strictly preserves `---` section dividers and `- Heading:` structure so both
 * Google Sheets formatting and CsvNotesSection app colors/anchors stay 100% intact.
 */
interface ActiveNotesBenchmarkVersions {
  aaIq?: string;
  vals?: string;
}

function extractActiveBenchmarkVersionsFromNotesRow(
  rawRows: string[][],
  colStoryline: number
): ActiveNotesBenchmarkVersions {
  const out: ActiveNotesBenchmarkVersions = {};
  const maxCol = Math.max(10, Math.min(colStoryline, 40));
  const candidateRows = [32, 31, 33, 1, 0];
  for (const rIdx of candidateRows) {
    const row = rawRows[rIdx];
    if (!row) continue;
    for (let c = 0; c < Math.min(row.length, maxCol); c++) {
      const cell = String(row[c] || '').replace(/\s+/g, ' ').trim();
      if (!cell) continue;
      const low = cell.toLowerCase();
      if (!out.aaIq && (low.includes('intel') || low.includes('aa-ii') || /\biq\b/.test(low))) {
        const m = cell.match(/\bv(\d+(?:\.\d+)*)\b/i);
        if (m?.[1]) out.aaIq = `v${m[1]}`;
      }
      if (!out.vals && low.includes('vals')) {
        const m = cell.match(/\bv(\d+(?:\.\d+)*)\b/i);
        if (m?.[1]) out.vals = `v${m[1]}`;
      }
    }
    if (out.aaIq && out.vals) break;
  }
  return out;
}

function auditHowToReadText(
  current: string,
  storylineColLetter: string,
  activeVersions: ActiveNotesBenchmarkVersions = {}
): {
  proposed: string;
  reasons: SheetNoteChangeReason[];
} {
  let next = current.replace(/\r\n/g, '\n');
  const reasons: SheetNoteChangeReason[] = [];

  // 0. Present bullet: rename "sorted by NEW Score" -> "sorted by Final Score"
  if (/sorted by NEW Score\b/i.test(next)) {
    next = next.replace(/sorted by NEW Score\b/gi, 'sorted by Final Score');
    reasons.push({
      id: 'how-present-final-score',
      labelDe: '„sorted by NEW Score“ → „sorted by Final Score“ angepasst',
      labelEn: 'Rename "sorted by NEW Score" to "sorted by Final Score"',
    });
  }

  // 1. Present bullet: clarify API pay-per-token billing & rare monthly-plan API exceptions
  if (
    next.includes('API keys usually cost extra.') &&
    !next.includes('billed per million tokens')
  ) {
    next = next.replace(
      'API keys usually cost extra.',
      'API keys are usually billed separately per million tokens (see the Plans & API Token Pricing overview in the app; only rare monthly plans include API credits).'
    );
    reasons.push({
      id: 'how-api-tokens',
      labelDe: 'Hinweis auf Token-Abrechnung & Tarif-Übersicht ergänzt',
      labelEn: 'Clarify API pay-per-token billing & point to pricing overview',
    });
  }

  // 2. Full Timeline bullet: fix grammar typo "based imputation formulas" + mention Raw/Imputed toggle & X/9 coverage
  if (next.includes('estimates based imputation formulas.')) {
    next = next.replace(
      'estimates based imputation formulas. This means they are based on earlier results within the model family and/or results of correlated evals (evaluations).',
      'estimates based on automatic MAP imputation formulas (each benchmark uses Live / Imp / Raw columns, calibrated from measured raw values of correlated benchmarks and prior versions). In the app you can switch between imputed and raw-only scores anytime and inspect each model\'s measurement coverage (e.g. 8/9 measured) in the tooltip.'
    );
    reasons.push({
      id: 'how-imputation',
      labelDe: 'Tippfehler behoben + Live/Imp/Raw, Rohdaten-Umschalter & X/9-Abdeckung ergänzt',
      labelEn: 'Fix typo + document Live/Imp/Raw columns, Raw toggle & X/9 coverage',
    });
  }

  // 3. Final Score (formerly NEW) weighting: update outdated 8-benchmark or 13.1% description to 9 benchmarks (0.5x IQ, Excel & Vals + MMMU-Pro²/100 -> /7.5)
  const targetAaVer = activeVersions.aaIq || readGlobalTrackedBenchmarkFallback('aa_iq', 'v5.1.1');
  const targetValsVer = activeVersions.vals || readGlobalTrackedBenchmarkFallback('vals', 'v2.3');
  const oldNewPattern =
    /- NEW: Averages all benchmarks detailed above except SimpleBench and MMMU-Pro, as those two are saturated\.([^\n]*?)The non-hallucination-rate weight is 13\.1%\./;
  if (oldNewPattern.test(next)) {
    next = next.replace(
      oldNewPattern,
      `- Final Score: Weighted average of all 9 active benchmarks above (excluding SimpleBench). IQ (AA-II ${targetAaVer}), Data Analysis (Excel) and Economic & Legal Work (Vals ${targetValsVer}) each carry 0.5× weight to avoid double-counting overlapping measures, while the other 6 domain benchmarks carry 1.0× each (with MMMU-Pro power-stretched via x²/100; total weight = 7.5).$1The direct non-hallucination-rate weight is 13.3% (1/7.5), and together with Integrity & Honesty (1/7.5), truthfulness accounts for 26.7%.`
    );
    reasons.push({
      id: 'how-new-weights',
      labelDe: 'Finale Punktzahl aktualisiert: 9 Benchmarks (0,5× IQ/Excel/Vals + MMMU²/100, /7,5)',
      labelEn: 'Update Final Score: 9 benchmarks (0.5× IQ/Excel/Vals + MMMU²/100, /7.5)',
    });
  } else if (/- NEW:\s+Weighted average of all [89] active benchmarks/i.test(next)) {
    next = next.replace(
      /- NEW:(\s+Weighted average of all [89] active benchmarks)/i,
      '- Final Score:$1'
    );
    reasons.push({
      id: 'how-rename-final-score',
      labelDe: 'Bezeichnung „NEW“ → „Final Score“ angepasst',
      labelEn: 'Rename "NEW" label to "Final Score"',
    });
  }

  // 4. Sync AA-II and Vals version tags inside the "- Final Score:" line against the active Sheet headers
  const finalScoreLineRe = /^(- Final Score:[^\n]*)$/m;
  const finalLineMatch = next.match(finalScoreLineRe);
  if (finalLineMatch) {
    let updatedLine = finalLineMatch[1];
    const verUpdatesDe: string[] = [];
    const verUpdatesEn: string[] = [];
    if (activeVersions.aaIq) {
      const aaTagRe = /\(AA-II\s+v\d+(?:\.\d+)*\)/i;
      const m = updatedLine.match(aaTagRe);
      if (m && m[0].toLowerCase() !== `(aa-ii ${activeVersions.aaIq.toLowerCase()})`) {
        updatedLine = updatedLine.replace(aaTagRe, `(AA-II ${activeVersions.aaIq})`);
        verUpdatesDe.push(`AA-II → ${activeVersions.aaIq}`);
        verUpdatesEn.push(`AA-II → ${activeVersions.aaIq}`);
      }
    }
    if (activeVersions.vals) {
      const valsTagRe = /\(Vals\s+v\d+(?:\.\d+)*\)/i;
      const m = updatedLine.match(valsTagRe);
      if (m && m[0].toLowerCase() !== `(vals ${activeVersions.vals.toLowerCase()})`) {
        updatedLine = updatedLine.replace(valsTagRe, `(Vals ${activeVersions.vals})`);
        verUpdatesDe.push(`Vals → ${activeVersions.vals}`);
        verUpdatesEn.push(`Vals → ${activeVersions.vals}`);
      }
    }
    if (updatedLine !== finalLineMatch[1]) {
      next = next.replace(finalLineMatch[1], updatedLine);
      reasons.push({
        id: 'how-final-score-versions',
        labelDe: `Versionsangaben im Final Score aktualisiert (${verUpdatesDe.join(', ')})`,
        labelEn: `Update benchmark versions in Final Score (${verUpdatesEn.join(', ')})`,
      });
    }
  }

  // 5. Storyline column letter: fix outdated "column O" -> dynamic actual column (e.g. "column AE")
  const colORegex = /find the storyline in column ([A-Z]{1,3})\./i;
  const colMatch = next.match(colORegex);
  if (colMatch && colMatch[1].toUpperCase() !== storylineColLetter.toUpperCase()) {
    next = next.replace(
      colORegex,
      `find the storyline in column ${storylineColLetter}.`
    );
    reasons.push({
      id: 'how-storyline-col',
      labelDe: `Storyline-Spalte korrigiert: Spalte ${colMatch[1]} → Spalte ${storylineColLetter}`,
      labelEn: `Fix Storyline column letter: Column ${colMatch[1]} → Column ${storylineColLetter}`,
    });
  }

  return { proposed: next, reasons };
}

/**
 * Surgical, idempotent audit rules for "What AI / Bots can & cannot do for you" (AE34).
 * Preserves author tone, quotes (Prof. Lischke), and external links verbatim.
 */
function auditWhatAiCanDoText(current: string): {
  proposed: string;
  reasons: SheetNoteChangeReason[];
} {
  let next = current.replace(/\r\n/g, '\n');
  const reasons: SheetNoteChangeReason[] = [];

  // 1. Sparfuchs-Tipp: add concise Monatsabo vs. API pay-per-token clarification
  const sparfuchsEnd =
    'Es antworten dann heimlich günstigere Modelle, auch wenn es oberflächlich nicht so aussieht.';
  if (next.includes(sparfuchsEnd) && !next.includes('Monatsabo')) {
    next = next.replace(
      sparfuchsEnd,
      `${sparfuchsEnd} Beachten Sie zudem: Ein Monatsabo für den Browser-Chat enthält fast nie einen API-Key – für externe Tools wie JASP gelten getrennte Pay-per-Token-Preise (oder kostenlose API-Kontingente, markiert mit 🌐).`
    );
    reasons.push({
      id: 'what-sparfuchs-api',
      labelDe: 'Sparfuchs-Tipp: Hinweis ergänzt, dass Monatsabos i. d. R. keinen API-Key enthalten',
      labelEn: 'Sparfuchs tip: clarify that monthly chat plans rarely include an API key',
    });
  }

  // 2. Resolve contradiction with C34: MMMU-Pro plot reading is now saturated (only text-only 🕶️ models lack it),
  //    whereas long-context (>20 pages) reasoning / MLCR truly remains challenging.
  const oldPlotSentence =
    'Das Zusammenfassen und Auswerten langer Texte (>20 Seiten) oder das Lesen komplexer Diagramme beherrschen noch wenige Modelle.';
  if (next.includes(oldPlotSentence)) {
    next = next.replace(
      oldPlotSentence,
      'Komplexe Diagramme lesen moderne multimodale Modelle inzwischen meist solide (Ausnahme: reine Textmodelle mit 🕶️), aber das widerspruchsfreie Auswerten langer Texte (>20 Seiten) beherrschen weiterhin nur wenige Spitzenmodelle.'
    );
    reasons.push({
      id: 'what-plot-consistency',
      labelDe: 'Widerspruch zu „How to read this“ bereinigt (Diagramme meist gut vs. Langtext weiter schwer)',
      labelEn: 'Align with "How to read this": chart reading is largely solved except text-only 🕶️, while long-context remains hard',
    });
  }

  return { proposed: next, reasons };
}

/**
 * Runs a live content audit on Subtitle (C1), "How to read this" (C34), and
 * "What AI / Bots can & cannot do for you" (AE34) directly against the Sheet rows.
 */
export function buildSheetNotesAuditReport(
  rawRows: string[][],
  layout: NotesColumnLayout
): SheetNotesAuditReport {
  const located = locateNoteCells(rawRows, layout);
  const storylineColLetter = columnIndexToLetter(layout.colStoryline);
  const items: SheetNoteAuditItem[] = [];

  // 1. Subtitle (C1)
  if (located.subtitleText) {
    const subColLetter = columnIndexToLetter(located.subtitleCol);
    const { proposed, reasons } = auditSubtitleText(located.subtitleText);
    const hasChanges = proposed !== located.subtitleText;
    items.push({
      id: 'subtitle',
      titleDe: 'Untertitel (Kopfzeile)',
      titleEn: 'Subtitle (Header Row)',
      cellA1: `${subColLetter}${located.subtitleRow}`,
      colLetter: subColLetter,
      rowNumber: located.subtitleRow,
      currentText: located.subtitleText,
      proposedText: proposed,
      hasChanges,
      reasons,
      diffLines: buildLineDiff(located.subtitleText, proposed),
    });
  }

  // 2. How to read this (C34)
  if (located.notesRowNumber && located.section1Text) {
    const colLetter = columnIndexToLetter(located.section1Col);
    const activeVersions = extractActiveBenchmarkVersionsFromNotesRow(rawRows, layout.colStoryline);
    const { proposed, reasons } = auditHowToReadText(
      located.section1Text,
      storylineColLetter,
      activeVersions
    );
    const hasChanges = proposed !== located.section1Text;
    items.push({
      id: 'how_to_read',
      titleDe: 'How to read this (Legende & Methodik)',
      titleEn: 'How to read this (Legend & Methodology)',
      cellA1: `${colLetter}${located.notesRowNumber}`,
      colLetter,
      rowNumber: located.notesRowNumber,
      currentText: located.section1Text,
      proposedText: proposed,
      hasChanges,
      reasons,
      diffLines: buildLineDiff(located.section1Text, proposed),
    });
  }

  // 3. What AI / Bots can & cannot do for you (AE34)
  if (located.notesRowNumber && located.section2Text) {
    const colLetter = columnIndexToLetter(located.section2Col);
    const { proposed, reasons } = auditWhatAiCanDoText(located.section2Text);
    const hasChanges = proposed !== located.section2Text;
    items.push({
      id: 'what_ai_can_do',
      titleDe: 'What AI / Bots can & cannot do for you',
      titleEn: 'What AI / Bots can & cannot do for you',
      cellA1: `${colLetter}${located.notesRowNumber}`,
      colLetter,
      rowNumber: located.notesRowNumber,
      currentText: located.section2Text,
      proposedText: proposed,
      hasChanges,
      reasons,
      diffLines: buildLineDiff(located.section2Text, proposed),
    });
  }

  return {
    items,
    changedCount: items.filter((i) => i.hasChanges).length,
  };
}
