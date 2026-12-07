'use client';
import { useEffect, useRef } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
export function PDFCanvasPage({
  pdf,
  pageNumber,
  scale,
  highlight,
}: {
  pdf: PDFDocumentProxy;
  pageNumber: number;
  scale: number;
  highlight: boolean;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    let task: RenderTask | undefined;
    let cancelled = false;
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
    })().catch(() => {});
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, pageNumber, scale]);
  return (
    <div
      data-page-number={pageNumber}
      data-cited={highlight ? 'true' : undefined}
      className={`group relative mx-auto mb-5 w-fit overflow-hidden rounded-sm bg-white shadow-[0_8px_30px_rgba(15,23,42,.12)] ${highlight ? 'ring-4 ring-amber-300' : ''}`}
    >
      <canvas ref={ref} />
      <div className="absolute bottom-3 right-3 rounded-full bg-slate-950/70 px-2 py-1 text-[10px] font-medium text-white opacity-0 backdrop-blur transition group-hover:opacity-100">
        Page {pageNumber}
      </div>
      {highlight && (
        <>
          <div className="pointer-events-none absolute left-[12%] right-[12%] top-[31%] h-20 rounded border-2 border-amber-400 bg-amber-200/35" />
          <div className="absolute right-[12%] top-[28%] rounded-full bg-amber-400 px-2 py-1 text-[10px] font-bold text-amber-950 shadow">
            SOURCE
          </div>
        </>
      )}
    </div>
  );
}
