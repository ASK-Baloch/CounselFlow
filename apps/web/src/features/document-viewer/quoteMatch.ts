/**
 * ADR-011: finds a citation's quote in a page's pdf.js text-layer items.
 *
 * The quote was validated against PyMuPDF's text, while pdf.js splits the same page into its own
 * items (often mid-word or mid-line), so matching ignores whitespace and hyphens after the same
 * normalisation the server uses (NFKC, typographic quotes and dashes as ASCII, no soft hyphens).
 * The result maps back to character ranges inside the original items, ready to highlight.
 */

export interface ItemRange {
  item: number;
  start: number;
  end: number;
}

const CHAR_MAP: Record<string, string> = {
  '‘': "'",
  '’': "'",
  '‚': "'",
  '‛': "'",
  '′': "'",
  '“': '"',
  '”': '"',
  '„': '"',
  '‟': '"',
  '″': '"',
  '‐': '-',
  '‑': '-',
  '‒': '-',
  '–': '-',
  '—': '-',
  '―': '-',
  '−': '-',
  '­': '',
};

/** Normalises one source character; '' means it does not take part in matching. */
function matchForm(ch: string): string {
  const mapped = (CHAR_MAP[ch] ?? ch).normalize('NFKC');
  return mapped.replace(/[\s-]/g, '');
}

// An omission inside a quote ("…" or three or more dots), as the server accepts it (ADR-011).
const ELLIPSIS = /\s*(?:\.{3,}|…)\s*/u;

interface PageText {
  haystack: string;
  // One entry per character of the normalised page text, pointing back into the items.
  origin: { item: number; offset: number }[];
}

function needleOf(text: string): string {
  return [...text].map(matchForm).join('');
}

function pageText(items: readonly string[]): PageText {
  let haystack = '';
  const origin: PageText['origin'] = [];
  items.forEach((text, item) => {
    let offset = 0;
    for (const ch of text) {
      for (const unit of matchForm(ch)) {
        haystack += unit;
        origin.push({ item, offset });
      }
      offset += ch.length;
    }
  });
  return { haystack, origin };
}

function rangesAt(
  items: readonly string[],
  page: PageText,
  at: number,
  length: number,
): ItemRange[] {
  const first = page.origin[at];
  const last = page.origin[at + length - 1];
  if (!first || !last) return [];
  const ranges: ItemRange[] = [];
  for (let item = first.item; item <= last.item; item += 1) {
    const text = items[item] ?? '';
    const start = item === first.item ? first.offset : 0;
    const end = item === last.item ? last.offset + charLengthAt(text, last.offset) : text.length;
    if (end > start) ranges.push({ item, start, end });
  }
  return ranges;
}

/**
 * Returns the item ranges that make up the quote, or null when it is not on this page. A quote
 * with omissions ("A … B") matches when every part is found in order; each part is highlighted.
 */
export function findQuote(items: readonly string[], quote: string): ItemRange[] | null {
  const needle = needleOf(quote);
  if (!needle) return null;
  const page = pageText(items);

  const at = page.haystack.indexOf(needle);
  if (at >= 0) return rangesAt(items, page, at, needle.length);

  const parts = quote
    .split(ELLIPSIS)
    .map(needleOf)
    .filter((part) => part.length > 0);
  if (parts.length === 0) return null;
  const ranges: ItemRange[] = [];
  let position = 0;
  for (const part of parts) {
    const found = page.haystack.indexOf(part, position);
    if (found < 0) return null;
    ranges.push(...rangesAt(items, page, found, part.length));
    position = found + part.length;
  }
  return ranges;
}

function charLengthAt(text: string, offset: number): number {
  const code = text.codePointAt(offset);
  return code !== undefined && code > 0xffff ? 2 : 1;
}
