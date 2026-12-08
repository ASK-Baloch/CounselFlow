/** ADR-011: marks a cited quote inside pdf.js text-layer spans, and removes the marks again. */

export const HIGHLIGHT_CLASS = 'cf-quote-highlight';

/**
 * Wraps each [start, end) span of the element's text in a mark and returns the marks. Spans are in
 * order and disjoint; a quote with omissions ("A … B") can put several in one text-layer span.
 */
export function highlight(div: HTMLElement, spans: readonly [number, number][]): HTMLElement[] {
  const text = div.textContent ?? '';
  const children: (string | HTMLElement)[] = [];
  const marks: HTMLElement[] = [];
  let position = 0;
  for (const [start, end] of spans) {
    const mark = document.createElement('mark');
    mark.className = HIGHLIGHT_CLASS;
    mark.textContent = text.slice(start, end);
    children.push(text.slice(position, start), mark);
    marks.push(mark);
    position = end;
  }
  children.push(text.slice(position));
  div.replaceChildren(...children);
  return marks;
}

/** Puts every highlighted span back to plain text. */
export function clearHighlights(container: HTMLElement): void {
  for (const mark of container.querySelectorAll(`mark.${HIGHLIGHT_CLASS}`)) {
    const span = mark.parentElement;
    if (span) span.textContent = span.textContent ?? '';
  }
}
