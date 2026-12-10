import React, { useMemo } from 'react';
import { CSV_NOTES_DATA } from '../data/csvNotesData';
import { Language } from '../utils/i18n';
import { CsvNotesMetadata, CsvParagraph } from '../types';
import { ExternalLink, Lightbulb, Sigma, Table2 } from 'lucide-react';
import { toSafeHttpUrl } from '../utils/urlSafety';

interface CsvNotesSectionProps {
  appLang: Language;
  notesMeta?: CsvNotesMetadata;
  onOpenImputationMethodology?: () => void;
}

/**
 * Client-side language guard so a stale or untranslated English cached string
 * never overrides German translations in "How to read this".
 */
function looksLikeGermanText(text: string | undefined, sourceEn?: string): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;
  const srcTrimmed = (sourceEn || '').trim();
  if (srcTrimmed.length > 40 && trimmed.toLowerCase() === srcTrimmed.toLowerCase()) {
    return false;
  }
  if (trimmed.length < 70) return true;

  const withoutUrls = trimmed.replace(/https?:\/\/\S+/gi, ' ');
  const deWords =
    withoutUrls.match(
      /\b(der|die|das|und|ist|sind|für|mit|auf|nicht|wird|werden|ein|eine|einer|einem|einen|oder|auch|sich|bei|wie|über|dass|durch|nur|noch|aber|wenn|als|von|zu|zum|zur|dieser|diese|dieses|welche|welcher|können|kann|sowie|jedoch)\b/gi
    )?.length ?? 0;
  const umlauts = withoutUrls.match(/[äöüßÄÖÜ]/g)?.length ?? 0;
  const enWords =
    withoutUrls.match(
      /\b(the|and|is|are|for|with|this|that|from|which|have|has|not|can|more|than|into|only|also|about|because|however|while|when|where|their|these|those|they|your|you|above|below|measured|scores)\b/gi
    )?.length ?? 0;

  const deSignal = deWords + umlauts * 0.4;
  return deSignal >= 3 && deSignal >= enWords * 1.1;
}

/**
 * Helper to render text with automatically clickable URLs
 */
function renderTextWithLinks(text: string) {
  const urlRegex = /(https?:\/\/[^\s,)]+|www\.[^\s,)]+)/g;
  const parts = text.split(urlRegex);
  return parts.map((part, i) => {
    if (part.match(urlRegex)) {
      const trailingMatch = part.match(/[.;:!?]+$/);
      const trailing = trailingMatch ? trailingMatch[0] : '';
      const cleanUrl = trailing ? part.slice(0, -trailing.length) : part;
      const href = cleanUrl.startsWith('http') ? cleanUrl : `https://${cleanUrl}`;
      return (
        <React.Fragment key={i}>
          <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            className="text-black dark:text-white hover:text-slate-700 dark:hover:text-slate-200 underline decoration-slate-500 dark:decoration-slate-500 hover:decoration-black dark:hover:decoration-white font-mono inline-flex items-center gap-0.5 break-all font-semibold underline-offset-2 text-xs"
          >
            <span>{cleanUrl}</span>
            <ExternalLink className="w-2 h-2 shrink-0 inline ml-0.5 opacity-80" />
          </a>
          {trailing}
        </React.Fragment>
      );
    }
    return part;
  });
}

/**
 * Resolves the color of benchmark headings in cell C34 to match the bar graph and category slider
 */
function getBenchmarkHeadingColor(heading?: string): string {
  if (!heading) return '#10B981';
  const clean = heading.toLowerCase().replace(/^[-–—\s]+/, '').replace(/[:=.]/g, '').trim();

  // 1. IQ (Col D)
  if (clean === 'iq' || clean.startsWith('iq ') || clean.includes('aa-ii')) return '#8B5CF6';

  // 2. Non-Hallu-Rate (Col E)
  if (clean.includes('non-hallu') || clean.includes('non-hallucination') || clean.includes('faktentreue')) return '#10B981';

  // 3. Scientific Knowledge (Col F)
  if (
    clean.includes('science knowledge') ||
    clean.includes('scientific knowledge') ||
    clean.includes('wissenschaftswissen') ||
    clean.includes('faktenwissen') ||
    clean.includes('omniscience')
  ) {
    return '#3B82F6';
  }

  // 4. Integrity / Anti-Arrogance (Col G)
  if (
    clean.includes('integrity') ||
    clean.includes('anti-arrog') ||
    clean.includes('anti arrog') ||
    clean.includes('integrität')
  ) {
    return '#F59E0B';
  }

  // 9. Active Plot Reading / Diagrammanalyse / MMMU-Pro (Col Z)
  if (
    clean.includes('plot reading') ||
    clean.includes('diagrammanalyse') ||
    clean.includes('mmmu')
  ) {
    return '#EC4899';
  }

  // 5. Diagnostics (Col H)
  if (clean.includes('diagnostic') || clean.includes('diagnostik') || clean.includes('medical') || clean.includes('mlcr')) return '#F43F5E';

  // 6. Data Analysis / Excel Analyst (Col I)
  if (
    clean.includes('data analysis') ||
    clean.includes('datenanalyse') ||
    clean.includes('excel analyst') ||
    clean.includes('excel agent') ||
    clean === 'excel'
  ) {
    return '#06B6D4';
  }

  // 7. Experimenting & Engineering / GDPx (Col J, formerly (3D) Trick Questions)
  if (clean.includes('experimenting') || clean.includes('engineering') || clean.includes('agentic') || clean.includes('gdpx') || clean.includes('trick questions') || clean.includes('trickfragen') || clean.includes('simplebench') || clean.includes('(3d)')) return '#6366F1';

  // 8. Economic & Legal Work / Vals (Col K)
  if (
    clean.includes('real econ') ||
    clean.includes('econ & legal') ||
    clean.includes('economic & legal') ||
    clean.includes('economic and legal') ||
    clean.includes('wirtschaft') ||
    clean.includes('vals')
  ) {
    return '#EA580C';
  }

  // Sub-headings under Chatbot Ranking (App Past/Present/Future + Sheet Current/History/Full Timeline)
  if (clean === 'past' || clean.startsWith('past') || clean === 'vergangenheit' || clean.startsWith('vergangenheit')) return '#475569';
  if (clean === 'present' || clean.startsWith('present') || clean === 'gegenwart' || clean.startsWith('gegenwart') || clean === 'current' || clean.startsWith('current') || clean === 'aktuell' || clean.startsWith('aktuell')) return '#2563EB';
  if (clean === 'future' || clean.startsWith('future') || clean === 'zukunft' || clean.startsWith('zukunft') || clean === 'history' || clean.startsWith('history') || clean === 'verlauf' || clean.startsWith('verlauf') || clean === 'historie' || clean.includes('full timeline') || clean.includes('gesamthistorie')) return '#7C3AED';

  // Final scores & other sub-headings
  if (clean === 'old' || clean.startsWith('old') || clean === 'alt' || clean.startsWith('alt ') || clean.includes('spalte l') || clean.includes('column l')) return '#D97706';
  if (clean === 'new' || clean.startsWith('new') || clean === 'neu' || clean.startsWith('neu ') || clean.includes('spalte m') || clean.includes('column m')) return '#10B981';
  if (clean.includes('worst-case') || clean.includes('worst case') || clean.includes('spalte n') || clean.includes('column n') || clean.includes('why') || clean.includes('warum')) return '#F43F5E';
  if (clean.includes('storyline')) return '#06B6D4';

  return '#10B981';
}

