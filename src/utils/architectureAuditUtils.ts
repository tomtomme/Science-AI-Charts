import type {
  ArchitectureAttention,
  ArchitectureAuditInputRow,
  ArchitectureDecoding,
  ArchitectureDepth,
  ArchitectureRouting,
} from '../types/architectureAudit.ts';

/**
 * Earliest dates at which each architecture axis/property reached commercial LLM adoption.
 * Research prototypes existed earlier (e.g. Universal Transformer 2018, Switch/GLaM 2021),
 * so explicit HF configs or official technical reports can still override these cutoffs.
 */
export const ARCHITECTURE_ERA_CUTOFFS = {
  /** Before 2018: pre-LLM / non-transformer legacy era. */
  preLlmEra: '2018-01-01',
  /** Broad commercial MoE era (Mixtral 8x7B, Dec 2023). */
  moeCommercial: '2023-12-01',
  /** Earliest frontier closed-weights MoE estimate (GPT-4 era, Mar 2023). */
  moeClosedEstimate: '2023-03-01',
  /** Commercial recurrent-depth / looped LLMs (Huginn, Ouro, Inkling 2 Mini). */
  looped: '2025-01-01',
  /** Commercial discrete/masked diffusion LLMs (Mercury, LLaDA, Dream, Gemini Diffusion). */
  diffusion: '2025-01-01',
  /** Multi-Head Latent Attention (DeepSeek-V2, May 2024). */
  mla: '2024-05-01',
  /** Commercial SSM / Linear-Attention hybrids (Mamba Dec 2023, Jamba Mar 2024). */
  linearHybrid: '2023-12-01',
  /** Sparse / sliding-window / local banded attention (GPT-3, Longformer). */
  sparse: '2019-06-01',
} as const;

export type ArchitectureAnomalyCode =
  | 'legacy_non_llm'
  | 'era_cutoff'
  | 'unverified_closed_bare'
  | 'family_contradiction'
  | 'diffusion_mismatch';

export interface ArchitectureAnomaly {
  code: ArchitectureAnomalyCode;
  labelDe: string;
  labelEn: string;
}

function stripEmojiAndTags(raw: string): string {
  return (raw || '').replace(/[\u{1F1E6}-\u{1F1FF}\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, ' ');
}

function normalizeDatePrefix(raw: string | undefined): string {
  const s = (raw || '').trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1];
  const ym = s.match(/^(\d{4}-\d{2})/);
  if (ym) return `${ym[1]}-01`;
  const y = s.match(/^(\d{4})$/);
  if (y) return `${y[1]}-01-01`;
  return '';
}

export function isLegacyNonLlmName(displayName: string | undefined): boolean {
  const low = stripEmojiAndTags(displayName || '').trim().toLowerCase();
  return /^(?:deepl|linguee|translate|babel\s*fish|deep\s*blue|eliza|siri|alexa|cortana|watson|assistant\s*&\s*alphago|bert\s*&\s*alphafold)\b/.test(
    low
  );
}

/**
 * Closed-weights families whose internal routing/depth/attention is not officially disclosed.
 * Confirmed exceptions (e.g. gpt-oss, Gemini 1.5 Pro/Flash, GPT-1..3.5, PaLM 2, Qwen2.5-Max)
 * are explicitly excluded.
 */
