import os
from pathlib import Path

from app.tokenizer import CACHE_DIR_ENV, DEFAULT_CACHE_DIR, ensure_tokenizer


def pytest_configure() -> None:
    # Tests use the vocabulary fetched by `python -m scripts.fetch_tokenizer`, like the service;
    # a missing file fails the run here instead of downloading at runtime.
    ensure_tokenizer(Path(os.environ.get(CACHE_DIR_ENV) or DEFAULT_CACHE_DIR))
