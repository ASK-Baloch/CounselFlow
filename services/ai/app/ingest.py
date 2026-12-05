"""UC-06 pipeline: download → extract → clean → chunk → embed → index, reported as NDJSON events.

The gateway's worker reads the events and moves the document through the SRS-16 statuses
(plan D1). Every run first deletes the document's existing vectors, so retries and reprocessing
never leave stale chunks (C20, C22); a run that fails after writing vectors removes them (P10).
"""

import logging
import os
import re
import tempfile
from collections.abc import AsyncIterator, Awaitable, Callable
from pathlib import Path
from typing import Annotated, Literal

import httpx
from pydantic import BaseModel, ConfigDict, Field, HttpUrl
from pydantic.alias_generators import to_camel
from starlette.concurrency import run_in_threadpool

from app.ingestion.chunking import chunk_pages
from app.ingestion.cleaning import clean_pages
from app.ingestion.errors import IngestionError
from app.ingestion.extraction import extract_pages_async
from app.ingestion.models import CleanPage
from app.retry import with_retries
from app.settings import Settings
from app.vectors import VectorStore, is_transient

logger = logging.getLogger(__name__)

OBJECT_ID = re.compile(r"^[0-9a-f]{24}$")
ObjectIdStr = Annotated[str, Field(pattern=OBJECT_ID.pattern)]
Stage = Literal["extracting", "chunking", "embedding", "indexing"]

# Messages for failures that are not the document's fault; the worker retries the job.
DOWNLOAD_FAILED_MESSAGE = "The document could not be downloaded for processing."
INDEXING_FAILED_MESSAGE = "The document could not be indexed. Please try again."
TOO_LARGE_MESSAGE = "The document is larger than the 50 MB limit."


class CamelModel(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class IngestRequest(CamelModel):
    workspace_id: ObjectIdStr
    document_id: ObjectIdStr
    # A short-lived presigned GET issued by the gateway (C16); the AI service holds no R2 keys.
    file_url: HttpUrl


class DeleteVectorsRequest(CamelModel):
    workspace_id: ObjectIdStr
    document_id: ObjectIdStr


class ProgressEvent(CamelModel):
    type: Literal["progress"] = "progress"
    stage: Stage
    page_count: int | None = None
    chunk_count: int | None = None


class DoneEvent(CamelModel):
    type: Literal["done"] = "done"
    page_count: int
    chunk_count: int
    # Pinecone's reported embedding tokens (C24): total, and per embed request.
    embed_tokens: int
    embed_request_tokens: list[int]
    max_chunk_tokens: int


class ErrorEvent(CamelModel):
    type: Literal["error"] = "error"
    code: str
    message: str
    # False: the document itself is the problem (UC-06 alt 2), so retrying cannot help.
    retryable: bool


Event = ProgressEvent | DoneEvent | ErrorEvent
# Writes the file at the URL to the given path.
Downloader = Callable[[str, Path], Awaitable[None]]


class _DownloadError(Exception):
    pass


class _TooLargeError(Exception):
    pass


def http_downloader(
    settings: Settings, transport: httpx.AsyncBaseTransport | None = None
) -> Downloader:
    async def download(url: str, destination: Path) -> None:
        async def once() -> None:
            async with (
                httpx.AsyncClient(
                    timeout=settings.download_timeout_seconds, transport=transport
                ) as client,
                client.stream("GET", url) as response,
            ):
                if response.status_code >= 500:
                    raise httpx.TransportError(f"download returned {response.status_code}")
                if response.status_code != 200:
                    raise _DownloadError(f"download returned {response.status_code}")
                # Streamed to disk, never held in memory whole; each attempt starts the file over.
                received = 0
                with destination.open("wb") as file:
                    async for part in response.aiter_bytes():
                        received += len(part)
                        if received > settings.max_document_bytes:
                            raise _TooLargeError
                        await run_in_threadpool(file.write, part)

        return await with_retries(
            once,
            what="download",
            delays=settings.external_retry_delays_seconds,
            is_transient=is_transient,
        )

    return download


async def run_ingest(
    request: IngestRequest,
    settings: Settings,
    store: VectorStore,
    download: Downloader,
) -> AsyncIterator[Event]:
    namespace = request.workspace_id
    document_id = request.document_id
    log = {"documentId": document_id}
    wrote_vectors = False
    try:
        await store.delete_document(namespace, document_id)
        yield ProgressEvent(stage="extracting")
        pages = await _download_and_extract(str(request.file_url), settings, download)

        yield ProgressEvent(stage="chunking", page_count=len(pages))
        # CPU-bound (tokenising): off the event loop.
        chunks = await run_in_threadpool(chunk_pages, pages, settings)

        yield ProgressEvent(stage="embedding", chunk_count=len(chunks))
        embeddings = await store.embed_passages([c.text for c in chunks])

        yield ProgressEvent(stage="indexing")
        wrote_vectors = True
        await store.upsert_chunks(namespace, document_id, chunks, embeddings.vectors)

        done = DoneEvent(
            page_count=len(pages),
            chunk_count=len(chunks),
            embed_tokens=sum(embeddings.request_tokens),
            embed_request_tokens=embeddings.request_tokens,
            max_chunk_tokens=max(c.token_count for c in chunks),
        )
        logger.info(
            "Ingest done",
            extra={
                **log,
                "pages": done.page_count,
                "chunks": done.chunk_count,
                "embedTokens": done.embed_tokens,
                "maxChunkTokens": done.max_chunk_tokens,
            },
        )
        yield done
    except IngestionError as exc:
        logger.info("Ingest rejected", extra={**log, "code": exc.code})
        yield ErrorEvent(code=exc.code, message=exc.message, retryable=False)
    except _TooLargeError:
        yield ErrorEvent(code="FILE_TOO_LARGE", message=TOO_LARGE_MESSAGE, retryable=False)
    except (_DownloadError, httpx.HTTPError) as exc:
        logger.warning("Download failed", extra={**log, "error": type(exc).__name__})
        yield ErrorEvent(code="DOWNLOAD_FAILED", message=DOWNLOAD_FAILED_MESSAGE, retryable=True)
    except Exception as exc:
        logger.exception("Ingest failed", extra={**log, "error": type(exc).__name__})
        if wrote_vectors:
            await _discard_partial(store, namespace, document_id)
        yield ErrorEvent(code="INDEXING_FAILED", message=INDEXING_FAILED_MESSAGE, retryable=True)


async def _download_and_extract(
    url: str, settings: Settings, download: Downloader
) -> list[CleanPage]:
    """Downloads to a temp file that PyMuPDF opens from disk; the file is always removed."""
    path = Path(await run_in_threadpool(_new_temp_file, settings.ingest_temp_dir))
    try:
        await download(url, path)
        raw = await extract_pages_async(path)
        return await run_in_threadpool(clean_pages, raw, settings)
    finally:
        await run_in_threadpool(path.unlink, missing_ok=True)


def _new_temp_file(directory: Path | None) -> str:
    descriptor, name = tempfile.mkstemp(prefix="ingest-", suffix=".pdf", dir=directory)
    os.close(descriptor)
    return name


async def _discard_partial(store: VectorStore, namespace: str, document_id: str) -> None:
    # UC-06 alt 3 / P10: drop partial vectors. If this fails too, the next attempt's opening
    # delete removes them, so the failure is only logged.
    try:
        await store.delete_document(namespace, document_id)
    except Exception:
        logger.exception("Could not discard partial vectors", extra={"documentId": document_id})
