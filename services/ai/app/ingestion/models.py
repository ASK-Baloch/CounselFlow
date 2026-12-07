"""Data passed between the ingestion stages (UC-06)."""

from pydantic import BaseModel, Field


class TextBlock(BaseModel):
    """One PyMuPDF text block (roughly a paragraph) with its vertical position on the page."""

    text: str
    top: float
    bottom: float


class RawPage(BaseModel):
    page_number: int = Field(ge=1)
    height: float = Field(gt=0)
    blocks: list[TextBlock]


class CleanPage(BaseModel):
    page_number: int = Field(ge=1)
    # Paragraphs separated by a blank line (SRS-19: paragraph structure preserved).
    text: str


class Chunk(BaseModel):
    """SRS-21: chunk text with its document position."""

    chunk_index: int = Field(ge=0)
    text: str
    page_start: int = Field(ge=1)
    page_end: int = Field(ge=1)
    token_count: int = Field(ge=1)
