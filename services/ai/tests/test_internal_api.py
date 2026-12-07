"""Slice 2g: the internal ingest and vector-delete endpoints with fake store and downloader."""

import json
from collections.abc import Sequence
from pathlib import Path
from typing import Any

import httpx
import pymupdf
import pytest
from fastapi.testclient import TestClient

from app.ingest import Downloader, http_downloader
from app.ingestion.errors import NO_TEXT_MESSAGE
from app.ingestion.models import Chunk
from app.main import create_app
from app.tokenizer import TokenizerMissingError
from app.vectors import Embeddings, vector_id
from tests.support import TEST_SERVICE_KEY, make_settings

WORKSPACE = "a" * 24
DOCUMENT = "b" * 24
FILE_URL = "https://storage.test/doc.pdf"
KEY = {"X-Service-Key": TEST_SERVICE_KEY}
BODY = {"workspaceId": WORKSPACE, "documentId": DOCUMENT, "fileUrl": FILE_URL}


class FakeStore:
    def __init__(self, fail_on: str | None = None) -> None:
        self.calls: list[tuple[str, ...]] = []
        self.upserted: list[dict[str, Any]] = []
        self.fail_on = fail_on

    async def embed_passages(self, texts: Sequence[str]) -> Embeddings:
        self.calls.append(("embed", str(len(texts))))
        if self.fail_on == "embed":
            raise RuntimeError("embed failed")
        return Embeddings(vectors=[[0.1] * 4 for _ in texts], request_tokens=[7 * len(texts)])

    async def upsert_chunks(
        self,
        namespace: str,
        document_id: str,
        chunks: Sequence[Chunk],
        vectors: Sequence[list[float]],
    ) -> int:
        self.calls.append(("upsert", namespace, document_id))
        if self.fail_on == "upsert":
            raise RuntimeError("upsert failed")
        self.upserted.extend(
            {"id": vector_id(document_id, c.chunk_index), "pageStart": c.page_start} for c in chunks
        )
        return len(chunks)

    async def delete_document(self, namespace: str, document_id: str) -> None:
        self.calls.append(("delete", namespace, document_id))

    async def close(self) -> None:
        self.calls.append(("close",))


def pdf_with(texts: list[str]) -> bytes:
    doc = pymupdf.open()
    for text in texts:
        page = doc.new_page()
        if text:
            page.insert_text((72, 120), text, fontsize=11)
    return doc.tobytes()


def downloader_of(data: bytes) -> Downloader:
    async def download(url: str, destination: Path) -> None:
        assert url == FILE_URL
        destination.write_bytes(data)  # noqa: ASYNC240 (test fake, tiny file)

    return download


def client_for(store: FakeStore, download: Downloader, **settings: object) -> TestClient:
    return TestClient(create_app(make_settings(**settings), store, download))


def events(response: httpx.Response) -> list[dict[str, Any]]:
    return [json.loads(line) for line in response.text.splitlines() if line]


def test_ingest_streams_progress_and_indexes_into_the_workspace_namespace() -> None:
    store = FakeStore()
    with client_for(store, downloader_of(pdf_with(["Clause one.", "Clause two."]))) as client:
        response = client.post("/internal/ingest", json=BODY, headers=KEY)
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("application/x-ndjson")
    lines = events(response)
    assert [(e["type"], e.get("stage")) for e in lines] == [
        ("progress", "extracting"),
        ("progress", "chunking"),
        ("progress", "embedding"),
        ("progress", "indexing"),
        ("done", None),
    ]
    assert lines[1]["pageCount"] == 2
    assert lines[2]["chunkCount"] == 1
    assert lines[-1] == {
        "type": "done",
        "pageCount": 2,
        "chunkCount": 1,
        "embedTokens": 7,
        "embedRequestTokens": [7],
        "maxChunkTokens": lines[-1]["maxChunkTokens"],
    }
    # Old vectors are removed before anything is written (C20, C22).
    assert store.calls[0] == ("delete", WORKSPACE, DOCUMENT)
    assert ("upsert", WORKSPACE, DOCUMENT) in store.calls
    assert store.upserted == [{"id": f"{DOCUMENT}#0", "pageStart": 1}]


def test_text_free_pdf_reports_the_uc06_message_and_writes_nothing() -> None:
    store = FakeStore()
    with client_for(store, downloader_of(pdf_with(["", ""]))) as client:
        last = events(client.post("/internal/ingest", json=BODY, headers=KEY))[-1]
    assert last == {
        "type": "error",
        "code": "NO_TEXT",
        "message": NO_TEXT_MESSAGE,
        "retryable": False,
    }
    assert not any(call[0] in ("embed", "upsert") for call in store.calls)


def test_unreadable_file_is_a_permanent_failure() -> None:
    with client_for(FakeStore(), downloader_of(b"%PDF-1.7 truncated")) as client:
        last = events(client.post("/internal/ingest", json=BODY, headers=KEY))[-1]
    assert (last["code"], last["retryable"]) == ("UNREADABLE_PDF", False)


