import { render, waitFor } from '@testing-library/react';
import type { PDFDocumentProxy } from 'pdfjs-dist';
import { describe, expect, it, vi } from 'vitest';
import { PDFCanvasPage } from '@/features/document-viewer/components/PDFCanvasPage';

// A stand-in for the parts of PDFDocumentProxy the page uses; the real pdf.js needs a worker.
function fakePdf() {
  const cancel = vi.fn();
  const renderCall = vi.fn((_params: unknown) => ({
    promise: new Promise<void>(() => {}),
    cancel,
  }));
  const viewport = { width: 600, height: 800 };
  const page = {
    getViewport: vi.fn(() => viewport),
    render: renderCall,
  };
  const pdf = { getPage: vi.fn(async () => page) } as unknown as PDFDocumentProxy;
  return { pdf, page, renderCall, cancel, viewport };
}

describe('PDFCanvasPage (pdfjs-dist 6.x render API)', () => {
  it('renders the page into its own canvas, sized to the viewport', async () => {
    const { pdf, renderCall, viewport } = fakePdf();
    const { container } = render(
      <PDFCanvasPage pdf={pdf} pageNumber={3} scale={1.5} target={null} jumpId={0} />,
    );

    await waitFor(() => expect(renderCall).toHaveBeenCalledTimes(1));
    const canvas = container.querySelector('canvas');
    expect(pdf.getPage).toHaveBeenCalledWith(3);
    // 6.x takes `canvas`; `canvasContext` is only a backwards-compatibility fallback.
    expect(renderCall).toHaveBeenCalledWith({ canvas, viewport });
    expect(canvas?.width).toBe(600);
    expect(canvas?.height).toBe(800);
  });

  it('cancels an unfinished render when the page unmounts', async () => {
    const { pdf, renderCall, cancel } = fakePdf();
    const { unmount } = render(
      <PDFCanvasPage pdf={pdf} pageNumber={1} scale={1} target={null} jumpId={0} />,
    );
    await waitFor(() => expect(renderCall).toHaveBeenCalled());

    unmount();

    expect(cancel).toHaveBeenCalledTimes(1);
  });
});
