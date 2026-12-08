"""UC-07 grounded answer, reported to the gateway as NDJSON events (ADR-010, ADR-011, ADR-012).

retrieval → (no chunk above the threshold: the fallback, without calling the LLM) → prompt →
streamed answer text → citation validation → `done` with the canonical answer, its validated
citations, token usage and timings. A Groq failure ends with `error`; the gateway saves nothing.
"""

import asyncio
import logging
import time
from collections.abc import AsyncIterator
from typing import Annotated, Literal

from pydantic import Field, StringConstraints

from app.citations import (
    DroppedCitation,
    SentinelSplitter,
    finalise_answer,
    is_not_found_answer,
    parse_citation_block,
    validate_citations,
)
from app.ingest import CamelModel, ObjectIdStr
from app.llm import ChatModel, LlmUnavailableError, LlmUsage
from app.messages import AI_UNAVAILABLE_MESSAGE, ANSWER_NOT_FOUND_MESSAGE
from app.prompt import Turn, build_messages, new_nonce
from app.retrieval import retrieve
from app.settings import Settings
from app.vectors import VectorStore, is_transient

logger = logging.getLogger(__name__)

# SRS-25: questions of at most 1,000 characters (the gateway validates first).
MAX_QUESTION_LENGTH = 1000
# The gateway sends at most the last 4 pairs (SRS-32); this only bounds the request size.
MAX_HISTORY_MESSAGES = 20
MAX_HISTORY_MESSAGE_CHARS = 20_000

Question = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_QUESTION_LENGTH)
]


class HistoryTurn(CamelModel):
    role: Literal["user", "assistant"]
    content: Annotated[str, StringConstraints(max_length=MAX_HISTORY_MESSAGE_CHARS)]


class ChatRequest(CamelModel):
    request_id: Annotated[str, StringConstraints(min_length=1, max_length=64)]
    workspace_id: ObjectIdStr
    document_id: ObjectIdStr
    question: Question
    history: list[HistoryTurn] = Field(default_factory=list, max_length=MAX_HISTORY_MESSAGES)
    # Eval only (owner decision 2026-12-08): return each dropped citation's quote in done. The
    # gateway never sets it, and quotes are never logged.
    include_diagnostics: bool = False


class RetrievalEvent(CamelModel):
    type: Literal["retrieval"] = "retrieval"
    chunk_count: int
    top_score: float | None
    threshold: float


class TokenEvent(CamelModel):
    type: Literal["token"] = "token"
    text: str


class CitationOut(CamelModel):
    marker: int
    document_id: str
    page_start: int
    page_end: int
    chunk_index: int
    quote: str
    score: float


class DroppedOut(CamelModel):
    marker: int | None
    reason: str
    quote: str | None = None


class ChatUsage(CamelModel):
    query_tokens: int
    input_tokens: int
    reasoning_tokens: int
    output_tokens: int


class ChatTimings(CamelModel):
    # From the request starting to Groq's first answer (content) token; None when no LLM call.
    first_content_ms: int | None
    total_ms: int


class ChatDoneEvent(CamelModel):
    type: Literal["done"] = "done"
    status: Literal["answered", "fallback"]
    answer: str
    citations: list[CitationOut]
    dropped: list[DroppedOut]
    # False when nothing cleared the similarity threshold (UC-07 alt 1, no LLM call).
    llm_called: bool
    usage: ChatUsage
    timings: ChatTimings


class ChatErrorEvent(CamelModel):
    type: Literal["error"] = "error"
    code: Literal["SERVICE_UNAVAILABLE", "INTERNAL_ERROR"]
    message: str
    retry_after_seconds: int | None = None


ChatEvent = RetrievalEvent | TokenEvent | ChatDoneEvent | ChatErrorEvent


def retrieval_query(question: str, history: list[HistoryTurn]) -> str:
    """Plan D10 (amended 2026-12-08): a follow-up such as "and how much notice?" names nothing to
    search for, so retrieval embeds the question followed by the previous user question. No extra
    LLM call; generation still sees the last pairs as conversation turns."""
    previous = next((t.content for t in reversed(history) if t.role == "user"), "").strip()
    if not previous:
        return question
    # History is bounded loosely here; a question is never longer than this (SRS-25).
    return f"{question}\n{previous[:MAX_QUESTION_LENGTH]}"


def _ms(since: float) -> int:
    return round((time.perf_counter() - since) * 1000)


def _log_dropped(dropped: list[DroppedCitation], body: ChatRequest) -> None:
    for citation in dropped:
        # Ids and the reason only; quote and chunk text are document content (CLAUDE.md §6).
        logger.warning(
            "Dropped a citation",
            extra={
                "requestId": body.request_id,
                "documentId": body.document_id,
                "marker": citation.marker,
                "reason": citation.reason,
            },
        )


