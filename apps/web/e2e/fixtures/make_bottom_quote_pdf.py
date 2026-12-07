"""Generates bottom-quote.pdf for the citation-scroll E2E (regression test for 2aac4fb).

Page 2 ends with BOTTOM_QUOTE near the bottom edge, so a page jump that shows only the top of
page 2 leaves the quote out of view. Run from services/ai (needs PyMuPDF):
    python ../../apps/web/e2e/fixtures/make_bottom_quote_pdf.py
"""

from pathlib import Path

import pymupdf

BOTTOM_QUOTE = "The notice period for termination for convenience is ninety (90) days."
FILLER = "This clause intentionally left as filler text for layout purposes only."
WIDTH, HEIGHT = 595, 842


def page(doc: pymupdf.Document, title: str, last_line: str | None) -> None:
    p = doc.new_page(width=WIDTH, height=HEIGHT)
    p.insert_text((72, 72), title, fontsize=14)
    y = 110
    while y < 700:
        p.insert_text((72, y), FILLER, fontsize=10)
        y += 18
    if last_line:
        p.insert_text((72, 790), last_line, fontsize=10)


doc = pymupdf.open()
page(doc, "1. Services", None)
page(doc, "2. Termination", BOTTOM_QUOTE)
page(doc, "3. General", None)
out = Path(__file__).with_name("bottom-quote.pdf")
doc.save(out, garbage=4, deflate=True)
print(out, out.stat().st_size, "bytes")
