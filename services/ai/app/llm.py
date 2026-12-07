"""Streaming generation on Groq (ADR-012, SRS-27, SRS-28).

Only answer text is yielded: with `include_reasoning=False` Groq sends no reasoning text, and any
reasoning field that did arrive would be ignored here. Usage (input, reasoning and output tokens)
arrives on the final chunk. Opening the stream is retried on connection and 5xx errors; a 429 is
not retried, so the caller can return the UC-07 alt 2 message with Groq's retry hint (ADR-012).
"""

import logging
import math
import re
from collections.abc import AsyncIterator, Sequence
from dataclasses import dataclass
from typing import Any, Protocol

import httpx
from groq import (
    APIConnectionError,
    APIStatusError,
    AsyncGroq,
    RateLimitError,
)

from app.retry import with_retries
from app.settings import Settings

logger = logging.getLogger(__name__)

_DURATION_PART = re.compile(r"(\d+(?:\.\d+)?)(ms|h|m|s)")
_SECONDS = {"ms": 0.001, "s": 1.0, "m": 60.0, "h": 3600.0}


@dataclass(frozen=True)
class LlmUsage:
    input_tokens: int
    reasoning_tokens: int
    # Answer tokens only: Groq's completion_tokens minus the reasoning tokens.
    output_tokens: int


class LlmUnavailableError(Exception):
    """Groq could not answer; the caller reports UC-07 alt 2 and saves nothing."""

    def __init__(self, reason: str, retry_after_seconds: int | None = None) -> None:
        super().__init__(reason)
        self.reason = reason
        self.retry_after_seconds = retry_after_seconds


class ChatModel(Protocol):
    def stream(self, messages: Sequence[dict[str, str]]) -> AsyncIterator[str | LlmUsage]: ...

    async def close(self) -> None: ...


def parse_duration_seconds(value: str | None) -> float | None:
    """Groq reset headers look like `2.535s` or `1m26.4s` (rate-limits docs)."""
    if not value:
        return None
    try:
        return float(value)
    except ValueError:
        pass
    parts = _DURATION_PART.findall(value)
    if not parts or "".join(n + u for n, u in parts) != value.strip():
        return None
    return sum(float(number) * _SECONDS[unit] for number, unit in parts)


def retry_after_seconds(headers: httpx.Headers) -> int | None:
    """`retry-after` (seconds, set on 429), else the per-minute token reset."""
    seconds = parse_duration_seconds(headers.get("retry-after"))
    if seconds is None:
        seconds = parse_duration_seconds(headers.get("x-ratelimit-reset-tokens"))
    return max(1, math.ceil(seconds)) if seconds is not None else None


def _is_transient(exc: BaseException) -> bool:
    if isinstance(exc, RateLimitError):
        return False
    if isinstance(exc, APIStatusError):
        return exc.status_code >= 500
    return isinstance(exc, APIConnectionError)


def _usage_of(chunk: Any) -> LlmUsage | None:
    usage = chunk.usage or (chunk.x_groq.usage if chunk.x_groq is not None else None)
    if usage is None:
        return None
    details = usage.completion_tokens_details
    reasoning = int(details.reasoning_tokens) if details is not None else 0
    return LlmUsage(
        input_tokens=int(usage.prompt_tokens),
        reasoning_tokens=reasoning,
        output_tokens=max(0, int(usage.completion_tokens) - reasoning),
    )


class GroqChatModel:
    def __init__(self, settings: Settings, client: AsyncGroq | None = None) -> None:
        self._settings = settings
        # The SDK's own retries are off so attempts and delays are exactly ours.
        self._client = client or AsyncGroq(
            api_key=settings.groq_api_key.get_secret_value(),
            timeout=settings.groq_timeout_seconds,
            max_retries=0,
        )

    async def _open(self, messages: Sequence[dict[str, str]]) -> Any:
        async def call() -> Any:
            return await self._client.chat.completions.create(
                model=self._settings.groq_model,
                messages=list(messages),  # type: ignore[arg-type]
                temperature=self._settings.groq_temperature,
                seed=self._settings.groq_seed,
                reasoning_effort=self._settings.groq_reasoning_effort,
                include_reasoning=False,
                max_completion_tokens=self._settings.groq_max_completion_tokens,
                stream=True,
            )

        try:
            return await with_retries(
                call,
                what="groq",
                delays=self._settings.chat_retry_delays_seconds,
                is_transient=_is_transient,
            )
        except RateLimitError as exc:
            raise LlmUnavailableError(
                "rate_limited", retry_after_seconds(exc.response.headers)
            ) from exc
        except (APIConnectionError, APIStatusError) as exc:
            raise LlmUnavailableError(type(exc).__name__) from exc

    async def stream(self, messages: Sequence[dict[str, str]]) -> AsyncIterator[str | LlmUsage]:
        stream = await self._open(messages)
        try:
            async for chunk in stream:
                for choice in chunk.choices:
                    if choice.delta.content:
                        yield choice.delta.content
                usage = _usage_of(chunk)
                if usage is not None:
                    yield usage
        except (APIConnectionError, APIStatusError) as exc:
            raise LlmUnavailableError(type(exc).__name__) from exc
        finally:
            # Also runs when the gateway disconnects: the Groq request is aborted, not drained.
            await stream.close()

    async def close(self) -> None:
        await self._client.close()