/**
 * Resolves exact anchor DOM IDs for column paragraphs (Col D to N) to support targeted scrolling from the slider
 */
export function getParagraphAnchorId(heading?: string): string | undefined {
  if (!heading) return undefined;
  const h = heading.toLowerCase().replace(/^[-–—\s]+/, '').replace(/[:=.]/g, '').trim();

  // Major section: Chatbot Ranking
  if (h.includes('chatbot ranking') || h.includes('chatbot-ranking') || h.includes('chatbot-rangliste') || h.includes('chatbot rangliste') || h === 'ranking') return 'ranking-section';

  // Sub-headings under Chatbot Ranking
  if (h === 'past' || h.startsWith('past') || h === 'vergangenheit' || h.startsWith('vergangenheit')) return 'note-past';
  if (h === 'present' || h.startsWith('present') || h === 'gegenwart' || h.startsWith('gegenwart') || h === 'current' || h.startsWith('current') || h === 'aktuell' || h.startsWith('aktuell')) return 'note-current';
  if (h === 'future' || h.startsWith('future') || h === 'zukunft' || h.startsWith('zukunft')) return 'note-future';
  if (h === 'history' || h.startsWith('history') || h === 'timeline' || h.startsWith('timeline') || h === 'zeitreihe' || h.startsWith('zeitreihe') || h === 'verlauf' || h.startsWith('verlauf') || h === 'historie' || h.includes('full timeline') || h.includes('gesamthistorie')) return 'note-history';

  // Major section: Benchmarks explainer ("The different benchmarks which result in the Final Scores")
  if (
    (h.includes('different benchmarks') || h.includes('verschiedenen benchmarks') || h.includes('result in the')) &&
    !h.includes('comprise') &&
    !h.includes('composed') &&
    !h.includes('zusammensetzen')
  ) {
    return 'categories-section';
  }

  // Cat 1: IQ (Col D)
  if (h.includes('spalte d') || h.includes('column d') || h.startsWith('iq') || h.includes('aa-ii')) return 'note-col-d';

  // Cat 2: Non-Hallu-Rate (Col E)
  if (h.includes('spalte e') || h.includes('column e') || h.includes('non-hallu') || h.includes('non-hallucination') || h.includes('faktentreue')) return 'note-col-e';

  // Cat 3: Scientific Knowledge (Col F)
  if (
    h.includes('spalte f') ||
    h.includes('column f') ||
    h.includes('science knowledge') ||
    h.includes('scientific knowledge') ||
    h.includes('wissenschaftswissen') ||
    h.includes('omniscience') ||
    h.includes('faktenwissen')
  ) {
    return 'note-col-f';
  }

  // Cat 4: Integrity / Anti-Arrogance (Col G)
  if (
    h.includes('spalte g') ||
    h.includes('column g') ||
    h.includes('integrity') ||
    h.includes('anti-arrog') ||
    h.includes('anti arrog') ||
    h.includes('integrität')
  ) {
    return 'note-col-g';
  }

  // Cat 5: Diagnostics (Col H)
  if (h.includes('spalte h') || h.includes('column h') || h.includes('diagnostic') || h.includes('diagnostik') || h.includes('medical') || h.includes('mlcr')) return 'note-col-h';

  // Cat 6: Data Analysis / Excel Analyst (Col I)
  if (
    h.includes('spalte i') ||
    h.includes('column i') ||
    h.includes('data analysis') ||
    h.includes('datenanalyse') ||
    h.includes('excel')
  ) {
    return 'note-col-i';
  }

  // Cat 7: Experimenting & Engineering (formerly Agentic Work / GDPx) (Col J)
  if (h.includes('spalte j') || h.includes('column j') || h.includes('experimenting') || h.includes('engineering') || h.includes('agentic') || h.includes('gdpx')) return 'note-col-j';

  // Cat 8: Economic & Legal Work (Col K)
  if (
    h.includes('spalte k') ||
    h.includes('column k') ||
    h.includes('real econ') ||
    h.includes('econ & legal') ||
    h.includes('economic & legal') ||
    h.includes('economic and legal') ||
    h.includes('vals') ||
    h.includes('wirtschaft')
  ) {
    return 'note-col-k';
  }

  // SimpleBench (historical Benchmark / Col Y, located right under Economic & Legal Work)
  if (h.includes('simplebench') || h.includes('trick questions') || h.includes('trickfragen') || h.includes('(3d)')) return 'note-col-simplebench';

  // Plot Reading / MMMU-Pro (historical Benchmark / Col Z, located right under SimpleBench)
  if (h.includes('plot reading') || h.includes('mmmu') || h.includes('diagrammanalyse')) return 'note-col-mmmu';

  // Major section: Final Score(s) explainer ("The Final Score composed of benchmarks")
  if (
    (h.includes('final score') ||
      h.includes('final scores') ||
      h.includes('finale score') ||
      h.includes('finale scores') ||
      h.includes('finalen scores') ||
      h.includes('finale punktzahl') ||
      h.includes('finalen punktzahl') ||
      h.includes('gesamtwerte')) &&
    !h.includes('result in') &&
    !h.includes('führen') &&
    !h.includes('ergeben') &&
    (h.includes('comprise') ||
      h.includes('comprised') ||
      h.includes('composed') ||
      h.includes('zusammensetz') ||
      (!h.includes('old') && !h.includes('new') && !h.includes('worst') && h.length > 22))
  ) {
    return 'final-scores-section';
  }

  // Final Score OLD (Col L)
  if (
    h.includes('spalte l') ||
    h.includes('column l') ||
    h.includes('score old') ||
    h === 'old' ||
    h.startsWith('old ') ||
    h.startsWith('old:') ||
    h === 'alt' ||
    h.startsWith('alt ') ||
    h.startsWith('alt:') ||
    h === 'alte punktzahl' ||
    h.startsWith('alte punktzahl:')
  ) {
    return 'note-col-l';
  }

  // Final Score (Col M, formerly NEW)
  if (
    h.includes('spalte m') ||
    h.includes('column m') ||
    h.includes('score new') ||
    h === 'new' ||
    h.startsWith('new ') ||
    h.startsWith('new:') ||
    h === 'neu' ||
    h.startsWith('neu ') ||
    h.startsWith('neu:') ||
    h === 'final score' ||
    h.startsWith('final score:') ||
    h === 'finale punktzahl' ||
    h.startsWith('finale punktzahl:') ||
    h === 'gesamt-score' ||
    h.startsWith('gesamt-score:')
  ) {
    return 'note-col-m';
  }

  // Worst-Case (Col N)
  if (h.includes('spalte n') || h.includes('column n') || h.includes('worst-case') || h.includes('worst case') || h.startsWith('worst')) return 'note-col-n';

  // Storyline
  if (h.includes('storyline')) return 'note-storyline';

  return undefined;
}

