"""Slice 2f: extraction, cleaning and chunking on PDFs generated in the test."""

import asyncio
import itertools

import pymupdf
import pytest
from pydantic import ValidationError

from app.ingestion.chunking import chunk_pages, count_tokens
from app.ingestion.cleaning import clean_pages
from app.ingestion.errors import NO_TEXT_MESSAGE, NoTextError, UnreadablePdfError
from app.ingestion.extraction import extract_pages, extract_pages_async
from app.ingestion.models import CleanPage
from app.settings import Settings

# A4 in points; header and footer sit inside the default 8% bands.
PAGE_WIDTH, PAGE_HEIGHT = 595, 842
HEADER_Y, BODY_Y, FOOTER_Y = 30, 120, 820


def settings(**overrides: object) -> Settings:
    # _env_file=None: tests never read services/ai/.env.
    return Settings(_env_file=None, **overrides)


def make_pdf(pages: list[list[tuple[float, str]]]) -> bytes:
    """Each page is a list of (y, text) lines; each line becomes its own text block."""
    doc = pymupdf.open()
    for lines in pages:
        page = doc.new_page(width=PAGE_WIDTH, height=PAGE_HEIGHT)
        for y, text in lines:
            page.insert_text((72, y), text, fontsize=11)
    data = doc.tobytes()
    doc.close()
    return data


def contract_pdf(page_count: int = 3) -> bytes:
    return make_pdf(
        [
            [
                (HEADER_Y, "ACME LEGAL - Confidential"),
                (BODY_Y, f"Clause {n}: The tenant shall pay rent on the first day of each month."),
                (FOOTER_Y, f"Page {n} of {page_count}"),
            ]
            for n in range(1, page_count + 1)
        ]
    )


def test_extracts_text_per_page_in_reading_order() -> None:
    pages = extract_pages(contract_pdf())
    assert [p.page_number for p in pages] == [1, 2, 3]
    texts = [b.text.strip() for b in pages[1].blocks]
    assert texts == [
        "ACME LEGAL - Confidential",
        "Clause 2: The tenant shall pay rent on the first day of each month.",
        "Page 2 of 3",
    ]


def test_extraction_runs_in_a_threadpool_from_async_code() -> None:
    pages = asyncio.run(extract_pages_async(contract_pdf(1)))
    assert len(pages) == 1


@pytest.mark.parametrize("data", [b"", b"this is not a pdf at all", b"%PDF-1.7 truncated"])
def test_unreadable_bytes_raise_unreadable_pdf(data: bytes) -> None:
    with pytest.raises(UnreadablePdfError):
        extract_pages(data)


def test_removes_repeated_headers_footers_and_page_numbers() -> None:
    clean = clean_pages(extract_pages(contract_pdf()), settings())
    assert [p.text for p in clean] == [
        f"Clause {n}: The tenant shall pay rent on the first day of each month." for n in (1, 2, 3)
    ]


def test_keeps_a_band_line_that_appears_only_once() -> None:
    pdf = make_pdf([[(HEADER_Y, "SCHEDULE A"), (BODY_Y, "Body text.")], [(BODY_Y, "More text.")]])
    clean = clean_pages(extract_pages(pdf), settings())
    assert clean[0].text == "SCHEDULE A\n\nBody text."


def test_fixes_hyphenation_and_whitespace_keeps_paragraphs() -> None:
    doc = pymupdf.open()
    page = doc.new_page(width=PAGE_WIDTH, height=PAGE_HEIGHT)
    page.insert_text(
        (72, 120), "The inter-\nnational   agreement binds\nboth parties.", fontsize=11
    )
    page.insert_text((72, 300), "The Non-\nDisclosure clause survives.", fontsize=11)
    clean = clean_pages(extract_pages(doc.tobytes()), settings())
    assert clean[0].text == (
        "The international agreement binds both parties.\n\nThe Non-Disclosure clause survives."
    )


def test_blank_pdf_fails_with_the_uc06_message() -> None:
    blank = make_pdf([[], []])
    with pytest.raises(NoTextError) as exc:
        clean_pages(extract_pages(blank), settings())
    assert exc.value.message == NO_TEXT_MESSAGE
    assert NO_TEXT_MESSAGE == (
        "Unable to extract text from this document. Please ensure it is a text-based PDF."
    )


def test_pdf_with_only_headers_and_page_numbers_counts_as_no_text() -> None:
    pdf = make_pdf([[(HEADER_Y, "ACME"), (FOOTER_Y, f"Page {n}")] for n in (1, 2, 3)])
    with pytest.raises(NoTextError):
        clean_pages(extract_pages(pdf), settings())


def long_pages() -> list[CleanPage]:
    sentence = "The lessee shall maintain the premises in good repair at all times. "
    return [CleanPage(page_number=n, text=sentence * 60) for n in (1, 2, 3)]


def test_chunks_are_at_most_512_tokens_with_64_token_overlap() -> None:
    s = settings()
    chunks = chunk_pages(long_pages(), s)
    assert len(chunks) > 3
    assert [c.chunk_index for c in chunks] == list(range(len(chunks)))
    assert all(c.token_count <= s.chunk_tokens for c in chunks)
    assert all(c.token_count == s.chunk_tokens for c in chunks[:-1])


def test_consecutive_chunks_share_the_overlap() -> None:
    # Unique words, so a match can only come from the overlap, not from repeated text.
    words = " ".join(f"term{i}" for i in range(2000))
    s = settings()
    first, second, *_ = chunk_pages([CleanPage(page_number=1, text=words)], s)
    head = second.text.split()[:10]
    assert " ".join(head) in first.text
    # ...and the overlap is about 64 tokens, not the whole chunk.
    assert count_tokens(first.text[first.text.index(head[0]) :], s) <= s.chunk_overlap_tokens + 2


def test_chunks_record_their_page_range() -> None:
    chunks = chunk_pages(long_pages(), settings())
    assert chunks[0].page_start == 1
    assert chunks[-1].page_end == 3
    assert any(c.page_start < c.page_end for c in chunks)  # a chunk spanning a page break
    for prev, nxt in itertools.pairwise(chunks):
        assert prev.page_start <= nxt.page_start


def test_short_document_is_one_chunk() -> None:
    pages = [CleanPage(page_number=1, text="Short."), CleanPage(page_number=2, text="")]
    chunks = chunk_pages(pages, settings())
    assert [(c.text, c.page_start, c.page_end) for c in chunks] == [("Short.", 1, 1)]
    assert chunks[0].token_count == count_tokens("Short.", settings())


def test_overlap_must_be_smaller_than_chunk_size() -> None:
    with pytest.raises(ValidationError):
        settings(chunk_tokens=64, chunk_overlap_tokens=64)


def test_full_pipeline_on_a_generated_contract() -> None:
    s = settings()
    chunks = chunk_pages(clean_pages(extract_pages(contract_pdf(5)), s), s)
    assert len(chunks) == 1
    assert "ACME LEGAL" not in chunks[0].text
    assert "Page 3 of 5" not in chunks[0].text
    assert (chunks[0].page_start, chunks[0].page_end) == (1, 5)
