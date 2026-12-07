"""Create the Pinecone index if it does not exist (ADR-003; plan D2, D18). Idempotent.

Run from services/ai: `python -m scripts.create_index`. An existing index is checked, never
changed: a schema that differs from the expected one is reported and the script exits 1.
"""

import asyncio
import logging
import sys
from typing import Any

from pinecone import AsyncPinecone

from app.settings import Settings, get_settings
from app.vectors import EMBEDDING_FIELD

logger = logging.getLogger("create_index")


def expected_schema(settings: Settings) -> dict[str, Any]:
    return {
        "fields": {
            EMBEDDING_FIELD: {
                "type": "dense_vector",
                "dimension": settings.embed_dimension,
                "metric": "cosine",
            }
        }
    }


def _embedding_field(index: Any) -> tuple[Any, Any]:
    field = index.schema.fields[EMBEDDING_FIELD]
    return getattr(field, "dimension", None), getattr(field, "metric", None)


async def create_index(settings: Settings) -> int:
    name = settings.pinecone_index
    async with AsyncPinecone(api_key=settings.pinecone_api_key.get_secret_value()) as pc:
        if await pc.has_index(name):
            index = await pc.describe_index(name)
            dimension, metric = _embedding_field(index)
            if dimension != settings.embed_dimension or str(metric) != "cosine":
                logger.error("Index %s exists with dimension=%s metric=%s", name, dimension, metric)
                return 1
            logger.info("Index %s already exists (dimension=%s, %s)", name, dimension, metric)
            return 0
        await pc.indexes.create(
            name=name,
            schema=expected_schema(settings),
            deployment={
                "deployment_type": "managed",
                "cloud": settings.pinecone_cloud,
                "region": settings.pinecone_region,
            },
        )
        logger.info("Index %s created", name)
        return 0


def main() -> int:
    logging.basicConfig(level=logging.INFO, format="%(message)s")
    return asyncio.run(create_index(get_settings()))


if __name__ == "__main__":
    sys.exit(main())