/**
 * Dynamically parse Section 1 content from Cell C34 into headings & paragraphs,
 * honoring dash cues ('- '), dashed divider lines ('---'), and section cues added by the user.
 */
export function parseSection1Text(rawText: string): CsvParagraph[] {
  if (!rawText) return [];

  interface Cut {
    start: number;
    end: number;
    heading: string;
    isMajor: boolean;
  }
  const cuts: Cut[] = [];

  // 1. Major section dividers with 3+ dashes (e.g. 'Chatbot Ranking\n------------------', 'The different benchmarks which result in the "Final Scores" (explained below)\n------------------')
  const secRegex = /(?:^|\r?\n)\s*([^\r\n]+?)\s*\r?\n\s*-{3,}\s*/g;
  let match: RegExpExecArray | null;
  while ((match = secRegex.exec(rawText)) !== null) {
    const full = match[0];
    const heading = match[1].trim();
    const headingOffsetInMatch = full.indexOf(heading);
    cuts.push({
      start: match.index + headingOffsetInMatch,
      end: match.index + full.length,
      heading,
      isMajor: true,
    });
  }

  // 2. Sub-headings: Current & History under Chatbot Ranking (EN + DE)
  // Note: Never use unflagged [^\w\s] before '-' because UTF-16 surrogate-pair emojis (e.g. '🌐-Weltkugel-Symbol') get split in half!
  const currentRegex = /(?:^|\r?\n|[.!?):]\s*)\s*-+\s*(Current|Aktuell)\b(?:\s*[:=]|\s*\r?\n|\s+(?=is\b|ist\b|beschränkt\b))/giu;
  while ((match = currentRegex.exec(rawText)) !== null) {
    const dashOffset = match[0].indexOf('-');
    cuts.push({
      start: match.index + (dashOffset >= 0 ? dashOffset : 0),
      end: match.index + match[0].length,
      heading: match[1].trim(),
      isMajor: false,
    });
  }

  const historyRegex = /(?:^|\r?\n|[.!?):]\s*)\s*-+\s*(History|Verlauf|Historie)\b(?:\s*[:=]|\s*\r?\n|\s+(?=shows\b|zeigt\b))/giu;
  while ((match = historyRegex.exec(rawText)) !== null) {
    const dashOffset = match[0].indexOf('-');
    cuts.push({
      start: match.index + (dashOffset >= 0 ? dashOffset : 0),
      end: match.index + match[0].length,
      heading: match[1].trim(),
      isMajor: false,
    });
  }

  // 3. Explicit known benchmark keywords (EN + DE)
  const benchmarkKeywordsRegex = /(?:^|\r?\n|[.!?):]\s*|\bquestions\s+|\bFragen\s+)(?:-+\s*)?(IQ|Non-Hallu(?:cination)?-Rate(?:\s+in\s+%)?|Faktentreue(?:\s*\([^)]+\))?|Scien(?:ce|tific) Knowledge|Wissenschaftswissen|Faktenwissen(?:\s*\([^)]+\))?|Integrity(?:\s*[\/&]\s*(?:Anti[- ]Arrogance|Honesty))?|Integrität(?:\s*[\/&]\s*(?:Anti[- ]Arroganz|Ehrlichkeit))?|Plot Reading(?:\s*\(MMMU-Pro\))?|Diagrammanalyse(?:\s*\([^)]+\))?|MMMU-Pro|Diagnostics?|Diagnostik|Data Analysis|Datenanalyse|Excel[\s-]Analyst|Experimenting(?:\s*&\s*Engineering)?|Agentic(?:\s+Work)?|GDPx|Simple-?Bench(?:\.[a-z]+)?|\(3D\)\s*Trick Questions|Trickfragen|(?:Real\s+)?Econ(?:omic)?\s*&\s*Legal\s*Work|Wirtschaft\s*&\s*Recht)\s*([:=])(?!\/\/)\s*/giu;
  while ((match = benchmarkKeywordsRegex.exec(rawText)) !== null) {
    const dashOffset = match[0].indexOf('-');
    const headingOffset = match[0].indexOf(match[1]);
    const relStart = dashOffset >= 0 && dashOffset < headingOffset ? dashOffset : headingOffset;
    cuts.push({
      start: match.index + Math.max(0, relStart),
      end: match.index + match[0].length,
      heading: match[1].trim(),
      isMajor: false,
    });
  }

  // 4. General bullets starting with '-' followed by single-line label with ':' or '=' (never spanning newlines, never splitting UTF-16 emojis like 🌐-Weltkugel-Symbol)
  const bulletRegex = /(?:^|\r?\n|[.!?):]\s+)\s*-+\s*([A-ZÄÖÜ(][A-Za-zÄÖÜäöüß0-9(),.&'"\/% –—-]{0,64}?)([:=])(?!\/\/)\s*/gu;
  while ((match = bulletRegex.exec(rawText)) !== null) {
    const dashOffset = match[0].indexOf('-');
    const heading = match[1].trim();
    if (!heading || heading.includes('\n') || heading.includes('\r')) continue;
    cuts.push({
      start: match.index + (dashOffset >= 0 ? dashOffset : 0),
      end: match.index + match[0].length,
      heading,
      isMajor: false,
    });
  }

  // 5. Match 'OLD:' / 'ALT:' right after Final Scores divider
  const oldMatch = /\b(OLD|ALT):/i.exec(rawText);
  if (oldMatch) {
    cuts.push({
      start: oldMatch.index,
      end: oldMatch.index + oldMatch[0].length,
      heading: oldMatch[1].toUpperCase(),
      isMajor: false,
    });
  }

  // 6. Match 'Storyline' note (with or without dash or colon)
  const storyRegex = /(?:^|\r?\n)\s*(?:-+\s*)?Storyline\b(?:\s*[:=]|\s+(?:contains|enthält)\b)?/gi;
  while ((match = storyRegex.exec(rawText)) !== null) {
    cuts.push({
      start: match.index,
      end: match.index + match[0].length,
      heading: 'Storyline',
      isMajor: false,
    });
  }

  // Sort by start index
  cuts.sort((a, b) => a.start - b.start || (b.isMajor ? 1 : 0) - (a.isMajor ? 1 : 0));

  // Remove overlapping cuts, preferring major sections if they overlap
  const filtered: Cut[] = [];
  for (const c of cuts) {
    if (filtered.length === 0) {
      filtered.push(c);
    } else {
      const prev = filtered[filtered.length - 1];
      if (c.start < prev.end) {
        if (c.isMajor && !prev.isMajor) {
          filtered[filtered.length - 1] = c;
        }
        continue;
      }
      filtered.push(c);
    }
  }

  if (filtered.length === 0) {
    return rawText.split(/\r?\n/).map(l => l.trim()).filter(Boolean).map(text => ({ text }));
  }

  const result: CsvParagraph[] = [];

  // If there is intro text before the first cut
  if (filtered[0].start > 0) {
    const intro = rawText.slice(0, filtered[0].start).trim().replace(/^[.\s\-]+/, '');
    if (intro) {
      result.push({ text: intro, isMajor: false });
    }
  }

  for (let i = 0; i < filtered.length; i++) {
    const cur = filtered[i];
    const nextStart = i + 1 < filtered.length ? filtered[i + 1].start : rawText.length;
    let chunk = rawText.slice(cur.end, nextStart).trim();
    chunk = chunk.replace(/^[.\s]+/, '').trim();
    if (chunk || cur.isMajor) {
      result.push({
        heading: cur.heading,
        isMajor: cur.isMajor,
        text: chunk,
      });
    }
  }

  return result;
}

/**
 * Dynamically parse Section 2 content from Cell O34 into headings & paragraphs,
 * detecting bullets starting with '-' followed by a heading and text.
 * Accurately parses bullet points without ever splitting URLs (http:// or https://).
 */
export function parseSection2Text(rawText: string): CsvParagraph[] {
  if (!rawText) return [];

  // Dedicated cues targeting the exact bullet structure of cell O34 (DE + EN variations)
  // Always preserves the actual matched heading from rawText so EN displays EN headings and DE displays DE headings.
  const topicCues = [
    { key: 'censorship', regex: /(?:^|\r?\n|\s)-\s*(Zensur\s*&\s*Datenschutz|Censorship\s*(?:&|and)\s*Data\s*Privacy)(?::|\r?\n|\s+)/iu },
    { key: 'iq', regex: /(?:^|\r?\n|\s)-\s*(IQ)(?::|\r?\n|\s+)/iu },
    { key: 'frugal', regex: /(?:^|\r?\n|\s)-\s*(Sparfuchs-Tipp|Frugal\s*Tip|Budget\s*Tip|Bargain(?:\s*Hunter)?\s*Tip|Money[- ]Saving\s*Tip)(?::|\r?\n|\s+)/iu },
    { key: 'saturation', regex: /(?:^|\r?\n|\s)-\s*(Sättigungs-Problem|"Saturation"\s*Problem|Saturation\s*Problem)(?::|\r?\n|\s+)/iu },
    { key: 'conversation', regex: /(?:^|\r?\n|\s)-\s*(Konversations-Tipp|Conversation\s*Tip)(?::|\r?\n|\s+)/iu },
    { key: 'antibullshit', regex: /(?:^|\r?\n|\s)-\s*(Anti-Unsinn-Tipp|Anti-Bullshit\s*Tip|Anti-Nonsense\s*Tip)(?::|\r?\n|\s+)/iu },
    { key: 'whentouse', regex: /(?:^|\r?\n|\s)-\s*(Wann\s+KI\s+nutzen\s+und\s+wann\s+nicht\??|When\s+to\s+use\s+AI\s+and\s+when\s+not(?:\s+to)?\??)(?:\s+|\r?\n|$)/iu },
    { key: 'statsmachines', regex: /(?:^|\r?\n|\s)-\s*(KIs\s+sind\s+statistische\s+Maschinen(?:\s+bzw\.?\s+neuronale\s+Netze|\s*\(neuronale\s+Netze\))?|AIs\s+are\s+statistical\s+machines(?:\s*\(neural\s+networks\)|\s+or\s+neural\s+networks)?)(?:[.:]|\s+|\r?\n|$)/iu },
    { key: 'newreqs', regex: /(?:^|\r?\n|\s)-\s*(Neue\s+Anforderungen|Higher\s+Evaluation\s+Standards\s*&\s*Academic\s*Integrity|New\s+Requirements(?:\s+for\s+academic\s+work)?)(?::|\s+|\r?\n|$)/iu },
  ];

  interface Cut {
    start: number;
    end: number;
    heading: string;
    key?: string;
  }
  const cuts: Cut[] = [];

  for (const cue of topicCues) {
    const m = cue.regex.exec(rawText);
    if (m) {
      const dashOffset = m[0].indexOf('-');
      const heading = m[1].trim().replace(/[:.]$/, '').trim();
      cuts.push({
        start: m.index + (dashOffset >= 0 ? dashOffset : 0),
        end: m.index + m[0].length,
        heading,
        key: cue.key,
      });
    }
  }

  // Also match general bullets starting with '-' (at line start or after sentence punctuation with colon)
  // Using negative lookahead :(?!//) to never break on URLs, and never matching mid-quote prose dashes like '" - I see it...'
  const generalBulletRegex = /(?:^|\r?\n)\s*-\s*([A-Za-z0-9ÄÖÜäöüß"&(),.!' –—-]{3,65}?\??)(?::(?!\/\/)|\s*\r?\n|$)\s*/gu;
  let gMatch: RegExpExecArray | null;
  while ((gMatch = generalBulletRegex.exec(rawText)) !== null) {
    const dashOffset = gMatch[0].indexOf('-');
    const gStart = gMatch.index + (dashOffset >= 0 ? dashOffset : 0);
    const heading = gMatch[1].trim().replace(/[:.]$/, '').trim();
    if (
      heading.length > 0 &&
      !cuts.some((c) => (gStart >= c.start && gStart < c.end) || Math.abs(c.start - gStart) < 12)
    ) {
      cuts.push({
        start: gStart,
        end: gMatch.index + gMatch[0].length,
        heading,
      });
    }
  }

  // Also allow inline '. - Heading:' bullets when a new bullet has an explicit trailing ':'
  const inlineColonBulletRegex = /(?:[.!?)]\s+)-\s*([A-ZÄÖÜ"][^\r\n:]{2,60}?):(?!\/\/)\s*/gu;
  while ((gMatch = inlineColonBulletRegex.exec(rawText)) !== null) {
    const dashOffset = gMatch[0].indexOf('-');
    const gStart = gMatch.index + (dashOffset >= 0 ? dashOffset : 0);
    const heading = gMatch[1].trim();
    if (
      heading.length > 0 &&
      !cuts.some((c) => (gStart >= c.start && gStart < c.end) || Math.abs(c.start - gStart) < 12)
    ) {
      cuts.push({
        start: gStart,
        end: gMatch.index + gMatch[0].length,
        heading,
      });
    }
  }

  cuts.sort((a, b) => a.start - b.start);

  if (cuts.length === 0) {
    return rawText
      .split(/\r?\n\r?\n/)
      .map((chunk) => chunk.trim())
      .filter((text) => text.length > 0)
      .map((text) => ({ text }));
  }

  const result: CsvParagraph[] = [];
  if (cuts[0].start > 0) {
    const intro = rawText.slice(0, cuts[0].start).trim();
    if (intro) result.push({ text: intro });
  }

  for (let i = 0; i < cuts.length; i++) {
    const cur = cuts[i];
    const nextStart = i + 1 < cuts.length ? cuts[i + 1].start : rawText.length;
    let body = rawText.slice(cur.end, nextStart).trim();
    body = body.replace(/^[:.]\s*/, '').trim();
    if (body || cur.heading) {
      result.push({
        heading: cur.heading,
        text: body,
      });
    }
  }

  return result;
}

/**
 * Matches a Section 2 heading or text to one of the standard topic categories.
 */
function matchSection2Topic(heading?: string, text?: string): string {
  const norm = ((heading || '') + ' ' + (text || '').slice(0, 100)).toLowerCase();
  const cleanHeading = (heading || '').trim().toLowerCase();
  if (norm.includes('zensur') || norm.includes('censor') || norm.includes('datenschutz') || norm.includes('privacy')) return 'censorship';
  if (cleanHeading === 'iq' || cleanHeading.startsWith('iq:') || norm.includes('iq-tests') || norm.includes('aa-ii') || norm.includes('artificialanalysis')) return 'iq';
  if (norm.includes('sparfuchs') || norm.includes('frugal') || norm.includes('budget tip') || norm.includes('money-saving tip') || norm.includes('kostenpflichtig') || norm.includes('drittanbieter')) return 'frugal';
  if (norm.includes('saturation') || norm.includes('sättigung') || norm.includes('geleakte fragen')) return 'saturation';
  if (norm.includes('konversation') || norm.includes('conversation') || norm.includes('deep think')) return 'conversation';
  if (norm.includes('anti-unsinn') || norm.includes('anti-bullshit') || norm.includes('anti-nonsense') || norm.includes('fake news') || norm.includes('fakenews')) return 'antibullshit';
  if (norm.includes('wann ki') || norm.includes('when to use') || norm.includes('wichtige kriterien') || norm.includes('inspiration')) return 'whentouse';
  if (norm.includes('statistische maschine') || norm.includes('statistical machine') || norm.includes('neuronale netze') || norm.includes('neural networks') || norm.includes('flowingdata') || norm.includes('terence tao')) return 'statsmachines';
  if (norm.includes('neue anforderung') || norm.includes('new requirement') || norm.includes('higher evaluation') || norm.includes('lischke') || norm.includes('wissenschaftlich arbeiten')) return 'newreqs';
  return '';
}

/**
 * Maps dynamically parsed paragraphs from cell C34 to German when DE is active.
 * Retains full synchronization with CSV while providing high-quality German translations.
 */
function getBilingualSection1Paragraphs(
  dynamicParagraphs: CsvParagraph[],
  curatedDe: CsvParagraph[],
  curatedEn: CsvParagraph[],
  isDe: boolean
): CsvParagraph[] {
  if (!isDe) {
    return dynamicParagraphs.length > 0 ? dynamicParagraphs : curatedEn;
  }

  if (dynamicParagraphs.length === 0) {
    return curatedDe;
  }

  return dynamicParagraphs.map((p, idx) => {
    const anchorId = getParagraphAnchorId(p.heading);

    // 1. Try to find match in curatedDe by anchor ID
    if (anchorId) {
      const match = curatedDe.find((c) => getParagraphAnchorId(c.heading) === anchorId);
      if (match) {
        return {
          ...match,
          heading: p.heading ? p.heading.replace(/[:=]+$/, '').trim() : match.heading,
          isMajor: p.isMajor ?? match.isMajor,
          link: p.link || match.link,
        };
      }
    }

    // 2. Keyword match by heading
    if (p.heading) {
      const pClean = p.heading.toLowerCase();
      const match = curatedDe.find((c) => {
        const cClean = (c.heading || '').toLowerCase();
        if (pClean.includes('ranking') && (cClean.includes('ranking') || cClean.includes('rangliste'))) return true;
        if (pClean.includes('benchmark') && (cClean.includes('benchmark') || cClean.includes('kategorie'))) return true;
        if ((pClean.includes('experimenting') || pClean.includes('engineering') || pClean.includes('agentic') || pClean.includes('gdpx')) && (cClean.includes('experimenting') || cClean.includes('engineering') || cClean.includes('agentic') || cClean.includes('gdpx'))) return true;
        if (pClean.includes('final score') && (cClean.includes('final score') || cClean.includes('finale score'))) return true;
        if (pClean.includes('storyline') && cClean.includes('storyline')) return true;
        if (pClean === 'current' && cClean === 'current') return true;
        if (pClean === 'history' && cClean === 'history') return true;
        return false;
      });
      if (match) {
        return {
          ...match,
          isMajor: p.isMajor ?? match.isMajor,
          link: p.link || match.link,
        };
      }
    }

    // 3. Fallback to index match if available
    if (curatedDe[idx]) {
      return {
        ...curatedDe[idx],
        isMajor: p.isMajor ?? curatedDe[idx].isMajor,
      };
    }

    // 4. Return paragraph with original content
    return p;
  });
}

function getBilingualSection2Paragraphs(
  dynamicParagraphs: CsvParagraph[],
  curatedDe: CsvParagraph[],
  curatedEn: CsvParagraph[],
  isDe: boolean
): CsvParagraph[] {
  if (dynamicParagraphs.length === 0) {
    return isDe ? curatedDe : curatedEn;
  }

  const findCuratedMatch = (p: CsvParagraph, pool: CsvParagraph[], fallbackIdx: number) => {
    const topicKey = matchSection2Topic(p.heading, p.text);
    if (topicKey) {
      const match = pool.find((c) => matchSection2Topic(c.heading, c.text) === topicKey);
      if (match) return match;
    }
    return pool[fallbackIdx] || null;
  };

  // GERMAN MODE: 1:1 LIVE SYNCHRONIZATION WITH CELL O34!
  // Any text edits, new sentences, links, or notes from the user in Google Sheets are rendered 1:1!
  if (isDe) {
    return dynamicParagraphs.map((p, idx) => {
      const matched = findCuratedMatch(p, curatedDe, idx);
      return {
        heading: p.heading || matched?.heading || '',
        text: p.text, // 1:1 Live CSV Text directly from cell O34
        link: matched?.link || p.link,
      };
    });
  }

  // ENGLISH MODE: Translate dynamic paragraphs to English!
  // Preserves any newly added links (such as the Golem link, Google Scholar Labs, etc.)
  return dynamicParagraphs.map((p, idx) => {
    const matched = findCuratedMatch(p, curatedEn, idx);
    if (matched) {
      let translatedText = matched.text;

      // Check if the live German text contains newly added URLs that are not yet in the baseline English translation
      const urlRegex = /(https?:\/\/[^\s,)]+)/g;
      const liveUrls: string[] = p.text.match(urlRegex) || [];
      const englishUrls: string[] = matched.text.match(urlRegex) || [];

      for (const url of liveUrls) {
        if (!englishUrls.includes(url)) {
          if (url.includes('golem.de')) {
            translatedText += `\nIt is just as unrealistic to revere AI as the savior of a utopia, see also: ${url}`;
          } else {
            translatedText += `\nSee also: ${url}`;
          }
        }
      }

      return {
        ...matched,
        heading: matched.heading,
        text: translatedText,
        link: matched.link || p.link,
      };
    }

    return p;
  });
}

export const CsvNotesSection: React.FC<CsvNotesSectionProps> = React.memo(({ appLang, notesMeta, onOpenImputationMethodology }) => {
  const { columnsGuide, practicalGuide } = CSV_NOTES_DATA;
  const isDe = appLang === 'de';

  // Section 1 Title: dynamically from Cell B34 (legacy fallback A34), weekly translated in DE
  const dynamicSec1Title = notesMeta?.section1Title?.trim();
  const isSec1TitleEn = !dynamicSec1Title || dynamicSec1Title.toLowerCase().includes('how to');
  const isSec1TitleDe = dynamicSec1Title && (
    dynamicSec1Title.toLowerCase().includes('anleitung') ||
    dynamicSec1Title.toLowerCase().includes('lesen')
  );
  const title1 = isDe
    ? (notesMeta?.section1TitleDe || (isSec1TitleEn ? columnsGuide.titleDe : dynamicSec1Title))
    : (isSec1TitleDe ? columnsGuide.titleEn : (dynamicSec1Title || columnsGuide.titleEn));

  // Section 2 Title: dynamically from Cell N34, weekly translated in DE
  const dynamicSec2Title = notesMeta?.section2Title?.trim();
  const isSec2TitleEn = !dynamicSec2Title || dynamicSec2Title.toLowerCase().includes('what bot');
  const isSec2TitleDe = dynamicSec2Title && (
    dynamicSec2Title.toLowerCase().includes('was bot') ||
    dynamicSec2Title.toLowerCase().includes('tun können')
  );
  const title2 = isDe
    ? (notesMeta?.section2TitleDe || (isSec2TitleEn ? practicalGuide.titleDe : dynamicSec2Title))
    : (isSec2TitleDe ? practicalGuide.titleEn : (dynamicSec2Title || practicalGuide.titleEn));

  // Memoize dynamic CSV parsing and bilingual merging so parent re-renders skip regex parsing
  const { paragraphs1, paragraphs2, hasActualFinalScoresMajor } = useMemo(() => {
    const dynamicP1 = notesMeta?.section1Content
      ? parseSection1Text(notesMeta.section1Content)
      : [];
    const dynamicP2 = notesMeta?.section2Content
      ? parseSection2Text(notesMeta.section2Content)
      : [];

    const hasValidGermanSec1 =
      isDe &&
      Boolean(notesMeta?.section1ContentDe) &&
      looksLikeGermanText(notesMeta?.section1ContentDe, notesMeta?.section1Content);

    const liveAnchors = new Set(
      dynamicP1.map((p) => getParagraphAnchorId(p.heading)).filter(Boolean)
    );

    const parsedDeP1 = hasValidGermanSec1
      ? parseSection1Text(notesMeta!.section1ContentDe!)
          .filter((p) => {
            if (dynamicP1.length === 0 || p.isMajor) return true;
            const anchorId = getParagraphAnchorId(p.heading);
            if ((anchorId === 'note-col-l' || anchorId === 'note-col-n') && !liveAnchors.has(anchorId)) {
              return false;
            }
            return true;
          })
          .map((p) => {
            // Per-paragraph safeguard: if any individual long paragraph wasn't translated,
            // fall back to the curated German translation for that anchor.
            if (p.text && p.text.length >= 90 && !looksLikeGermanText(p.text)) {
              const anchorId = getParagraphAnchorId(p.heading);
              if (anchorId) {
                const curated = columnsGuide.paragraphsDe.find(
                  (c) => getParagraphAnchorId(c.heading) === anchorId
                );
                if (curated) {
                  return {
                    ...curated,
                    isMajor: p.isMajor ?? curated.isMajor,
                    link: p.link || curated.link,
                  };
                }
              }
            }
            return p;
          })
      : [];

    const rawP1 =
      parsedDeP1.length > 0
        ? parsedDeP1
        : getBilingualSection1Paragraphs(
            dynamicP1,
            columnsGuide.paragraphsDe,
            columnsGuide.paragraphsEn,
            isDe
          );

    // Adapt the Sheet-centric "- Current" & "- History" intro bullets to the App's
    // three-state global header toggle: Vergangenheit / Gegenwart / Zukunft (Past / Present / Future).
    // All live-synced benchmark, Final Score, and Storyline paragraphs from Cell C34 remain untouched.
    const hasNativeFuture = rawP1.some(
      (p) => !p.isMajor && getParagraphAnchorId(p.heading) === 'note-future'
    );
    const appEraParagraphs: CsvParagraph[] = isDe
      ? [
          {
            heading: 'Vergangenheit',
            text: 'umfasst alle bereits veröffentlichten Modelle außerhalb der aktuellen Top 30 – inklusive älterer Generationen, abgelöster Zwischenversionen und reiner Text-Modelle (ab Zeile 36 im Google Sheet). Über den globalen Schalter oben in der Kopfzeile lässt sich „Vergangenheit“ einzeln oder kombiniert zuschalten, um historische Entwicklungen, Vergleiche und Korrelationen über den gesamten Zeitraum zu analysieren.',
            isMajor: false,
          },
          {
            heading: 'Gegenwart',
            text: 'zeigt als Standardansicht die aktuellen Top-30-Modelle (Zeilen 3–32 im Google Sheet). Automatisch ausgewählt nach der höchsten Finalen Punktzahl, beschränkt auf die jeweils jüngste Version pro Modelltyp (z. B. Opus, Sonnet, Haiku) sowie maximal 4 aktuelle Modelle pro KI-Labor.',
            isMajor: false,
          },
          {
            heading: 'Zukunft',
            text: 'listet bis zu 10 potenzielle kommende Spitzenmodelle aus der KI-Gerüchteküche (im Google Sheet farblich abgesetzt direkt oberhalb der jüngsten Veröffentlichung gepflegt) inklusive geschätztem Erscheinungsdatum und aus der Labor-Entwicklung prognostizierten Benchmark-Punktzahlen. In Rangliste, Vergleich, Zeitreihe und Analyse sind Prognose-Modelle an ihrer pulsierenden silber-leuchtenden Darstellung (~Punktzahl) erkennbar – sobald echte Messwerte vorliegen, ersetzt der Prüfer die Schätzungen und zeigt die Prognose-Abweichung an.',
            isMajor: false,
          },
        ]
      : [
          {
            heading: 'Past',
            text: 'covers all previously released models outside the current Top 30 — including older generations, superseded point releases, and text-only models (rows 36+ in the underlying Google Sheet). Toggle "Past" in the top header individually or combined to explore full historical trends, comparisons, and correlations.',
            isMajor: false,
          },
          {
            heading: 'Present',
            text: 'shows the current Top 30 frontier models by default (rows 3–32 in the Google Sheet). Automatically ranked by Final Score, keeping only the newest release per model tier/family (e.g., Opus, Sonnet, Haiku) and capped at a maximum of 4 models per AI lab.',
            isMajor: false,
          },
          {
            heading: 'Future',
            text: 'tracks up to 10 rumored upcoming frontier models from the AI rumor mill (color-tinted directly above the newest real release in the sheet), complete with estimated release dates and trajectory-calibrated benchmark score forecasts. Across Ranking, Compare, Timeline, and Analysis they appear with a pulsing glittering silver-glowing highlight (~score) — once real scores arrive, the Checker replaces the estimates and highlights the Forecast-to-Actual delta.',
            isMajor: false,
          },
        ];

    const p1: CsvParagraph[] = (() => {
      if (hasNativeFuture) return rawP1;
      let inserted = false;
      const result: CsvParagraph[] = [];
      for (const item of rawP1) {
        const anchor = !item.isMajor ? getParagraphAnchorId(item.heading) : undefined;
        if (anchor === 'note-current' || anchor === 'note-history') {
          if (!inserted) {
            result.push(...appEraParagraphs);
            inserted = true;
          }
          continue;
        }
        result.push(item);
      }
      return result;
    })();

    const p2 =
      isDe && notesMeta?.section2ContentDe && looksLikeGermanText(notesMeta.section2ContentDe)
        ? parseSection2Text(notesMeta.section2ContentDe)
        : !isDe && notesMeta?.section2ContentEn
        ? parseSection2Text(notesMeta.section2ContentEn)
        : getBilingualSection2Paragraphs(
            dynamicP2,
            practicalGuide.paragraphsDe,
            practicalGuide.paragraphsEn,
            isDe
          );

    const hasFinalScoresMajor = p1.some(
      (x) =>
        x.isMajor &&
        !x.heading?.toLowerCase().includes('result in the') &&
        !x.heading?.toLowerCase().includes('führen') &&
        !x.heading?.toLowerCase().includes('ergeben') &&
        (x.heading?.toLowerCase().includes('final score') ||
          x.heading?.toLowerCase().includes('finale score') ||
          x.heading?.toLowerCase().includes('finalen scores') ||
          x.heading?.toLowerCase().includes('finale punktzahl') ||
          x.heading?.toLowerCase().includes('finalen punktzahl'))
    );

    return { paragraphs1: p1, paragraphs2: p2, hasActualFinalScoresMajor: hasFinalScoresMajor };
  }, [
    notesMeta?.section1Content,
    notesMeta?.section1ContentDe,
    notesMeta?.section2Content,
    notesMeta?.section2ContentDe,
    notesMeta?.section2ContentEn,
    columnsGuide.paragraphsDe,
    columnsGuide.paragraphsEn,
    practicalGuide.paragraphsDe,
    practicalGuide.paragraphsEn,
    isDe,
  ]);

  return (
    <section id="csv-notes-section" className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 sm:p-4 shadow-xs transition-colors">
      {/* Zwei visuell getrennte Bereiche direkt aus der CSV */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3 sm:gap-4">
        {/* Bereich 1: How to read this (Titel aus Zelle B34, Inhalt aus Zelle C34) */}
        <div className="flex flex-col bg-slate-50/70 dark:bg-slate-950/40 border border-slate-200/90 dark:border-slate-800 rounded-xl p-3 sm:p-4 shadow-2xs">
          {/* Header Bereich 1 */}
          <div className="flex flex-wrap items-center justify-between gap-2 pb-1.5 mb-1.5">
            <div className="flex items-center gap-2 min-w-0">
              <Table2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
                {title1}
              </h3>
            </div>
            {onOpenImputationMethodology && (
              <button
                type="button"
                onClick={onOpenImputationMethodology}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-indigo-200 dark:border-indigo-800/80 bg-indigo-50/80 dark:bg-indigo-950/50 hover:bg-indigo-100 dark:hover:bg-indigo-900/60 text-indigo-700 dark:text-indigo-300 font-mono text-[11px] font-bold transition-colors cursor-pointer shrink-0"
              >
                <Sigma className="w-3.5 h-3.5 shrink-0" />
                <span>{isDe ? 'Imputation & Formeln' : 'Imputation & Formulas'}</span>
              </button>
            )}
          </div>

          {/* Inhalt Bereich 1 (1:1 Text strukturiert mit Banderolen & Aufzählungs-Badges) */}
          <div id="section1-scroll-box" className="space-y-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300 lg:overflow-y-auto lg:max-h-[620px] lg:pr-2 scrollbar-thin">
            {paragraphs1.map((p, idx) => {
              // Differentiate between Header 1 (categories explainer: "The different benchmarks which comprise the Final Scores")
              // and Header 2 (the actual final scores section: "Final Scores")
              const cleanHeading = (p.heading || '').toLowerCase().trim();
              const isFinalScoresHeading =
                p.isMajor &&
                (cleanHeading.includes('final score') ||
                 cleanHeading.includes('final scores') ||
                 cleanHeading.includes('finale score') ||
                 cleanHeading.includes('finale scores') ||
                 cleanHeading.includes('finalen scores') ||
                 cleanHeading.includes('finale punktzahl') ||
                 cleanHeading.includes('finalen punktzahl')) &&
                !cleanHeading.includes('result in the') &&
                !cleanHeading.includes('führen') &&
                !cleanHeading.includes('ergeben');

              const isCategoriesHeading =
                p.isMajor &&
                !isFinalScoresHeading &&
                (cleanHeading.includes('comprise') ||
                 cleanHeading.includes('result') ||
                 cleanHeading.includes('kategorie') ||
                 cleanHeading.includes('benchmark'));

              const isRankingHeading =
                p.isMajor &&
                (cleanHeading.includes('ranking') || cleanHeading.includes('chatbot'));

              const isFirstScoreParagraph =
                !p.isMajor &&
                (p.heading === 'Column L' ||
                 p.heading === 'Spalte L' ||
                 p.heading === 'OLD' ||
                 p.heading === 'ALT' ||
                 cleanHeading === 'alte punktzahl' ||
                 cleanHeading === 'final score old');

              const isFinalScoresAnchor = isFinalScoresHeading || (!hasActualFinalScoresMajor && isFirstScoreParagraph);
              const paragraphAnchor = getParagraphAnchorId(p.heading);
              const anchorId = paragraphAnchor || (isFinalScoresAnchor ? 'final-scores-section' : isCategoriesHeading ? 'categories-section' : isRankingHeading ? 'ranking-section' : undefined);

              if (p.isMajor) {
                return (
                  <div
                    key={idx}
                    id={anchorId}
                    className={`mt-2.5 mb-0.5 first:mt-0 ${
                      anchorId ? 'scroll-mt-6 rounded-lg' : ''
                    }`}
                  >
                    <div className="px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800/90 rounded-lg border border-slate-200 dark:border-slate-700/80 mb-1 shadow-2xs">
                      <h4 className="font-bold text-slate-900 dark:text-white text-xs tracking-tight leading-snug">
                        {p.heading}
                      </h4>
                    </div>
                    {p.text && (
                      <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line px-1 mb-1 text-xs">
                        {renderTextWithLinks(p.text)}
                      </p>
                    )}
                  </div>
                );
              }

              return (
                <div
                  key={idx}
                  id={anchorId}
                  className={`${anchorId ? 'scroll-mt-6 p-1 rounded-lg' : ''}`}
                >
                  {p.heading && (() => {
                    const headingColor = getBenchmarkHeadingColor(p.heading);
                    return (
                      <h4 className="font-normal text-slate-800 dark:text-slate-200 text-xs mb-0.5 flex items-center gap-1.5">
                        <span
                          className="w-2 h-2 rounded-full shrink-0 shadow-2xs"
                          style={{ backgroundColor: headingColor }}
                        />
                        <span
                          className="font-normal font-mono text-xs tracking-tight"
                          style={{ color: headingColor }}
                        >
                          {p.heading}
                        </span>
                      </h4>
                    );
                  })()}
                  <p className="text-slate-700 dark:text-slate-300 leading-relaxed whitespace-pre-line">
                    {renderTextWithLinks(p.text)}
                  </p>
                  {p.link && (() => {
                    const safeHref = toSafeHttpUrl(p.link.url);
                    if (!safeHref) return null;
                    return (
                      <a
                        href={safeHref}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-mono text-black dark:text-white hover:text-slate-700 dark:hover:text-slate-200 underline decoration-slate-500 dark:decoration-slate-500 hover:decoration-black dark:hover:decoration-white underline-offset-2 mt-0.5 font-semibold"
                      >
                        <span>{p.link.label}</span>
                        <ExternalLink className="w-2 h-2 opacity-80" />
                      </a>
                    );
                  })()}
                </div>
              );
            })}
          </div>
        </div>

        {/* Bereich 2: What Bots can & can't do for you (Titel aus Zelle N34, Inhalt aus Zelle O34) */}
        <div className="flex flex-col bg-slate-50/70 dark:bg-slate-950/40 border border-slate-200/90 dark:border-slate-800 rounded-xl p-3 sm:p-4 shadow-2xs">
          {/* Header Bereich 2 */}
          <div className="flex items-center gap-2 pb-1.5 mb-1.5">
            <Lightbulb className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
            <h3 className="text-sm font-bold text-slate-900 dark:text-white tracking-tight">
              {title2}
            </h3>
          </div>

          {/* Inhalt Bereich 2 (1:1 Text aus CSV Tabelle) */}
          <div className="space-y-2 text-xs leading-relaxed text-slate-700 dark:text-slate-300 lg:overflow-y-auto lg:max-h-[620px] lg:pr-2 scrollbar-thin">
            {paragraphs2.map((p, idx) => (
              <div key={idx}>
                {p.heading && (
                  <h4 className="font-normal text-slate-800 dark:text-slate-200 text-xs mb-0.5 flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-blue-500 shrink-0" />
                    <span>{p.heading}</span>
                  </h4>
                )}
                <p className="text-slate-700 dark:text-slate-300 leading-normal whitespace-pre-line">
                  {renderTextWithLinks(p.text)}
                </p>
                {p.link && (() => {
                  const safeHref = toSafeHttpUrl(p.link.url);
                  if (!safeHref) return null;
                  return (
                    <a
                      href={safeHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1 text-xs font-mono text-black dark:text-white hover:text-slate-700 dark:hover:text-slate-200 underline decoration-slate-500 dark:decoration-slate-500 hover:decoration-black dark:hover:decoration-white underline-offset-2 mt-0.5 font-semibold"
                    >
                      <span>{p.link.label}</span>
                      <ExternalLink className="w-2 h-2 opacity-80" />
                    </a>
                  );
                })()}
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
});
