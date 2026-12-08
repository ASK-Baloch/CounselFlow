import { describe, expect, it } from 'vitest';
import { findQuote, type ItemRange } from '@/features/document-viewer/quoteMatch';

function highlighted(items: string[], ranges: ItemRange[] | null): string[] {
  return (ranges ?? []).map(({ item, start, end }) => (items[item] ?? '').slice(start, end));
}

describe('findQuote (ADR-011 viewer highlight)', () => {
  it('finds a quote inside one text item', () => {
    const items = ['2. Termination for Breach. Either party may terminate this Agreement'];
    const ranges = findQuote(items, 'Either party may terminate');
    expect(highlighted(items, ranges)).toEqual(['Either party may terminate']);
  });

  it('spans items split mid-word and across lines, as pdf.js splits them', () => {
    const items = ['Either party may ter', 'minate this Agree', 'ment for a material breach', ''];
    const ranges = findQuote(items, 'may terminate this Agreement for a material');
    expect(highlighted(items, ranges)).toEqual([
      'may ter',
      'minate this Agree',
      'ment for a material',
    ]);
  });

  it('ignores line-end hyphenation and whitespace differences from PyMuPDF', () => {
    const items = ['The Executive will receive an amount equal to twice the Base Sal-', 'ary'];
    const ranges = findQuote(items, 'twice the Base Salary');
    expect(highlighted(items, ranges)).toEqual(['twice the Base Sal-', 'ary']);
  });

  it('matches typographic quotes and dashes against their ASCII forms', () => {
    const items = ['ninety (90) days’ written notice – in full'];
    const ranges = findQuote(items, "ninety (90) days' written notice - in full");
    expect(highlighted(items, ranges)).toEqual(['ninety (90) days’ written notice – in full']);
  });

  it('is case-sensitive, like the server check', () => {
    expect(findQuote(['Either party may terminate'], 'EITHER PARTY')).toBeNull();
  });

  it('highlights each part of a quote with omissions, in order, even inside one item', () => {
    const items = [
      'This Agreement is by and between Acme Inc., a Texas corporation with',
      'offices in Austin, and Beta Ltd. ("Supplier").',
    ];
    const ranges = findQuote(items, 'by and between Acme Inc. … and Beta Ltd. ("Supplier")');
    expect(highlighted(items, ranges)).toEqual([
      'by and between Acme Inc.',
      'and Beta Ltd. ("Supplier")',
    ]);
    expect(findQuote(items, 'This Agreement...a Texas corporation')).toEqual([
      { item: 0, start: 0, end: 14 },
      { item: 0, start: 44, end: 63 },
    ]);
  });

  it('does not match a quote with omissions whose parts are out of order or missing', () => {
    const items = ['This Agreement is by and between Acme Inc. and Beta Ltd.'];
    expect(findQuote(items, 'Beta Ltd. … Acme Inc.')).toBeNull();
    expect(findQuote(items, 'Acme Inc. … Gamma Ltd.')).toBeNull();
    expect(findQuote(items, '…')).toBeNull();
  });

  it('returns null when the quote is not on the page (the page jump is the fallback)', () => {
    expect(findQuote(['Governing Law. New York.'], 'Either party may terminate')).toBeNull();
    expect(findQuote(['anything'], '   ')).toBeNull();
  });
});
