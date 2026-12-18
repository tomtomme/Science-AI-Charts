import React, { useRef, useState } from 'react';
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

interface ImputationMethodologyModalProps {
  isOpen: boolean;
  onClose: () => void;
  lang: Language;
}

type ReadingMode = 'simple' | 'advanced';
type ModalTab = 'overview' | 'formulas' | 'eb';

interface FormulaEntry {
  id: string;
  group: 'active' | 'historical';
  numberLabel: string;
  nameDe: string;
  nameEn: string;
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

const FORMULA_ENTRIES: FormulaEntry[] = [
  {
    id: 'iq',
    group: 'active',
    numberLabel: '#1',
    nameDe: 'IQ (AA Intelligence Index v5)',
    nameEn: 'IQ (AA Intelligence Index v5)',
    qualityTier: 'excellent',
    statsDe: 'n = 59 · LOOCV R² = 0,94 · MAE 2,8',
    statsEn: 'n = 59 · LOOCV R² = 0.94 · MAE 2.8',
    summaryDe:
      'Quadratische Kalibrierung fehlender v5-Werte aus dem Vorgängerindex AA IQ (v3/v4).',
    summaryEn:
      'Quadratic calibration of missing v5 scores from the legacy AA IQ index (v3/v4).',
    simpleDe:
      'Fehlt der neue IQ-Test, wird er aus dem älteren IQ-Test umgerechnet (wie Noten aus einer alten in eine neue Prüfungsordnung).',
    simpleEn:
      'If the new IQ test is missing, we convert from the older IQ test version—like translating grades between grading scales.',
    chainDe: [
      '1. Gemessen: IQ Raw (AA Intelligence Index v5)',
      '2. Ausweichstufe (IQ old): clamp(1,63 + 0,07 × IQ_old + 0,015 × IQ_old², 1..95)',
    ],
    chainEn: [
      '1. Measured: IQ Raw (AA Intelligence Index v5)',
      '2. Fallback (IQ old): clamp(1.63 + 0.07 × IQ_old + 0.015 × IQ_old², 1..95)',
    ],
  },
  {
    id: 'nonHallu',
    group: 'active',
    numberLabel: '#2',
    nameDe: 'Non-Hallucination-Rate (AA Omniscience v1.1)',
    nameEn: 'Non-Hallucination Rate (AA Omniscience v1.1)',
    qualityTier: 'excellent',
    statsDe: 'n = 59 · LOOCV R² = 0,95 · MAE 3,9',
    statsEn: 'n = 59 · LOOCV R² = 0.95 · MAE 3.9',
    summaryDe:
      'Lineare Versionskalibrierung (v1.0 → v1.1) ohne Fremdprädiktoren; erhält die statistische Unabhängigkeit der Halluzinationsdimension.',
    summaryEn:
      'Linear version calibration (v1.0 → v1.1) without cross-benchmark predictors; preserves independence of the hallucination dimension.',
    simpleDe:
      'Ehrlichkeit wird nie aus dem IQ erraten – kluge Bots können trotzdem viel erfinden. Nur die Vorgängerversion desselben Ehrlichkeitstests darf einspringen.',
    simpleEn:
      'Honesty is never guessed from IQ—smart bots can still fabricate. Only the earlier version of the exact same honesty test may substitute.',
    chainDe: [
      '1. Gemessen: Non-Hallu Raw (v1.1)',
      '2. Ausweichstufe (Non-Hallu old): clamp(0,3 + 1,032 × NH_old, 0..100)',
    ],
    chainEn: [
      '1. Measured: Non-Hallu Raw (v1.1)',
      '2. Fallback (Non-Hallu old): clamp(0.3 + 1.032 × NH_old, 0..100)',
    ],
  },
  {
    id: 'science',
    group: 'active',
    numberLabel: '#3',
    nameDe: 'Scientific Knowledge (AA Omniscience Accuracy v1.1)',
    nameEn: 'Scientific Knowledge (AA Omniscience Accuracy v1.1)',
    qualityTier: 'excellent',
    statsDe: 'n = 59 · LOOCV R² = 0,92 · MAE 2,7',
    statsEn: 'n = 59 · LOOCV R² = 0.92 · MAE 2.7',
    summaryDe:
      'Regression aus der Vorgängerversion (Science old) in Kombination mit IQ Raw bzw. IQ old.',
    summaryEn:
      'Regression from the legacy version (Science old) combined with IQ Raw or IQ old.',
    simpleDe:
      'Fehlt der aktuelle Fachwissen-Test, kombinieren wir den älteren Wissenstest mit dem IQ-Wert.',
    simpleEn:
      'When the current science test is missing, we combine the older knowledge test with the IQ score.',
    chainDe: [
      '1. Gemessen: Scientific Know Raw (v1.1)',
      '2. Science old + IQ Raw: clamp(-3,68 + 0,597 × Sci_old + 0,224 × IQ_Raw, 0..100)',
      '3. Science old + IQ old: clamp(-7,06 + 0,631 × Sci_old + 0,211 × IQ_old, 0..100)',
      '4. Nur Science old: clamp(-7,64 + 0,783 × Sci_old, 0..100)',
      '5. Nur IQ Raw: clamp(12,9 + 0,735 × IQ_Raw, 0..100)',
    ],
    chainEn: [
      '1. Measured: Scientific Know Raw (v1.1)',
      '2. Science old + IQ Raw: clamp(-3.68 + 0.597 × Sci_old + 0.224 × IQ_Raw, 0..100)',
      '3. Science old + IQ old: clamp(-7.06 + 0.631 × Sci_old + 0.211 × IQ_old, 0..100)',
      '4. Science old only: clamp(-7.64 + 0.783 × Sci_old, 0..100)',
      '5. IQ Raw only: clamp(12.9 + 0.735 × IQ_Raw, 0..100)',
    ],
  },
  {
    id: 'integrity',
    group: 'active',
    numberLabel: '#4',
    nameDe: 'Integrity & Honesty (Integrity-Bench)',
    nameEn: 'Integrity & Honesty (Integrity-Bench)',
    qualityTier: 'good',
    statsDe: 'n = 39 · LOOCV R² = 0,67 · MAE 2,4 (mit GDPx: r = 0,78 auf n = 16)',
    statsEn: 'n = 39 · LOOCV R² = 0.67 · MAE 2.4 (with GDPx: r = 0.78 on n = 16)',
    summaryDe:
      'Dreistufiges Modell: (a) Rohwert-Reskalierung (Raw + 300)/4, (b) Labor- & Ära-Ridge-BLUP + GDPx-Restsignal für Modelle mit gemessenem GDPx Raw, (c) Basis-Ridge-BLUP aus Labor-Zuschlag + Ära + Textmodell-Indikator.',
    summaryEn:
      'Three-tier model: (a) raw rescaling (Raw + 300)/4, (b) lab & era Ridge-BLUP + GDPx residual signal for models with measured GDPx Raw, (c) baseline Ridge-BLUP from lab offset + era + blind indicator.',
    simpleDe:
      'Bei Integrität hat jedes KI-Labor eine eigene „Handschrift“ (z. B. ob Modelle vorsichtig oder übermütig trainiert werden). Fehlt der Test, kombinieren wir diese Labor-Tendenz mit dem Erscheinungsjahr und – falls vorhanden – dem anspruchsvollen GDPx-Test.',
    simpleEn:
      'Each AI lab has a distinct training signature for honesty vs. overconfidence. When Integrity-Bench is missing, we combine the lab’s shrunk baseline with release year and—if measured—the hard GDPx score.',
    chainDe: [
      '1. Gemessen (Rohskala -300..+100): (Integrity_Raw + 300) / 4',
      '2. Mit gemessenem GDPx Raw: clamp(67,1 + LabOffset + Ära(-5,2 vor 2026) + Blind(-5,9) + 0,40 × (GDPx_Raw - 8,5), 55..88)',
      '3. Standard (ohne GDPx Raw): clamp(69,7 + LabOffset + Ära(-5,2 vor 2026) + Blind(-5,9), 55..88)',
    ],
    chainEn: [
      '1. Measured (raw scale -300..+100): (Integrity_Raw + 300) / 4',
      '2. With measured GDPx Raw: clamp(67.1 + LabOffset + Era(-5.2 pre-2026) + Blind(-5.9) + 0.40 × (GDPx_Raw - 8.5), 55..88)',
      '3. Standard (no GDPx Raw): clamp(69.7 + LabOffset + Era(-5.2 pre-2026) + Blind(-5.9), 55..88)',
    ],
    noteDe:
      'Der GDPx-Term (+0,40 × (GDPx_Raw − 8,5)) greift ausschließlich bei gemessenem GDPx Raw, nicht bei imputierten GDPx-Werten.',
    noteEn:
      'The GDPx term (+0.40 × (GDPx_Raw − 8.5)) triggers only for measured GDPx Raw, never for imputed GDPx.',
  },
  {
    id: 'diagnostics',
    group: 'active',
    numberLabel: '#5',
    nameDe: 'Diagnostics (AA-MLCR)',
    nameEn: 'Diagnostics (AA-MLCR)',
    qualityTier: 'moderate',
    statsDe: 'n = 66 · LOOCV R² = 0,68 · MAE 5,0',
    statsEn: 'n = 66 · LOOCV R² = 0.68 · MAE 5.0',
    summaryDe:
      'Bivariate Regression aus IQ Raw und Scientific Knowledge Raw; Ausweichstufen auf IQ Raw bzw. IQ old + Science old.',
    summaryEn:
      'Bivariate regression from IQ Raw and Scientific Knowledge Raw; fallbacks to IQ Raw or IQ old + Science old.',
    simpleDe:
      'Für lange medizinische Texte (Diagnostik) zählen logisches Denken und Fachwissen zusammen – fehlt der Test, schätzen wir ihn aus IQ und Wissenschaftswissen.',
    simpleEn:
      'Long clinical reasoning combines logic and domain knowledge—when missing, we estimate it from IQ plus Scientific Knowledge.',
    chainDe: [
      '1. Gemessen: Diagnostics Raw (AA-MLCR)',
      '2. IQ Raw + Science Raw: clamp(-1,23 + 0,4328 × IQ_Raw + 0,2569 × Sci_Raw, 0..100)',
      '3. Nur IQ Raw: clamp(-1,35 + 0,6324 × IQ_Raw, 0..100)',
      '4. IQ old + Science old: clamp(-2,60 + 0,2243 × IQ_old + 0,1360 × Sci_old, 0..100)',
    ],
    chainEn: [
      '1. Measured: Diagnostics Raw (AA-MLCR)',
      '2. IQ Raw + Science Raw: clamp(-1.23 + 0.4328 × IQ_Raw + 0.2569 × Sci_Raw, 0..100)',
      '3. IQ Raw only: clamp(-1.35 + 0.6324 × IQ_Raw, 0..100)',
      '4. IQ old + Science old: clamp(-2.60 + 0.2243 × IQ_old + 0.1360 × Sci_old, 0..100)',
    ],
  },
  {
    id: 'dataAnalysis',
    group: 'active',
    numberLabel: '#6',
    nameDe: 'Data Analysis (AA Analyst Agent)',
    nameEn: 'Data Analysis (AA Analyst Agent)',
    qualityTier: 'good',
    statsDe: 'n = 28 · LOOCV R² = 0,72 · MAE 4,0',
    statsEn: 'n = 28 · LOOCV R² = 0.72 · MAE 4.0',
    summaryDe:
      'Logarithmischer Zusammenhang mit IQ Raw (abnehmender Grenzzuwachs oberhalb IQ 50).',
    summaryEn:
      'Logarithmic relation with IQ Raw (diminishing marginal gains above IQ 50).',
    simpleDe:
      'Je höher der IQ, desto besser die Datenanalyse – ganz oben wird der Zugewinn allerdings flacher (wie eine Lernkurve).',
    simpleEn:
      'Higher IQ predicts stronger spreadsheet analysis, with gains flattening out at the very top like a learning curve.',
    chainDe: [
      '1. Gemessen: Data Analysis Raw',
      '2. IQ Raw > 0: clamp(-23,32 + 19,211 × ln(IQ_Raw), 1..95)',
      '3. IQ old + Science old: clamp(-17,85 + 0,6727 × IQ_old + 0,4754 × Sci_old, 1..95)',
      '4. Nur IQ old: clamp(-3,51 + 1,0212 × IQ_old, 1..95)',
    ],
    chainEn: [
      '1. Measured: Data Analysis Raw',
      '2. IQ Raw > 0: clamp(-23.32 + 19.211 × ln(IQ_Raw), 1..95)',
      '3. IQ old + Science old: clamp(-17.85 + 0.6727 × IQ_old + 0.4754 × Sci_old, 1..95)',
      '4. IQ old only: clamp(-3.51 + 1.0212 × IQ_old, 1..95)',
    ],
  },
  {
    id: 'gdpx',
    group: 'active',
    numberLabel: '#7',
    nameDe: 'Experimenting & Engineering (SemiAnalysis GDPx)',
    nameEn: 'Experimenting & Engineering (SemiAnalysis GDPx)',
    qualityTier: 'good',
    statsDe: 'n = 19 · LOOCV R² = 0,80 · MAE 1,9',
    statsEn: 'n = 19 · LOOCV R² = 0.80 · MAE 1.9',
    summaryDe:
      'Stückweise lineares Schwellenmodell ab IQ Raw ≈ 24 (darunter 0 %), plus Zusatzgewicht auf Scientific Knowledge Raw.',
    summaryEn:
      'Hinged linear model with a threshold around IQ Raw ≈ 24 (0% below), plus Scientific Knowledge Raw.',
    simpleDe:
      'Der schwerste Forschungs- und Ingenieurstest: Erst ab einem gewissen Grund-IQ lösen Modelle überhaupt Aufgaben; darüber steigen die Punkte mit IQ und Fachwissen.',
    simpleEn:
      'The toughest research & engineering exam: models need a baseline IQ to score above 0%, after which points rise with IQ and Science Knowledge.',
    chainDe: [
      '1. Gemessen: GDPx Raw',
      '2. IQ Raw + Science Raw: clamp(-6,48 + 0,1924 × IQ_Raw + 0,1199 × Sci_Raw, 0..100)',
      '3. Nur IQ Raw: clamp(-6,88 + 0,2906 × IQ_Raw, 0..100)',
      '4. IQ old + Science old: clamp(-6,72 + 0,1045 × IQ_old + 0,0612 × Sci_old, 0..100)',
    ],
    chainEn: [
      '1. Measured: GDPx Raw',
      '2. IQ Raw + Science Raw: clamp(-6.48 + 0.1924 × IQ_Raw + 0.1199 × Sci_Raw, 0..100)',
      '3. IQ Raw only: clamp(-6.88 + 0.2906 × IQ_Raw, 0..100)',
      '4. IQ old + Science old: clamp(-6.72 + 0.1045 × IQ_old + 0.0612 × Sci_old, 0..100)',
    ],
  },
  {
    id: 'vals',
    group: 'active',
    numberLabel: '#8',
    nameDe: 'Economic & Legal Work (Vals AI Index v2.2)',
    nameEn: 'Economic & Legal Work (Vals AI Index v2.2)',
    qualityTier: 'excellent',
    statsDe: 'n = 51 · LOOCV R² = 0,86–0,95 · MAE 2,2',
    statsEn: 'n = 51 · LOOCV R² = 0.86–0.95 · MAE 2.2',
    summaryDe:
      'Versionskalibrierung aus Vals v2.1 / v2.0 hat Vorrang vor IQ Raw, um Redundanz mit dem IQ-Benchmark zu vermeiden.',
    summaryEn:
      'Version calibration from Vals v2.1 / v2.0 takes precedence over IQ Raw to avoid redundancy with the IQ benchmark.',
    simpleDe:
      'Gibt es eine ältere Vals-Version (v2.1 oder v2.0), rechnen wir zuerst daraus um – so wird nicht unnötig doppelt aus dem IQ geschätzt. Nur wenn gar kein Vals-Wert existiert, hilft der IQ aus.',
    simpleEn:
      'If an older Vals version (v2.1 or v2.0) exists, we convert from that first instead of leaning on IQ twice. IQ only steps in when no Vals score exists at all.',
    chainDe: [
      '1. Gemessen: Vals Raw (v2.2)',
      '2. Vals v2.1: clamp(5,90 + 0,947 × v2.1, 1..95)',
      '3. Vals v2.0: clamp(2,00 + 0,960 × v2.0, 1..95)',
      '4. IQ Raw > 0: clamp(-27,76 + 23,675 × ln(IQ_Raw), 1..95)',
      '5. IQ old + Science old: clamp(7,70 + 0,7023 × IQ_old + 0,2562 × Sci_old, 1..95)',
      '6. Nur IQ old: clamp(12,48 + 0,9794 × IQ_old, 1..95)',
    ],
    chainEn: [
      '1. Measured: Vals Raw (v2.2)',
      '2. Vals v2.1: clamp(5.90 + 0.947 × v2.1, 1..95)',
      '3. Vals v2.0: clamp(2.00 + 0.960 × v2.0, 1..95)',
      '4. IQ Raw > 0: clamp(-27.76 + 23.675 × ln(IQ_Raw), 1..95)',
      '5. IQ old + Science old: clamp(7.70 + 0.7023 × IQ_old + 0.2562 × Sci_old, 1..95)',
      '6. IQ old only: clamp(12.48 + 0.9794 × IQ_old, 1..95)',
    ],
    noteDe:
      'Reihenfolge v2.1 → v2.0 → IQ Raw reduziert die Doppelgewichtung allgemeiner Intelligenz.',
    noteEn:
      'Priority order v2.1 → v2.0 → IQ Raw avoids double-counting general intelligence.',
  },
  {
    id: 'plotReading',
    group: 'active',
    numberLabel: '#9',
    nameDe: 'Diagrammanalyse (MMMU-Pro · x²/100)',
    nameEn: 'Plot Reading (MMMU-Pro · x²/100)',
    qualityTier: 'excellent',
    statsDe: 'n = 83 · LOOCV R² = 0,88 · MAE 4,3',
    statsEn: 'n = 83 · LOOCV R² = 0.88 · MAE 4.3',
    summaryDe:
      'Aktiver Bild-/Diagramm-Benchmark (Gewicht 1,0×, quadratisch gestreckt via x²/100 in der Finalen Punktzahl). Reine Textmodelle (🕶️) erhalten 0 % statt einer Schätzung.',
    summaryEn:
      'Active vision benchmark (weight 1.0×, quadratically stretched via x²/100 in Final Score). Text-only models (🕶️) receive 0% instead of an estimate.',
    simpleDe:
      'Diagramm-Lese-Test (im Gesamtwert quadratisch gestreckt via x²/100, damit Spitzenwerte besser unterscheiden). Modelle ohne Bildfunktion (🕶️) bekommen konsequent 0 %, weil sie Diagramme nicht sehen können.',
    simpleEn:
      'Chart-reading test (quadratically stretched via x²/100 in the Final Score to separate top vision models). Text-only models (🕶️) strictly receive 0% because they cannot view images.',
    chainDe: [
      '1. Gemessen: Plot Reading Raw (MMMU-Pro)',
      '2. Text-only (🕶️): 0 %',
      '3. IQ Raw > 0: clamp(21,54 + 16,580 × ln(IQ_Raw), 0..100)',
      '4. IQ old > 0: clamp(-14,61 + 24,578 × ln(IQ_old), 0..100)',
    ],
    chainEn: [
      '1. Measured: Plot Reading Raw (MMMU-Pro)',
      '2. Text-only (🕶️): 0%',
      '3. IQ Raw > 0: clamp(21.54 + 16.580 × ln(IQ_Raw), 0..100)',
      '4. IQ old > 0: clamp(-14.61 + 24.578 × ln(IQ_old), 0..100)',
    ],
    noteDe:
      'In der Finalen Punktzahl wird der MMMU-Pro-Wert über (x² / 100) gestreckt (ohne -29-Bodenabzug), damit das Sättigungsproblem im oberen Prozentbereich entschärft wird und schwach sehende Modelle nicht unfair auf 0 % gedrückt werden.',
    noteEn:
      'In the Final Score, MMMU-Pro is quadratically stretched via (x² / 100) without a -29 floor shift, relieving top-end saturation without pushing weak vision models unfairly down toward 0%.',
  },
  {
    id: 'simpleBench',
    group: 'historical',
    numberLabel: '#10',
    nameDe: 'SimpleBench (Trick Questions · Archiv / OLD)',
    nameEn: 'SimpleBench (Trick Questions · Archive / OLD)',
    qualityTier: 'good',
    statsDe: 'n = 48 · LOOCV R² = 0,78 · MAE 7,4',
    statsEn: 'n = 48 · LOOCV R² = 0.78 · MAE 7.4',
    summaryDe:
      'Archivierter Benchmark (nur Alte Punktzahl & Zeitreihe). Logarithmische Kalibrierung über IQ Raw oder IQ old.',
    summaryEn:
      'Archived benchmark (OLD score & Timeline only). Logarithmic calibration from IQ Raw or IQ old.',
    simpleDe:
      'Historischer Fangfragen-Test (heute gesättigt, daher nur noch im Archiv). Fehlende Werte werden aus dem IQ geschätzt.',
    simpleEn:
      'Historical trick-question test (now saturated; archive only). Missing values are estimated from IQ.',
    chainDe: [
      '1. Gemessen: SimpleBench Raw',
      '2. IQ Raw > 0: clamp(-30,11 + 29,296 × ln(IQ_Raw), 0..100)',
      '3. IQ old > 0: clamp(-71,36 + 38,530 × ln(IQ_old), 0..100)',
    ],
    chainEn: [
      '1. Measured: SimpleBench Raw',
      '2. IQ Raw > 0: clamp(-30.11 + 29.296 × ln(IQ_Raw), 0..100)',
      '3. IQ old > 0: clamp(-71.36 + 38.530 × ln(IQ_old), 0..100)',
    ],
  },
];

interface LabEbOffset {
  lab: string;
  offset: number;
  n: number;
  directionDe: string;
  directionEn: string;
}

const INTEGRITY_LAB_OFFSETS: LabEbOffset[] = [
  { lab: 'Anthropic', offset: +7.4, n: 6, directionDe: 'Hohe Kalibrierung / geringe Überkonfidenz', directionEn: 'High calibration / low overconfidence' },
  { lab: 'Meta', offset: +6.6, n: 3, directionDe: 'Überdurchschnittliche Enthaltung bei Unsicherheit', directionEn: 'Above-average abstention under uncertainty' },
  { lab: 'xAI / SpaceXSI', offset: +2.0, n: 4, directionDe: 'Leicht über Mittelwert', directionEn: 'Slightly above mean' },
  { lab: 'Moonshot / Kimi', offset: +1.3, n: 2, directionDe: 'Nahe Gesamtmittel (stark geschrumpft)', directionEn: 'Near grand mean (strongly shrunk)' },
  { lab: 'OpenAI', offset: +1.2, n: 7, directionDe: 'Nahe Gesamtmittel', directionEn: 'Near grand mean' },
  { lab: 'Google', offset: +0.6, n: 6, directionDe: 'Nahe Gesamtmittel', directionEn: 'Near grand mean' },
  { lab: 'Thinking Machines', offset: -4.2, n: 1, directionDe: 'n = 1 → stark Richtung 0 geschrumpft', directionEn: 'n = 1 → heavily shrunk toward 0' },
  { lab: 'Alibaba / Qwen', offset: -5.5, n: 3, directionDe: 'Unterdurchschnittlich', directionEn: 'Below mean' },
  { lab: 'DeepSeek', offset: -8.1, n: 3, directionDe: 'Unterdurchschnittlich', directionEn: 'Below mean' },
  { lab: 'Z.ai / Zhipu', offset: -14.0, n: 4, directionDe: 'Hohe Überkonfidenz in Messungen', directionEn: 'High overconfidence in measurements' },
];

export const ImputationMethodologyModal: React.FC<ImputationMethodologyModalProps> = ({
  isOpen,
  onClose,
  lang,
}) => {
  const isDe = lang === 'de';
  const dialogRef = useRef<HTMLDivElement>(null);
  const [readingMode, setReadingMode] = useState<ReadingMode>('simple');
  const [activeTab, setActiveTab] = useState<ModalTab>('overview');
  const [expandedFormulaIds, setExpandedFormulaIds] = useState<Record<string, boolean>>({
    integrity: true,
    vals: true,
  });

  useModalDialog(isOpen, onClose, { containerRef: dialogRef });

  if (!isOpen) return null;

  const toggleFormula = (id: string) => {
    setExpandedFormulaIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const activeFormulas = FORMULA_ENTRIES.filter((f) => f.group === 'active');
  const historicalFormulas = FORMULA_ENTRIES.filter((f) => f.group === 'historical');

  const qualityLabel = (tier: FormulaEntry['qualityTier']) => {
    if (tier === 'excellent') {
      return {
        label: isDe ? 'R² ≥ 0,85' : 'R² ≥ 0.85',
        cls: 'text-emerald-700 dark:text-emerald-300',
      };
    }
    if (tier === 'good') {
      return {
        label: isDe ? 'R² 0,67–0,80' : 'R² 0.67–0.80',
        cls: 'text-blue-700 dark:text-blue-300',
      };
    }
    return {
      label: isDe ? 'R² ~0,68' : 'R² ~0.68',
      cls: 'text-amber-700 dark:text-amber-300',
    };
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
                ? 'Methodik der Fehlwertschätzung, MAP-Array-Formeln und Gewichtung der Finalen Punktzahl'
                : 'Missing-data estimation, MAP array formulas, and Final Score weighting'}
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
                labelDe: 'Alle 10 Formeln',
                labelEn: 'All 10 Formulas',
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
                    ? 'Stell dir vor, alle Erstsemester schreiben 9 Prüfungen – darunter die gefürchtete Statistik-Klausur, in der fast alle niedrige Punktzahlen erzielen. Fehlt eine Person genau bei dieser schweren Klausur und wir mitteln einfach ihre 8 leichteren Noten, rutscht sie unfair auf Platz 1. Durch Imputation schätzen wir anhand ihrer anderen, verwandten Noten, wo sie voraussichtlich gelandet wäre – und kennzeichnen diesen Wert deutlich als Schätzung.'
                    : 'Imagine every student takes 9 exams—including a brutal Statistics exam where almost everyone scores low. If one student misses that tough exam and we only average their 8 easier grades, they unfairly jump to 1st place. Imputation estimates where they would likely have landed using their related exams—and marks that grade transparently as an estimate.'}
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
                      {isDe ? 'Regel 1 · Echtheit vor Schätzung' : 'Rule 1 · Real beats estimated'}
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">
                      {isDe
                        ? 'Wurde ein Test wirklich gemessen, bleibt exakt dieser echte Wert stehen. Geschätzt wird ausschließlich dort, wo ein Labor oder Prüfstand noch nicht getestet hat.'
                        : 'Whenever a model actually took a test, the real measured score stays untouched. Estimates only fill genuine gaps.'}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                      {isDe ? 'Regel 2 · Kein Flüsterpost-Effekt' : 'Rule 2 · No telephone game'}
                    </div>
                    <p className="text-slate-700 dark:text-slate-300">
                      {isDe
                        ? 'Eine Schätzung darf nie die Grundlage für die nächste Schätzung sein. Jede Hochrechnung stützt sich ausschließlich auf echte Messwerte.'
                        : 'An estimate never feeds another estimate. Every prediction relies strictly on real measured scores.'}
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
                    ? 'Würden alle drei voll zählen, hätte allgemeine Rechenpower ein Übergewicht gegenüber Ehrlichkeit, Diagnostik, Forschung oder Bildverstehen. Mit 0,5× je Test ergeben sie zusammen 1,5 Gewichte (Gesamtsumme = 7,5) – die Rangliste bleibt ausgewogen.'
                    : 'Counting all three at full weight would overweight general intelligence over honesty, diagnostics, research, or vision. Giving each 0.5× yields 1.5 combined weight (total weight = 7.5), keeping the overall ranking balanced.'}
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
                    ? 'Und was sind „Labor-Zuschläge“ bei Integrität?'
                    : 'And what are “Lab Offsets” for Integrity?'}
                </div>
                <p className="text-slate-700 dark:text-slate-300">
                  {isDe
                    ? 'Manche KI-Firmen trainieren ihre Modelle systematisch vorsichtiger („Ich weiß es nicht“ statt zu raten), andere offensiver. Wenn ein Labor schon 6 Modelle im Test hatte, kennen wir diese Handschrift recht gut. Gab es erst 1 Modell, ziehen wir die Schätzung vorsichtig zurück Richtung Durchschnitt – so verhindert man vorschnelle Urteile aus einer einzigen Stichprobe.'
                    : 'Some AI labs consistently train models to say “I don’t know” rather than guess; others are more overconfident. If a lab has 6 tested models, that pattern is reliable. With only 1 model, we pull the estimate back toward the overall average to avoid jumping to conclusions from a tiny sample.'}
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
                      ? 'Exakte Formeln, R²-Werte & Ridge-BLUP im Wissenschafts-Modus ansehen'
                      : 'View exact formulas, R² values & Ridge-BLUP in Scientist mode'}
                  </span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </>
          )}

          {/* ================================================================= */}
          {/* MODE B: ADVANCED (SCIENTISTS & ANALYSTS — COMPACT & OBJECTIVE)    */}
          {/* ================================================================= */}
          {readingMode === 'advanced' && activeTab === 'overview' && (
            <>
              {/* 1. Objective & Bias */}
              <section className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/30 space-y-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isDe ? 'Zweck der Imputation' : 'Purpose of Imputation'}
                </h3>
                <p>
                  {isDe
                    ? 'Nicht jedes Modell liegt in allen neun Benchmarks gemessen vor. Unimputierte Zeilenmittel verzerren den Gesamtrang systematisch: Fehlt ein Benchmark mit niedrigem Skalenmittel (z. B. GDPx, typisch 2–19 %), steigt der Durchschnitt der verbleibenden Werte künstlich. Die Imputation schätzt fehlende Zellen aus stark korrelierten Rohwerten derselben Zeile und hält so den Vergleichsmaßstab konstant.'
                    : 'Not every model has measured scores across all nine benchmarks. Unimputed row averages introduce selection bias: omitting a low-mean benchmark (e.g., GDPx, typically 2–19%) inflates the mean of the remaining columns. Imputation estimates missing cells from strongly correlated raw measurements in the same row to keep rankings comparable.'}
                </p>
              </section>

              {/* 2. 3-Column Sheet Architecture */}
              <section className="space-y-2.5">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {isDe
                    ? '3-Spalten-Architektur und MAP-Array-Formeln'
                    : '3-Column Architecture and MAP Array Formulas'}
                </h3>
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                      {isDe ? '1. Raw-Spalte' : '1. Raw Column'}
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">
                      {isDe
                        ? 'Enthält ausschließlich gemessene Werte der jeweiligen Prüfstände. Bleibt bei fehlender Messung leer.'
                        : 'Stores measured benchmark scores only. Remains blank when unmeasured.'}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-blue-700 dark:text-blue-400">
                      {isDe ? '2. Imp-Spalte (MAP)' : '2. Imp Column (MAP)'}
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">
                      {isDe
                        ? 'Eine MAP-Array-Formel in der Kopfzeile berechnet die gesamte Spalte abwärts. Gibt bei vorhandenem Raw-Wert diesen direkt zurück; sonst die Regressionsschätzung.'
                        : 'A single header MAP array formula populates the full column. Passes through Raw when present; otherwise returns the regression estimate.'}
                    </p>
                  </div>
                  <div className="p-3.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-slate-700 dark:text-slate-300">
                      {isDe ? '3. Aktive Spalte' : '3. Live Column'}
                    </div>
                    <p className="text-slate-600 dark:text-slate-400">
                      {isDe
                        ? 'Eingangswert für Diagramme und Finale Punktzahlen. Im App-Umschalter lässt sich jederzeit zwischen aktiven Werten und Rohwerten wechseln.'
                        : 'Active input for charts and composite scores. The app toggle switches between live (imputed) and raw-only views at any time.'}
                    </p>
                  </div>
                </div>
                <p className="text-[12px] text-slate-600 dark:text-slate-400">
                  {isDe
                    ? 'Azyklische Prädiktorkette: Imputationsformeln lesen ausschließlich aus Raw- und Vorgänger-Spalten (old / v2.x), nie aus anderen Imp-Spalten. Zukunftseinträge (🔮) bleiben von der Imputation ausgenommen.'
                    : 'Acyclic predictor chain: imputation formulas read exclusively from Raw and legacy (old / v2.x) columns, never from other Imp columns. Rumored future entries (🔮) are excluded.'}
                </p>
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
                    ? 'Sechs spezifische Benchmarks zählen jeweils 1,0× (inkl. quadratisch gestrecktem MMMU-Pro via x²/100), während die drei hoch korrelierten Meta-/Analyse-Indizes IQ (AA-II v5), Excel-Analyst (AA Analyst Agent) und Economic & Legal Work (Vals v2.2) jeweils 0,5× eingehen. Das Gesamtgewicht beträgt 7,5 und reduziert die g-Faktor-Redundanz.'
                    : 'Six domain-specific benchmarks carry weight 1.0× each (including quadratically stretched MMMU-Pro via x²/100), while the three tightly correlated meta/analysis indices IQ (AA-II v5), Excel Analyst (AA Analyst Agent), and Economic & Legal Work (Vals v2.2) carry 0.5× each. Total weight sums to 7.5, reducing g-factor redundancy.'}
                </p>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 font-mono text-[11px] leading-relaxed tabular-nums">
                    <div className="font-sans font-semibold text-slate-900 dark:text-white mb-1">
                      {isDe ? 'Finale Punktzahl (Gewichtssumme = 7,5)' : 'Final Score (weight sum = 7.5)'}
                    </div>
                    <div className="text-slate-700 dark:text-slate-300">
                      (0,5·IQ + NonHallu + Sci + Integ + Diag + 0,5·Data + GDPx + 0,5·Vals + MMMU²/100) / 7,5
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
                      {isDe ? 'Wahrheit (NH + Int)' : 'Truth (NH + Int)'}
                    </div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      2 / 7,5 = 26,7 %
                    </div>
                  </div>
                  <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                    <div className="text-slate-500 dark:text-slate-400">
                      {isDe ? 'Fach-Tests (4×1)' : 'Domain (4×1)'}
                    </div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      4 / 7,5 = 53,3 %
                    </div>
                  </div>
                  <div className="p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40">
                    <div className="text-slate-500 dark:text-slate-400">
                      {isDe ? 'Meta/Excel (3×0,5)' : 'Meta/Excel (3×0.5)'}
                    </div>
                    <div className="font-bold text-slate-900 dark:text-white">
                      1,5 / 7,5 = 20,0 %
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
                  ? 'Validierung per Leave-One-Out-Kreuzvalidierung (LOOCV) auf gemessenen Rohwerten. Die Ausweich-Kaskade bricht beim ersten verfügbaren Roh-Prädiktor ab.'
                  : 'Validated via leave-one-out cross-validation (LOOCV) on measured raw scores. Each fallback cascade stops at the first available raw predictor.'}
              </div>

              <div className="space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isDe ? 'Aktive 9 Benchmarks (Finale Punktzahl)' : 'Active 9 Benchmarks (Final Score)'}
                </h3>
                {activeFormulas.map((entry) => {
                  const isExpanded = Boolean(expandedFormulaIds[entry.id]);
                  const q = qualityLabel(entry.qualityTier);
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
                        <span className={`text-[11px] font-mono font-semibold shrink-0 tabular-nums ${q.cls}`}>
                          {q.label}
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
                  const q = qualityLabel(entry.qualityTier);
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
                        <span className={`text-[11px] font-mono font-semibold shrink-0 tabular-nums ${q.cls}`}>
                          {q.label}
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
                    ? 'Integrity-Bench: Empirical Bayes (Ridge-BLUP) & GDPx-Signal'
                    : 'Integrity-Bench: Empirical Bayes (Ridge-BLUP) & GDPx Signal'}
                </h3>
                <p>
                  {isDe
                    ? 'In Integrity-Bench hängt die Leistung primär vom Post-Training des jeweiligen Labors ab, nicht vom IQ (r ≈ 0,15). Das Modell zerlegt fehlende Werte daher in vier additive Komponenten:'
                    : 'Integrity-Bench performance depends primarily on lab-specific post-training rather than IQ (r ≈ 0.15). Missing values are modeled via four additive components:'}
                </p>
                <ul className="list-disc pl-5 space-y-1 text-slate-700 dark:text-slate-300">
                  <li>
                    <strong>{isDe ? 'Basiswert:' : 'Intercept:'}</strong>{' '}
                    {isDe
                      ? '69,7 % (Standardzweig) bzw. 67,1 % im GDPx-Zweig.'
                      : '69.7% (standard branch) or 67.1% in the GDPx branch.'}
                  </li>
                  <li>
                    <strong>{isDe ? 'Labor-Zuschlag (Ridge-BLUP):' : 'Lab offset (Ridge-BLUP):'}</strong>{' '}
                    {isDe
                      ? 'Abweichung je Anbieter, geschrumpft über n / (n + λ). Kleine Stichproben (n = 1–2) werden Richtung 0 regularisiert.'
                      : 'Per-lab deviation shrunk via n / (n + λ). Small samples (n = 1–2) regularize toward 0.'}
                  </li>
                  <li>
                    <strong>{isDe ? 'Ära & Modalität:' : 'Era & modality:'}</strong>{' '}
                    {isDe
                      ? '−5,2 Pkt. für Veröffentlichungen vor 2026; −5,9 Pkt. für reine Textmodelle (🕶️).'
                      : '−5.2 pts for pre-2026 releases; −5.9 pts for text-only models (🕶️).'}
                  </li>
                  <li>
                    <strong>{isDe ? 'GDPx-Restsignal:' : 'GDPx residual signal:'}</strong>{' '}
                    {isDe
                      ? '+0,40 × (GDPx_Raw − 8,5), nur aktiv bei gemessenem GDPx Raw (Restkorrelation r = 0,78 auf n = 16 nach Kontrolle von Labor + Ära).'
                      : '+0.40 × (GDPx_Raw − 8.5), active only for measured GDPx Raw (residual r = 0.78 on n = 16 after controlling for lab + era).'}
                  </li>
                </ul>
              </section>

              <section className="space-y-2">
                <h3 className="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isDe ? 'Aktuelle Labor-Zuschläge (n = 39 Messungen)' : 'Current Lab Offsets (n = 39 Measurements)'}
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
                      {INTEGRITY_LAB_OFFSETS.map((row) => {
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
                              {row.n}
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
                    ? 'Nicht gelistete Labore erhalten Zuschlag 0,0 (Rückfall auf den Gesamtmittelwert).'
                    : 'Unlisted labs default to offset 0.0 (fallback to the grand mean).'}
                </p>
              </section>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="px-3.5 sm:px-5 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 sm:gap-3 shrink-0">
          <span className="text-[11px] text-slate-500 dark:text-slate-400">
            {isDe
              ? 'Alle Formeln lassen sich unter „Preise / Kosten“ → Imputations-Prüfer direkt mit dem Google Sheet abgleichen.'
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
