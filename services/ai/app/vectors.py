"""Embedding and vector storage in Pinecone (ADR-003; plan D2, D3; SRS-22, SRS-23, SRS-24).

One schema-based index whose only declared field is the dense `embedding`; `documentId`,
`chunkIndex`, `pageStart`, `pageEnd` and `text` are metadata, indexed automatically. Each workspace
is its own namespace (SRS §3.4), so every call takes the namespace explicitly.
"""

import asyncio
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any, Protocol, TypeVar

import httpx
from pinecone import AsyncPinecone, DenseVectorQuery, RetryConfig
from pinecone.errors import (
    NotFoundError,
    PineconeConnectionError,
    PineconeTimeoutError,
    RateLimitError,
    ServiceError,
)

from app.ingestion.models import Chunk
from app.retry import with_retries
from app.settings import Settings

EMBEDDING_FIELD = "embedding"
# The metadata a chat answer needs from each match (ADR-011).
SEARCH_FIELDS = ("documentId", "chunkIndex", "pageStart", "pageEnd", "text")
T = TypeVar("T")
_TRANSIENT = (
    RateLimitError,
    ServiceError,
    PineconeTimeoutError,
    PineconeConnectionError,
    httpx.TransportError,
    # A chat attempt cut off by its own timeout (asyncio.wait_for).
    TimeoutError,
)


def is_transient(exc: BaseException) -> bool:
    return isinstance(exc, _TRANSIENT)


def vector_id(document_id: str, chunk_index: int) -> str:
    return f"{document_id}#{chunk_index}"


@dataclass(frozen=True)
class Embeddings:
    vectors: list[list[float]]
    # Tokens Pinecone counted, per embed request (deviation C24: logged and reported).
    request_tokens: list[int]


@dataclass(frozen=True)
class QueryEmbedding:
    vector: list[float]
    tokens: int


@dataclass(frozen=True)
class SearchMatch:
    """One raw match: the score and the requested fields exactly as Pinecone returned them."""

    score: float
    fields: Mapping[str, Any]


class VectorStore(Protocol):
    async def embed_passages(self, texts: Sequence[str]) -> Embeddings: ...

    async def embed_query(self, text: str) -> QueryEmbedding: ...

    async def search_document(
        self, namespace: str, document_id: str, vector: Sequence[float], top_k: int
    ) -> list[SearchMatch]: ...

    async def upsert_chunks(
        self,
        namespace: str,
        document_id: str,
        chunks: Sequence[Chunk],
        vectors: Sequence[list[float]],
    ) -> int: ...

    async def delete_document(self, namespace: str, document_id: str) -> None: ...

    async def close(self) -> None: ...


def _batches(items: Sequence[T], size: int) -> list[Sequence[T]]:
    return [items[i : i + size] for i in range(0, len(items), size)]


