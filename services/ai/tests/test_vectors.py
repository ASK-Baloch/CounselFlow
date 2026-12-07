"""Slice 2g: Pinecone calls (mocked client), retries and the tokenizer setup."""

import asyncio
import os
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import pytest
import tiktoken_ext.openai_public
from pinecone.errors import NotFoundError, RateLimitError, UnauthorizedError

from app.ingestion.models import Chunk
from app.retry import with_retries
from app.settings import Settings
from app.tokenizer import (
    CACHE_DIR_ENV,
    CL100K_BASE_SHA256,
    CL100K_BASE_URL,
    DEFAULT_CACHE_DIR,
    TokenizerMissingError,
    cache_file,
    ensure_tokenizer,
)
from app.vectors import PineconeVectorStore, is_transient
from tests.support import make_settings

NAMESPACE = "a" * 24
DOC = "b" * 24


class FakeDocuments:
    def __init__(self) -> None:
        self.upserts: list[tuple[str, list[dict[str, Any]]]] = []
        self.deletes: list[dict[str, Any]] = []
        self.delete_error: Exception | None = None

    async def upsert(self, *, namespace: str, documents: list[dict[str, Any]]) -> None:
        self.upserts.append((namespace, documents))

    async def delete(self, **kwargs: Any) -> None:
        self.deletes.append(kwargs)
        if self.delete_error:
            raise self.delete_error


class FakeIndex:
    def __init__(self) -> None:
        self.documents = FakeDocuments()

    async def close(self) -> None:
        pass


class FakeInference:
    def __init__(self, failures: list[Exception]) -> None:
        self.failures = failures
        self.calls: list[dict[str, Any]] = []

    async def embed(self, *, model: str, inputs: list[str], parameters: dict[str, Any]) -> Any:
        self.calls.append({"model": model, "inputs": inputs, "parameters": parameters})
        if self.failures:
            raise self.failures.pop(0)
        return SimpleNamespace(
            data=[SimpleNamespace(values=[0.5] * 3) for _ in inputs],
            usage=SimpleNamespace(total_tokens=10 * len(inputs)),
        )


class FakeClient:
    def __init__(self, failures: list[Exception] | None = None) -> None:
        self.inference = FakeInference(failures or [])
        self.opened: FakeIndex | None = None

    async def index(self, *, name: str) -> FakeIndex:
        assert name == "test-index"
        self.opened = FakeIndex()
        return self.opened

    async def close(self) -> None:
        pass


def store_with(client: FakeClient) -> PineconeVectorStore:
    return PineconeVectorStore(make_settings(), client)  # type: ignore[arg-type]


def test_embeds_passages_in_batches_of_96_with_passage_input_type() -> None:
    client = FakeClient()
    result = asyncio.run(store_with(client).embed_passages([f"t{i}" for i in range(200)]))
    assert [len(c["inputs"]) for c in client.inference.calls] == [96, 96, 8]
    assert client.inference.calls[0]["model"] == "llama-text-embed-v2"
    assert client.inference.calls[0]["parameters"] == {
        "input_type": "passage",
        "truncate": "NONE",
        "dimension": 1024,
    }
    assert len(result.vectors) == 200
    assert result.request_tokens == [960, 960, 80]


def test_transient_errors_are_retried_then_succeed() -> None:
    client = FakeClient([RateLimitError(), RateLimitError()])
    result = asyncio.run(store_with(client).embed_passages(["a"]))
    assert len(client.inference.calls) == 3
    assert len(result.vectors) == 1


def test_gives_up_after_three_retries_and_never_retries_auth_errors() -> None:
    client = FakeClient([RateLimitError()] * 4)
    with pytest.raises(RateLimitError):
        asyncio.run(store_with(client).embed_passages(["a"]))
    assert len(client.inference.calls) == 4

    client = FakeClient([UnauthorizedError()])
    with pytest.raises(UnauthorizedError):
        asyncio.run(store_with(client).embed_passages(["a"]))
    assert len(client.inference.calls) == 1


def test_retry_waits_1_2_4_seconds() -> None:
    waits: list[float] = []
    attempts = 0

    async def fail() -> None:
        nonlocal attempts
        attempts += 1
        raise RateLimitError()

    async def sleep(seconds: float) -> None:
        waits.append(seconds)

    with pytest.raises(RateLimitError):
        asyncio.run(
            with_retries(
                fail, what="t", delays=[1.0, 2.0, 4.0], is_transient=is_transient, sleep=sleep
            )
        )
    assert (attempts, waits) == (4, [1.0, 2.0, 4.0])
    # The configured default is the same 1/2/4 s schedule (C20).
    assert Settings.model_fields["external_retry_delays_seconds"].default == [1.0, 2.0, 4.0]


def test_upserts_records_with_ids_and_metadata_in_the_namespace() -> None:
    client = FakeClient()
    chunks = [
        Chunk(chunk_index=i, text=f"chunk {i}", page_start=1, page_end=2, token_count=5)
        for i in range(60)
    ]
    count = asyncio.run(store_with(client).upsert_chunks(NAMESPACE, DOC, chunks, [[0.1]] * 60))
    assert count == 60
    assert client.opened is not None
    upserts = client.opened.documents.upserts
    assert [(ns, len(docs)) for ns, docs in upserts] == [(NAMESPACE, 50), (NAMESPACE, 10)]
    assert upserts[0][1][0] == {
        "_id": f"{DOC}#0",
        "embedding": [0.1],
        "documentId": DOC,
        "chunkIndex": 0,
        "pageStart": 1,
        "pageEnd": 2,
        "text": "chunk 0",
    }


def test_delete_filters_by_document_and_tolerates_a_missing_namespace() -> None:
    client = FakeClient()
    store = store_with(client)
    asyncio.run(store.delete_document(NAMESPACE, DOC))
    assert client.opened is not None
    client.opened.documents.delete_error = NotFoundError()
    asyncio.run(store.delete_document(NAMESPACE, DOC))
    assert (
        client.opened.documents.deletes
        == [{"namespace": NAMESPACE, "filter": {"documentId": {"$eq": DOC}}}] * 2
    )


def test_tokenizer_constants_match_the_installed_tiktoken() -> None:
    source = Path(tiktoken_ext.openai_public.__file__).read_text(encoding="utf-8")
    assert CL100K_BASE_URL in source
    assert CL100K_BASE_SHA256 in source


def test_ensure_tokenizer_rejects_a_missing_or_corrupt_file(tmp_path: Path) -> None:
    with pytest.raises(TokenizerMissingError):
        ensure_tokenizer(tmp_path)
    cache_file(tmp_path).write_bytes(b"corrupt")
    with pytest.raises(TokenizerMissingError):
        ensure_tokenizer(tmp_path)


def test_ensure_tokenizer_points_tiktoken_at_the_cache(tmp_path: Path) -> None:
    real = cache_file(Path(os.environ.get(CACHE_DIR_ENV) or DEFAULT_CACHE_DIR))
    cache_file(tmp_path).write_bytes(real.read_bytes())
    previous = os.environ[CACHE_DIR_ENV]
    try:
        ensure_tokenizer(tmp_path)
        assert os.environ[CACHE_DIR_ENV] == str(tmp_path)
    finally:
        os.environ[CACHE_DIR_ENV] = previous
