"""Server-side citation handling (ADR-011, CLAUDE.md §8).

The model streams its answer, then the sentinel line, then a JSON list of `{"n", "quote"}`. The
splitter lets answer text through while holding back anything that could be the start of the
sentinel; the citation block is parsed and every citation is checked against the chunks that were
actually retrieved. Only citations whose quote really appears in their chunk survive.
"""

import json
import logging
import re
import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from pydantic import BaseModel, ConfigDict, StrictInt, ValidationError

from app.messages import ANSWER_NOT_FOUND_MESSAGE
from app.prompt import SENTINEL
from app.retrieval import RetrievedChunk

logger = logging.getLogger(__name__)

DropReason = Literal["unknown_marker", "quote_not_found", "empty_quote", "malformed"]
AnswerStatus = Literal["answered", "fallback"]

_QUOTE_CHARS = str.maketrans(
    {
        "‘": "'",
        "’": "'",
        "‚": "'",
        "‛": "'",
        "′": "'",
        "“": '"',
        "”": '"',
        "„": '"',
        "‟": '"',
        "″": '"',
        "‐": "-",
        "‑": "-",
        "‒": "-",
        "–": "-",
        "—": "-",
        "―": "-",
        "−": "-",
        "­": None,
    }
)
_WHITESPACE = re.compile(r"\s+")
# `[2]` or `[1, 3]`: a marker group in the answer text.
_MARKER_GROUP = re.compile(r"\[(\d+(?:\s*,\s*\d+)*)\]")
_SPACE_BEFORE_PUNCTUATION = re.compile(r"[ \t]+([.,;:!?)])")
_DOUBLE_SPACES = re.compile(r"[ \t]{2,}")
_CODE_FENCE = re.compile(r"^```[a-zA-Z]*\s*|\s*```$")
# An omission inside a quote. NFKC (in `normalise`) has already turned "…" into "...".
_ELLIPSIS = re.compile(r"\s*\.{3,}\s*")


def normalise(text: str) -> str:
    """NFKC, soft hyphens removed, typographic quotes and dashes as ASCII, whitespace collapsed."""
    text = unicodedata.normalize("NFKC", text).translate(_QUOTE_CHARS)
    return _WHITESPACE.sub(" ", text).strip()


def quote_in_chunk(quote: str, chunk_text: str) -> bool:
    """ADR-011: the normalised quote is in the chunk verbatim or, when it marks omissions with an
    ellipsis, every part between them is, in the same order (parts never overlap)."""
    if quote in chunk_text:
        return True
    parts = [part for part in _ELLIPSIS.split(quote) if part]
    if not parts:
        return False
    position = 0
    for part in parts:
        found = chunk_text.find(part, position)
        if found < 0:
            return False
        position = found + len(part)
    return True


class SentinelSplitter:
    """Separates the streamed answer from the citation block that follows the sentinel."""

    def __init__(self) -> None:
        self._pending = ""
        self._tail: list[str] = []
        self._found = False

    def feed(self, text: str) -> str:
        """Returns the answer text that is safe to show now."""
        if self._found:
            self._tail.append(text)
            return ""
        buffer = self._pending + text
        index = buffer.find(SENTINEL)
        if index >= 0:
            self._found = True
            self._pending = ""
            self._tail.append(buffer[index + len(SENTINEL) :])
            return buffer[:index]
        hold = _partial_sentinel_length(buffer)
        self._pending = buffer[len(buffer) - hold :] if hold else ""
        return buffer[: len(buffer) - hold]

    def finish(self) -> tuple[str, str | None]:
        """Returns (answer text still held back, the citation block or None if none was sent)."""
        if self._found:
            return "", "".join(self._tail)
        rest, self._pending = self._pending, ""
        return rest, None


def _partial_sentinel_length(buffer: str) -> int:
    """Length of the longest end of `buffer` that could be the start of the sentinel."""
    for size in range(min(len(SENTINEL) - 1, len(buffer)), 0, -1):
        if SENTINEL.startswith(buffer[-size:]):
            return size
    return 0


