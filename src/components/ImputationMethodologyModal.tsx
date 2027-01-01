import React, { useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowRight,
  BookOpen,
  Calculator,
  ChevronDown,
  ChevronRight,
  GraduationCap,
  Layers,
  Microscope,
  Scale,
  ShieldCheck,
  Sigma,
  X,
} from 'lucide-react';
import { useModalDialog } from '../hooks/useModalDialog';
import { Language } from '../utils/i18n';
import type { LoadedDatasets } from '../services/dataService';
import {
  findHistoryRowBounds,
  fitAllLiveImputations,
  FittedArchiveBridge,
  IMPUTATION_VARIABLE_SPECS,
  ImputationVariableKey,
  LiveImputationFits,
  parseSheetIsReasoning,
} from '../services/imputationSetupService';
import { readGlobalTrackedBenchmarkFallback } from '../services/benchmarkMigrationService';

interface ImputationMethodologyModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
  loadedData?: LoadedDatasets | null;
}

type ReadingMode = 'simple' | 'advanced';
type ModalTab = 'overview' | 'formulas' | 'eb';

interface FormulaEntry {
  id: string;
  key: ImputationVariableKey;
  group: 'active' | 'historical';
  numberLabel: string;
  nameDe: string;
  nameEn: string;
  badgeDe: string;
  badgeEn: string;
  qualityTier: 'excellent' | 'good' | 'moderate';
  statsDe: string;
  statsEn: string;
  summaryDe: string;
  summaryEn: string;
  simpleDe: string;
  simpleEn: string;
  chainDe: string[];
  chainEn: string[];
  noteDe?: string;
  noteEn?: string;
}

interface LabEbOffset {
  lab: string;
  offset: number;
  n: number;
  directionDe: string;
  directionEn: string;
}

const CREATOR_DISPLAY_LABELS: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  meta: 'Meta',
  spacexsi: 'xAI / SpaceXSI',
  xai: 'xAI / SpaceXSI',
  deepseek: 'DeepSeek',
  alibaba: 'Alibaba / Qwen',
  'z ai': 'Z.ai / Zhipu',
  'z.ai': 'Z.ai / Zhipu',
  'moonshot ai': 'Moonshot / Kimi',
  moonshot: 'Moonshot / Kimi',
  'thinking machines': 'Thinking Machines',
  mistral: 'Mistral',
  minimax: 'MiniMax',
  nvidia: 'NVIDIA',
  amazon: 'Amazon',
};

