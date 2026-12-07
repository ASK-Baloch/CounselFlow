"""Bounded retries with fixed backoff delays for external calls (plan D9, deviation C20)."""

import asyncio
import logging
from collections.abc import Awaitable, Callable, Sequence
from typing import TypeVar

logger = logging.getLogger(__name__)

T = TypeVar("T")

Sleep = Callable[[float], Awaitable[None]]


async def with_retries(
    operation: Callable[[], Awaitable[T]],
    *,
    what: str,
    delays: Sequence[float],
    is_transient: Callable[[BaseException], bool],
    sleep: Sleep = asyncio.sleep,
) -> T:
    """Runs `operation`; after a transient failure waits `delays[i]` and tries again.

    `len(delays) + 1` attempts in total. A permanent failure, or the last transient one, is raised.
    """
    for attempt, delay in enumerate([*delays, None], start=1):
        try:
            return await operation()
        except Exception as exc:
            if delay is None or not is_transient(exc):
                raise
            logger.warning(
                "External call failed; retrying",
                extra={
                    "what": what,
                    "attempt": attempt,
                    "delay": delay,
                    "error": type(exc).__name__,
                },
            )
            await sleep(delay)
    raise AssertionError("unreachable")  # pragma: no cover
