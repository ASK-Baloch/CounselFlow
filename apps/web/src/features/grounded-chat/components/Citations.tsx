'use client';
import type { Citation } from '@counselflow/shared';
import { FileSearch2 } from 'lucide-react';
import { Fragment } from 'react';
import { useDocumentViewerStore } from '@/features/document-viewer/stores/useDocumentViewerStore';

// `[2]` or `[1, 3]` in answer text (ADR-011 markers).
const MARKER_GROUP = /\[(\d+(?:\s*,\s*\d+)*)\]/g;

function pagesLabel(c: Citation): string {
  return c.pageStart === c.pageEnd ? `Page ${c.pageStart}` : `Pages ${c.pageStart}–${c.pageEnd}`;
}

function useJump() {
  const jumpTo = useDocumentViewerStore((s) => s.jumpTo);
  return (c: Citation) => jumpTo({ pageStart: c.pageStart, pageEnd: c.pageEnd, quote: c.quote });
}

/**
 * Plain text only (plan D13: no Markdown, links or HTML from the model). Inline `[n]` markers that
 * match a validated citation become badges that jump to the source; any others are shown as text.
 */
export function AnswerText({ text, citations }: { text: string; citations: Citation[] }) {
  const jump = useJump();
  const byMarker = new Map(citations.map((c) => [c.marker, c]));
  const parts: React.ReactNode[] = [];
  let last = 0;
  for (const match of text.matchAll(MARKER_GROUP)) {
    const index = match.index ?? 0;
    parts.push(text.slice(last, index));
    const markers = (match[1] ?? '').split(',').map((n) => Number(n.trim()));
    parts.push(
      <Fragment key={index}>
        {markers.map((marker) => {
          const citation = byMarker.get(marker);
          return citation ? (
            <button
              key={marker}
              type="button"
              onClick={() => jump(citation)}
              aria-label={`Citation ${marker}: ${pagesLabel(citation)}`}
              className="mx-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded bg-teal-100 px-1 align-super text-[10px] font-bold text-teal-800 hover:bg-teal-200"
            >
              {marker}
            </button>
          ) : (
            <span key={marker}>[{marker}]</span>
          );
        })}
      </Fragment>,
    );
    last = index + match[0].length;
  }
  parts.push(text.slice(last));
  return <span className="whitespace-pre-wrap">{parts}</span>;
}

/** Decision 2026-12-08: every validated citation is a source chip under the answer. */
export function SourceChips({ citations }: { citations: Citation[] }) {
  const jump = useJump();
  if (citations.length === 0) return null;
  return (
    <ul className="mt-2 flex flex-wrap gap-2" aria-label="Sources">
      {citations.map((c) => (
        <li key={`${c.marker}-${c.chunkIndex}-${c.quote.length}`}>
          <button
            type="button"
            onClick={() => jump(c)}
            title={c.quote}
            className="inline-flex items-center gap-1.5 rounded-full border border-teal-200 bg-teal-50 px-2.5 py-1.5 text-[11px] font-semibold text-teal-800 transition hover:bg-teal-100"
          >
            <FileSearch2 size={12} aria-hidden="true" />
            <span>
              [{c.marker}] {pagesLabel(c)}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
