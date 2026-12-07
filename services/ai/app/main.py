import hmac
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

from fastapi import Depends, FastAPI, Header, Request
from fastapi.responses import JSONResponse, StreamingResponse
from pydantic import BaseModel

from app.chat import ChatRequest, run_chat
from app.ingest import DeleteVectorsRequest, Downloader, IngestRequest, http_downloader, run_ingest
from app.llm import ChatModel, GroqChatModel
from app.logging_config import configure_logging
from app.settings import Settings, get_settings
from app.tokenizer import ensure_tokenizer
from app.vectors import PineconeVectorStore, VectorStore

NDJSON = "application/x-ndjson"


class HealthResponse(BaseModel):
    status: str
    service: str


class DeleteVectorsResponse(BaseModel):
    deleted: bool


class UnauthorizedError(Exception):
    pass


def create_app(
    settings: Settings | None = None,
    store: VectorStore | None = None,
    downloader: Downloader | None = None,
    chat_model: ChatModel | None = None,
) -> FastAPI:
    """Dependencies are created at startup (not import), so a misconfigured service fails fast."""

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        resolved = settings or get_settings()
        configure_logging(resolved.log_level)
        ensure_tokenizer(resolved.tiktoken_cache_dir)
        app.state.settings = resolved
        app.state.store = store or PineconeVectorStore(resolved)
        app.state.download = downloader or http_downloader(resolved)
        app.state.chat_model = chat_model or GroqChatModel(resolved)
        try:
            yield
        finally:
            await app.state.store.close()
            await app.state.chat_model.close()

    app = FastAPI(title="CounselFlow AI service", version="0.1.0", lifespan=lifespan)

    @app.exception_handler(UnauthorizedError)
    async def unauthorized(_request: Request, _exc: UnauthorizedError) -> JSONResponse:
        return JSONResponse(
            status_code=401,
            content={"error": {"code": "UNAUTHORIZED", "message": "Invalid service key."}},
        )

    def require_service_key(
        request: Request, x_service_key: Annotated[str | None, Header()] = None
    ) -> None:
        # Plan D11: constant-time comparison of the shared key.
        expected = request.app.state.settings.ai_service_api_key.get_secret_value()
        if x_service_key is None or not hmac.compare_digest(
            x_service_key.encode(), expected.encode()
        ):
            raise UnauthorizedError

    internal = [Depends(require_service_key)]

    @app.get("/health")
    def health() -> HealthResponse:
        return HealthResponse(status="ok", service="ai")

    @app.post("/internal/ingest", dependencies=internal)
    async def ingest(body: IngestRequest, request: Request) -> StreamingResponse:
        state = request.app.state

        async def lines() -> AsyncIterator[str]:
            async for event in run_ingest(body, state.settings, state.store, state.download):
                yield event.model_dump_json(by_alias=True) + "\n"

        return StreamingResponse(lines(), media_type=NDJSON)

    @app.post("/internal/chat", dependencies=internal)
    async def chat(body: ChatRequest, request: Request) -> StreamingResponse:
        state = request.app.state

        async def lines() -> AsyncIterator[str]:
            async for event in run_chat(body, state.settings, state.store, state.chat_model):
                yield event.model_dump_json(by_alias=True) + "\n"

        return StreamingResponse(lines(), media_type=NDJSON)

    @app.post("/internal/vectors/delete", dependencies=internal)
    async def delete_vectors(body: DeleteVectorsRequest, request: Request) -> DeleteVectorsResponse:
        await request.app.state.store.delete_document(body.workspace_id, body.document_id)
        return DeleteVectorsResponse(deleted=True)

    return app


app = create_app()