export function isKnownUndisclosedClosedRow(row: ArchitectureAuditInputRow): boolean {
  if (row.openWeights === true) return false;
  const nameLow = stripEmojiAndTags(
    `${row.displayName || ''} ${row.aaModelName || ''} ${row.apiModelName || ''}`
  ).toLowerCase();
  if (/\bgpt[-\s]?oss\b/.test(nameLow)) return false;
  if (/\bgemini\s*1\.5\s*(pro|flash)\b/.test(nameLow) && !/\b8b\b/.test(nameLow)) return false;
  if (/\b(moe|looped|dense)\b/.test(nameLow)) return false;
  if (/\bdiffusion\b/.test(nameLow) && !/\bgemini\s+diffusion\b/.test(nameLow)) return false;
  if (isLegacyNonLlmName(row.displayName)) return true;

  return (
    /\bclaude\b/.test(nameLow) ||
    /\bgpt[-\s]?(?:4|4o|4\.1|4\.5|[5-7](?:\.\d+)?|ada|marigold|saffron)\b/.test(nameLow) ||
    /\bo[134](?:[-\s]?(?:mini|pro|preview|high|low|medium))?\b/.test(nameLow) ||
    /\bgemini\s*(?:1\.0|1\.5\s*flash[-\s]?8b|[2-5](?:\.\d+)?|helium|hydrogen|carbon)\b/.test(nameLow) ||
    /\bgemini\s+diffusion\b/.test(nameLow) ||
    /\bgrok[-\s]?(?:1\.5|[2-5](?:\.\d+)?)\b/.test(nameLow) ||
    /\bmercury\b/.test(nameLow) ||
    /\bmuse\s+(?:spark|wonder)\b/.test(nameLow) ||
    /\bamazon\s+nova\b|\bnova\s+(?:2(?:\.\d+)?|micro|lite|pro|premier|omni)\b/.test(nameLow) ||
    /\bperplexity\s+sonar\b|\bsonar[-\s]?(?:pro|reasoning|deep)\b/.test(nameLow) ||
    /^(?:bard)\b/.test(stripEmojiAndTags(row.displayName || '').trim().toLowerCase())
  );
}

function isDisclosedRoutingForClosed(row: ArchitectureAuditInputRow): boolean {
  const nameLow = stripEmojiAndTags(`${row.displayName || ''} ${row.aaModelName || ''}`).toLowerCase();
  if (/\bgemini\s*1\.5\s*(pro|flash)\b/.test(nameLow) && !/\b8b\b/.test(nameLow)) return true;
  if (/\bgpt[-\s]?[123](?:\.5)?\b/.test(nameLow) && !/\bgpt[-\s]?4\b/.test(nameLow)) return true;
  if (/\bpalm\s*2\b/.test(nameLow)) return true;
  if (/\bqwen\s*2\.5\s*max\b/.test(nameLow)) return true;
  if (/\bgpt[-\s]?oss\b/.test(nameLow)) return true;
  return false;
}

function splitBareAndDepth(raw: string | undefined): {
  routing: string;
  routingBare: 'Dense' | 'MoE' | '';
  routingIsEst: boolean;
  impliedLooped: boolean;
} {
  const s = (raw || '').trim();
  const low = s.toLowerCase().replace(/[_\s]+/g, '-');
  if (!low) return { routing: '', routingBare: '', routingIsEst: false, impliedLooped: false };
  const routingIsEst = low.endsWith('?');
  const impliedLooped = /loop/.test(low);
  if (low.startsWith('moe')) return { routing: s, routingBare: 'MoE', routingIsEst, impliedLooped };
  if (low.startsWith('dense')) return { routing: s, routingBare: 'Dense', routingIsEst, impliedLooped };
  return { routing: s, routingBare: '', routingIsEst, impliedLooped };
}

function buildContradictionFamilyKey(rawName: string): string {
  let s = stripEmojiAndTags(rawName).toLowerCase().trim();
  s = s.replace(/\([^)]*\)/g, ' ');
  s = s.replace(/\bchatgpt[-\s]*/g, 'gpt ');
  s = s.replace(/\bamazon\s+/g, '');
  s = s.replace(/\b(\d+)\.0\b/g, '$1');
  s = s.replace(
    /\b(?:codex|preview|prev|exp|experimental|instruct|chat|it|thinking|reasoning|instant|new|beta|alpha|latest|high|med|medium|low|fast)\b/g,
    ' '
  );
  s = s.replace(/\s+/g, ' ').trim();
  return s.replace(/[^a-z0-9.]/g, '');
}

/**
 * Checks whether a single row violates commercial LLM era cutoffs.
 * Used both to flag existing Sheet values and to clamp unverified/Gemini guesses.
 */
