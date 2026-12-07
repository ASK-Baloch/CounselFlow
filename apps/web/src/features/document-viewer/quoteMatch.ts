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

/** Returns the item ranges that make up the quote, or null when it is not on this page. */
export function findQuote(items: readonly string[], quote: string): ItemRange[] | null {
  const needle = [...quote].map(matchForm).join('');
  if (!needle) return null;

  // One entry per character of the normalised page text, pointing back into the items.
  let haystack = '';
  const origin: { item: number; offset: number }[] = [];
  items.forEach((text, item) => {
    let offset = 0;
    for (const ch of text) {
      const form = matchForm(ch);
      for (const unit of form) {
        haystack += unit;
        origin.push({ item, offset });
      }
      offset += ch.length;
    }
  });

  const at = haystack.indexOf(needle);
  if (at < 0) return null;
  const first = origin[at];
  const last = origin[at + needle.length - 1];
  if (!first || !last) return null;

  const ranges: ItemRange[] = [];
  for (let item = first.item; item <= last.item; item += 1) {
    const text = items[item] ?? '';
    const start = item === first.item ? first.offset : 0;
    const end = item === last.item ? last.offset + charLengthAt(text, last.offset) : text.length;
    if (end > start) ranges.push({ item, start, end });
  }
  return ranges;
}

function charLengthAt(text: string, offset: number): number {
  const code = text.codePointAt(offset);
  return code !== undefined && code > 0xffff ? 2 : 1;
}
