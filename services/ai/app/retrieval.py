"""Grounded retrieval for chat (SRS-26, UC-07 steps 4-5, ADR-005, ADR-011).

Embeds the question with the ingestion model (`input_type=query`), searches the workspace namespace
for the document's top-k chunks, converts Pinecone's float metadata to ints, and keeps only chunks
at or above the similarity threshold. When nothing clears it, the caller returns the UC-07 alt 1
fallback without calling the LLM (CLAUDE.md §8).
"""

import logging
import math
from collections.abc import Mapping
from dataclasses import dataclass
from typing import Any

from app.settings import Settings
from app.vectors import SearchMatch, VectorStore

logger = logging.getLogger(__name__)


@dataclass(frozen=True)
class RetrievedChunk:
    document_id: str
    chunk_index: int
    page_start: int
    page_end: int
    text: str
    score: float


@dataclass(frozen=True)
class Retrieval:
    # At or above the threshold, best first; these are the only chunks the prompt may use.
    chunks: list[RetrievedChunk]
    # The best score among usable matches, whether or not it cleared the threshold (ADR-005 eval).
    top_score: float | None
    # Every usable match with its score, best first (the eval sweep needs the ones below the gate).
    candidates: list[RetrievedChunk]
    query_tokens: int
    malformed: int


class MalformedChunkError(ValueError):
    """A match whose metadata cannot be trusted; it never reaches the prompt."""


def _as_int(fields: Mapping[str, Any], name: str, minimum: int) -> int:
    """Pinecone returns stored integers as floats (measured in Phase 2): only whole values pass."""
    value = fields.get(name)
    if isinstance(value, bool) or not isinstance(value, int | float):
        raise MalformedChunkError(f"{name} is missing or not a number")
    if not math.isfinite(value) or value != math.floor(value):
        raise MalformedChunkError(f"{name} is not a whole number")
    number = int(value)
    if number < minimum:
        raise MalformedChunkError(f"{name} is below {minimum}")
    return number


def to_chunk(match: SearchMatch, document_id: str) -> RetrievedChunk:
    fields = match.fields
    if fields.get("documentId") != document_id:
        # The search filters by documentId; a different one means the filter did not apply.
        raise MalformedChunkError("documentId does not match the requested document")
    text = fields.get("text")
    if not isinstance(text, str) or not text.strip():
        raise MalformedChunkError("text is missing")
    if not math.isfinite(match.score):
        raise MalformedChunkError("score is missing")
    page_start = _as_int(fields, "pageStart", 1)
    page_end = _as_int(fields, "pageEnd", page_start)
    return RetrievedChunk(
        document_id=document_id,
        chunk_index=_as_int(fields, "chunkIndex", 0),
        page_start=page_start,
        page_end=page_end,
        text=text,
        score=match.score,
    )


async def retrieve(
    store: VectorStore,
    settings: Settings,
    *,
    namespace: str,
    document_id: str,
    question: str,
    request_id: str,
) -> Retrieval:
    query = await store.embed_query(question)
    matches = await store.search_document(
        namespace, document_id, query.vector, settings.retrieval_top_k
    )

    candidates: list[RetrievedChunk] = []
    malformed = 0
    for match in matches:
        try:
            candidates.append(to_chunk(match, document_id))
        except MalformedChunkError as exc:
            malformed += 1
            # Ids and the reason only: chunk text is document content and is never logged.
            logger.warning(
                "Dropped a malformed chunk",
                extra={"requestId": request_id, "documentId": document_id, "reason": str(exc)},
            )
    candidates.sort(key=lambda c: c.score, reverse=True)
    chunks = [c for c in candidates if c.score >= settings.similarity_threshold]
    top_score = candidates[0].score if candidates else None
    logger.info(
        "Retrieved",
        extra={
            "requestId": request_id,
            "documentId": document_id,
            "candidates": len(candidates),
            "aboveThreshold": len(chunks),
            "topScore": top_score,
            "threshold": settings.similarity_threshold,
            "malformed": malformed,
            "queryTokens": query.tokens,
        },
    )
    return Retrieval(
        chunks=chunks,
        top_score=top_score,
        candidates=candidates,
        query_tokens=query.tokens,
        malformed=malformed,
    )