export function detectEraCutoffViolations(input: {
  releaseDate?: string;
  routing?: '' | ArchitectureRouting | string;
  depth?: '' | ArchitectureDepth | string;
  decoding?: '' | ArchitectureDecoding | string;
  attention?: '' | ArchitectureAttention | string;
  displayName?: string;
}): string[] {
  const rel = normalizeDatePrefix(input.releaseDate);
  if (!rel) return [];
  const nameLow = stripEmojiAndTags(input.displayName || '').toLowerCase();
  const isKnownResearchMoe = /\b(glam|switch|st[-\s]?moe|ernie\s*3\.0)\b/.test(nameLow);
  const issues: string[] = [];

  const r = splitBareAndDepth(input.routing);
  const rVal = r.routingBare;
  if (rVal === 'MoE' && !isKnownResearchMoe) {
    if (rel < ARCHITECTURE_ERA_CUTOFFS.moeClosedEstimate) {
      issues.push('MoE vor 03/2023');
    } else if (!r.routingIsEst && rel < ARCHITECTURE_ERA_CUTOFFS.moeCommercial) {
      issues.push('MoE vor 12/2023');
    }
  }

  const dLow = (input.depth || '').trim().toLowerCase();
  if ((r.impliedLooped || dLow.startsWith('looped')) && rel < ARCHITECTURE_ERA_CUTOFFS.looped) {
    issues.push('Looped vor 2025');
  }

  const decLow = (input.decoding || '').trim().toLowerCase();
  if (
    (decLow.startsWith('diffusion') || decLow.startsWith('hybrid')) &&
    rel < ARCHITECTURE_ERA_CUTOFFS.diffusion
  ) {
    issues.push(decLow.startsWith('hybrid') ? 'Hybrid-Decoding vor 2025' : 'Diffusion vor 2025');
  }

  const attLow = (input.attention || '').trim().toLowerCase();
  if (attLow.startsWith('mla') && rel < ARCHITECTURE_ERA_CUTOFFS.mla) {
    issues.push('MLA vor 05/2024');
  }
  if (
    (attLow.startsWith('linear') || attLow.startsWith('hybrid')) &&
    rel < ARCHITECTURE_ERA_CUTOFFS.linearHybrid &&
    !/\brwkv\b/.test(nameLow)
  ) {
    issues.push('Linear/Hybrid vor 12/2023');
  }
  if (attLow.startsWith('sparse') && rel < ARCHITECTURE_ERA_CUTOFFS.sparse) {
    issues.push('Sparse vor 06/2019');
  }

  return issues;
}

/**
 * Inspects current Sheet entries across all rows to detect:
 * - non-LLM legacy systems with architecture values (e.g. DeepL → MoE)
 * - era-cutoff violations (pre-2023 MoE, pre-2025 Looped/Diffusion, pre-2024-05 MLA, ...)
 * - bare unconfirmed entries on undisclosed closed-weights models
 * - within-family contradictions (e.g. GPT-5.1 vs GPT-5.1 Codex, Claude 3.5 Sonnet Oct vs June, Step 5 vs Preview)
 * - diffusion models labeled AR
 */
