import React, { useState } from 'react';
import { Download } from 'lucide-react';
import { Language } from '../utils/i18n';
import { exportSvgAsPng, exportSvgAsSvg } from '../utils/chartExport';

interface ChartExportMenuProps {
  svgRef: React.RefObject<SVGSVGElement | null>;
  filenameBase: string;
  title?: string;
  lang: Language;
  compact?: boolean;
  onActivity?: () => void;
}

export const ChartExportMenu: React.FC<ChartExportMenuProps> = React.memo(({
  svgRef,
  filenameBase,
  title,
  lang,
  compact = false,
  onActivity,
}) => {
  const [busyFormat, setBusyFormat] = useState<'png' | 'svg' | null>(null);

  const handleExport = async (format: 'png' | 'svg', e: React.MouseEvent) => {
    e.stopPropagation();
    onActivity?.();
    const svgEl = svgRef.current;
    if (!svgEl || busyFormat) return;
    setBusyFormat(format);
    try {
      if (format === 'png') {
        await exportSvgAsPng(svgEl, filenameBase, { title, scale: 2 });
      } else {
        await exportSvgAsSvg(svgEl, filenameBase, { title });
      }
    } catch (err) {
      console.warn(`Chart ${format.toUpperCase()} export failed:`, err);
    } finally {
      setBusyFormat(null);
    }
  };

  return (
    <div
      className={`inline-flex items-center gap-0.5 rounded-lg border border-slate-200/90 dark:border-slate-700/80 bg-white/95 dark:bg-slate-900/95 shadow-sm font-mono shrink-0 ${
        compact ? 'p-0.5' : 'px-1.5 py-1'
      }`}
      role="group"
      aria-label={lang === 'de' ? 'Diagramm exportieren' : 'Export chart'}
    >
      <Download
        className={`${compact ? 'w-3 h-3 ml-1 mr-0.5' : 'w-3.5 h-3.5 ml-0.5 mr-1'} text-slate-500 dark:text-slate-400 shrink-0`}
        aria-hidden="true"
      />
      <button
        type="button"
        disabled={busyFormat !== null}
        onClick={(e) => void handleExport('png', e)}
        title={lang === 'de' ? 'Als PNG-Bild (2× Auflösung) speichern' : 'Save as 2× PNG image'}
        className="px-1.5 py-0.5 rounded text-[11px] leading-4 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer disabled:opacity-50 transition-colors"
      >
        {busyFormat === 'png' ? '…' : 'PNG'}
      </button>
      <span className="text-slate-300 dark:text-slate-600 select-none text-[10px]" aria-hidden="true">
        /
      </span>
      <button
        type="button"
        disabled={busyFormat !== null}
        onClick={(e) => void handleExport('svg', e)}
        title={lang === 'de' ? 'Als Vektor-SVG speichern' : 'Save as vector SVG'}
        className="px-1.5 py-0.5 rounded text-[11px] leading-4 font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-blue-600 dark:hover:text-blue-400 cursor-pointer disabled:opacity-50 transition-colors"
      >
        {busyFormat === 'svg' ? '…' : 'SVG'}
      </button>
    </div>
  );
});