async def run_chat(
    body: ChatRequest, settings: Settings, store: VectorStore, model: ChatModel
) -> AsyncIterator[ChatEvent]:
    started = time.perf_counter()
    try:
        # UC-07 alt 4: the error must reach the user within 5 s, whatever Pinecone does.
        async with asyncio.timeout(settings.chat_retrieval_deadline_seconds):
            retrieval = await retrieve(
                store,
                settings,
                namespace=body.workspace_id,
                document_id=body.document_id,
                question=retrieval_query(body.question, body.history),
                request_id=body.request_id,
            )
    except Exception as exc:
        logger.exception(
            "Retrieval failed",
            extra={"requestId": body.request_id, "transient": is_transient(exc)},
        )
        yield ChatErrorEvent(code="SERVICE_UNAVAILABLE", message=AI_UNAVAILABLE_MESSAGE)
        return

    yield RetrievalEvent(
        chunk_count=len(retrieval.chunks),
        top_score=retrieval.top_score,
        threshold=settings.similarity_threshold,
    )
    if not retrieval.chunks:
        # UC-07 alt 1 / CLAUDE.md §8: nothing cleared the threshold, so the LLM is not called.
        yield ChatDoneEvent(
            status="fallback",
            answer=ANSWER_NOT_FOUND_MESSAGE,
            citations=[],
            dropped=[],
            llm_called=False,
            usage=ChatUsage(
                query_tokens=retrieval.query_tokens,
                input_tokens=0,
                reasoning_tokens=0,
                output_tokens=0,
            ),
            timings=ChatTimings(first_content_ms=None, total_ms=_ms(started)),
        )
        return

    messages = build_messages(
        body.question,
        retrieval.chunks,
        [Turn(t.role, t.content) for t in body.history],
        nonce=new_nonce(),
        max_pairs=settings.chat_history_pairs,
        max_chars=settings.chat_history_message_max_chars,
    )
    splitter = SentinelSplitter()
    answer_parts: list[str] = []
    usage: LlmUsage | None = None
    first_content_ms: int | None = None
    try:
        async for item in model.stream(messages):
            if isinstance(item, LlmUsage):
                usage = item
                continue
            if first_content_ms is None:
                first_content_ms = _ms(started)
            visible = splitter.feed(item)
            if visible:
                answer_parts.append(visible)
                yield TokenEvent(text=visible)
    except LlmUnavailableError as exc:
        logger.warning(
            "Generation failed",
            extra={
                "requestId": body.request_id,
                "reason": exc.reason,
                "retryAfterSeconds": exc.retry_after_seconds,
            },
        )
        yield ChatErrorEvent(
            code="SERVICE_UNAVAILABLE",
            message=AI_UNAVAILABLE_MESSAGE,
            retry_after_seconds=exc.retry_after_seconds,
        )
        return

    rest, block = splitter.finish()
    if rest:
        answer_parts.append(rest)
        yield TokenEvent(text=rest)
    raw, dropped = parse_citation_block(block)
    kept, invalid = validate_citations(raw, retrieval.chunks)
    dropped += invalid
    _log_dropped(dropped, body)
    model_answer = "".join(answer_parts)
    answer, status, citations = finalise_answer(model_answer, kept)
    if status == "fallback" and model_answer.strip() and not is_not_found_answer(model_answer):
        logger.warning(
            "Ungrounded answer replaced by the fallback",
            extra={"requestId": body.request_id, "documentId": body.document_id},
        )
    used = usage or LlmUsage(input_tokens=0, reasoning_tokens=0, output_tokens=0)
    total_ms = _ms(started)
    logger.info(
        "Answered",
        extra={
            "requestId": body.request_id,
            "documentId": body.document_id,
            "status": status,
            "citations": len(citations),
            "dropped": len(dropped),
            "inputTokens": used.input_tokens,
            "reasoningTokens": used.reasoning_tokens,
            "outputTokens": used.output_tokens,
            "firstContentMs": first_content_ms,
            "totalMs": total_ms,
        },
    )
    yield ChatDoneEvent(
        status=status,
        answer=answer,
        citations=[
            CitationOut(
                marker=c.marker,
                document_id=c.chunk.document_id,
                page_start=c.chunk.page_start,
                page_end=c.chunk.page_end,
                chunk_index=c.chunk.chunk_index,
                quote=c.quote,
                score=c.chunk.score,
            )
            for c in citations
        ],
        dropped=[
            DroppedOut(
                marker=d.marker,
                reason=d.reason,
                quote=d.quote if body.include_diagnostics else None,
            )
            for d in dropped
        ],
        llm_called=True,
        usage=ChatUsage(
            query_tokens=retrieval.query_tokens,
            input_tokens=used.input_tokens,
            reasoning_tokens=used.reasoning_tokens,
            output_tokens=used.output_tokens,
        ),
        timings=ChatTimings(first_content_ms=first_content_ms, total_ms=total_ms),
    )
