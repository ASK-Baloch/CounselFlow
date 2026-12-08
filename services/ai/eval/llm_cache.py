"""Memoised LLM calls for the eval (owner decision 2026-12-08: stay inside the Groq daily budget).

The key is a hash of everything that decides the model's reply:

- the exact messages: system prompt (the prompt version), history, the numbered context chunks
  with their pages and text (which identify the chunks), and the question;
- the per-request nonce, masked, because it is random and changes nothing about the content;
- the model ID and the generation settings (temperature, seed, reasoning effort, token cap).

A hit replays the recorded reply, so the same input always gets the same answer, whether or not
Groq itself would repeat it (Groq does not guarantee determinism at temperature 0). Only complete
replies are stored; a failed call is never cached. The cache lives in eval/out (contract text,
never committed) and is also the ledger for the daily token budget.
"""

import hashlib
import json
import re
import time
from collections.abc import AsyncIterator, Sequence
from pathlib import Path
from typing import Any

from app.llm import ChatModel, LlmUsage
from app.settings import Settings

_NONCE = re.compile(r"\(nonce ([0-9a-f]+)\)")
DAY_SECONDS = 24 * 60 * 60


def cache_key(messages: Sequence[dict[str, str]], settings: Settings) -> str:
    text = json.dumps(list(messages), ensure_ascii=False)
    found = _NONCE.search(text)
    if found:
        text = text.replace(found.group(1), "<nonce>")
    material = json.dumps(
        {
            "messages": text,
            "model": settings.groq_model,
            "temperature": settings.groq_temperature,
            "seed": settings.groq_seed,
            "reasoningEffort": settings.groq_reasoning_effort,
            "maxCompletionTokens": settings.groq_max_completion_tokens,
        },
        sort_keys=True,
    )
    return hashlib.sha256(material.encode("utf-8")).hexdigest()


class CachedChatModel:
    """A ChatModel that answers repeated inputs from the cache file."""

    def __init__(self, inner: ChatModel, settings: Settings, path: Path) -> None:
        self._inner = inner
        self._settings = settings
        self._path = path
        self._entries: dict[str, dict[str, Any]] = {}
        if path.exists():
            for line in path.read_text(encoding="utf-8").splitlines():
                entry = json.loads(line)
                self._entries[entry["key"]] = entry
        self.hits = 0
        self.misses = 0
        # The key of the most recent call, so callers can count distinct inputs across runs.
        self.last_key: str | None = None

    def tokens_of(self, key: str) -> int:
        return int(self._entries[key]["tokens"])

    def tokens_spent_since(self, seconds_ago: float) -> int:
        """Groq tokens actually spent (cache misses) in the window, from the cache's own records."""
        since = time.time() - seconds_ago
        return sum(e["tokens"] for e in self._entries.values() if e["createdAt"] >= since)

    async def stream(self, messages: Sequence[dict[str, str]]) -> AsyncIterator[str | LlmUsage]:
        key = cache_key(messages, self._settings)
        self.last_key = key
        entry = self._entries.get(key)
        if entry is not None:
            self.hits += 1
            for part in entry["parts"]:
                yield part
            yield LlmUsage(**entry["usage"])
            return

        parts: list[str] = []
        usage: LlmUsage | None = None
        async for item in self._inner.stream(messages):
            if isinstance(item, LlmUsage):
                usage = item
            else:
                parts.append(item)
            yield item
        self.misses += 1
        if usage is None:
            usage = LlmUsage(input_tokens=0, reasoning_tokens=0, output_tokens=0)
        entry = {
            "key": key,
            "createdAt": time.time(),
            "parts": parts,
            "usage": {
                "input_tokens": usage.input_tokens,
                "reasoning_tokens": usage.reasoning_tokens,
                "output_tokens": usage.output_tokens,
            },
            "tokens": usage.input_tokens + usage.reasoning_tokens + usage.output_tokens,
        }
        self._entries[key] = entry
        self._path.parent.mkdir(parents=True, exist_ok=True)
        with self._path.open("a", encoding="utf-8") as out:
            out.write(json.dumps(entry, ensure_ascii=False) + "\n")

    async def close(self) -> None:
        await self._inner.close()