class PineconeVectorStore:
    def __init__(self, settings: Settings, client: AsyncPinecone | None = None) -> None:
        self._settings = settings
        # The SDK's own retries are off so the attempt count and delays are exactly ours (C20).
        self._client = client or AsyncPinecone(
            api_key=settings.pinecone_api_key.get_secret_value(),
            timeout=settings.external_timeout_seconds,
            retry_config=RetryConfig(max_retries=0),
        )
        self._index: Any = None

    async def _documents(self) -> Any:
        if self._index is None:
            self._index = await self._client.index(name=self._settings.pinecone_index)
        return self._index.documents

    async def _retry(self, what: str, operation: Any) -> Any:
        return await with_retries(
            operation,
            what=what,
            delays=self._settings.external_retry_delays_seconds,
            is_transient=is_transient,
        )

    async def _retry_for_chat(self, what: str, operation: Any) -> Any:
        """Chat calls (UC-07 alt 4): each attempt is cut off after a short timeout, then retried
        once. The SDK's embed takes no per-call timeout, so wait_for bounds both calls alike."""
        timeout = self._settings.chat_retrieval_timeout_seconds

        async def attempt() -> Any:
            return await asyncio.wait_for(operation(), timeout)

        return await with_retries(
            attempt,
            what=what,
            delays=self._settings.chat_retrieval_retry_delays_seconds,
            is_transient=is_transient,
        )

    async def embed_passages(self, texts: Sequence[str]) -> Embeddings:
        vectors: list[list[float]] = []
        request_tokens: list[int] = []
        for batch in _batches(texts, self._settings.embed_batch_size):

            async def call(batch: Sequence[str] = batch) -> Any:
                return await self._client.inference.embed(
                    model=self._settings.embed_model,
                    inputs=list(batch),
                    # SRS-22: passages at ingestion, queries at question time (CLAUDE.md §8).
                    # truncate NONE: an over-long chunk fails loudly instead of losing text.
                    parameters={
                        "input_type": "passage",
                        "truncate": "NONE",
                        "dimension": self._settings.embed_dimension,
                    },
                )

            result = await self._retry("embed", call)
            vectors.extend(list(e.values) for e in result.data)
            request_tokens.append(int(result.usage.total_tokens))
        if len(vectors) != len(texts):
            raise RuntimeError(
                f"Pinecone returned {len(vectors)} embeddings for {len(texts)} texts"
            )
        return Embeddings(vectors=vectors, request_tokens=request_tokens)

    async def embed_query(self, text: str) -> QueryEmbedding:
        """SRS-26 / CLAUDE.md §8: the question uses the ingestion model with input_type=query."""

        async def call() -> Any:
            return await self._client.inference.embed(
                model=self._settings.embed_model,
                inputs=[text],
                parameters={
                    "input_type": "query",
                    "truncate": "NONE",
                    "dimension": self._settings.embed_dimension,
                },
            )

        result = await self._retry_for_chat("embed_query", call)
        if len(result.data) != 1:
            raise RuntimeError(f"Pinecone returned {len(result.data)} embeddings for 1 query")
        return QueryEmbedding(
            vector=list(result.data[0].values), tokens=int(result.usage.total_tokens)
        )

    async def search_document(
        self, namespace: str, document_id: str, vector: Sequence[float], top_k: int
    ) -> list[SearchMatch]:
        """SRS-26: the top-k chunks of one document, searched in its workspace's namespace."""
        documents = await self._documents()

        async def call() -> Any:
            try:
                return await documents.search(
                    namespace=namespace,
                    score_by=[DenseVectorQuery(field=EMBEDDING_FIELD, values=list(vector))],
                    top_k=top_k,
                    include_fields=list(SEARCH_FIELDS),
                    filter={"documentId": {"$eq": document_id}},
                )
            except NotFoundError:
                # No namespace yet: the workspace has nothing indexed, so nothing can match.
                return None

        response = await self._retry_for_chat("search", call)
        if response is None:
            return []
        return [
            SearchMatch(
                score=float(match.score) if match.score is not None else float("-inf"),
                fields={name: match.get(name) for name in SEARCH_FIELDS},
            )
            for match in response.matches
        ]

    async def upsert_chunks(
        self,
        namespace: str,
        document_id: str,
        chunks: Sequence[Chunk],
        vectors: Sequence[list[float]],
    ) -> int:
        records = [
            {
                "_id": vector_id(document_id, chunk.chunk_index),
                EMBEDDING_FIELD: vector,
                "documentId": document_id,
                "chunkIndex": chunk.chunk_index,
                "pageStart": chunk.page_start,
                "pageEnd": chunk.page_end,
                "text": chunk.text,
            }
            for chunk, vector in zip(chunks, vectors, strict=True)
        ]
        documents = await self._documents()
        for batch in _batches(records, self._settings.upsert_batch_size):

            async def call(batch: Sequence[dict[str, Any]] = batch) -> Any:
                return await documents.upsert(namespace=namespace, documents=list(batch))

            await self._retry("upsert", call)
        return len(records)

    async def delete_document(self, namespace: str, document_id: str) -> None:
        """SRS-17/SRS-24: removes every vector of the document; nothing to delete is fine."""
        documents = await self._documents()

        async def call() -> Any:
            try:
                return await documents.delete(
                    namespace=namespace, filter={"documentId": {"$eq": document_id}}
                )
            except NotFoundError:
                # The namespace does not exist yet: there is nothing of this document to delete.
                return None

        await self._retry("delete", call)

    async def close(self) -> None:
        if self._index is not None:
            await self._index.close()
        await self._client.close()