function formatCreatorLabel(rawKey: string): string {
  const key = rawKey.trim().toLowerCase();
  if (CREATOR_DISPLAY_LABELS[key]) return CREATOR_DISPLAY_LABELS[key];
  return rawKey
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

function parseCellNum(raw: string | undefined): number | null {
  if (!raw) return null;
  const cleaned = raw.trim().replace(/%/g, '').replace(',', '.');
  if (!cleaned) return null;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function extractVersionTag(text: string | undefined, fallback: string): string {
  if (!text) return fallback;
  const m = text.match(/\bv(\d+(?:\.\d+)*)\b/i);
  return m ? `v${m[1]}` : fallback;
}

function fmtNum(n: number, decimals: number, isDe: boolean): string {
  const s = n.toFixed(decimals);
  return isDe ? s.replace('.', ',') : s;
}

function fmtSigned(n: number, decimals: number, isDe: boolean): string {
  const sign = n >= 0 ? ' + ' : ' − ';
  return `${sign}${fmtNum(Math.abs(n), decimals, isDe)}`;
}

function formatBridgeLine(
  stepNum: number,
  bridge: FittedArchiveBridge,
  minVal: number,
  maxVal: number,
  isDe: boolean
): string {
  const varName = bridge.rescaleIntegrityRaw
    ? `((${bridge.header} + 300) / 4)`
    : bridge.header;
  const quadPart =
    bridge.quad && bridge.quad !== 0
      ? `${fmtSigned(bridge.quad, 5, isDe)} × ${varName}²`
      : '';
  const chainTag = bridge.chainedVia
    ? isDe
      ? ` · verkettet über ${bridge.chainedVia}`
      : ` · chained via ${bridge.chainedVia}`
    : '';
  const stats = `n = ${bridge.n}, R² = ${fmtNum(bridge.r2, 3, isDe)}, MAE = ${fmtNum(bridge.mae, 2, isDe)}${chainTag}`;
  return `${stepNum}. ${isDe ? 'Archiv' : 'Archive'} (${bridge.header}): clamp(${fmtNum(bridge.intercept, 2, isDe)}${fmtSigned(bridge.slope, 4, isDe)} × ${varName}${quadPart}, ${minVal}..${maxVal})  [${stats}]`;
}

function buildLiveStatsSnapshot(loadedData?: LoadedDatasets | null): {
  fits: LiveImputationFits | null;
  isLiveDerived: boolean;
  versions: { iq: string; nh: string; sci: string; vals: string };
  rawCounts: Partial<Record<ImputationVariableKey, number>>;
  integrityCounts: { total: number; pre: number; post: number; byCreator: Record<string, number> };
} {
  const defaultVersions = {
    iq: readGlobalTrackedBenchmarkFallback('aa_iq', 'v5.1.1'),
    nh: readGlobalTrackedBenchmarkFallback('aa_nonHallu', 'v1.1'),
    sci: readGlobalTrackedBenchmarkFallback('aa_science', 'v1.1'),
    vals: readGlobalTrackedBenchmarkFallback('vals', 'v2.3'),
  };
  const rows = loadedData?.rawRows;
  const layout = loadedData?.columnLayout;
  if (!rows || rows.length === 0 || !layout) {
    return {
      fits: null,
      isLiveDerived: false,
      versions: defaultVersions,
      rawCounts: {},
      integrityCounts: { total: 0, pre: 0, post: 0, byCreator: {} },
    };
  }

  const { modelRowNumbers } = findHistoryRowBounds(rows, layout);

  const fits = fitAllLiveImputations(rows, layout, modelRowNumbers);

  // Extract current version tags from Row 33 (Sources & Notes) if available
  const srcRowIdx =
    loadedData.sourcesNotesRow && loadedData.sourcesNotesRow >= 1
      ? loadedData.sourcesNotesRow - 1
      : 32;
  const srcRow = rows[srcRowIdx] ?? [];
  const versions = {
    iq: extractVersionTag(srcRow[layout.colActCodeReason] || srcRow[layout.colActCodeReasonRaw ?? -1], defaultVersions.iq),
    nh: extractVersionTag(srcRow[layout.colNonHallucination] || srcRow[layout.colNonHallucinationRaw ?? -1], defaultVersions.nh),
    sci: extractVersionTag(srcRow[layout.colScienceKnowledge] || srcRow[layout.colScienceKnowledgeRaw ?? -1], defaultVersions.sci),
    vals: extractVersionTag(srcRow[layout.colEconLegal] || srcRow[layout.colEconLegalRaw ?? -1], defaultVersions.vals),
  };

  // Count measured Raw values per benchmark across released models
  const rawCounts: Partial<Record<ImputationVariableKey, number>> = {};
  for (const spec of IMPUTATION_VARIABLE_SPECS) {
    const rawCol = spec.getRawCol(layout);
    if (rawCol === undefined || rawCol < 0) continue;
    let cnt = 0;
    for (const r of modelRowNumbers) {
      if (parseCellNum(rows[r - 1]?.[rawCol]) !== null) cnt += 1;
    }
    rawCounts[spec.key] = cnt;
  }

  // Count Integrity observations (total, non-reasoning, reasoning, and per creator)
  const intRawCol =
    layout.colIntegrityRaw !== layout.colIntegrity ? layout.colIntegrityRaw : undefined;
  const byCreator: Record<string, number> = {};
  let total = 0;
  let pre = 0;
  let post = 0;
  if (intRawCol !== undefined && intRawCol >= 0) {
    for (const r of modelRowNumbers) {
      const row = rows[r - 1];
      if (!row || parseCellNum(row[intRawCol]) === null) continue;
      total += 1;
      const reas =
        layout.colReasoning !== undefined && layout.colReasoning >= 0
          ? parseSheetIsReasoning(row[layout.colReasoning])
          : null;
      const relRaw = layout.colReleaseDate >= 0 ? (row[layout.colReleaseDate] || '').trim() : '';
      const isNonReas =
        reas !== null
          ? !reas
          : Boolean(relRaw && /^\d{4}-\d{2}-\d{2}/.test(relRaw) && relRaw.slice(0, 10) < '2025-04-15');
      if (isNonReas) {
        pre += 1;
      } else {
        post += 1;
        const c =
          layout.colModelCreator >= 0 ? (row[layout.colModelCreator] || '').trim().toLowerCase() : '';
        if (c) byCreator[c] = (byCreator[c] ?? 0) + 1;
      }
    }
  }

  return {
    fits,
    isLiveDerived: true,
    versions,
    rawCounts,
    integrityCounts: { total, pre, post, byCreator },
  };
}

function buildFormulaEntries(
  snapshot: ReturnType<typeof buildLiveStatsSnapshot>,
  isDe: boolean
): FormulaEntry[] {
  const { fits, versions, rawCounts, integrityCounts } = snapshot;
  const bridges = fits?.archiveBridges ?? {};

  const pushBridges = (
    lines: string[],
    key: ImputationVariableKey,
    minVal: number,
    maxVal: number
  ) => {
    const list = bridges[key] ?? [];
    for (const b of list) {
      lines.push(formatBridgeLine(lines.length + 1, b, minVal, maxVal, isDe));
    }
  };

  // #1 IQ
  const iqChainDe: string[] = [`1. Gemessen: IQ Raw (AA Intelligence Index ${versions.iq})`];
  const iqChainEn: string[] = [`1. Measured: IQ Raw (AA Intelligence Index ${versions.iq})`];
  if ((bridges.iq?.length ?? 0) > 0) {
    for (const b of bridges.iq!) {
      iqChainDe.push(formatBridgeLine(iqChainDe.length + 1, b, 1, 95, true));
      iqChainEn.push(formatBridgeLine(iqChainEn.length + 1, b, 1, 95, false));
    }
  } else {
    iqChainDe.push('2. Archiv (IQ v5.0): clamp(-0,49 + 0,9407 × v5.0, 1..95)  [n = 42, R² = 0,997, MAE = 0,65]');
    iqChainDe.push('3. Archiv (IQ v4.3): clamp(2,55 − 0,0729 × v4.3 + 0,01652 × v4.3², 1..95)  [n = 56, R² = 0,944, MAE = 2,48 · verkettet über v5.0]');
    iqChainEn.push('2. Archive (IQ v5.0): clamp(-0.49 + 0.9407 × v5.0, 1..95)  [n = 42, R² = 0.997, MAE = 0.65]');
    iqChainEn.push('3. Archive (IQ v4.3): clamp(2.55 − 0.0729 × v4.3 + 0.01652 × v4.3², 1..95)  [n = 56, R² = 0.944, MAE = 2.48 · chained via v5.0]');
  }
  const iqTopBridge = bridges.iq?.[0];
  const iqSecondBridge = bridges.iq?.[1];
  const iqStatsDe = iqTopBridge
    ? `${rawCounts.iq ? `Raw n = ${rawCounts.iq} · ` : ''}${iqTopBridge.header}: R² = ${fmtNum(iqTopBridge.r2, 3, true)} (MAE ${fmtNum(iqTopBridge.mae, 2, true)})${iqSecondBridge ? ` · ${iqSecondBridge.header}: R² = ${fmtNum(iqSecondBridge.r2, 3, true)} (MAE ${fmtNum(iqSecondBridge.mae, 2, true)})` : ''}`
    : 'v5.0 → v5.1: R² = 0,997 (MAE 0,65) · v4.3 → v5.0 → v5.1 quadratisch: R² = 0,944 (MAE 2,48)';
  const iqStatsEn = iqTopBridge
    ? `${rawCounts.iq ? `Raw n = ${rawCounts.iq} · ` : ''}${iqTopBridge.header}: R² = ${fmtNum(iqTopBridge.r2, 3, false)} (MAE ${fmtNum(iqTopBridge.mae, 2, false)})${iqSecondBridge ? ` · ${iqSecondBridge.header}: R² = ${fmtNum(iqSecondBridge.r2, 3, false)} (MAE ${fmtNum(iqSecondBridge.mae, 2, false)})` : ''}`
    : 'v5.0 → v5.1: R² = 0.997 (MAE 0.65) · v4.3 → v5.0 → v5.1 quadratic: R² = 0.944 (MAE 2.48)';

  // #2 Non-Hallucination-Rate
  const nhChainDe: string[] = [`1. Gemessen: Non-Hallu Raw (AA Omniscience ${versions.nh})`];
  const nhChainEn: string[] = [`1. Measured: Non-Hallu Raw (AA Omniscience ${versions.nh})`];
  if ((bridges.nonHallu?.length ?? 0) > 0) {
    for (const b of bridges.nonHallu!) {
      nhChainDe.push(formatBridgeLine(nhChainDe.length + 1, b, 0, 100, true));
      nhChainEn.push(formatBridgeLine(nhChainEn.length + 1, b, 0, 100, false));
    }
  } else {
    nhChainDe.push('2. Archiv (Non-Hallucination-Rate v1): clamp(3,00 + 0,9477 × v1, 0..100)  [n = 57, R² = 0,798, MAE = 5,28]');
    nhChainEn.push('2. Archive (Non-Hallucination-Rate v1): clamp(3.00 + 0.9477 × v1, 0..100)  [n = 57, R² = 0.798, MAE = 5.28]');
  }
  const nhTop = bridges.nonHallu?.[0];
  const nhStatsDe = nhTop
    ? `${rawCounts.nonHallu ? `Raw n = ${rawCounts.nonHallu} · ` : ''}Archiv ${nhTop.header}: n = ${nhTop.n}, R² = ${fmtNum(nhTop.r2, 3, true)}, MAE = ${fmtNum(nhTop.mae, 2, true)}`
    : 'Archiv v1 → v1.1: n = 57 · R² = 0,798 · MAE 5,28';
  const nhStatsEn = nhTop
    ? `${rawCounts.nonHallu ? `Raw n = ${rawCounts.nonHallu} · ` : ''}Archive ${nhTop.header}: n = ${nhTop.n}, R² = ${fmtNum(nhTop.r2, 3, false)}, MAE = ${fmtNum(nhTop.mae, 2, false)}`
    : 'Archive v1 → v1.1: n = 57 · R² = 0.798 · MAE 5.28';

  // #3 Scientific Knowledge
  const sciFit = fits?.science ?? { iqIntercept: 15.5, iqBetaIq: 0.722, creatorOffsets: [] };
  const sciChainDe: string[] = [`1. Gemessen: Scientific Know Raw (AA Omniscience Accuracy ${versions.sci})`];
  const sciChainEn: string[] = [`1. Measured: Scientific Know Raw (AA Omniscience Accuracy ${versions.sci})`];
  if ((bridges.science?.length ?? 0) > 0) {
    for (const b of bridges.science!) {
      sciChainDe.push(formatBridgeLine(sciChainDe.length + 1, b, 0, 100, true));
      sciChainEn.push(formatBridgeLine(sciChainEn.length + 1, b, 0, 100, false));
    }
  } else {
    sciChainDe.push('2. Archiv (Science Knowledge v1): clamp(-7,15 + 0,7819 × v1, 0..100)  [n = 57, R² = 0,875, MAE = 3,04]');
    sciChainEn.push('2. Archive (Science Knowledge v1): clamp(-7.15 + 0.7819 × v1, 0..100)  [n = 57, R² = 0.875, MAE = 3.04]');
  }
  sciChainDe.push(
    `${sciChainDe.length + 1}. Fallback (IQ + Labor-EB k=3): clamp(${fmtNum(sciFit.iqIntercept, 2, true)}${fmtSigned(sciFit.iqBetaIq, 3, true)} × IQ + LabEB, 0..100)`
  );
  sciChainEn.push(
    `${sciChainEn.length + 1}. Fallback (IQ + Lab EB k=3): clamp(${fmtNum(sciFit.iqIntercept, 2, false)}${fmtSigned(sciFit.iqBetaIq, 3, false)} × IQ + LabEB, 0..100)`
  );
  const sciTop = bridges.science?.[0];
  const sciStatsDe = sciTop
    ? `${rawCounts.science ? `Raw n = ${rawCounts.science} · ` : ''}Archiv ${sciTop.header}: R² = ${fmtNum(sciTop.r2, 3, true)} (MAE ${fmtNum(sciTop.mae, 2, true)}) · Fallback IQ + Labor-EB (k = 3)`
    : 'Archiv v1 → v1.1: R² = 0,875 (MAE 3,04) · Fallback IQ + Labor-EB (k = 3)';
  const sciStatsEn = sciTop
    ? `${rawCounts.science ? `Raw n = ${rawCounts.science} · ` : ''}Archive ${sciTop.header}: R² = ${fmtNum(sciTop.r2, 3, false)} (MAE ${fmtNum(sciTop.mae, 2, false)}) · Fallback IQ + Lab EB (k = 3)`
    : 'Archive v1 → v1.1: R² = 0.875 (MAE 3.04) · Fallback IQ + Lab EB (k = 3)';

  // #4 Integrity & Honesty
  const intFit = fits?.integrity ?? {
    intercept: 61.6,
    betaRelIq: 12.5,
    betaBlind: -36.38,
    betaLogGdpx: 3.95,
    meanLogGdpx: 2.17,
    preMean: 14.6,
    creatorOffsets: [],
  };
  const intChainDe: string[] = ['1. Gemessen (Rohskala −300..+100): clamp((Integrity_Raw + 300) / 4, 0..100)'];
  const intChainEn: string[] = ['1. Measured (raw scale −300..+100): clamp((Integrity_Raw + 300) / 4, 0..100)'];
  pushBridges(intChainDe, 'integrity', 0, 100);
  pushBridges(intChainEn, 'integrity', 0, 100);
  intChainDe.push(
    `${intChainDe.length + 1}. Non-Reasoning (Reasoning = None; Fallback < 15.04.2025): Non-Reasoning-Mittelwert ${fmtNum(intFit.preMean, 1, true)} %`,
    `${intChainDe.length + 2}. Reasoning-Modelle (Reasoning ≠ None): clamp(${fmtNum(intFit.intercept, 2, true)}${fmtSigned(intFit.betaRelIq, 2, true)} × relIQ${fmtSigned(intFit.betaBlind, 2, true)} × Blind${fmtSigned(intFit.betaLogGdpx, 2, true)} × (ln(GDPx_eff) − ${fmtNum(intFit.meanLogGdpx, 2, true)}) + LabEB, 0..100)`
  );
  intChainEn.push(
    `${intChainEn.length + 1}. Non-reasoning (Reasoning = None; fallback < 2025-04-15): non-reasoning mean ${fmtNum(intFit.preMean, 1, false)}%`,
    `${intChainEn.length + 2}. Reasoning models (Reasoning ≠ None): clamp(${fmtNum(intFit.intercept, 2, false)}${fmtSigned(intFit.betaRelIq, 2, false)} × relIQ${fmtSigned(intFit.betaBlind, 2, false)} × Blind${fmtSigned(intFit.betaLogGdpx, 2, false)} × (ln(GDPx_eff) − ${fmtNum(intFit.meanLogGdpx, 2, false)}) + LabEB, 0..100)`
  );
  const intN = integrityCounts.total || 50;
  const intStatsDe = `Raw n = ${intN} (${integrityCounts.pre || 3} Non-Reasoning / ${integrityCounts.post || 47} Reasoning) · Reasoning-Split + rel. IQ + Blind + ln(GDPx_eff) + Labor-EB (k = 2)`;
  const intStatsEn = `Raw n = ${intN} (${integrityCounts.pre || 3} non-reasoning / ${integrityCounts.post || 47} reasoning) · Reasoning split + rel. IQ + Blind + ln(GDPx_eff) + Lab EB (k = 2)`;

  // #5 Diagnostics
  const diagFit = fits?.diagnostics ?? {
    iqSciIntercept: 3.42,
    iqSciBetaIq: 0.541,
    iqSciBetaSci: -0.0012,
    iqIntercept: 3.39,
    iqBetaIq: 0.5402,
    creatorOffsets: [],
  };
  const diagChainDe: string[] = ['1. Gemessen: Diagnostics Raw (AA-MLCR)'];
  const diagChainEn: string[] = ['1. Measured: Diagnostics Raw (AA-MLCR)'];
  pushBridges(diagChainDe, 'diagnostics', 0, 95);
  pushBridges(diagChainEn, 'diagnostics', 0, 95);
  diagChainDe.push(
    `${diagChainDe.length + 1}. IQ + Sci_eff + Labor-EB (k=3): clamp(${fmtNum(diagFit.iqSciIntercept, 2, true)}${fmtSigned(diagFit.iqSciBetaIq, 4, true)} × IQ${fmtSigned(diagFit.iqSciBetaSci, 4, true)} × Sci_eff + LabEB, 0..95)`,
    `${diagChainDe.length + 2}. Nur IQ + Labor-EB (k=3): clamp(${fmtNum(diagFit.iqIntercept, 2, true)}${fmtSigned(diagFit.iqBetaIq, 4, true)} × IQ + LabEB, 0..95)`
  );
  diagChainEn.push(
    `${diagChainEn.length + 1}. IQ + Sci_eff + Lab EB (k=3): clamp(${fmtNum(diagFit.iqSciIntercept, 2, false)}${fmtSigned(diagFit.iqSciBetaIq, 4, false)} × IQ${fmtSigned(diagFit.iqSciBetaSci, 4, false)} × Sci_eff + LabEB, 0..95)`,
    `${diagChainEn.length + 2}. IQ only + Lab EB (k=3): clamp(${fmtNum(diagFit.iqIntercept, 2, false)}${fmtSigned(diagFit.iqBetaIq, 4, false)} × IQ + LabEB, 0..95)`
  );

  // #6 Data Analysis
  const daFit = fits?.dataAnalysis ?? { lnIqIntercept: -27.08, lnIqSlope: 20.222, creatorOffsets: [] };
  const daChainDe: string[] = ['1. Gemessen: Data Analysis Raw (AA Analyst Agent)'];
  const daChainEn: string[] = ['1. Measured: Data Analysis Raw (AA Analyst Agent)'];
  pushBridges(daChainDe, 'dataAnalysis', 1, 95);
  pushBridges(daChainEn, 'dataAnalysis', 1, 95);
  daChainDe.push(
    `${daChainDe.length + 1}. ln(IQ) + Labor-EB (k=4): clamp(${fmtNum(daFit.lnIqIntercept, 2, true)}${fmtSigned(daFit.lnIqSlope, 3, true)} × ln(IQ) + LabEB, 1..95)`
  );
  daChainEn.push(
    `${daChainEn.length + 1}. ln(IQ) + Lab EB (k=4): clamp(${fmtNum(daFit.lnIqIntercept, 2, false)}${fmtSigned(daFit.lnIqSlope, 3, false)} × ln(IQ) + LabEB, 1..95)`
  );

  // #7 GDPx
  const gdpxFit = fits?.gdpx ?? {
    iqSciIntercept: 0.06,
    iqSciBetaIq: 0.0361,
    iqSciBetaSci: 0.0064,
    iqIntercept: 0.146,
    iqBetaIq: 0.0415,
    creatorOffsets: [],
  };
  const gdpxChainDe: string[] = ['1. Gemessen: GDPx Raw (SemiAnalysis GDPx)'];
  const gdpxChainEn: string[] = ['1. Measured: GDPx Raw (SemiAnalysis GDPx)'];
  pushBridges(gdpxChainDe, 'gdpx', 0, 95);
  pushBridges(gdpxChainEn, 'gdpx', 0, 95);
  gdpxChainDe.push(
    `${gdpxChainDe.length + 1}. IQ + Sci_eff + Labor-EB (k=3, Huber): clamp(exp(${fmtNum(gdpxFit.iqSciIntercept, 3, true)}${fmtSigned(gdpxFit.iqSciBetaIq, 4, true)} × IQ${fmtSigned(gdpxFit.iqSciBetaSci, 4, true)} × Sci_eff + LabEB), 0..95)`,
    `${gdpxChainDe.length + 2}. Nur IQ + Labor-EB (k=3, Huber): clamp(exp(${fmtNum(gdpxFit.iqIntercept, 3, true)}${fmtSigned(gdpxFit.iqBetaIq, 4, true)} × IQ + LabEB), 0..95)`
  );
  gdpxChainEn.push(
    `${gdpxChainEn.length + 1}. IQ + Sci_eff + Lab EB (k=3, Huber): clamp(exp(${fmtNum(gdpxFit.iqSciIntercept, 3, false)}${fmtSigned(gdpxFit.iqSciBetaIq, 4, false)} × IQ${fmtSigned(gdpxFit.iqSciBetaSci, 4, false)} × Sci_eff + LabEB), 0..95)`,
    `${gdpxChainEn.length + 2}. IQ only + Lab EB (k=3, Huber): clamp(exp(${fmtNum(gdpxFit.iqIntercept, 3, false)}${fmtSigned(gdpxFit.iqBetaIq, 4, false)} × IQ + LabEB), 0..95)`
  );

  // #8 Vals AI Index
  const valsFit = fits?.vals ?? {
    lnIqSciIntercept: -28.01,
    lnIqSciBetaLnIq: 25.62,
    lnIqSciBetaSci: -0.0961,
    lnIqIntercept: -28.16,
    lnIqSlope: 24.39,
    creatorOffsets: [],
  };
  const valsChainDe: string[] = [`1. Gemessen: Vals Raw (Vals AI Index ${versions.vals})`];
  const valsChainEn: string[] = [`1. Measured: Vals Raw (Vals AI Index ${versions.vals})`];
  if ((bridges.vals?.length ?? 0) > 0) {
    for (const b of bridges.vals!) {
      valsChainDe.push(formatBridgeLine(valsChainDe.length + 1, b, 5, 95, true));
      valsChainEn.push(formatBridgeLine(valsChainEn.length + 1, b, 5, 95, false));
    }
  } else {
    valsChainDe.push(
      '2. Archiv (v2.2): clamp(-0,11 + 1,0058 × v2.2, 5..95)  [n = 31, R² = 1,000, MAE = 0,14]',
      '3. Archiv (v2.1): clamp(0,90 + 1,0337 × v2.1, 5..95)  [n = 14, R² = 0,968, MAE = 1,78]',
      '4. Archiv (v2): clamp(-6,13 + 1,0549 × v2, 5..95)  [n = 39, R² = 0,948, MAE = 2,34 · verkettet über v2.1]',
      '5. Archiv (v1): clamp(-55,16 + 1,5411 × v1, 5..95)  [n = 16, R² = 0,897, MAE = 3,52 · verkettet über v2 → v2.1]'
    );
    valsChainEn.push(
      '2. Archive (v2.2): clamp(-0.11 + 1.0058 × v2.2, 5..95)  [n = 31, R² = 1.000, MAE = 0.14]',
      '3. Archive (v2.1): clamp(0.90 + 1.0337 × v2.1, 5..95)  [n = 14, R² = 0.968, MAE = 1.78]',
      '4. Archive (v2): clamp(-6.13 + 1.0549 × v2, 5..95)  [n = 39, R² = 0.948, MAE = 2.34 · chained via v2.1]',
      '5. Archive (v1): clamp(-55.16 + 1.5411 × v1, 5..95)  [n = 16, R² = 0.897, MAE = 3.52 · chained via v2 → v2.1]'
    );
  }
  valsChainDe.push(
    `${valsChainDe.length + 1}. Fallback ln(IQ) + Sci_eff + Labor-EB (k=3): clamp(${fmtNum(valsFit.lnIqSciIntercept, 2, true)}${fmtSigned(valsFit.lnIqSciBetaLnIq, 2, true)} × ln(IQ)${fmtSigned(valsFit.lnIqSciBetaSci, 4, true)} × Sci_eff + LabEB, 5..95)`,
    `${valsChainDe.length + 2}. Fallback nur ln(IQ) + Labor-EB (k=3): clamp(${fmtNum(valsFit.lnIqIntercept, 2, true)}${fmtSigned(valsFit.lnIqSlope, 2, true)} × ln(IQ) + LabEB, 5..95)`
  );
  valsChainEn.push(
    `${valsChainEn.length + 1}. Fallback ln(IQ) + Sci_eff + Lab EB (k=3): clamp(${fmtNum(valsFit.lnIqSciIntercept, 2, false)}${fmtSigned(valsFit.lnIqSciBetaLnIq, 2, false)} × ln(IQ)${fmtSigned(valsFit.lnIqSciBetaSci, 4, false)} × Sci_eff + LabEB, 5..95)`,
    `${valsChainEn.length + 2}. Fallback ln(IQ) only + Lab EB (k=3): clamp(${fmtNum(valsFit.lnIqIntercept, 2, false)}${fmtSigned(valsFit.lnIqSlope, 2, false)} × ln(IQ) + LabEB, 5..95)`
  );
  const valsBridgeSummaryDe =
    bridges.vals && bridges.vals.length > 0
      ? `${rawCounts.vals ? `Raw n = ${rawCounts.vals} · ` : ''}${bridges.vals.length} Archivbrücken (${bridges.vals.map((b) => b.versionTag).join(' → ')}, R² = ${fmtNum(Math.min(...bridges.vals.map((b) => b.r2)), 2, true)}–${fmtNum(Math.max(...bridges.vals.map((b) => b.r2)), 2, true)}) + Fallback ln(IQ) + Sci_eff + Labor-EB`
      : '4 Archivbrücken (v2.2 → v2.1 → v2 → v1, R² = 0,90–1,00) + Fallback ln(IQ) + Sci_eff + Labor-EB';
  const valsBridgeSummaryEn =
    bridges.vals && bridges.vals.length > 0
      ? `${rawCounts.vals ? `Raw n = ${rawCounts.vals} · ` : ''}${bridges.vals.length} archive bridges (${bridges.vals.map((b) => b.versionTag).join(' → ')}, R² = ${fmtNum(Math.min(...bridges.vals.map((b) => b.r2)), 2, false)}–${fmtNum(Math.max(...bridges.vals.map((b) => b.r2)), 2, false)}) + Fallback ln(IQ) + Sci_eff + Lab EB`
      : '4 archive bridges (v2.2 → v2.1 → v2 → v1, R² = 0.90–1.00) + Fallback ln(IQ) + Sci_eff + Lab EB';

  // #9 Plot Reading (MMMU-Pro)
  const prFit = fits?.plotReadingOld ?? {
    iqSciDaIntercept: -0.073,
    iqSciDaBetaLnIq: 0.2559,
    iqSciDaBetaSci: 0.0119,
    iqSciDaBetaDa: 0.0042,
    iqSciDaBetaReas: 0,
    iqSciIntercept: -0.665,
    iqSciBetaLnIq: 0.3393,
    iqSciBetaSci: 0.0118,
    iqSciBetaReas: 0.484,
    iqIntercept: -0.694,
    iqBetaLnIq: 0.4743,
    iqBetaReas: 0.5421,
    iqOldSciOldIntercept: -1.834,
    iqOldSciOldBetaLnIq: 0.8145,
    iqOldSciOldBetaSci: 0.0046,
    iqOldIntercept: -1.966,
    iqOldBetaLnIq: 0.9278,
    creatorOffsets: [],
  };
  const prChainDe: string[] = [
    '1. Gemessen: Plot Reading Raw (MMMU-Pro) · Text-only (🕶️) = 0 %',
  ];
  const prChainEn: string[] = [
    '1. Measured: Plot Reading Raw (MMMU-Pro) · Text-only (🕶️) = 0%',
  ];
  pushBridges(prChainDe, 'plotReadingOld', 1, 99);
  pushBridges(prChainEn, 'plotReadingOld', 1, 99);
  const prReas1De = prFit.iqSciDaBetaReas
    ? `${fmtSigned(prFit.iqSciDaBetaReas, 4, true)} × Reasoning`
    : '';
  const prReas1En = prFit.iqSciDaBetaReas
    ? `${fmtSigned(prFit.iqSciDaBetaReas, 4, false)} × Reasoning`
    : '';
  const prReas2De = prFit.iqSciBetaReas
    ? `${fmtSigned(prFit.iqSciBetaReas, 4, true)} × Reasoning`
    : '';
  const prReas2En = prFit.iqSciBetaReas
    ? `${fmtSigned(prFit.iqSciBetaReas, 4, false)} × Reasoning`
    : '';
  const prReas3De = prFit.iqBetaReas
    ? `${fmtSigned(prFit.iqBetaReas, 4, true)} × Reasoning`
    : '';
  const prReas3En = prFit.iqBetaReas
    ? `${fmtSigned(prFit.iqBetaReas, 4, false)} × Reasoning`
    : '';
  prChainDe.push(
    `${prChainDe.length + 1}. Logit(ln(IQ) + Sci_eff + DA_eff${prFit.iqSciDaBetaReas ? ' + Reasoning' : ''} + Labor-EB k=3): 100 / (1 + exp(−(${fmtNum(prFit.iqSciDaIntercept, 3, true)}${fmtSigned(prFit.iqSciDaBetaLnIq, 4, true)} × ln(IQ)${fmtSigned(prFit.iqSciDaBetaSci, 4, true)} × Sci_eff${fmtSigned(prFit.iqSciDaBetaDa, 4, true)} × DA_eff${prReas1De} + LabEB)))`,
    `${prChainDe.length + 2}. Logit(ln(IQ) + Sci_eff + Reasoning + Labor-EB k=3): 100 / (1 + exp(−(${fmtNum(prFit.iqSciIntercept, 3, true)}${fmtSigned(prFit.iqSciBetaLnIq, 4, true)} × ln(IQ)${fmtSigned(prFit.iqSciBetaSci, 4, true)} × Sci_eff${prReas2De} + LabEB)))`,
    `${prChainDe.length + 3}. Logit(ln(IQ) + Reasoning + Labor-EB k=3): 100 / (1 + exp(−(${fmtNum(prFit.iqIntercept, 3, true)}${fmtSigned(prFit.iqBetaLnIq, 4, true)} × ln(IQ)${prReas3De} + LabEB)))`
  );
  prChainEn.push(
    `${prChainEn.length + 1}. Logit(ln(IQ) + Sci_eff + DA_eff${prFit.iqSciDaBetaReas ? ' + Reasoning' : ''} + Lab EB k=3): 100 / (1 + exp(−(${fmtNum(prFit.iqSciDaIntercept, 3, false)}${fmtSigned(prFit.iqSciDaBetaLnIq, 4, false)} × ln(IQ)${fmtSigned(prFit.iqSciDaBetaSci, 4, false)} × Sci_eff${fmtSigned(prFit.iqSciDaBetaDa, 4, false)} × DA_eff${prReas1En} + LabEB)))`,
    `${prChainEn.length + 2}. Logit(ln(IQ) + Sci_eff + Reasoning + Lab EB k=3): 100 / (1 + exp(−(${fmtNum(prFit.iqSciIntercept, 3, false)}${fmtSigned(prFit.iqSciBetaLnIq, 4, false)} × ln(IQ)${fmtSigned(prFit.iqSciBetaSci, 4, false)} × Sci_eff${prReas2En} + LabEB)))`,
    `${prChainEn.length + 3}. Logit(ln(IQ) + Reasoning + Lab EB k=3): 100 / (1 + exp(−(${fmtNum(prFit.iqIntercept, 3, false)}${fmtSigned(prFit.iqBetaLnIq, 4, false)} × ln(IQ)${prReas3En} + LabEB)))`
  );

  // #10 SimpleBench
  const sbFit = fits?.trickQuestionsOld ?? {
    iqSciIntercept: -2.389,
    iqSciBetaIq: 0.0285,
    iqSciBetaSci: 0.0431,
    iqSciBetaReas: 0.4446,
    iqIntercept: -1.342,
    iqBetaIq: 0.0442,
    iqBetaReas: 0.8357,
    iqOldIntercept: -4.224,
    iqOldBetaLnIq: 1.418,
    creatorOffsets: [],
  };
  const sbChainDe: string[] = ['1. Gemessen: SimpleBench Raw (Trick Questions)'];
  const sbChainEn: string[] = ['1. Measured: SimpleBench Raw (Trick Questions)'];
  pushBridges(sbChainDe, 'trickQuestionsOld', 1, 99);
  pushBridges(sbChainEn, 'trickQuestionsOld', 1, 99);
  const sbReas1De = sbFit.iqSciBetaReas
    ? `${fmtSigned(sbFit.iqSciBetaReas, 4, true)} × Reasoning`
    : '';
  const sbReas1En = sbFit.iqSciBetaReas
    ? `${fmtSigned(sbFit.iqSciBetaReas, 4, false)} × Reasoning`
    : '';
  const sbReas2De = sbFit.iqBetaReas
    ? `${fmtSigned(sbFit.iqBetaReas, 4, true)} × Reasoning`
    : '';
  const sbReas2En = sbFit.iqBetaReas
    ? `${fmtSigned(sbFit.iqBetaReas, 4, false)} × Reasoning`
    : '';
  sbChainDe.push(
    `${sbChainDe.length + 1}. Logit(IQ + Sci_eff + Reasoning + Labor-EB k=3): 100 / (1 + exp(−(${fmtNum(sbFit.iqSciIntercept, 3, true)}${fmtSigned(sbFit.iqSciBetaIq, 4, true)} × IQ${fmtSigned(sbFit.iqSciBetaSci, 4, true)} × Sci_eff${sbReas1De} + LabEB)))`,
    `${sbChainDe.length + 2}. Logit(IQ + Reasoning + Labor-EB k=3): 100 / (1 + exp(−(${fmtNum(sbFit.iqIntercept, 3, true)}${fmtSigned(sbFit.iqBetaIq, 4, true)} × IQ${sbReas2De} + LabEB)))`
  );
  sbChainEn.push(
    `${sbChainEn.length + 1}. Logit(IQ + Sci_eff + Reasoning + Lab EB k=3): 100 / (1 + exp(−(${fmtNum(sbFit.iqSciIntercept, 3, false)}${fmtSigned(sbFit.iqSciBetaIq, 4, false)} × IQ${fmtSigned(sbFit.iqSciBetaSci, 4, false)} × Sci_eff${sbReas1En} + LabEB)))`,
    `${sbChainEn.length + 2}. Logit(IQ + Reasoning + Lab EB k=3): 100 / (1 + exp(−(${fmtNum(sbFit.iqIntercept, 3, false)}${fmtSigned(sbFit.iqBetaIq, 4, false)} × IQ${sbReas2En} + LabEB)))`
  );

  return [
    {
      id: 'iq',
      key: 'iq',
      group: 'active',
      numberLabel: '#1',
      nameDe: `IQ (AA Intelligence Index ${versions.iq})`,
      nameEn: `IQ (AA Intelligence Index ${versions.iq})`,
      badgeDe: 'R² = 0,94–1,00',
      badgeEn: 'R² = 0.94–1.00',
      qualityTier: 'excellent',
      statsDe: iqStatsDe,
      statsEn: iqStatsEn,
      summaryDe:
        'Live-kalibrierte Versionsbrücken über alle IQ-Archivspalten (neueste Version zuerst; z. B. v5.0 linear und v4.3 quadratisch über v5.0 verkettet). Streng zirkelfrei – liest niemals aus anderen Benchmarks.',
      summaryEn:
        'Live-calibrated version bridges across all IQ archive columns (newest version first; e.g. v5.0 linear and v4.3 quadratic chained via v5.0). Strictly acyclic—never reads from any other benchmark.',
      simpleDe:
        'Fehlt der aktuelle IQ-Test, rechnen wir aus der jeweils neuesten älteren IQ-Version um (wie Noten aus einer früheren Prüfungsordnung). Andere Tests dürfen den IQ nie erraten.',
      simpleEn:
        'If the current IQ test is missing, we convert from the newest older IQ test version—like translating grades across grading scales. Other tests never guess IQ.',
      chainDe: iqChainDe,
      chainEn: iqChainEn,
      noteDe:
        'Da IQ ausschließlich aus IQ-Rohwerten und kalibrierten IQ-Archiven stammt, können alle übrigen 9 Benchmarks den vereinheitlichten IQ-Wert zirkelfrei als Prädiktor nutzen.',
      noteEn:
        'Because IQ depends strictly on IQ Raw and calibrated IQ archives, all other 9 benchmarks can safely use unified IQ as an acyclic predictor.',
    },
    {
      id: 'nonHallu',
      key: 'nonHallu',
      group: 'active',
      numberLabel: '#2',
      nameDe: `Non-Hallucination-Rate (AA Omniscience ${versions.nh})`,
      nameEn: `Non-Hallucination Rate (AA Omniscience ${versions.nh})`,
      badgeDe: 'Nur Archivbrücke',
      badgeEn: 'Archive bridge only',
      qualityTier: 'good',
      statsDe: nhStatsDe,
      statsEn: nhStatsEn,
      summaryDe:
        'Live-kalibrierte lineare Versionsbrücke aus älteren Non-Hallu-Archiven (v1 → v1.1) ohne Fremdprädiktoren; erhält die statistische Unabhängigkeit der Halluzinationsdimension.',
      summaryEn:
        'Live-calibrated linear version bridge from prior Non-Hallu archives (v1 → v1.1) with zero cross-benchmark predictors; preserves statistical independence of the hallucination dimension.',
      simpleDe:
        'Ehrlichkeit wird nie aus dem IQ erraten – kluge Bots können trotzdem viel erfinden. Nur frühere Versionen desselben Ehrlichkeitstests dürfen einspringen.',
      simpleEn:
        'Honesty is never guessed from IQ—smart bots can still fabricate. Only earlier versions of the exact same honesty test may substitute.',
      chainDe: nhChainDe,
      chainEn: nhChainEn,
    },
    {
      id: 'science',
      key: 'science',
      group: 'active',
      numberLabel: '#3',
      nameDe: `Scientific Knowledge (AA Omniscience Accuracy ${versions.sci})`,
      nameEn: `Scientific Knowledge (AA Omniscience Accuracy ${versions.sci})`,
      badgeDe: 'Archiv + Labor-EB',
      badgeEn: 'Archive + Lab EB',
      qualityTier: 'excellent',
      statsDe: sciStatsDe,
      statsEn: sciStatsEn,
      summaryDe:
        'Zweistufig live kalibriert: zuerst die jeweilige Science-Archivbrücke (v1 → v1.1), sonst eine Mixed-Effects-Regression aus vereinheitlichtem IQ + Labor-Empirical-Bayes (k = 3).',
      summaryEn:
        'Two-tier live calibration: first the Science archive bridge (v1 → v1.1), otherwise a mixed-effects regression from unified IQ + Lab Empirical Bayes (k = 3).',
      simpleDe:
        'Fehlt der aktuelle Fachwissen-Test, rechnen wir zuerst aus einer älteren Version desselben Wissenstests um. Gibt es gar keinen Wissenstest, schätzen wir aus IQ und typischer Labor-Stärke.',
      simpleEn:
        'When the current science test is missing, we convert from an earlier version of the same test first. If none exists, we estimate from IQ plus the lab’s typical track record.',
      chainDe: sciChainDe,
      chainEn: sciChainEn,
      noteDe:
        'Wenn andere Benchmarks Science als Prädiktor (Sci_eff) nutzen, verwenden sie ausschließlich Science Raw + kalibrierte Science-Archive (per LET-Block) – niemals den IQ-Fallback.',
      noteEn:
        'Whenever other benchmarks use Science as a predictor (Sci_eff), they read strictly Science Raw + calibrated Science archives (via LET)—never the IQ-imputed fallback.',
    },
    {
      id: 'integrity',
      key: 'integrity',
      group: 'active',
      numberLabel: '#4',
      nameDe: 'Integrity & Honesty (Integrity-Bench)',
      nameEn: 'Integrity & Honesty (Integrity-Bench)',
      badgeDe: 'Reasoning + rel. IQ + EB',
      badgeEn: 'Reasoning + rel. IQ + EB',
      qualityTier: 'good',
      statsDe: intStatsDe,
      statsEn: intStatsEn,
      summaryDe:
        'Live-gefittetes Mixed-Effects-Modell: (a) Rohwert-Reskalierung (Raw + 300)/4, (b) optionale Archivbrücken (automatische Skalenerkennung −300..+100 vs. 0..100), (c) Reasoning-Split (Reasoning = None → Non-Reasoning-Mittel, bei leerer Spalte Fallback < 15.04.2025), (d) Frontier-relativer IQ (IQ / MAXIFS bis Erscheinungsdatum), Blind-Indikator (MMMU-Pro = 0), zentriertes ln(GDPx_eff) und Labor-EB (k = 2).',
      summaryEn:
        'Live-fitted mixed-effects model: (a) raw rescaling (Raw + 300)/4, (b) optional archive bridges (automatic scale detection −300..+100 vs. 0..100), (c) reasoning split (Reasoning = None → non-reasoning mean, date fallback < 2025-04-15 if blank), (d) frontier-relative IQ (IQ / MAXIFS up to release date), blind indicator (MMMU-Pro = 0), centered ln(GDPx_eff), and Lab EB (k = 2).',
      simpleDe:
        'Bei Integrität unterscheiden sich klassische Non-Reasoning-Modelle grundlegend von modernen Reasoning-Modellen. Für Reasoning-Modelle zählen die Labor-„Handschrift“, der Abstand zum damaligen Spitzen-IQ, Bildfähigkeit und – falls gemessen – der anspruchsvolle GDPx-Test.',
      simpleEn:
        'In integrity, classic non-reasoning models behave very differently from reasoning models. For reasoning models we combine the lab’s training signature, distance from the frontier IQ at release, vision capability, and—if measured—the hard GDPx score.',
      chainDe: intChainDe,
      chainEn: intChainEn,
      noteDe:
        'Der GDPx-Term (ln(GDPx_eff) − Mittelwert) ist nur aktiv, wenn GDPx Raw oder ein kalibriertes GDPx-Archiv vorliegt (sonst 0); imputierte GDPx-Werte fließen nie ein.',
      noteEn:
        'The GDPx term (ln(GDPx_eff) − mean) triggers only when GDPx Raw or a calibrated GDPx archive is present (0 otherwise); imputed GDPx values are never fed in.',
    },
    {
      id: 'diagnostics',
      key: 'diagnostics',
      group: 'active',
      numberLabel: '#5',
      nameDe: 'Diagnostics (AA-MLCR)',
      nameEn: 'Diagnostics (AA-MLCR)',
      badgeDe: 'IQ + Sci + Labor-EB',
      badgeEn: 'IQ + Sci + Lab EB',
      qualityTier: 'good',
      statsDe: `${rawCounts.diagnostics ? `Raw n = ${rawCounts.diagnostics} · ` : ''}Archiv + IQ + Sci_eff + Labor-EB (k = 3)`,
      statsEn: `${rawCounts.diagnostics ? `Raw n = ${rawCounts.diagnostics} · ` : ''}Archive + IQ + Sci_eff + Lab EB (k = 3)`,
      summaryDe:
        'Live-gefittete Mixed-Effects-Regression aus vereinheitlichtem IQ, real/archiv-kalibriertem Scientific Knowledge (Sci_eff) und Labor-EB (k = 3), mit Fallback auf IQ + Labor-EB.',
      summaryEn:
        'Live-fitted mixed-effects regression from unified IQ, real/archive-calibrated Scientific Knowledge (Sci_eff), and Lab EB (k = 3), falling back to IQ + Lab EB.',
      simpleDe:
        'Für komplexe medizinische Diagnostik zählen logisches Denken, Fachwissen und Labor-Profil zusammen – fehlt der Test, schätzen wir ihn aus IQ, Fachwissen und Labor-Zuschlag.',
      simpleEn:
        'Long clinical reasoning combines logic, domain knowledge, and lab profile—when missing, we estimate it from IQ, Science Knowledge, and the lab offset.',
      chainDe: diagChainDe,
      chainEn: diagChainEn,
    },
    {
      id: 'dataAnalysis',
      key: 'dataAnalysis',
      group: 'active',
      numberLabel: '#6',
      nameDe: 'Data Analysis (AA Analyst Agent)',
      nameEn: 'Data Analysis (AA Analyst Agent)',
      badgeDe: 'ln(IQ) + Labor-EB',
      badgeEn: 'ln(IQ) + Lab EB',
      qualityTier: 'good',
      statsDe: `${rawCounts.dataAnalysis ? `Raw n = ${rawCounts.dataAnalysis} · ` : ''}Archiv + ln(IQ) + Labor-EB (k = 4)`,
      statsEn: `${rawCounts.dataAnalysis ? `Raw n = ${rawCounts.dataAnalysis} · ` : ''}Archive + ln(IQ) + Lab EB (k = 4)`,
      summaryDe:
        'Logarithmischer Zusammenhang mit vereinheitlichtem IQ (abnehmender Grenzzuwachs im Spitzenbereich) plus geschrumpfte Labor-Zuschläge (k = 4) und automatische Archivbrücken.',
      summaryEn:
        'Logarithmic relationship with unified IQ (diminishing marginal gains at the frontier) plus shrunk lab offsets (k = 4) and automatic archive bridges.',
      simpleDe:
        'Je höher der IQ, desto besser die Datenanalyse – ganz oben flacht der Zugewinn wie bei einer Lernkurve ab, verfeinert um die typische Stärke des jeweiligen Labors.',
      simpleEn:
        'Higher IQ predicts stronger spreadsheet analysis, flattening out at the top like a learning curve, refined with each lab’s empirical offset.',
      chainDe: daChainDe,
      chainEn: daChainEn,
    },
    {
      id: 'gdpx',
      key: 'gdpx',
      group: 'active',
      numberLabel: '#7',
      nameDe: 'Experimenting & Engineering (SemiAnalysis GDPx)',
      nameEn: 'Experimenting & Engineering (SemiAnalysis GDPx)',
      badgeDe: 'EXP · Huber-robust',
      badgeEn: 'EXP · Huber-robust',
      qualityTier: 'good',
      statsDe: `${rawCounts.gdpx ? `Raw n = ${rawCounts.gdpx} · ` : ''}Log-linear EXP(IQ + Sci_eff + Labor-EB k = 3, Huber-IRLS)`,
      statsEn: `${rawCounts.gdpx ? `Raw n = ${rawCounts.gdpx} · ` : ''}Log-linear EXP(IQ + Sci_eff + Lab EB k = 3, Huber-IRLS)`,
      summaryDe:
        'Huber-robustes log-lineares Modell (EXP-Link) aus vereinheitlichtem IQ, real/archiv-kalibriertem Science (Sci_eff) und Labor-EB (k = 3). Verhindert negative Werte bei schwächeren Modellen und bildet den steilen Anstieg an der Spitze realistisch ab.',
      summaryEn:
        'Huber-robust log-linear model (EXP link) from unified IQ, real/archive-calibrated Science (Sci_eff), and Lab EB (k = 3). Guarantees non-negative predictions for weaker models while capturing steep frontier scaling.',
      simpleDe:
        'Der härteste Forschungs- und Ingenieurstest: Schwächere Modelle landen nahe 0 %, erst ab hohem IQ und starkem Fachwissen steigen die Punkte exponentiell an – Ausreißer werden dabei mathematisch abgefedert.',
      simpleEn:
        'The toughest research & engineering exam: weaker models stay near 0%, while top IQ and Science scores climb exponentially—with robust outlier damping.',
      chainDe: gdpxChainDe,
      chainEn: gdpxChainEn,
    },
    {
      id: 'vals',
      key: 'vals',
      group: 'active',
      numberLabel: '#8',
      nameDe: `Economic & Legal Work (Vals AI Index ${versions.vals})`,
      nameEn: `Economic & Legal Work (Vals AI Index ${versions.vals})`,
      badgeDe: 'Multi-Archiv + EB',
      badgeEn: 'Multi-archive + EB',
      qualityTier: 'excellent',
      statsDe: valsBridgeSummaryDe,
      statsEn: valsBridgeSummaryEn,
      summaryDe:
        'Dynamische Multi-Versions-Kalibrierung über sämtliche Vals-Archive (neueste Version zuerst, direkt oder über Zwischenversionen verkettet) – strikt vorrangig vor dem IQ-Fallback. Der Fallback (ln(IQ) + Sci_eff + Labor-EB k = 3) wird auf allen Modellen mit Vals Raw oder kalibriertem Vals-Archiv gemeinsam gefittet.',
      summaryEn:
        'Dynamic multi-version calibration across all Vals archives (newest version first, direct or chained through intermediate versions)—strictly prioritized over IQ. The fallback (ln(IQ) + Sci_eff + Lab EB k = 3) is jointly fitted across all models with Vals Raw or a calibrated Vals archive.',
      simpleDe:
        'Gibt es irgendeine ältere Vals-Version (z. B. v2.2, v2.1, v2 oder v1), rechnen wir zuerst aus der neuesten vorhandenen um – so wird nicht doppelt aus dem IQ geschätzt. Erst ohne jeden Vals-Wert hilft der IQ samt Fachwissen und Labor-Profil aus.',
      simpleEn:
        'If any older Vals version exists (e.g. v2.2, v2.1, v2, or v1), we convert from the newest one first instead of leaning on IQ twice. Only when no Vals score exists at all do IQ, Science, and lab offset step in.',
      chainDe: valsChainDe,
      chainEn: valsChainEn,
      noteDe:
        'Neue Vals-Archive (z. B. künftig v2.3) werden beim Checker-Lauf automatisch erkannt, einsortiert und als neue oberste Brücke in die Formel eingebaut.',
      noteEn:
        'Future Vals archives (e.g. v2.3) are automatically detected, calibrated, and inserted at the top of the priority chain.',
    },
    {
      id: 'plotReading',
      key: 'plotReadingOld',
      group: 'active',
      numberLabel: '#9',
      nameDe: 'Diagrammanalyse (MMMU-Pro · x²/100)',
      nameEn: 'Plot Reading (MMMU-Pro · x²/100)',
      badgeDe: 'Logit + Blind = 0',
      badgeEn: 'Logit + Blind = 0',
      qualityTier: 'excellent',
      statsDe: `${rawCounts.plotReadingOld ? `Raw n = ${rawCounts.plotReadingOld} · ` : ''}Logit(ln(IQ) + Sci_eff + DA_eff + Reasoning + Labor-EB k = 3) · Text-only = 0 %`,
      statsEn: `${rawCounts.plotReadingOld ? `Raw n = ${rawCounts.plotReadingOld} · ` : ''}Logit(ln(IQ) + Sci_eff + DA_eff + Reasoning + Lab EB k = 3) · Text-only = 0%`,
      summaryDe:
        'Aktiver Bild-/Diagramm-Benchmark (Gewicht 1,0×, quadratisch gestreckt via x²/100 in der Finalen Punktzahl). Logit-Mixed-Effects-Kaskade mit ln(IQ), Sci_eff, Data Analysis (DA_eff), Reasoning-Status (Reasoning ≠ None) und Labor-EB (k = 3) für S-Kurven-Sättigung zwischen 0 % und 100 %; reine Textmodelle (🕶️) bleiben strikt bei 0 %.',
      summaryEn:
        'Active vision benchmark (weight 1.0×, quadratically stretched via x²/100 in Final Score). Logit mixed-effects cascade using ln(IQ), Sci_eff, Data Analysis (DA_eff), reasoning status (Reasoning ≠ None), and Lab EB (k = 3) for smooth S-curve saturation within 0–100%; text-only models (🕶️) strictly receive 0%.',
      simpleDe:
        'Diagramm-Lese-Test (im Gesamtwert quadratisch via x²/100 gestreckt, damit Spitzenmodelle besser trennen). Modelle ohne Bildfunktion (🕶️) bekommen konsequent 0 %; für sehende Modelle nutzt die S-Kurven-Schätzung IQ, Fachwissen, Datenanalyse und Reasoning-Fähigkeit.',
      simpleEn:
        'Chart-reading test (quadratically stretched via x²/100 in the Final Score to separate top vision models). Text-only models (🕶️) strictly get 0%; for vision models, an S-curve estimate uses IQ, Science, Data Analysis, and reasoning capability.',
      chainDe: prChainDe,
      chainEn: prChainEn,
      noteDe:
        'In der Finalen Punktzahl wird MMMU-Pro über (x² / 100) gestreckt (ohne −29-Bodenabzug), um die Sättigung im oberen Prozentbereich zu entschärfen. DA_eff und Sci_eff lesen strikt aus Raw + Archiven.',
      noteEn:
        'In the Final Score, MMMU-Pro is quadratically stretched via (x² / 100) without a −29 floor shift to relieve top-end saturation. DA_eff and Sci_eff read strictly from Raw + calibrated archives.',
    },
    {
      id: 'simpleBench',
      key: 'trickQuestionsOld',
      group: 'historical',
      numberLabel: '#10',
      nameDe: 'SimpleBench (Trick Questions · Archiv / OLD)',
      nameEn: 'SimpleBench (Trick Questions · Archive / OLD)',
      badgeDe: 'Logit + Labor-EB',
      badgeEn: 'Logit + Lab EB',
      qualityTier: 'good',
      statsDe: `${rawCounts.trickQuestionsOld ? `Raw n = ${rawCounts.trickQuestionsOld} · ` : ''}Archiv + Logit(IQ + Sci_eff + Reasoning + Labor-EB k = 3)`,
      statsEn: `${rawCounts.trickQuestionsOld ? `Raw n = ${rawCounts.trickQuestionsOld} · ` : ''}Archive + Logit(IQ + Sci_eff + Reasoning + Lab EB k = 3)`,
      summaryDe:
        'Archivierter Benchmark (nur Alte Punktzahl & Zeitreihe). Logit-Mixed-Effects-Modell aus vereinheitlichtem IQ, real/archiv-kalibriertem Science (Sci_eff), Reasoning-Status (Reasoning ≠ None) und Labor-EB (k = 3).',
      summaryEn:
        'Archived benchmark (OLD score & Timeline only). Logit mixed-effects model from unified IQ, real/archive-calibrated Science (Sci_eff), reasoning status (Reasoning ≠ None), and Lab EB (k = 3).',
      simpleDe:
        'Historischer Fangfragen-Test (heute gesättigt, daher nur noch im Archiv). Fehlende Werte werden über eine S-Kurve aus IQ, Fachwissen, Reasoning-Fähigkeit und Labor-Profil geschätzt.',
      simpleEn:
        'Historical trick-question test (now saturated; archive only). Missing scores are estimated via an S-curve from IQ, Science Knowledge, reasoning capability, and lab profile.',
      chainDe: sbChainDe,
      chainEn: sbChainEn,
    },
  ];
}

const FALLBACK_INTEGRITY_LAB_OFFSETS: LabEbOffset[] = [
  { lab: 'Meta', offset: +7.7, n: 5, directionDe: 'Hohe Kalibrierung / überdurchschnittliche Enthaltung', directionEn: 'High calibration / above-average abstention' },
  { lab: 'Anthropic', offset: +4.0, n: 9, directionDe: 'Überdurchschnittliche Integrität / geringe Überkonfidenz', directionEn: 'Above-average integrity / low overconfidence' },
  { lab: 'xAI / SpaceXSI', offset: +2.6, n: 2, directionDe: 'Über Mittelwert (kleine Stichprobe geschrumpft)', directionEn: 'Above mean (small sample shrunk)' },
  { lab: 'DeepSeek', offset: +2.2, n: 2, directionDe: 'Leicht über Mittelwert (kleine Stichprobe geschrumpft)', directionEn: 'Slightly above mean (small sample shrunk)' },
  { lab: 'Moonshot / Kimi', offset: +1.9, n: 1, directionDe: 'n = 1 → stark Richtung 0 geschrumpft', directionEn: 'n = 1 → heavily shrunk toward 0' },
  { lab: 'Thinking Machines', offset: -0.9, n: 1, directionDe: 'n = 1 → stark Richtung 0 geschrumpft', directionEn: 'n = 1 → heavily shrunk toward 0' },
  { lab: 'OpenAI', offset: -2.0, n: 14, directionDe: 'Leicht unter Mittelwert', directionEn: 'Slightly below mean' },
  { lab: 'Z.ai / Zhipu', offset: -4.4, n: 2, directionDe: 'Unterdurchschnittlich (kleine Stichprobe geschrumpft)', directionEn: 'Below mean (small sample shrunk)' },
  { lab: 'Google', offset: -5.1, n: 10, directionDe: 'Erhöhte Überkonfidenz in Messungen', directionEn: 'Elevated overconfidence in measurements' },
  { lab: 'Alibaba / Qwen', offset: -6.0, n: 1, directionDe: 'n = 1 → stark Richtung 0 geschrumpft', directionEn: 'n = 1 → heavily shrunk toward 0' },
];

function describeIntegrityOffset(offset: number, n: number): { de: string; en: string } {
  if (n <= 1) {
    return {
      de: 'n = 1 → stark Richtung 0 geschrumpft',
      en: 'n = 1 → heavily shrunk toward 0',
    };
  }
  const smallSuffixDe = n <= 2 ? ' (kleine Stichprobe geschrumpft)' : '';
  const smallSuffixEn = n <= 2 ? ' (small sample shrunk)' : '';
  if (offset >= 4) {
    return {
      de: `Hohe Kalibrierung / geringe Überkonfidenz${smallSuffixDe}`,
      en: `High calibration / low overconfidence${smallSuffixEn}`,
    };
  }
  if (offset >= 1.5) {
    return {
      de: `Überdurchschnittlich${smallSuffixDe}`,
      en: `Above average${smallSuffixEn}`,
    };
  }
  if (offset > -1.5) {
    return {
      de: `Nahe Gesamtmittel${smallSuffixDe}`,
      en: `Near grand mean${smallSuffixEn}`,
    };
  }
  if (offset > -4) {
    return {
      de: `Leicht unter Mittelwert${smallSuffixDe}`,
      en: `Slightly below mean${smallSuffixEn}`,
    };
  }
  return {
    de: `Erhöhte Überkonfidenz in Messungen${smallSuffixDe}`,
    en: `Elevated overconfidence in measurements${smallSuffixEn}`,
  };
}

export const ImputationMethodologyModal: React.FC<ImputationMethodologyModalProps> = ({
  isOpen,
  onClose,
  lang,
  loadedData,
}) => {
  const isDe = lang === 'de';
  const dialogRef = useRef<HTMLDivElement>(null);
  const [readingMode, setReadingMode] = useState<ReadingMode>('simple');
  const [activeTab, setActiveTab] = useState<ModalTab>('overview');
  const [expandedFormulaIds, setExpandedFormulaIds] = useState<Record<string, boolean>>({
    iq: true,
    integrity: true,
    vals: true,
  });

  useModalDialog(isOpen, onClose, { containerRef: dialogRef });

  const snapshot = useMemo(
    () => (isOpen ? buildLiveStatsSnapshot(loadedData) : null),
    [isOpen, loadedData]
  );

  const formulaEntries = useMemo(
    () => (snapshot ? buildFormulaEntries(snapshot, isDe) : []),
    [snapshot, isDe]
  );

  const liveIntegrityLabOffsets = useMemo<LabEbOffset[]>(() => {
    const offsets = snapshot?.fits?.integrity.creatorOffsets;
    if (!offsets || offsets.length === 0) return FALLBACK_INTEGRITY_LAB_OFFSETS;
    const byCreator = snapshot?.integrityCounts.byCreator ?? {};
    return offsets.map(([creator, offset]) => {
      const n = byCreator[creator.toLowerCase()] ?? 0;
      const desc = describeIntegrityOffset(offset, n);
      return {
        lab: formatCreatorLabel(creator),
        offset,
        n,
        directionDe: desc.de,
        directionEn: desc.en,
      };
    });
  }, [snapshot]);

  if (!isOpen || !snapshot) return null;

  const toggleFormula = (id: string) => {
    setExpandedFormulaIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const activeFormulas = formulaEntries.filter((f) => f.group === 'active');
  const historicalFormulas = formulaEntries.filter((f) => f.group === 'historical');
  const intParams = snapshot.fits?.integrity ?? {
    intercept: 61.6,
    betaRelIq: 12.5,
    betaBlind: -36.38,
    betaLogGdpx: 3.95,
    meanLogGdpx: 2.17,
    preMean: 14.6,
    creatorOffsets: [],
  };
  const { versions } = snapshot;

  const qualityClass = (tier: FormulaEntry['qualityTier']) => {
    if (tier === 'excellent') return 'text-emerald-700 dark:text-emerald-300';
    if (tier === 'good') return 'text-blue-700 dark:text-blue-300';
    return 'text-amber-700 dark:text-amber-300';
  };

  const modalContent = (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-5 bg-slate-950/60 backdrop-blur-xs"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="imputation-methodology-title"
        tabIndex={-1}
        className="w-full max-w-4xl h-[96dvh] sm:h-auto sm:max-h-[92dvh] flex flex-col bg-white dark:bg-slate-900 rounded-t-2xl sm:rounded-xl border-t sm:border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden outline-hidden"
      >
        {/* Header */}
        <div className="px-3.5 sm:px-5 py-3 sm:py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-3 sm:gap-4 shrink-0">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <Sigma className="w-4.5 h-4.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <h2
                id="imputation-methodology-title"
                className="text-base sm:text-lg font-bold text-slate-900 dark:text-white leading-tight"
              >
                {isDe
                  ? 'Imputation, Formeln & Gewichtung'
                  : 'Imputation, Formulas & Weighting'}
              </h2>
            </div>
            <p className="mt-1 text-xs text-slate-600 dark:text-slate-400">
              {readingMode === 'simple'
                ? isDe
                  ? 'Anschauliche Einführung ohne Statistik-Jargon (Psychologie 1. Semester)'
                  : 'Intuitive introduction without statistical jargon (Psych 101)'
                : isDe
                ? 'Live-kalibrierte MAP-Array-Formeln, Versionsbrücken, Labor-Empirical-Bayes und Gewichtung'
                : 'Live-calibrated MAP array formulas, version bridges, Lab Empirical Bayes, and Final Score weighting'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={isDe ? 'Schließen' : 'Close'}
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4.5 h-4.5" />
          </button>
        </div>

        {/* Reading-Level Mode Switcher */}
        <div className="px-3.5 sm:px-5 py-2.5 bg-slate-50 dark:bg-slate-950/60 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
            {isDe ? 'Erklärstil wählen' : 'Explanation level'}
          </span>
          <div
            role="radiogroup"
            aria-label={isDe ? 'Erklärstil' : 'Explanation level'}
            className="flex flex-wrap sm:inline-flex w-full sm:w-auto gap-0.5 p-0.5 rounded-lg bg-slate-200/80 dark:bg-slate-800 border border-slate-300/60 dark:border-slate-700"
          >
            <button
              type="button"
              role="radio"
              aria-checked={readingMode === 'simple'}
              onClick={() => setReadingMode('simple')}
              className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                readingMode === 'simple'
                  ? 'bg-white dark:bg-slate-900 text-blue-700 dark:text-blue-300 shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <GraduationCap className="w-3.5 h-3.5 shrink-0" />
              <span>{isDe ? 'Psychologie 1. Semester' : 'Psych 101 (Simple)'}</span>
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={readingMode === 'advanced'}
              onClick={() => setReadingMode('advanced')}
              className={`flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-md text-xs font-semibold transition-colors cursor-pointer ${
                readingMode === 'advanced'
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-white shadow-2xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
              }`}
            >
              <Microscope className="w-3.5 h-3.5 shrink-0" />
              <span>{isDe ? 'Wissenschaft & Datenanalyse' : 'Scientists & Analysts'}</span>
            </button>
          </div>
        </div>

        {/* Sub-Tabs (Advanced mode only) */}
        {readingMode === 'advanced' && (
          <div className="px-5 pt-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center gap-1 overflow-x-auto no-scrollbar shrink-0 bg-white dark:bg-slate-900">
            {[
              {
                id: 'overview' as ModalTab,
                icon: Layers,
                labelDe: 'Architektur & Gewichtung',
                labelEn: 'Architecture & Weighting',
              },
              {
                id: 'formulas' as ModalTab,
                icon: Calculator,
                labelDe: 'Alle 10 Formeln (Live)',
                labelEn: 'All 10 Formulas (Live)',
              },
              {
                id: 'eb' as ModalTab,
                icon: ShieldCheck,
                labelDe: 'Integrität & Labor-Zuschläge',
                labelEn: 'Integrity & Lab Offsets',
              },
            ].map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActiveTab(tab.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold border-b-2 transition-colors whitespace-nowrap cursor-pointer ${
                    active
                      ? 'border-blue-600 text-blue-700 dark:border-blue-400 dark:text-blue-300'
                      : 'border-transparent text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  <span>{isDe ? tab.labelDe : tab.labelEn}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Scrollable Body */}
        <div className="flex-1 min-h-0 p-3.5 sm:p-5 overflow-y-auto overscroll-contain space-y-5 text-xs sm:text-[13px] leading-relaxed text-slate-700 dark:text-slate-300">
          {/* ================================================================= */}
          {/* MODE A: PSYCHOLOGY 1ST SEMESTER (VISUAL, METAPHORICAL, ZERO JARGON) */}
          {/* ================================================================= */}
          {readingMode === 'simple' && (
            <>
              {/* 1. What does "Imputation" mean? */}
              <section className="p-4 rounded-xl border border-blue-200 dark:border-blue-900/60 bg-blue-50/50 dark:bg-blue-950/20 space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>
                    {isDe
                      ? 'Was bedeutet das Wort „Imputation“ überhaupt?'
                      : 'First things first: What does “Imputation” mean?'}
                  </span>
                </h3>
                <p className="text-slate-800 dark:text-slate-200">
                  {isDe
                    ? 'In der Statistik heißt Imputation ganz einfach: einen fehlenden Messwert fair aus vorhandenen Werten hochrechnen, statt ein leeres Loch in der Tabelle zu lassen.'
                    : 'In statistics, imputation simply means estimating a missing test score fairly from related scores instead of leaving a blank hole in the table.'}
                </p>
                <div className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-blue-200/70 dark:border-blue-900/50 text-slate-700 dark:text-slate-300">
                  <span className="font-semibold text-blue-800 dark:text-blue-300">
                    {isDe ? 'Klausur-Metapher: ' : 'Semester-exam analogy: '}
                  </span>
                  {isDe
                    ? 'Stell dir vor, alle Erstsemester schreiben 9 Prüfungen – darunter die gefürchtete Statistik-Klausur, in der fast alle niedrige Punktzahlen erzielen. Fehlt eine Person genau bei dieser schweren Klausur und wir mitteln einfach ihre 8 leichteren Noten, rutscht sie unfair auf Platz 1. Durch Imputation schätzen wir anhand ihrer anderen, verwandten Noten (oder einer älteren Prüfungs-Version), wo sie voraussichtlich gelandet wäre – und kennzeichnen diesen Wert deutlich als Schätzung.'
                    : 'Imagine every student takes 9 exams—including a brutal Statistics exam where almost everyone scores low. If one student misses that tough exam and we only average their 8 easier grades, they unfairly jump to 1st place. Imputation estimates where they would likely have landed using their related exams (or an earlier version of the same exam)—and marks that grade transparently as an estimate.'}
                </div>
              </section>

              {/* 2. Three simple fairness rules */}
              <section className="space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isDe ? 'Drei goldene Regeln für faire Vergleiche' : 'Three simple rules for fair rankings'}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      {isDe ? 'Regel 1 · Echtheit & Archiv zuerst' : 'Rule 1 · Real & archive first'}
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">
                      {isDe
                        ? 'Wurde ein Test wirklich gemessen, bleibt exakt dieser echte Wert stehen. Gibt es eine ältere Version desselben Tests (z. B. IQ v5.0 oder Vals v2.2), wird immer erst daraus umgerechnet.'
                        : 'Whenever a model actually took a test, the real measured score stays untouched. If an earlier version of the exact same test exists (e.g. IQ v5.0 or Vals v2.2), we always convert from that first.'}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                      {isDe ? 'Regel 2 · Kein Flüsterpost-Effekt' : 'Rule 2 · No telephone game'}
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">
                      {isDe
                        ? 'Eine geratene Note aus einem Fremdtest darf nie die nächste Schätzung speisen. Jede Hochrechnung stützt sich streng auf echte Messwerte oder kalibrierte Vorgängerversionen.'
                        : 'A guessed score from another test never feeds the next estimate. Every prediction relies strictly on real measurements or calibrated prior versions.'}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-amber-700 dark:text-amber-400">
                      {isDe ? 'Regel 3 · Transparenz (z. B. 8/9)' : 'Rule 3 · Transparency (e.g. 8/9)'}
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">
                      {isDe
                        ? 'Im Infokasten siehst du sofort, wie viele der 9 Prüfungen echt gemessen wurden (z. B. 8/9 gemessen vs. 4/9) – und über den Imputations-Regler (0–9) kannst du jederzeit auf reine Messwerte filtern.'
                        : 'Tooltips show immediately how many of the 9 exams were actually measured (e.g. 8/9 vs. 4/9)—and the Imputed stepper (0–9) lets you filter down to strictly measured scores anytime.'}
                    </p>
                  </div>
                </div>
              </section>

              {/* 3. Why IQ, Excel Analyst & Vals count half */}
              <section className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Scale className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    {isDe
                      ? 'Warum zählen IQ, Excel-Analyst und Wirtschaft/Recht (Vals) nur halb (0,5×)?'
                      : 'Why do IQ, Excel Analyst, and Economic/Legal (Vals) count half (0.5×)?'}
                  </span>
                </h3>
                <p>
                  {isDe
                    ? 'Stell dir ein Eignungszeugnis aus 6 eigenständigen Fachprüfungen (inkl. quadratisch gestrecktem Diagrammlesen MMMU-Pro) plus 3 stark miteinander korrelierenden Sammel-/Analyse-Tests (IQ, Excel-Analyst & Vals) vor. Diese drei messen zu einem großen Teil dieselbe „allgemeine Denk- & Analysefähigkeit“ (in der Psychologie der g-Faktor).'
                    : 'Picture a transcript with 6 distinct subject exams (including quadratically stretched chart reading MMMU-Pro) plus 3 strongly correlated general/analysis batteries (IQ, Excel Analyst & Vals). Those three largely measure the same general reasoning ability (what psychology calls the g-factor).'}
                </p>
                <p>
                  {isDe
                    ? 'Würden alle drei voll zählen, hätte allgemeine Rechenpower ein Übergewicht gegenüber Ehrlichkeit, Diagnostik, Forschung oder Bildverstehen. Mit 0,5× für IQ, Excel-Analyst, Vals sowie Integrität beträgt die Gesamtsumme 7,0 – die Rangliste bleibt ausgewogen.'
                    : 'Counting all three at full weight would overweight general intelligence over honesty, diagnostics, research, or vision. Giving 0.5× each to IQ, Excel Analyst, Vals, and Integrity yields a total weight of 7.0, keeping the overall ranking balanced.'}
                </p>
              </section>

              {/* 4. Plain-language table of all 9 tests */}
              <section className="space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isDe
                    ? 'Kurzübersicht: Was passiert, wenn einer der 9 Tests fehlt?'
                    : 'Quick guide: What happens when one of the 9 tests is missing?'}
                </h3>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-3 font-semibold w-44">
                          {isDe ? 'Prüfung / Test' : 'Benchmark'}
                        </th>
                        <th className="py-2 px-3 font-semibold">
                          {isDe ? 'Wie wird eine Lücke überbrückt?' : 'How a missing score is bridged'}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800">
                      {activeFormulas.map((entry) => (
                        <tr key={entry.id} className="bg-white dark:bg-slate-900">
                          <td className="py-2.5 px-3 align-top font-semibold text-slate-900 dark:text-slate-100">
                            <span className="font-mono text-[11px] text-slate-400 mr-1.5">
                              {entry.numberLabel}
                            </span>
                            {isDe ? entry.nameDe.split(' (')[0] : entry.nameEn.split(' (')[0]}
                          </td>
                          <td className="py-2.5 px-3 align-top text-slate-700 dark:text-slate-300">
                            {isDe ? entry.simpleDe : entry.simpleEn}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>

              {/* 5. Lab tendency metaphor */}
              <section className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-1.5">
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  {isDe
                    ? 'Und was sind „Labor-Zuschläge“ (Empirical Bayes)?'
                    : 'And what are “Lab Offsets” (Empirical Bayes)?'}
                </div>
                <p className="text-slate-700 dark:text-slate-300">
                  {isDe
                    ? 'Manche KI-Firmen trainieren ihre Modelle systematisch anders (z. B. vorsichtiger bei Unsicherheit oder stärker in Diagrammen bzw. Tabellen). Wenn ein Labor schon 8–10 Modelle im Test hatte, kennen wir diese Handschrift zuverlässig. Gab es erst 1–2 Modelle, ziehen wir die Schätzung vorsichtig zurück Richtung Durchschnitt – so vermeiden wir vorschnelle Urteile aus einer winzigen Stichprobe.'
                    : 'Some AI labs consistently train models with distinct strengths (e.g. better abstention under uncertainty, or stronger chart/table skills). If a lab has 8–10 tested models, that signature is reliable. With only 1–2 models, we shrink the offset cautiously back toward the overall average to avoid overreacting to tiny samples.'}
                </p>
              </section>

              {/* Switch CTA */}
              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => setReadingMode('advanced')}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold text-blue-700 dark:text-blue-300 border border-blue-200 dark:border-blue-800 bg-blue-50/60 dark:bg-blue-950/30 hover:bg-blue-100/70 dark:hover:bg-blue-950/50 transition-colors cursor-pointer"
                >
                  <Microscope className="w-3.5 h-3.5" />
                  <span>
                    {isDe
                      ? 'Exakte Live-Formeln, Versionsbrücken & Labor-EB im Wissenschafts-Modus ansehen'
                      : 'View exact live formulas, version bridges & Lab EB in Scientist mode'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          )}

          {/* ================================================================= */}
          {/* MODE B: ADVANCED (SCIENTISTS & ANALYSTS — LIVE-SYNCED & EXACT)    */}
          {/* ================================================================= */}
          {readingMode === 'advanced' && activeTab === 'overview' && (
            <>
              {/* 1. Objective & Bias */}
              <section className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isDe ? 'Zweck & automatisches Live-Fitting' : 'Purpose & Automatic Live Fitting'}
                </h3>
                <p>
                  {isDe
                    ? 'Nicht jedes Modell liegt in allen neun Benchmarks gemessen vor. Unimputierte Zeilenmittel verzerren den Gesamtrang systematisch: Fehlt ein Benchmark mit niedrigem Skalenmittel (z. B. GDPx, typisch 2–25 %), steigt der Durchschnitt der verbleibenden Werte künstlich. Alle Regressionskoeffizienten, Versionsbrücken und Labor-Empirical-Bayes-Zuschläge werden automatisch live aus den aktuellen Roh- und Archivdaten des Google Sheets neu geschätzt.'
                    : 'Not every model has measured scores across all nine benchmarks. Unimputed row averages introduce selection bias: omitting a low-mean benchmark (e.g. GDPx, typically 2–25%) inflates the mean of remaining columns. All regression coefficients, version bridges, and Lab Empirical Bayes offsets are automatically re-fitted live from the Google Sheet’s raw and archive data.'}
                </p>
              </section>

              {/* 2. 3-Column Sheet Architecture + Archive Bridges */}
              <section className="space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isDe
                    ? '3-Spalten-Architektur, Archivbrücken & MAP-Array-Formeln'
                    : '3-Column Architecture, Archive Bridges & MAP Array Formulas'}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      {isDe ? '1. Raw- & Archiv-Spalten' : '1. Raw & Archive Columns'}
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">
                      {isDe
                        ? 'Enthalten ausschließlich gemessene Prüfstandswerte der aktuellen Version (Raw) sowie früherer Versionen (z. B. IQ v5.0 / v4.3, Vals v2.2–v1).'
                        : 'Store measured scores only for the active version (Raw) plus prior benchmark versions (e.g. IQ v5.0 / v4.3, Vals v2.2–v1).'}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                      {isDe ? '2. Imp-Spalte (MAP)' : '2. Imp Column (MAP)'}
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">
                      {isDe
                        ? 'Eine MAP-Array-Formel in der Kopfzeile prüft kaskadiert: Raw → kalibrierte Archivbrücken (direkt oder verkettet) → Mixed-Effects-Schätzung.'
                        : 'A single header MAP array formula evaluates in cascade: Raw → calibrated archive bridges (direct or chained) → mixed-effects regression.'}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      {isDe ? '3. Aktive Spalte (Live)' : '3. Active Column (Live)'}
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">
                      {isDe
                        ? 'Eingangswert für Diagramme und Finale Punktzahl. Per Imputations-Regler (0–9) lässt sich jederzeit auf reine Messwerte filtern.'
                        : 'Active input for charts and Final Score. The Imputed stepper (0–9) filters down to strictly measured scores anytime.'}
                    </p>
                  </div>
                </div>
                <div className="p-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 text-[12px] text-slate-600 dark:text-slate-400 space-y-1">
                  <div>
                    <strong className="text-slate-800 dark:text-slate-200">
                      {isDe ? 'Streng azyklischer Prädiktorgraph: ' : 'Strictly acyclic predictor DAG: '}
                    </strong>
                    {isDe
                      ? 'IQ liest ausschließlich aus IQ Raw und kalibrierten IQ-Archiven (keinerlei Fremdbenchmarks) → dadurch können alle übrigen 9 Benchmarks den vereinheitlichten IQ zirkelfrei als Prädiktor nutzen.'
                      : 'IQ reads strictly from IQ Raw and calibrated IQ archives (zero cross-benchmark inputs) → all other 9 benchmarks safely use unified IQ without circularity.'}
                  </div>
                  <div>
                    <strong className="text-slate-800 dark:text-slate-200">
                      {isDe ? 'Roh-/Archiv-Bindung bei Zweitprädiktoren: ' : 'Raw/Archive-only cross-predictors: '}
                    </strong>
                    {isDe
                      ? 'Science (Sci_eff), Data Analysis (DA_eff) und GDPx (GDPx_eff) werden als Zweitprädiktoren per LET(...) ausschließlich aus Raw + kalibrierten Archiven gebildet – niemals aus quer-imputierten Spalten. Zukunftseinträge (🔮) bleiben ausgenommen.'
                      : 'When used as cross-predictors, Science (Sci_eff), Data Analysis (DA_eff), and GDPx (GDPx_eff) are bound via LET(...) strictly from Raw + calibrated archives—never cross-imputed columns. Rumored future entries (🔮) are excluded.'}
                  </div>
                </div>
              </section>

              {/* 3. Final Score Weighting */}
              <section className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Scale className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                  <span>
                    {isDe
                      ? 'Standardgewichtung (Finale Punktzahl · 9 Benchmarks)'
                      : 'Default Weighting (Final Score · 9 Benchmarks)'}
                  </span>
                </h3>
                <p>
                  {isDe
                    ? `Fünf spezifische Benchmarks zählen jeweils 1,0× (inkl. quadratisch gestrecktem MMMU-Pro via x²/100), während Integrität sowie die drei hoch korrelierten Meta-/Analyse-Indizes IQ (AA-II ${versions.iq}), Data Analysis (AA Analyst Agent) und Economic & Legal Work (Vals ${versions.vals}) jeweils 0,5× eingehen. Das Gesamtgewicht beträgt 7,0.`
                    : `Five domain-specific benchmarks carry weight 1.0× each (including quadratically stretched MMMU-Pro via x²/100), while Integrity and the three tightly correlated meta/analysis indices IQ (AA-II ${versions.iq}), Data Analysis (AA Analyst Agent), and Economic & Legal Work (Vals ${versions.vals}) carry 0.5× each. Total weight sums to 7.0.`}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 font-mono text-[11px] leading-relaxed tabular-nums">
                    <div className="font-sans font-semibold text-slate-900 dark:text-white mb-1">
                      {isDe ? 'Finale Punktzahl (Gewichtssumme = 7,0)' : 'Final Score (weight sum = 7.0)'}
                    </div>
                    <div className="text-slate-700 dark:text-slate-300">
                      (0,5·IQ + NonHallu + Sci + 0,5·Integ + Diag + 0,5·Data + GDPx + 0,5·Vals + MMMU²/100) / 7,0
                    </div>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 font-mono text-[11px] leading-relaxed tabular-nums">
                    <div className="font-sans font-semibold text-slate-900 dark:text-white mb-1">
                      {isDe ? 'MMMU-Pro Streckung (kein Bodenabzug)' : 'MMMU-Pro Stretching (no floor shift)'}
                    </div>
                    <div className="text-slate-700 dark:text-slate-300">
                      f(x) = x² / 100 · (50 % → 25, 80 % → 64, 90 % → 81, 🕶️ 0 % → 0)
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] tabular-nums">
                  <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                    <div className="text-slate-500 dark:text-slate-400">
                      {isDe ? 'Wahrheit (NH + 0,5·Int)' : 'Truth (NH + 0.5·Int)'}
                    </div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      1,5 / 7,0 = 21,4 %
                    </div>
                  </div>
                  <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                    <div className="text-slate-500 dark:text-slate-400">
                      {isDe ? 'Fach-Tests (4×1)' : 'Domain (4×1)'}
                    </div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      4 / 7,0 = 57,1 %
                    </div>
                  </div>
                  <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                    <div className="text-slate-500 dark:text-slate-400">
                      {isDe ? 'Meta/Excel (3×0,5)' : 'Meta/Excel (3×0.5)'}
                    </div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      1,5 / 7,0 = 21,4 %
                    </div>
                  </div>
                  <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                    <div className="text-slate-500 dark:text-slate-400">
                      {isDe ? 'Messabdeckung' : 'Coverage'}
                    </div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      {isDe ? 'In Kurzinfo (X/9)' : 'In tooltip (X/9)'}
                    </div>
                  </div>
                </div>
              </section>
            </>
          )}

          {readingMode === 'advanced' && activeTab === 'formulas' && (
            <>
              <div className="text-[12px] text-slate-600 dark:text-slate-400">
                {isDe
                  ? 'Alle angezeigten Koeffizienten und Archivbrücken werden direkt aus dem geladenen Sheet berechnet (1:1-Parität mit den MAP-Formeln). Jede Kaskade bricht beim ersten vorhandenen Mess- oder Archivwert ab; künftige Archivspalten werden automatisch erkannt und ergänzt.'
                  : 'All displayed coefficients and archive bridges are computed directly from the loaded Sheet (1:1 parity with the MAP formulas). Each cascade stops at the first available raw or archive value; future archive columns are detected and integrated automatically.'}
              </div>

              <div className="space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isDe ? 'Aktive 9 Benchmarks (Finale Punktzahl)' : 'Active 9 Benchmarks (Final Score)'}
                </h3>
                {activeFormulas.map((entry) => {
                  const isExpanded = Boolean(expandedFormulaIds[entry.id]);
                  return (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleFormula(entry.id)}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                          <span className="font-mono text-[11px] font-bold text-slate-400 shrink-0">
                            {entry.numberLabel}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white truncate">
                            {isDe ? entry.nameDe : entry.nameEn}
                          </span>
                        </div>
                        <span
                          className={`text-[11px] font-mono font-semibold shrink-0 tabular-nums ${qualityClass(
                            entry.qualityTier
                          )}`}
                        >
                          {isDe ? entry.badgeDe : entry.badgeEn}
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="px-4 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2 bg-slate-50/40 dark:bg-slate-950/30">
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {isDe ? entry.statsDe : entry.statsEn}
                          </div>
                          <p className="text-slate-700 dark:text-slate-300">
                            {isDe ? entry.summaryDe : entry.summaryEn}
                          </p>
                          <div className="p-2.5 rounded-lg bg-slate-900 dark:bg-slate-950 text-slate-100 font-mono text-[11px] space-y-1 overflow-x-auto tabular-nums">
                            {(isDe ? entry.chainDe : entry.chainEn).map((line, i) => (
                              <div key={i} className="whitespace-nowrap">
                                {line}
                              </div>
                            ))}
                          </div>
                          {(entry.noteDe || entry.noteEn) && (
                            <p className="text-[11px] text-slate-600 dark:text-slate-400">
                              {isDe ? entry.noteDe : entry.noteEn}
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <div className="space-y-2 pt-1">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isDe ? 'Archivierter Benchmark (nur OLD & Zeitreihe)' : 'Archived Benchmark (OLD & Timeline only)'}
                </h3>
                {historicalFormulas.map((entry) => {
                  const isExpanded = Boolean(expandedFormulaIds[entry.id]);
                  return (
                    <div
                      key={entry.id}
                      className="rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => toggleFormula(entry.id)}
                        className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-left hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          {isExpanded ? (
                            <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
                          ) : (
                            <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                          )}
                          <span className="font-mono text-[11px] font-bold text-slate-400 shrink-0">
                            {entry.numberLabel}
                          </span>
                          <span className="font-semibold text-slate-900 dark:text-white truncate">
                            {isDe ? entry.nameDe : entry.nameEn}
                          </span>
                        </div>
                        <span
                          className={`text-[11px] font-mono font-semibold shrink-0 tabular-nums ${qualityClass(
                            entry.qualityTier
                          )}`}
                        >
                          {isDe ? entry.badgeDe : entry.badgeEn}
                        </span>
                      </button>

                      {isExpanded && (
                        <div className="px-4 pb-3.5 pt-2 border-t border-slate-100 dark:border-slate-800 space-y-2 bg-slate-50/40 dark:bg-slate-950/30">
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">
                            {isDe ? entry.statsDe : entry.statsEn}
                          </div>
                          <p className="text-slate-700 dark:text-slate-300">
                            {isDe ? entry.summaryDe : entry.summaryEn}
                          </p>
                          <div className="p-2.5 rounded-lg bg-slate-900 dark:bg-slate-950 text-slate-100 font-mono text-[11px] space-y-1 overflow-x-auto tabular-nums">
                            {(isDe ? entry.chainDe : entry.chainEn).map((line, i) => (
                              <div key={i} className="whitespace-nowrap">
                                {line}
                              </div>
                            ))}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </>
          )}

          {readingMode === 'advanced' && activeTab === 'eb' && (
            <>
              <section className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isDe
                    ? 'Integrity-Bench: Reasoning-Split, Frontier-rel. IQ, ln(GDPx) & Labor-EB (k = 2)'
                    : 'Integrity-Bench: Reasoning Split, Frontier-Relative IQ, ln(GDPx) & Lab EB (k = 2)'}
                </h3>
                <p>
                  {isDe
                    ? 'In Integrity-Bench hängt die Leistung stark davon ab, ob ein Modell Reasoning beherrscht, sowie vom Post-Training des Labors und dem Abstand zum damaligen Frontier-IQ. Das live-gefittete Mixed-Effects-Modell zerlegt fehlende Werte in fünf Komponenten:'
                    : 'Integrity-Bench performance depends strongly on whether a model uses reasoning, plus lab-specific post-training and distance from the frontier IQ at release. The live-fitted mixed-effects model decomposes missing values into five components:'}
                </p>
                <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300 tabular-nums">
                  <li>
                    <strong>{isDe ? 'Reasoning-Split (Reasoning = None):' : 'Reasoning split (Reasoning = None):'}</strong>{' '}
                    {isDe
                      ? `Non-Reasoning-Modelle (sowie unmarkierte Modelle vor 15.04.2025 als Fallback) erhalten das Non-Reasoning-Mittel (${fmtNum(intParams.preMean, 1, true)} %); Reasoning-Modelle nutzen den Basiswert ${fmtNum(intParams.intercept, 1, true)} %.`
                      : `Non-reasoning models (plus unmarked pre-2025-04-15 models as fallback) receive the non-reasoning mean (${fmtNum(intParams.preMean, 1, false)}%); reasoning models use intercept ${fmtNum(intParams.intercept, 1, false)}%.`}
                  </li>
                  <li>
                    <strong>{isDe ? 'Frontier-relativer IQ:' : 'Frontier-relative IQ:'}</strong>{' '}
                    {isDe
                      ? `${fmtSigned(intParams.betaRelIq, 2, true)} × (IQ / MAXIFS(IQ, Datum ≤ Erscheinungsdatum)) – misst, wie nah ein Modell am jeweiligen Stand der Technik lag.`
                      : `${fmtSigned(intParams.betaRelIq, 2, false)} × (IQ / MAXIFS(IQ, Date ≤ ReleaseDate)) — captures how close a model was to the frontier at release.`}
                  </li>
                  <li>
                    <strong>{isDe ? 'Modalität (Text-only / Blind):' : 'Modality (Text-only / Blind):'}</strong>{' '}
                    {isDe
                      ? `${fmtNum(intParams.betaBlind, 2, true)} Pkt. für reine Textmodelle ohne Bildfunktion (MMMU-Pro = 0).`
                      : `${fmtNum(intParams.betaBlind, 2, false)} pts for text-only models without vision (MMMU-Pro = 0).`}
                  </li>
                  <li>
                    <strong>{isDe ? 'Zentriertes ln(GDPx_eff):' : 'Centered ln(GDPx_eff):'}</strong>{' '}
                    {isDe
                      ? `${fmtSigned(intParams.betaLogGdpx, 2, true)} × (ln(GDPx_eff) − ${fmtNum(intParams.meanLogGdpx, 2, true)}), ausschließlich aktiv bei gemessenem GDPx Raw oder kalibriertem GDPx-Archiv (sonst 0).`
                      : `${fmtSigned(intParams.betaLogGdpx, 2, false)} × (ln(GDPx_eff) − ${fmtNum(intParams.meanLogGdpx, 2, false)}), active strictly when GDPx Raw or a calibrated GDPx archive exists (0 otherwise).`}
                  </li>
                  <li>
                    <strong>{isDe ? 'Labor-Zuschlag (Empirical Bayes / Ridge-BLUP):' : 'Lab offset (Empirical Bayes / Ridge-BLUP):'}</strong>{' '}
                    {isDe
                      ? 'Abweichung je Anbieter, geschrumpft über n / (n + 2). Kleine Stichproben (n = 1–2) werden Richtung 0 regularisiert.'
                      : 'Per-lab residual shrunk via n / (n + 2). Small samples (n = 1–2) regularize toward 0.'}
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isDe
                    ? `Aktuelle Labor-Zuschläge für Reasoning-Modelle (n = ${snapshot.integrityCounts.post || 47} Messungen${snapshot.isLiveDerived ? ' · Live aus Sheet' : ''})`
                    : `Current Lab Offsets for Reasoning Models (n = ${snapshot.integrityCounts.post || 47} Measurements${snapshot.isLiveDerived ? ' · Live from Sheet' : ''})`}
                </h3>
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
                        <th className="py-2 px-3 font-semibold">{isDe ? 'Labor' : 'Lab'}</th>
                        <th className="py-2 px-3 font-semibold text-right">{isDe ? 'Zuschlag' : 'Offset'}</th>
                        <th className="py-2 px-3 font-semibold text-right">n</th>
                        <th className="py-2 px-3 font-semibold">{isDe ? 'Einordnung' : 'Interpretation'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200/70 dark:divide-slate-800 tabular-nums">
                      {liveIntegrityLabOffsets.map((row) => {
                        const sign = row.offset > 0 ? '+' : '';
                        const colorCls =
                          row.offset >= 2
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : row.offset <= -4
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-slate-700 dark:text-slate-300';
                        return (
                          <tr key={row.lab} className="bg-white dark:bg-slate-900">
                            <td className="py-2 px-3 font-semibold text-slate-900 dark:text-white">
                              {row.lab}
                            </td>
                            <td className={`py-2 px-3 text-right font-mono font-semibold ${colorCls}`}>
                              {sign}
                              {row.offset.toFixed(1).replace('.', isDe ? ',' : '.')}
                            </td>
                            <td className="py-2 px-3 text-right font-mono text-slate-500 dark:text-slate-400">
                              {row.n > 0 ? row.n : '–'}
                            </td>
                            <td className="py-2 px-3 text-slate-600 dark:text-slate-400">
                              {isDe ? row.directionDe : row.directionEn}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  {isDe
                    ? 'Nicht gelistete Labore erhalten Zuschlag 0,0 (Rückfall auf das Gesamtmittel). Auch die übrigen Benchmarks (Science, Diagnostics, Data Analysis, GDPx, Vals, MMMU-Pro, SimpleBench) nutzen analoge live-gefittete Labor-EB-Zuschläge.'
                    : 'Unlisted labs default to offset 0.0 (grand mean fallback). The other benchmarks (Science, Diagnostics, Data Analysis, GDPx, Vals, MMMU-Pro, SimpleBench) apply analogous live-fitted Lab EB offsets.'}
                </p>
              </section>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-3.5 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {isDe
              ? 'Alle Formeln lassen sich im Checker → Imputations-Prüfer direkt mit dem Google Sheet abgleichen.'
              : 'All formulas can be verified and synced with Google Sheets via Checker → Imputation Audit.'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto px-3.5 py-2 sm:py-1.5 rounded-lg text-xs font-semibold bg-slate-900 hover:bg-slate-800 dark:bg-slate-100 dark:hover:bg-white text-white dark:text-slate-900 transition-colors cursor-pointer shrink-0"
          >
            {isDe ? 'Schließen' : 'Close'}
          </button>
        </div>
      </div>
    </div>
  );

  return typeof document !== 'undefined' ? createPortal(modalContent, document.body) : modalContent;
};