class RawCitation(BaseModel):
    model_config = ConfigDict(extra="ignore")

    n: StrictInt
    quote: str


@dataclass(frozen=True)
class ValidCitation:
    marker: int
    chunk: RetrievedChunk
    quote: str


@dataclass(frozen=True)
class DroppedCitation:
    marker: int | None
    reason: DropReason
    # The model's quote, kept only for eval diagnostics (never logged).
    quote: str | None = None


def parse_citation_block(block: str | None) -> tuple[list[RawCitation], list[DroppedCitation]]:
    if block is None:
        return [], []
    text = _CODE_FENCE.sub("", block.strip())
    start, end = text.find("["), text.rfind("]")
    if start < 0 or end < start:
        return [], [DroppedCitation(None, "malformed")]
    try:
        items = json.loads(text[start : end + 1])
    except json.JSONDecodeError:
        return [], [DroppedCitation(None, "malformed")]
    if not isinstance(items, list):
        return [], [DroppedCitation(None, "malformed")]
    parsed: list[RawCitation] = []
    dropped: list[DroppedCitation] = []
    for item in items:
        try:
            parsed.append(RawCitation.model_validate(item))
        except ValidationError:
            marker = item.get("n") if isinstance(item, dict) else None
            dropped.append(
                DroppedCitation(marker if isinstance(marker, int) else None, "malformed")
            )
    return parsed, dropped


def validate_citations(
    raw: Sequence[RawCitation], chunks: Sequence[RetrievedChunk]
) -> tuple[list[ValidCitation], list[DroppedCitation]]:
    """Keeps a citation only if its marker names a retrieved chunk that contains its quote."""
    kept: list[ValidCitation] = []
    dropped: list[DroppedCitation] = []
    seen: set[tuple[int, str]] = set()
    for citation in raw:
        if not 1 <= citation.n <= len(chunks):
            dropped.append(DroppedCitation(citation.n, "unknown_marker", citation.quote))
            continue
        quote = normalise(citation.quote)
        if not quote:
            dropped.append(DroppedCitation(citation.n, "empty_quote", citation.quote))
            continue
        chunk = chunks[citation.n - 1]
        if not quote_in_chunk(quote, normalise(chunk.text)):
            dropped.append(DroppedCitation(citation.n, "quote_not_found", citation.quote))
            continue
        if (citation.n, quote) in seen:
            continue
        seen.add((citation.n, quote))
        kept.append(ValidCitation(marker=citation.n, chunk=chunk, quote=citation.quote.strip()))
    return kept, dropped


def is_not_found_answer(answer: str) -> bool:
    return normalise(answer).rstrip(".") == normalise(ANSWER_NOT_FOUND_MESSAGE).rstrip(".")


def strip_unsupported_markers(answer: str, valid_markers: set[int]) -> str:
    def replace(match: re.Match[str]) -> str:
        numbers = [int(n) for n in re.split(r"\s*,\s*", match.group(1))]
        kept = [n for n in numbers if n in valid_markers]
        return f"[{', '.join(str(n) for n in kept)}]" if kept else ""

    text = _MARKER_GROUP.sub(replace, answer)
    text = _SPACE_BEFORE_PUNCTUATION.sub(r"\1", text)
    return _DOUBLE_SPACES.sub(" ", text).strip()


def finalise_answer(
    answer: str, kept: Sequence[ValidCitation]
) -> tuple[str, AnswerStatus, list[ValidCitation]]:
    """ADR-011 steps 4-6: the canonical answer text, its status, and the citations to store."""
    if is_not_found_answer(answer) or not answer.strip():
        return ANSWER_NOT_FOUND_MESSAGE, "fallback", []
    if not kept:
        return ANSWER_NOT_FOUND_MESSAGE, "fallback", []
    text = strip_unsupported_markers(answer, {c.marker for c in kept})
    return text, "answered", sorted(kept, key=lambda c: c.marker)
