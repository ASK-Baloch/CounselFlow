"""Setup step: download the cl100k_base vocabulary into TIKTOKEN_CACHE_DIR and verify its checksum.

Run from services/ai: `python -m scripts.fetch_tokenizer`. Idempotent: an intact file is kept.
"""

import logging
import os
import sys
from pathlib import Path

import httpx

from app.tokenizer import (
    CACHE_DIR_ENV,
    CL100K_BASE_URL,
    DEFAULT_CACHE_DIR,
    cache_file,
    is_valid,
)

DOWNLOAD_TIMEOUT_SECONDS = 60.0

logger = logging.getLogger("fetch_tokenizer")


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    cache_dir = Path(os.environ.get(CACHE_DIR_ENV) or DEFAULT_CACHE_DIR)
    target = cache_file(cache_dir)
    if target.is_file() and is_valid(target.read_bytes()):
        logger.info("Tokenizer already present: %s", target)
        return 0

    response = httpx.get(CL100K_BASE_URL, timeout=DOWNLOAD_TIMEOUT_SECONDS, follow_redirects=True)
    response.raise_for_status()
    if not is_valid(response.content):
        logger.error("Checksum mismatch for %s; nothing written.", CL100K_BASE_URL)
        return 1
    cache_dir.mkdir(parents=True, exist_ok=True)
    partial = target.with_suffix(".tmp")
    partial.write_bytes(response.content)
    partial.replace(target)
    logger.info("Tokenizer written and verified: %s", target)
    return 0


if __name__ == "__main__":
    sys.exit(main())
