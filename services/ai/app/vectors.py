"""Embedding and vector storage in Pinecone (ADR-003; plan D2, D3; SRS-22, SRS-23, SRS-24).

One schema-based index whose only declared field is the dense `embedding`; `documentId`,
`chunkIndex`, `pageStart`, `pageEnd` and `text` are metadata, indexed automatically. Each workspace
is its own namespace (SRS §3.4), so every call takes the namespace explicitly.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from typing import Any, Protocol, TypeVar

import httpx
from pinecone import AsyncPinecone, RetryConfig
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
T = TypeVar("T")
_TRANSIENT = (
    RateLimitError,
    ServiceError,
    PineconeTimeoutError,
    PineconeConnectionError,
    httpx.TransportError,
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


class VectorStore(Protocol):
    async def embed_passages(self, texts: Sequence[str]) -> Embeddings: ...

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
