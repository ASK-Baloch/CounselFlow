'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { PDFToolbar } from './PDFToolbar';
import { PDFCanvasPage, type QuoteState } from './PDFCanvasPage';
import { useDocumentViewerStore } from '../stores/useDocumentViewerStore';

// The worker version must match the installed pdfjs-dist version.
pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdf-worker/pdf.worker.min.mjs';

export function PDFReviewStudio({
  documentUrl,
  documentTitle,
  onPageCountChange,
}: {
  documentUrl: string;
  documentTitle: string;
  onPageCountChange?: (count: number) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [error, setError] = useState('');
  const s = useDocumentViewerStore();
  // Store actions are stable references, so depending on them does not re-run effects.
  const { setTotalPages, clearTargetPageRequest } = s;
  const { currentPage, targetPageRequest, activeTarget, jumpId } = s;
  // ADR-011: whether the cited quote was found on the text layer of its page range. Pages report in
  // as their text layers are ready. Reports are keyed by the jump they belong to: pages report from
  // their own effects, which React runs before this component's, so a reset-on-jump effect here
  // would erase them. For the same reason the quote is scrolled to from an effect below, after the
  // page jump, rather than here (the page jump would otherwise scroll it back out of view).
  const [quote, setQuote] = useState<{ jumpId: number; state: QuoteState } | null>(null);
  const reports = useRef({
    jumpId: -1,
    pages: new Map<number, QuoteState>(),
    mark: null as HTMLElement | null,
    scrolled: false,
  });
  const quoteState = quote && quote.jumpId === jumpId ? quote.state : null;

  const onQuote = useCallback((pageNumber: number, state: QuoteState, mark: HTMLElement | null) => {
    const { activeTarget: target, jumpId: current } = useDocumentViewerStore.getState();
    if (!target) return;
    if (reports.current.jumpId !== current) {
      reports.current = { jumpId: current, pages: new Map(), mark: null, scrolled: false };
    }
    const jump = reports.current;
    jump.pages.set(pageNumber, state);
    if (state === 'found') {
      jump.mark ??= mark;
      setQuote({ jumpId: current, state: 'found' });
      return;
    }
    const pagesInRange = target.pageEnd - target.pageStart + 1;
    const all = [...jump.pages.values()];
    // Fallback (ADR-011): not on any cited page's text layer, so the page jump is all we do.
    if (all.length >= pagesInRange && all.every((s) => s === 'not-found')) {
      setQuote({ jumpId: current, state: 'not-found' });
    }
  }, []);

  useEffect(() => {
    let active = true;
    setPdf(null);
    setError('');

    const loading = pdfjsLib.getDocument({ url: documentUrl });
    loading.promise
      .then((document) => {
        if (!active) return;
        setPdf(document);
        setTotalPages(document.numPages);
        onPageCountChange?.(document.numPages);
      })
      .catch((reason) => {
        // The cleanup below destroys an unfinished load ("Loading aborted"); that is not a failure.
        if (!active) return;
        console.error('[PDF Engine Error]', reason);
        setError('Failed to load this PDF. Make sure it is a valid, non-password-protected PDF.');
      });

    return () => {
      active = false;
      void loading.destroy();
    };
  }, [documentUrl, setTotalPages, onPageCountChange]);

  useEffect(() => {
    // Read the pending citation jump without subscribing to it: clearing that request
    // must not trigger a second scroll to the current page.
    const pendingTarget = useDocumentViewerStore.getState().targetPageRequest;
    if (currentPage && container.current && !pendingTarget) {
      const el = container.current.querySelector(`[data-page-number="${currentPage}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [currentPage]);

  useEffect(() => {
    if (targetPageRequest && container.current) {
      const el = container.current.querySelector(`[data-page-number="${targetPageRequest}"]`);
      el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      clearTargetPageRequest();
    }
  }, [targetPageRequest, clearTargetPageRequest]);

  // Runs after the page jump above: bring the highlighted quote itself into view, once per jump.
  useEffect(() => {
    const jump = reports.current;
    if (quoteState !== 'found' || jump.jumpId !== jumpId || jump.scrolled || !jump.mark) return;
    jump.scrolled = true;
    jump.mark.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [quoteState, jumpId]);

  return (
    <div className="h-full min-h-0 flex flex-col bg-[#e9eef4]">
      <div className="px-4 py-3 bg-white border-b flex items-center justify-between">
        <div>
          <div className="font-semibold text-sm truncate">{documentTitle}</div>
          <div className="text-[11px] text-slate-500">Secure PDF Workbench</div>
        </div>
        <span className="text-[10px] font-semibold px-2 py-1 rounded-full bg-emerald-50 text-emerald-700">
          PRIVATE VIEW
        </span>
      </div>
      <PDFToolbar />
      <div
        ref={container}
        className="flex-1 overflow-auto p-5"
        data-quote-highlight={quoteState ?? undefined}
      >
        {error ? (
          <div className="p-6 bg-white border rounded-xl text-red-600 text-sm leading-6">
            {error}
          </div>
        ) : !pdf ? (
          <div className="text-center text-slate-500 mt-20">Loading contract…</div>
        ) : (
          Array.from({ length: pdf.numPages }, (_, i) => (
            <PDFCanvasPage
              key={i + 1}
              pdf={pdf}
              pageNumber={i + 1}
              scale={s.scale}
              target={
                activeTarget && i + 1 >= activeTarget.pageStart && i + 1 <= activeTarget.pageEnd
                  ? activeTarget
                  : null
              }
              jumpId={jumpId}
              onQuote={onQuote}
            />
          ))
        )}
      </div>
    </div>
  );
}