def test_embedding_failure_is_retryable() -> None:
    store = FakeStore(fail_on="embed")
    with client_for(store, downloader_of(pdf_with(["Text."]))) as client:
        last = events(client.post("/internal/ingest", json=BODY, headers=KEY))[-1]
    assert (last["code"], last["retryable"]) == ("INDEXING_FAILED", True)


def test_upsert_failure_discards_partial_vectors() -> None:
    store = FakeStore(fail_on="upsert")
    with client_for(store, downloader_of(pdf_with(["Text."]))) as client:
        last = events(client.post("/internal/ingest", json=BODY, headers=KEY))[-1]
    assert last["code"] == "INDEXING_FAILED"
    deletes = [c for c in store.calls if c[0] == "delete"]
    assert len(deletes) == 2  # before the run, and the partial vectors after the failure


def mock_downloader(statuses: list[int], body: bytes = b"", **settings: object) -> Downloader:
    """The real http_downloader over a mock transport that answers with `statuses` in turn."""
    remaining = list(statuses)

    def handler(request: httpx.Request) -> httpx.Response:
        assert str(request.url) == FILE_URL
        return httpx.Response(remaining.pop(0), content=body)

    return http_downloader(make_settings(**settings), httpx.MockTransport(handler))


def ingest_with(download: Downloader, **settings: object) -> dict[str, Any]:
    with client_for(FakeStore(), download, **settings) as client:
        return events(client.post("/internal/ingest", json=BODY, headers=KEY))[-1]


def test_download_retries_server_errors_then_succeeds() -> None:
    assert ingest_with(mock_downloader([503, 502, 200], pdf_with(["Text."])))["type"] == "done"


def test_download_failure_is_retryable() -> None:
    last = ingest_with(mock_downloader([403]))
    assert (last["code"], last["retryable"]) == ("DOWNLOAD_FAILED", True)
    last = ingest_with(mock_downloader([500] * 4))
    assert (last["code"], last["retryable"]) == ("DOWNLOAD_FAILED", True)


def test_download_over_the_size_limit_is_rejected() -> None:
    last = ingest_with(mock_downloader([200], b"%PDF-" + b"x" * 100, max_document_bytes=50))
    assert (last["code"], last["retryable"]) == ("FILE_TOO_LARGE", False)


@pytest.mark.parametrize(
    ("download", "outcome"),
    [
        (downloader_of(pdf_with(["Text."])), "done"),
        (downloader_of(pdf_with(["", ""])), "NO_TEXT"),
        (downloader_of(b"%PDF-1.7 truncated"), "UNREADABLE_PDF"),
        (mock_downloader([200], b"%PDF-" + b"x" * 100, max_document_bytes=50), "FILE_TOO_LARGE"),
    ],
)
def test_download_goes_to_a_temp_file_that_is_always_removed(
    tmp_path: Path, download: Downloader, outcome: str
) -> None:
    seen: list[Path] = []

    async def spy(url: str, destination: Path) -> None:
        # The PDF is written to disk inside the configured temp directory, not kept in memory.
        seen.append(destination)
        assert destination.parent == tmp_path
        await download(url, destination)

    last = ingest_with(spy, ingest_temp_dir=tmp_path)
    assert last.get("code", last["type"]) == outcome
    assert len(seen) == 1
    assert list(tmp_path.iterdir()) == []


@pytest.mark.parametrize("headers", [{}, {"X-Service-Key": "wrong-key"}])
def test_internal_routes_require_the_service_key(headers: dict[str, str]) -> None:
    store = FakeStore()
    with client_for(store, downloader_of(b"")) as client:
        for path in ("/internal/ingest", "/internal/vectors/delete"):
            response = client.post(path, json=BODY, headers=headers)
            assert response.status_code == 401
            assert response.json()["error"]["code"] == "UNAUTHORIZED"
    assert store.calls == [("close",)]


@pytest.mark.parametrize(
    "body",
    [
        {**BODY, "workspaceId": "not-an-object-id"},
        {**BODY, "documentId": "B" * 24},
        {**BODY, "fileUrl": "not a url"},
        {"workspaceId": WORKSPACE},
    ],
)
def test_ingest_rejects_invalid_bodies(body: dict[str, str]) -> None:
    with client_for(FakeStore(), downloader_of(b"")) as client:
        assert client.post("/internal/ingest", json=body, headers=KEY).status_code == 422


def test_delete_vectors_removes_the_document_from_its_namespace() -> None:
    store = FakeStore()
    with client_for(store, downloader_of(b"")) as client:
        response = client.post(
            "/internal/vectors/delete",
            json={"workspaceId": WORKSPACE, "documentId": DOCUMENT},
            headers=KEY,
        )
    assert response.json() == {"deleted": True}
    assert store.calls == [("delete", WORKSPACE, DOCUMENT), ("close",)]


def test_service_refuses_to_start_without_the_tokenizer_file(tmp_path: Path) -> None:
    app = create_app(make_settings(tiktoken_cache_dir=tmp_path), FakeStore(), downloader_of(b""))
    with pytest.raises(TokenizerMissingError), TestClient(app):
        pass