export function detectArchitectureAnomalies(
  rows: ArchitectureAuditInputRow[]
): Map<number, ArchitectureAnomaly[]> {
  const map = new Map<number, ArchitectureAnomaly[]>();
  const add = (rowNum: number, anomaly: ArchitectureAnomaly) => {
    const list = map.get(rowNum) || [];
    if (!list.some((a) => a.code === anomaly.code && a.labelDe === anomaly.labelDe)) {
      list.push(anomaly);
      map.set(rowNum, list);
    }
  };

  // Group rows by normalized family+version+tier key for contradiction detection
  const familyGroups = new Map<
    string,
    Array<{ row: ArchitectureAuditInputRow; routingBare: 'Dense' | 'MoE' | ''; depthIsLooped: boolean }>
  >();

  for (const row of rows) {
    const r = splitBareAndDepth(row.currentValue);
    const dRaw = (row.currentDepth || '').trim().toLowerCase();
    const depthIsLooped = r.impliedLooped || dRaw.startsWith('looped');
    const decRaw = (row.currentDecoding || '').trim().toLowerCase();
    const attRaw = (row.currentAttention || '').trim().toLowerCase();
    const hasAnyValue = Boolean(r.routing || dRaw || decRaw || attRaw);

    if (!hasAnyValue) continue;

    // 1. Legacy non-LLM systems with any architecture entry
    if (isLegacyNonLlmName(row.displayName)) {
      add(row.sheetRowNumber, {
        code: 'legacy_non_llm',
        labelDe: 'Kein LLM (sollte leer sein)',
        labelEn: 'Non-LLM system (should be empty)',
      });
      continue;
    }

    // 2. Era-cutoff violations
    const eraIssues = detectEraCutoffViolations({
      releaseDate: row.releaseDate,
      routing: r.routing,
      depth: row.currentDepth,
      decoding: row.currentDecoding,
      attention: row.currentAttention,
      displayName: row.displayName,
    });
    if (eraIssues.length > 0) {
      add(row.sheetRowNumber, {
        code: 'era_cutoff',
        labelDe: `Ära-Cutoff: ${eraIssues.join(', ')}`,
        labelEn: `Era cutoff: ${eraIssues.join(', ')}`,
      });
    }

    // 3. Diffusion mismatch
    const nameLow = stripEmojiAndTags(`${row.displayName || ''} ${row.aaModelName || ''}`).toLowerCase();
    const isDiffName = /diffusion|\bmercury\b|\bllada\b|\bdream[-\s]?\d|diffullm/.test(nameLow);
    if (isDiffName && decRaw && decRaw.startsWith('ar')) {
      add(row.sheetRowNumber, {
        code: 'diffusion_mismatch',
        labelDe: 'Diffusions-LLM als AR markiert',
        labelEn: 'Diffusion LLM marked as AR',
      });
    }

    // 4. Bare unconfirmed guesses on undisclosed closed-weights models
    if (isKnownUndisclosedClosedRow(row) && !isDisclosedRoutingForClosed(row)) {
      const hasBareRouting = Boolean(r.routingBare && !r.routingIsEst);
      const hasBareLooped = Boolean(
        r.impliedLooped || (dRaw.startsWith('looped') && !dRaw.endsWith('?'))
      );
      if (hasBareRouting || hasBareLooped) {
        add(row.sheetRowNumber, {
          code: 'unverified_closed_bare',
          labelDe: hasBareLooped
            ? 'Closed Weights: unbestätigtes Looped ohne ?'
            : 'Closed Weights: unbestätigt ohne ?',
          labelEn: hasBareLooped
            ? 'Closed weights: unverified Looped without ?'
            : 'Closed weights: unverified bare value without ?',
        });
      }
    }

    // 5. Collect for family contradiction checks
    const key = buildContradictionFamilyKey(row.displayName);
    if (key.length >= 4 && (r.routingBare || depthIsLooped)) {
      const list = familyGroups.get(key) || [];
      list.push({ row, routingBare: r.routingBare, depthIsLooped });
      familyGroups.set(key, list);
    }
  }

  for (const entries of familyGroups.values()) {
    if (entries.length < 2) continue;
    const routingSet = new Set(entries.map((e) => e.routingBare).filter(Boolean));
    const hasLooped = entries.some((e) => e.depthIsLooped);
    const hasNonLooped = entries.some((e) => !e.depthIsLooped);

    if (routingSet.size > 1) {
      for (const e of entries) {
        if (!e.routingBare) continue;
        add(e.row.sheetRowNumber, {
          code: 'family_contradiction',
          labelDe: 'Widerspruch innerhalb Modellfamilie (Dense vs. MoE)',
          labelEn: 'Contradiction within model family (Dense vs. MoE)',
        });
      }
    }
    if (hasLooped && hasNonLooped && entries.some((e) => e.row.openWeights === false)) {
      for (const e of entries) {
        add(e.row.sheetRowNumber, {
          code: 'family_contradiction',
          labelDe: 'Widerspruch innerhalb Modellfamilie (Looped vs. Standard)',
          labelEn: 'Contradiction within model family (Looped vs. Standard)',
        });
      }
    }
  }

  // Specific tier inversion check: Nova Micro marked MoE while Nova Lite is Dense
  const novaMicroMoe = rows.filter(
    (r) =>
      /\bnova\s+micro\b/i.test(r.displayName) &&
      splitBareAndDepth(r.currentValue).routingBare === 'MoE' &&
      !splitBareAndDepth(r.currentValue).routingIsEst
  );
  const novaLiteDense = rows.filter(
    (r) =>
      /\bnova\s+lite\b/i.test(r.displayName) &&
      splitBareAndDepth(r.currentValue).routingBare === 'Dense' &&
      !splitBareAndDepth(r.currentValue).routingIsEst
  );
  if (novaMicroMoe.length > 0 && novaLiteDense.length > 0) {
    for (const r of [...novaMicroMoe, ...novaLiteDense]) {
      add(r.sheetRowNumber, {
        code: 'family_contradiction',
        labelDe: 'Widerspruch: kleineres Nova Micro als MoE, Lite als Dense',
        labelEn: 'Contradiction: smaller Nova Micro as MoE, Lite as Dense',
      });
    }
  }

  return map;
}
