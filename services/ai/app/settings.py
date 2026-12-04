"""Service settings from environment variables (CLAUDE.md §6: thresholds live in config)."""

from functools import lru_cache
from typing import Self

from pydantic import Field, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    log_level: str = "INFO"

    # SRS-21: ~512-token chunks with 64-token overlap. Counted with tiktoken cl100k_base as an
    # approximation of the embedding model's tokenizer (deviation C24).
    chunk_tokens: int = Field(default=512, gt=0)
    chunk_overlap_tokens: int = Field(default=64, ge=0)
    tokenizer_encoding: str = "cl100k_base"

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


@lru_cache
def get_settings() -> Settings:
    return Settings()
