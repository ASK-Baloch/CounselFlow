import { describe, expect, it } from 'vitest';
import {
  HIGHLIGHT_CLASS,
  clearHighlights,
  highlight,
} from '@/features/document-viewer/textHighlight';

function span(text: string): { container: HTMLElement; div: HTMLElement } {
  const container = document.createElement('div');
  const div = document.createElement('span');
  div.textContent = text;
  container.append(div);
  return { container, div };
}

describe('text-layer highlight (ADR-011)', () => {
  it('marks one range and keeps the surrounding text', () => {
    const { div } = span('Either party may terminate this Agreement');
    const [mark] = highlight(div, [[7, 26]]);
    expect(mark?.textContent).toBe('party may terminate');
    expect(div.textContent).toBe('Either party may terminate this Agreement');
  });

  it('marks several ranges of one span for a quote with omissions', () => {
    const { div } = span('This Agreement is by and between Acme Inc., a Texas corporation');
    const marks = highlight(div, [
      [0, 14],
      [44, 63],
    ]);
    expect(marks.map((m) => m.textContent)).toEqual(['This Agreement', 'a Texas corporation']);
    expect(div.querySelectorAll(`mark.${HIGHLIGHT_CLASS}`)).toHaveLength(2);
    expect(div.textContent).toBe('This Agreement is by and between Acme Inc., a Texas corporation');
  });

  it('clears every mark back to plain text', () => {
    const { container, div } = span('one two three');
    highlight(div, [
      [0, 3],
      [8, 13],
    ]);
    clearHighlights(container);
    expect(container.querySelector('mark')).toBeNull();
    expect(div.textContent).toBe('one two three');
  });
});
