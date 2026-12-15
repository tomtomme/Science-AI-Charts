/**
 * Clean standalone SVG & 2x Retina PNG exporter for inline SVG charts.
 * Bakes computed Tailwind/CSS styles directly into the cloned SVG so exported
 * graphics look crisp in PowerPoint, Figma, Illustrator, browsers, and slides.
 */

export interface ChartExportOptions {
  isDark?: boolean;
  scale?: number;
  padding?: number;
  title?: string;
}

const SVG_NS = 'http://www.w3.org/2000/svg';

function sanitizeFilename(base: string): string {
  return (
    base
      .toLowerCase()
      .replace(/[^a-z0-9-_]+/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'science-ai-chart'
  );
}

function getDateStamp(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function triggerDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function resolveSvgDimensions(svg: SVGSVGElement): { x: number; y: number; width: number; height: number } {
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) {
    return { x: vb.x, y: vb.y, width: vb.width, height: vb.height };
  }
  const rect = svg.getBoundingClientRect();
  return {
    x: 0,
    y: 0,
    width: Math.max(320, Math.round(rect.width || Number(svg.getAttribute('width')) || 960)),
    height: Math.max(240, Math.round(rect.height || Number(svg.getAttribute('height')) || 540)),
  };
}

function bakeComputedStyles(srcRoot: SVGSVGElement, cloneRoot: SVGSVGElement): void {
  const srcNodes = [srcRoot, ...Array.from(srcRoot.querySelectorAll('*'))];
  const cloneNodes = [cloneRoot, ...Array.from(cloneRoot.querySelectorAll('*'))];
  const len = Math.min(srcNodes.length, cloneNodes.length);

  for (let i = 0; i < len; i++) {
    const srcEl = srcNodes[i];
    const cloneEl = cloneNodes[i];
    if (!(srcEl instanceof Element) || !(cloneEl instanceof Element)) continue;

    const tag = srcEl.tagName.toLowerCase();
    if (tag === 'defs' || tag === 'clippath' || tag === 'lineargradient' || tag === 'stop' || tag === 'pattern') {
      continue;
    }

    const cs = window.getComputedStyle(srcEl);

    if (tag === 'text' || tag === 'tspan') {
      if (cs.fill && cs.fill !== 'none') cloneEl.setAttribute('fill', cs.fill);
      if (cs.fontSize) cloneEl.setAttribute('font-size', cs.fontSize);
      if (cs.fontWeight) cloneEl.setAttribute('font-weight', cs.fontWeight);
      if (cs.fontFamily) {
        // Resolve CSS variables cleanly to portable font stacks
        const cleanFont = cs.fontFamily.includes('var(')
          ? 'ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
          : cs.fontFamily;
        cloneEl.setAttribute('font-family', cleanFont);
      }
      if (cs.opacity && cs.opacity !== '1') cloneEl.setAttribute('opacity', cs.opacity);
    } else if (tag === 'line' || tag === 'path' || tag === 'rect' || tag === 'circle' || tag === 'polygon') {
      const attrFill = srcEl.getAttribute('fill');
      const attrStroke = srcEl.getAttribute('stroke');
      // Only overwrite fill/stroke if it is not a url(#...) pattern/gradient reference
      if ((!attrFill || !attrFill.startsWith('url(')) && cs.fill && cs.fill !== 'rgb(0, 0, 0)' && attrFill !== 'none') {
        cloneEl.setAttribute('fill', cs.fill);
      }
      if ((!attrStroke || !attrStroke.startsWith('url(')) && cs.stroke && cs.stroke !== 'none') {
        cloneEl.setAttribute('stroke', cs.stroke);
      }
      if (cs.strokeWidth && cs.strokeWidth !== '1px' && !srcEl.getAttribute('stroke-width')) {
        cloneEl.setAttribute('stroke-width', cs.strokeWidth);
      }
      if (cs.opacity && cs.opacity !== '1' && !srcEl.getAttribute('opacity')) {
        cloneEl.setAttribute('opacity', cs.opacity);
      }
    }

    // Strip CSS animation classes that don't work in static exports
    const cls = cloneEl.getAttribute('class');
    if (cls && cls.includes('animate-')) {
      cloneEl.setAttribute(
        'class',
        cls
          .split(/\s+/)
          .filter((c) => !c.startsWith('animate-'))
          .join(' ')
      );
    }
  }
}

async function tryInlineImageAsDataUrl(url: string): Promise<string | null> {
  if (!url || url.startsWith('data:')) return url;
  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 1800);
    const res = await fetch(url, { mode: 'cors', signal: controller.signal });
    window.clearTimeout(timer);
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

async function prepareStandaloneSvg(
  svgEl: SVGSVGElement,
  options: ChartExportOptions & { inlineExternalImages: boolean }
): Promise<{ svgString: string; width: number; height: number }> {
  const isDark =
    options.isDark ??
    (typeof document !== 'undefined' && document.documentElement.classList.contains('dark'));
  const padding = options.padding ?? 18;
  const headerH = options.title ? 26 : 0;
  const footerH = 18;

  const { x, y, width, height } = resolveSvgDimensions(svgEl);
  const totalWidth = Math.round(width + padding * 2);
  const totalHeight = Math.round(height + padding * 2 + headerH + footerH);

  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  bakeComputedStyles(svgEl, clone);

  if (options.inlineExternalImages) {
    const images = Array.from(clone.querySelectorAll('image'));
    const uniqueUrls = Array.from(
      new Set(
        images
          .map((img) => img.getAttribute('href') || img.getAttribute('xlink:href') || '')
          .filter((u) => u && !u.startsWith('data:'))
      )
    );
    const resolvedMap = new Map<string, string | null>();
    await Promise.all(
      uniqueUrls.map(async (u) => {
        resolvedMap.set(u, await tryInlineImageAsDataUrl(u));
      })
    );
    for (const img of images) {
      const rawUrl = img.getAttribute('href') || img.getAttribute('xlink:href') || '';
      if (!rawUrl || rawUrl.startsWith('data:')) continue;
      const inlined = resolvedMap.get(rawUrl);
      if (inlined) {
        img.setAttribute('href', inlined);
        img.removeAttribute('xlink:href');
      } else {
        // Remove untainted external images for PNG export so canvas never throws SecurityError
        img.remove();
      }
    }
  }

  // Wrap inside a clean outer SVG frame with background + subtle title/footer
  const outer = document.createElementNS(SVG_NS, 'svg');
  outer.setAttribute('xmlns', SVG_NS);
  outer.setAttribute('xmlns:xlink', 'http://www.w3.org/1999/xlink');
  outer.setAttribute('width', String(totalWidth));
  outer.setAttribute('height', String(totalHeight));
  outer.setAttribute('viewBox', `0 0 ${totalWidth} ${totalHeight}`);

  const bgRect = document.createElementNS(SVG_NS, 'rect');
  bgRect.setAttribute('x', '0');
  bgRect.setAttribute('y', '0');
  bgRect.setAttribute('width', String(totalWidth));
  bgRect.setAttribute('height', String(totalHeight));
  bgRect.setAttribute('fill', isDark ? '#0F172A' : '#FFFFFF');
  outer.appendChild(bgRect);

  if (options.title) {
    const titleEl = document.createElementNS(SVG_NS, 'text');
    titleEl.setAttribute('x', String(padding));
    titleEl.setAttribute('y', String(padding + 14));
    titleEl.setAttribute('fill', isDark ? '#F1F5F9' : '#0F172A');
    titleEl.setAttribute('font-size', '14');
    titleEl.setAttribute('font-weight', '700');
    titleEl.setAttribute(
      'font-family',
      'ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, sans-serif'
    );
    titleEl.textContent = options.title;
    outer.appendChild(titleEl);
  }

  // Embed cloned chart inside a positioned <g>
  const innerGroup = document.createElementNS(SVG_NS, 'g');
  innerGroup.setAttribute('transform', `translate(${padding - x}, ${padding + headerH - y})`);
  while (clone.firstChild) {
    innerGroup.appendChild(clone.firstChild);
  }
  outer.appendChild(innerGroup);

  // Subtle source footer
  const footerEl = document.createElementNS(SVG_NS, 'text');
  footerEl.setAttribute('x', String(totalWidth - padding));
  footerEl.setAttribute('y', String(totalHeight - 8));
  footerEl.setAttribute('text-anchor', 'end');
  footerEl.setAttribute('fill', isDark ? '#64748B' : '#94A3B8');
  footerEl.setAttribute('font-size', '10');
  footerEl.setAttribute('font-family', 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace');
  footerEl.textContent = `Science-AI-Charts · ${getDateStamp()}`;
  outer.appendChild(footerEl);

  const serializer = new XMLSerializer();
  const svgString = `<?xml version="1.0" encoding="UTF-8"?>\n${serializer.serializeToString(outer)}`;
  return { svgString, width: totalWidth, height: totalHeight };
}

export async function exportSvgAsSvg(
  svgEl: SVGSVGElement,
  filenameBase: string,
  options: ChartExportOptions = {}
): Promise<void> {
  const { svgString } = await prepareStandaloneSvg(svgEl, {
    ...options,
    inlineExternalImages: false,
  });
  const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  triggerDownload(blob, `${sanitizeFilename(filenameBase)}-${getDateStamp()}.svg`);
}

export async function exportSvgAsPng(
  svgEl: SVGSVGElement,
  filenameBase: string,
  options: ChartExportOptions = {}
): Promise<void> {
  const scale = options.scale ?? 2;
  const { svgString, width, height } = await prepareStandaloneSvg(svgEl, {
    ...options,
    inlineExternalImages: true,
  });

  const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);

  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = (err) => reject(err);
      image.src = svgUrl;
    });

    const canvas = document.createElement('canvas');
    // Cap max dimension gently for ultra-wide bar charts so browser canvas never hits memory limits
    const maxDim = 8192;
    const effectiveScale = Math.min(scale, maxDim / Math.max(width, height, 1));
    canvas.width = Math.max(1, Math.round(width * effectiveScale));
    canvas.height = Math.max(1, Math.round(height * effectiveScale));

    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D context unavailable');
    ctx.scale(effectiveScale, effectiveScale);
    ctx.drawImage(img, 0, 0, width, height);

    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png', 1)
    );
    if (!pngBlob) throw new Error('PNG encoding failed');
    triggerDownload(pngBlob, `${sanitizeFilename(filenameBase)}-${getDateStamp()}.png`);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }
}
