"""SRS-19: text extraction with PyMuPDF, keeping page boundaries and paragraph blocks."""

from pathlib import Path

import pymupdf
from starlette.concurrency import run_in_threadpool

from app.ingestion.errors import UnreadablePdfError
from app.ingestion.models import RawPage, TextBlock

# PyMuPDF block tuples: (x0, y0, x1, y1, text, block_no, block_type); type 0 is text.
_TEXT_BLOCK = 0


def _open(source: bytes | Path) -> pymupdf.Document | None:
    try:
        if isinstance(source, Path):
            return pymupdf.open(source, filetype="pdf")
        return pymupdf.open(stream=source, filetype="pdf")
    except (pymupdf.FileDataError, pymupdf.EmptyFileError):
        return None


def extract_pages(source: bytes | Path) -> list[RawPage]:
    """Parses the PDF from bytes or a file on disk. Blocking: use `extract_pages_async`."""
    document = _open(source)
    if document is None:
        # Raised outside the except block: a chained traceback would keep the half-opened
        # document, and on Windows its file handle, alive, so the temp file could not be removed.
        raise UnreadablePdfError
    with document:
        if document.needs_pass:
            raise UnreadablePdfError
        pages: list[RawPage] = []
        for index, page in enumerate(document):
            # sort=True orders blocks top-to-bottom, left-to-right (reading order).
            blocks = [
                TextBlock(text=b[4], top=b[1], bottom=b[3])
                for b in page.get_text("blocks", sort=True)
                if b[6] == _TEXT_BLOCK and b[4].strip()
            ]
            pages.append(RawPage(page_number=index + 1, height=page.rect.height, blocks=blocks))
        return pages


async def extract_pages_async(source: bytes | Path) -> list[RawPage]:
    """CLAUDE.md §6: no blocking work inside async endpoints, so parsing runs in a threadpool."""
    return await run_in_threadpool(extract_pages, source)
