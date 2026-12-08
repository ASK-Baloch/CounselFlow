"""Slice 3d: chat retrieval (SRS-26, UC-07 step 5, ADR-005, ADR-011) with Pinecone mocked."""

import asyncio
import logging
import time
from collections.abc import Sequence
from types import SimpleNamespace
from typing import Any

import pytest
from pinecone.errors import NotFoundError, ServiceError
from pinecone.models.documents.document import Document

from app.retrieval import MalformedChunkError, retrieve, to_chunk
from app.vectors import (
    EMBEDDING_FIELD,
    PineconeVectorStore,
    QueryEmbedding,
    SearchMatch,
)
from tests.support import make_settings

NAMESPACE = "a" * 24
DOC = "b" * 24


def stored(score: float, **fields: Any) -> Document:
    """A match as Pinecone returns it: integers come back as floats."""
    data: dict[str, Any] = {
        "_id": f"{DOC}#{fields.get('chunkIndex', 0)}",
        "_score": score,
        "documentId": DOC,
        "chunkIndex": 0.0,
        "pageStart": 1.0,
        "pageEnd": 1.0,
        "text": "The Supplier shall deliver the Goods within thirty (30) days.",
    }
    data.update(fields)
    return Document(data)


class FakeDocuments:
    def __init__(self, matches: list[Document], failures: list[Exception] | None = None) -> None:
        self.matches = matches
        self.failures = failures or []
        self.searches: list[dict[str, Any]] = []

    async def search(self, **kwargs: Any) -> Any:
        self.searches.append(kwargs)
        if self.failures:
            raise self.failures.pop(0)
        return SimpleNamespace(matches=self.matches)


class FakeIndex:
    def __init__(self, documents: FakeDocuments) -> None:
        self.documents = documents

    async def close(self) -> None:
        pass


class FakeInference:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []

    async def embed(self, *, model: str, inputs: list[str], parameters: dict[str, Any]) -> Any:
        self.calls.append({"model": model, "inputs": inputs, "parameters": parameters})
        return SimpleNamespace(
            data=[SimpleNamespace(values=[0.1, 0.2, 0.3]) for _ in inputs],
            usage=SimpleNamespace(total_tokens=7),
        )


class FakeClient:
    def __init__(self, documents: FakeDocuments) -> None:
        self.inference = FakeInference()
        self._documents = documents

    async def index(self, *, name: str) -> FakeIndex:
        return FakeIndex(self._documents)

    async def close(self) -> None:
        pass


def test_embeds_the_question_with_the_ingestion_model_as_a_query() -> None:
    client = FakeClient(FakeDocuments([]))
    store = PineconeVectorStore(make_settings(), client)  # type: ignore[arg-type]
    result = asyncio.run(store.embed_query("Who are the parties?"))
    assert result == QueryEmbedding(vector=[0.1, 0.2, 0.3], tokens=7)
    call = client.inference.calls[0]
    assert call["model"] == "llama-text-embed-v2"
    assert call["inputs"] == ["Who are the parties?"]
    assert call["parameters"]["input_type"] == "query"


def test_searches_only_the_document_in_the_workspace_namespace() -> None:
    documents = FakeDocuments([stored(0.9)])
    store = PineconeVectorStore(make_settings(), FakeClient(documents))  # type: ignore[arg-type]
    matches = asyncio.run(store.search_document(NAMESPACE, DOC, [0.1, 0.2], 5))
    search = documents.searches[0]
    assert search["namespace"] == NAMESPACE
    assert search["filter"] == {"documentId": {"$eq": DOC}}
    assert search["top_k"] == 5
    assert search["score_by"][0].field == EMBEDDING_FIELD
    assert search["score_by"][0].values == [0.1, 0.2]
    assert set(search["include_fields"]) == {
        "documentId",
        "chunkIndex",
        "pageStart",
        "pageEnd",
        "text",
    }
    assert matches[0].score == 0.9
    assert matches[0].fields["chunkIndex"] == 0.0


