'use client';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist';
import { findQuote } from '../quoteMatch';
import type { ViewerTarget } from '../stores/useDocumentViewerStore';

const HIGHLIGHT_CLASS = 'cf-quote-highlight';

export type QuoteState = 'found' | 'not-found';

/**
 * One PDF page: the canvas, plus pdf.js's text layer on top so a cited quote can be highlighted
 * (ADR-011). `target` is set when this page is inside the cited page range.
 */
export function PDFCanvasPage({
  pdf,
  pageNumber,
  scale,
  target,
  jumpId,
  onQuote,
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  target: ViewerTarget | null;
  jumpId: number;
  onQuote?: (pageNumber: number, state: QuoteState, mark: HTMLElement | null) => void;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const [textLayer, setTextLayer] = useState<TextLayer | null>(null);

  useEffect(() => {
    let task: RenderTask | undefined;
    let layer: TextLayer | undefined;
    let cancelled = false;
    setTextLayer(null);
    (async () => {
      const page = await pdf.getPage(pageNumber);
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      const canvas = ref.current;
      if (!canvas) return;
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      // pdfjs-dist 5+: pass the canvas; `canvasContext` is kept only for backwards compatibility.
      task = page.render({ canvas, viewport });
      await task.promise;
      const container = textRef.current;
      if (cancelled || !container) return;
      container.replaceChildren();
      layer = new TextLayer({
        textContentSource: page.streamTextContent(),
        container,
        viewport,
      });
      await layer.render();
      if (!cancelled) setTextLayer(layer);
    })().catch((err: unknown) => {
      // Cancelling an unfinished render or text layer (unmount, zoom) is expected.
      if (!cancelled) console.error('[PDF page]', pageNumber, err);
    });
    return () => {
      cancelled = true;
      task?.cancel();
      layer?.cancel();
    };
  }, [pdf, pageNumber, scale]);

  // Highlight the cited quote once this page's text layer is ready; re-run on every jump.
  useEffect(() => {
    const container = textRef.current;
    if (!container || !textLayer) return;
    clearHighlights(container);
    if (!target?.quote) return;
    const divs = textLayer.textDivs;
    const ranges = findQuote(textLayer.textContentItemsStr, target.quote);
    if (!ranges) {
      onQuote?.(pageNumber, 'not-found', null);
      return;
    }
    let first: HTMLElement | null = null;
    for (const { item, start, end } of ranges) {
      const div = divs[item];
      if (!div) continue;
      const mark = highlight(div, start, end);
      first ??= mark;
    }
    onQuote?.(pageNumber, 'found', first);
  }, [textLayer, target, jumpId, pageNumber, onQuote]);

  // pdf.js sizes the text layer from these variables (pdf_viewer.css); the canvas is drawn at
  // `scale` CSS pixels per PDF unit, so the scale factor is `scale` itself.
  const layerVars = {
    '--scale-factor': scale,
    '--user-unit': 1,
    '--total-scale-factor': 'calc(var(--scale-factor) * var(--user-unit))',
    '--scale-round-x': '1px',
    '--scale-round-y': '1px',
  } as CSSProperties;

  const cited = target !== null;
  return (
    <div
      data-page-number={pageNumber}
      data-cited={cited ? 'true' : undefined}
      style={layerVars}
      className={`group relative mx-auto mb-5 w-fit overflow-hidden rounded-sm bg-white shadow-[0_8px_30px_rgba(15,23,42,.12)] ${cited ? 'ring-4 ring-amber-300' : ''}`}
    >
      <canvas ref={ref} className="block" />
      <div ref={textRef} className="textLayer" />
      <div className="absolute bottom-3 right-3 z-10 rounded-full bg-slate-950/70 px-2 py-1 text-[10px] font-medium text-white opacity-0 backdrop-blur transition group-hover:opacity-100">
        Page {pageNumber}
      </div>
    </div>
  );
}

/** Wraps characters [start, end) of a text-layer span in a highlight mark. */
function highlight(div: HTMLElement, start: number, end: number): HTMLElement {
  const text = div.textContent ?? '';
  const mark = document.createElement('mark');
  mark.className = HIGHLIGHT_CLASS;
  mark.textContent = text.slice(start, end);
  div.replaceChildren(text.slice(0, start), mark, text.slice(end));
  return mark;
}

function clearHighlights(container: HTMLElement): void {
  for (const mark of container.querySelectorAll(`mark.${HIGHLIGHT_CLASS}`)) {
    const span = mark.parentElement;
    if (span) span.textContent = span.textContent ?? '';
  }
}
