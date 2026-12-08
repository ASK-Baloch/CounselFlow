"""Service settings from environment variables (CLAUDE.md §6: thresholds live in config)."""

from functools import lru_cache
from pathlib import Path
from typing import Literal, Self

from pydantic import Field, SecretStr, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.tokenizer import DEFAULT_CACHE_DIR

# ADR-003: llama-text-embed-v2, 1024 dimensions, cosine. Pinecone accepts at most 96 inputs per
# embed request for this model.
MAX_EMBED_BATCH = 96
# Same floor as the gateway's AI_SERVICE_API_KEY check.
MIN_SERVICE_KEY_BYTES = 32
MAX_DOCUMENT_BYTES = 50 * 1024 * 1024


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    log_level: str = "INFO"

    # Plan D11: the gateway's worker sends this as X-Service-Key.
    ai_service_api_key: SecretStr

    # ADR-003 / plan D2, D3: one schema-based index, one namespace per workspace.
    pinecone_api_key: SecretStr
    pinecone_index: str = Field(min_length=1)
    pinecone_cloud: str = "aws"
    pinecone_region: str = "us-east-1"
    embed_model: str = "llama-text-embed-v2"
    embed_dimension: int = Field(default=1024, gt=0)
    embed_batch_size: int = Field(default=MAX_EMBED_BATCH, gt=0, le=MAX_EMBED_BATCH)
    upsert_batch_size: int = Field(default=50, gt=0)

    # Plan D9 / C20: each external call (download, embed, upsert, delete) is retried after these
    # delays, with a per-request timeout.
    external_retry_delays_seconds: list[float] = Field(default=[1.0, 2.0, 4.0])
    external_timeout_seconds: float = Field(default=30.0, gt=0)
    download_timeout_seconds: float = Field(default=60.0, gt=0)
    max_document_bytes: int = Field(default=MAX_DOCUMENT_BYTES, gt=0)
    # Where downloads are written while they are parsed (always removed); None: system temp.
    ingest_temp_dir: Path | None = None

    # Fetched at setup by scripts.fetch_tokenizer; checked at startup (app.tokenizer).
    tiktoken_cache_dir: Path = DEFAULT_CACHE_DIR

    # SRS-21: ~512-token chunks with 64-token overlap. Counted with tiktoken cl100k_base as an
    # approximation of the embedding model's tokenizer (deviation C24).
    chunk_tokens: int = Field(default=512, gt=0)
    chunk_overlap_tokens: int = Field(default=64, ge=0)
    tokenizer_encoding: str = "cl100k_base"

    # SRS-26 / UC-07 step 5: the top 5 chunks, kept only at or above the similarity threshold.
    # 0.35 is calibrated on the eval set for llama-text-embed-v2 (ADR-005 amendment, deviation C28);
    # the SRS's 0.75 rejected every in-scope eval question.
    retrieval_top_k: int = Field(default=5, gt=0)
    similarity_threshold: float = Field(default=0.35, ge=-1, le=1)
    # UC-07 alt 4: a failing chat retrieval must end with the error within 5 s, so the question's
    # embed and search each get short attempts and one retry (ingestion keeps the longer
    # `external_*` values above), and the whole retrieval has a hard deadline under 5 s.
    chat_retrieval_timeout_seconds: float = Field(default=2.0, gt=0)
    chat_retrieval_retry_delays_seconds: list[float] = Field(default=[0.25])
    chat_retrieval_deadline_seconds: float = Field(default=4.5, gt=0)

    # ADR-012: Groq generation. The model ID always comes from the environment (no default).
    groq_api_key: SecretStr
    groq_model: str = Field(min_length=1)
    # Ch3 SD 03: temperature 0; a fixed seed for best-effort repeatability (not guaranteed).
    groq_temperature: float = Field(default=0.0, ge=0, le=2)
    groq_seed: int = 7
    # gpt-oss supports low/medium/high; low keeps the time to the first content token down.
    groq_reasoning_effort: Literal["low", "medium", "high"] = "low"
    groq_max_completion_tokens: int = Field(default=1024, gt=0)
    # Short, so a failed chat ends quickly (UC-07 alt 4); opening the stream is retried after
    # these delays, never once answer text has been sent.
    groq_timeout_seconds: float = Field(default=15.0, gt=0)
    chat_retry_delays_seconds: list[float] = Field(default=[0.5, 1.0])
    # SRS-32: the last 4 question-answer pairs; each message is cut to this many characters
    # (Phase 3 plan D10).
    chat_history_pairs: int = Field(default=4, ge=0)
    chat_history_message_max_chars: int = Field(default=2000, gt=0)

    # SRS-20 header/footer removal: blocks in the top/bottom band of a page whose text repeats on
    # at least this share of pages (and at least `min_repeat_pages` pages).
    header_footer_band: float = Field(default=0.08, gt=0, lt=0.5)
    header_footer_min_share: float = Field(default=0.5, gt=0, le=1)
    header_footer_min_repeat_pages: int = Field(default=2, ge=2)

    @model_validator(mode="after")
    def _overlap_smaller_than_chunk(self) -> Self:
        if self.chunk_overlap_tokens >= self.chunk_tokens:
            raise ValueError("chunk_overlap_tokens must be smaller than chunk_tokens")
        return self

    @model_validator(mode="after")
    def _service_key_long_enough(self) -> Self:
        if len(self.ai_service_api_key.get_secret_value().encode()) < MIN_SERVICE_KEY_BYTES:
            raise ValueError(f"AI_SERVICE_API_KEY must be at least {MIN_SERVICE_KEY_BYTES} bytes")
        return self


@lru_cache
def get_settings() -> Settings:
    return Settings()