def test_search_retries_a_transient_failure() -> None:
    documents = FakeDocuments([stored(0.9)], failures=[ServiceError("503")])
    store = PineconeVectorStore(make_settings(), FakeClient(documents))  # type: ignore[arg-type]
    assert len(asyncio.run(store.search_document(NAMESPACE, DOC, [0.1], 5))) == 1
    assert len(documents.searches) == 2


class SlowInference(FakeInference):
    """Embeds after `delays[i]` seconds on call i (the last delay repeats)."""

    def __init__(self, delays: list[float]) -> None:
        super().__init__()
        self.delays = delays
        # Counted when the attempt starts: a timed-out attempt never returns.
        self.attempts = 0

    async def embed(self, *, model: str, inputs: list[str], parameters: dict[str, Any]) -> Any:
        delay = self.delays[min(self.attempts, len(self.delays) - 1)]
        self.attempts += 1
        await asyncio.sleep(delay)
        return await super().embed(model=model, inputs=inputs, parameters=parameters)


class SlowDocuments(FakeDocuments):
    def __init__(self, delays: list[float]) -> None:
        super().__init__([stored(0.9)])
        self.delays = delays
        self.attempts = 0

    async def search(self, **kwargs: Any) -> Any:
        delay = self.delays[min(self.attempts, len(self.delays) - 1)]
        self.attempts += 1
        await asyncio.sleep(delay)
        return await super().search(**kwargs)


# UC-07 alt 4, scaled down: 50 ms per attempt and one retry.
CHAT_TIMEOUTS = {
    "chat_retrieval_timeout_seconds": 0.05,
    "chat_retrieval_retry_delays_seconds": [0.0],
}
HANG = 5.0


def slow_store(inference: FakeInference, documents: FakeDocuments) -> PineconeVectorStore:
    client = FakeClient(documents)
    client.inference = inference
    return PineconeVectorStore(make_settings(**CHAT_TIMEOUTS), client)  # type: ignore[arg-type]


def test_a_query_embed_that_hangs_once_is_retried() -> None:
    inference = SlowInference([HANG, 0.0])
    store = slow_store(inference, FakeDocuments([]))
    assert asyncio.run(store.embed_query("q")).tokens == 7
    assert inference.attempts == 2


def test_a_query_embed_that_keeps_hanging_fails_after_one_retry() -> None:
    inference = SlowInference([HANG])
    store = slow_store(inference, FakeDocuments([]))
    started = time.perf_counter()
    with pytest.raises(TimeoutError):
        asyncio.run(store.embed_query("q"))
    assert time.perf_counter() - started < 1
    assert inference.attempts == 2


def test_a_search_that_keeps_hanging_fails_after_one_retry() -> None:
    documents = SlowDocuments([HANG])
    store = slow_store(FakeInference(), documents)
    with pytest.raises(TimeoutError):
        asyncio.run(store.search_document(NAMESPACE, DOC, [0.1], 5))
    assert documents.attempts == 2


def test_ingestion_embeds_keep_their_longer_timeout_and_retries() -> None:
    # Slower than a chat attempt is allowed to be, yet ingestion waits for it.
    inference = SlowInference([0.2])
    store = slow_store(inference, FakeDocuments([]))
    assert len(asyncio.run(store.embed_passages(["a", "b"])).vectors) == 2
    assert inference.attempts == 1


def test_a_workspace_without_a_namespace_has_no_matches() -> None:
    documents = FakeDocuments([], failures=[NotFoundError("no namespace")])
    store = PineconeVectorStore(make_settings(), FakeClient(documents))  # type: ignore[arg-type]
    assert asyncio.run(store.search_document(NAMESPACE, DOC, [0.1], 5)) == []


def test_converts_float_metadata_to_ints() -> None:
    match = SearchMatch(
        score=0.8,
        fields={
            "documentId": DOC,
            "chunkIndex": 12.0,
            "pageStart": 3.0,
            "pageEnd": 4.0,
            "text": "x",
        },
    )
    chunk = to_chunk(match, DOC)
    assert (chunk.chunk_index, chunk.page_start, chunk.page_end) == (12, 3, 4)
    assert all(type(v) is int for v in (chunk.chunk_index, chunk.page_start, chunk.page_end))


