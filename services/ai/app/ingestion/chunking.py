"""SRS-21: ~512-token chunks with 64-token overlap, each keeping its page range and index."""

from functools import lru_cache

import tiktoken

from app.ingestion.models import Chunk, CleanPage
from app.settings import Settings

_PAGE_SEPARATOR = "\n\n"


@lru_cache
def _encoding(name: str) -> tiktoken.Encoding:
    return tiktoken.get_encoding(name)


def count_tokens(text: str, settings: Settings) -> int:
    return len(_encoding(settings.tokenizer_encoding).encode(text))


def chunk_pages(pages: list[CleanPage], settings: Settings) -> list[Chunk]:
    """
    Slides a window of `chunk_tokens` over the whole document, advancing by
    `chunk_tokens - chunk_overlap_tokens`, so consecutive chunks share exactly the overlap.
    Every token remembers its page, which gives each chunk its page range.
    """
    encoding = _encoding(settings.tokenizer_encoding)
    separator = encoding.encode(_PAGE_SEPARATOR)
    tokens: list[int] = []
    token_pages: list[int] = []
    for page in pages:
        if not page.text:
            continue
        page_tokens = encoding.encode(page.text)
        if tokens:
            # The separator belongs to the page that follows it.
            page_tokens = separator + page_tokens
        tokens.extend(page_tokens)
        token_pages.extend([page.page_number] * len(page_tokens))

    size = settings.chunk_tokens
    stride = size - settings.chunk_overlap_tokens
    chunks: list[Chunk] = []
    start = 0
    while start < len(tokens):
        end = min(start + size, len(tokens))
        # A window edge can split a multi-byte character; drop the partial bytes, not the chunk.
        text = encoding.decode_bytes(tokens[start:end]).decode("utf-8", errors="ignore").strip()
        if text:
            chunks.append(
                Chunk(
                    chunk_index=len(chunks),
                    text=text,
                    page_start=token_pages[start],
                    page_end=token_pages[end - 1],
                    token_count=end - start,
                )
            )
        if end == len(tokens):
            break
        start += stride
    return chunks
