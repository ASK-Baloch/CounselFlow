"""The tiktoken vocabulary is fetched at setup, never at runtime (owner decision 2026-12-05).

`python -m scripts.fetch_tokenizer` downloads the file into TIKTOKEN_CACHE_DIR and verifies its
SHA-256. At startup the service checks the file is there and intact, and refuses to start if not;
tiktoken then reads it from the cache and makes no network call.
"""

import hashlib
import os
from pathlib import Path

# Must match tiktoken_ext.openai_public.cl100k_base for the pinned tiktoken==0.14.0.
CL100K_BASE_URL = "https://openaipublic.blob.core.windows.net/encodings/cl100k_base.tiktoken"
CL100K_BASE_SHA256 = "223921b76ee99bde995b7ff738513eef100fb51d18c93597a113bcffe865b2a7"

# services/ai/.tiktoken-cache, unless TIKTOKEN_CACHE_DIR says otherwise.
DEFAULT_CACHE_DIR = Path(__file__).resolve().parents[1] / ".tiktoken-cache"
CACHE_DIR_ENV = "TIKTOKEN_CACHE_DIR"


class TokenizerMissingError(RuntimeError):
    pass


def cache_file(cache_dir: Path) -> Path:
    # tiktoken names cache entries by the SHA-1 of the source URL (tiktoken/load.py).
    return cache_dir / hashlib.sha1(CL100K_BASE_URL.encode()).hexdigest()  # noqa: S324


def is_valid(data: bytes) -> bool:
    return hashlib.sha256(data).hexdigest() == CL100K_BASE_SHA256


def ensure_tokenizer(cache_dir: Path) -> None:
    """Points tiktoken at the cache and fails fast if the vocabulary is missing or corrupt."""
    path = cache_file(cache_dir)
    if not path.is_file() or not is_valid(path.read_bytes()):
        raise TokenizerMissingError(
            f"Tokenizer file missing or corrupt in {cache_dir}. "
            "Run `python -m scripts.fetch_tokenizer` during setup."
        )
    os.environ[CACHE_DIR_ENV] = str(cache_dir)