@pytest.mark.parametrize(
    ("fields", "reason"),
    [
        ({"pageStart": 2.5}, "pageStart is not a whole number"),
        ({"chunkIndex": None}, "chunkIndex is missing"),
        ({"pageStart": 0.0}, "pageStart is below 1"),
        ({"pageStart": 5.0, "pageEnd": 4.0}, "pageEnd is below 5"),
        ({"text": "  "}, "text is missing"),
        ({"documentId": "c" * 24}, "documentId does not match"),
        ({"chunkIndex": True}, "chunkIndex is missing"),
    ],
)
def test_rejects_untrustworthy_metadata(fields: dict[str, Any], reason: str) -> None:
    base: dict[str, Any] = {
        "documentId": DOC,
        "chunkIndex": 0.0,
        "pageStart": 1.0,
        "pageEnd": 1.0,
        "text": "x",
    }
    with pytest.raises(MalformedChunkError, match=reason):
        to_chunk(SearchMatch(score=0.9, fields={**base, **fields}), DOC)


class StubStore:
    """A VectorStore whose search returns the given matches."""

    def __init__(self, matches: Sequence[SearchMatch]) -> None:
        self.matches = list(matches)
        self.top_k: int | None = None

    async def embed_query(self, text: str) -> QueryEmbedding:
        return QueryEmbedding(vector=[0.0], tokens=5)

    async def search_document(
        self, namespace: str, document_id: str, vector: Sequence[float], top_k: int
    ) -> list[SearchMatch]:
        self.top_k = top_k
        return self.matches


def match(score: float, chunk_index: int, **fields: Any) -> SearchMatch:
    return SearchMatch(
        score=score,
        fields={
            "documentId": DOC,
            "chunkIndex": float(chunk_index),
            "pageStart": 1.0,
            "pageEnd": 1.0,
            "text": f"chunk {chunk_index}",
            **fields,
        },
    )


def run_retrieve(store: StubStore, threshold: float = 0.75) -> Any:
    return asyncio.run(
        retrieve(
            store,  # type: ignore[arg-type]
            make_settings(similarity_threshold=threshold),
            namespace=NAMESPACE,
            document_id=DOC,
            question="q",
            request_id="r1",
        )
    )


def test_keeps_only_chunks_at_or_above_the_threshold_best_first() -> None:
    store = StubStore([match(0.70, 1), match(0.91, 2), match(0.75, 3), match(0.80, 4)])
    result = run_retrieve(store)
    assert store.top_k == 5
    assert [c.chunk_index for c in result.chunks] == [2, 4, 3]
    assert [c.chunk_index for c in result.candidates] == [2, 4, 3, 1]
    assert result.top_score == 0.91
    assert result.query_tokens == 5


def test_nothing_above_the_threshold_leaves_no_context() -> None:
    result = run_retrieve(StubStore([match(0.60, 1), match(0.74, 2)]))
    assert result.chunks == []
    # The best score is still reported for the ADR-005 calibration sweep.
    assert result.top_score == 0.74


def test_malformed_matches_are_dropped_counted_and_logged_without_text(
    caplog: pytest.LogCaptureFixture,
) -> None:
    caplog.set_level(logging.WARNING, logger="app.retrieval")
    result = run_retrieve(StubStore([match(0.9, 1), match(0.95, 2, pageStart=1.5)]))
    assert [c.chunk_index for c in result.chunks] == [1]
    assert result.malformed == 1
    record = next(r for r in caplog.records if r.getMessage() == "Dropped a malformed chunk")
    assert record.reason == "pageStart is not a whole number"  # type: ignore[attr-defined]
    assert "chunk 2" not in caplog.text


def test_an_empty_namespace_gives_no_context() -> None:
    result = run_retrieve(StubStore([]))
    assert result.chunks == []
    assert result.top_score is None
