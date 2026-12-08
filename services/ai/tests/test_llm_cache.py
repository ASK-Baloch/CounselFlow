"""Eval LLM memoisation (owner decision 2026-12-08): what makes two calls the same input."""

import asyncio
import time
from collections.abc import AsyncIterator, Sequence
from pathlib import Path

import pytest

from app.llm import LlmUnavailableError, LlmUsage
from app.prompt import build_messages
from app.retrieval import RetrievedChunk
from eval.llm_cache import CachedChatModel, cache_key
from tests.support import make_settings

DOC = "b" * 24


class CountingModel:
    def __init__(self, fail: bool = False) -> None:
        self.calls = 0
        self.fail = fail

    async def stream(self, messages: Sequence[dict[str, str]]) -> AsyncIterator[str | LlmUsage]:
        self.calls += 1
        yield "Ninety days "
        if self.fail:
            raise LlmUnavailableError("rate_limited", 5)
        yield "[1]."
        yield LlmUsage(input_tokens=2000, reasoning_tokens=30, output_tokens=90)

    async def close(self) -> None:
        pass


def chunk(index: int, text: str = "Ninety (90) days' notice.") -> RetrievedChunk:
    return RetrievedChunk(DOC, index, index + 1, index + 1, text, 0.5)


def messages(
    chunks: list[RetrievedChunk], question: str = "Notice?", nonce: str = "0123456789abcdef"
) -> list[dict[str, str]]:
    return build_messages(question, chunks, [], nonce=nonce, max_pairs=4, max_chars=2000)


def collect(model: CachedChatModel, msgs: list[dict[str, str]]) -> list[str | LlmUsage]:
    async def run() -> list[str | LlmUsage]:
        return [part async for part in model.stream(msgs)]

    return asyncio.run(run())


def test_the_same_input_with_a_different_nonce_is_answered_from_the_cache(tmp_path: Path) -> None:
    inner = CountingModel()
    model = CachedChatModel(inner, make_settings(), tmp_path / "cache.jsonl")
    first = collect(model, messages([chunk(0)], nonce="aaaaaaaaaaaaaaaa"))
    second = collect(model, messages([chunk(0)], nonce="bbbbbbbbbbbbbbbb"))
    assert first == second
    assert inner.calls == 1 and (model.hits, model.misses) == (1, 1)


def test_the_cache_survives_a_restart(tmp_path: Path) -> None:
    path = tmp_path / "cache.jsonl"
    collect(CachedChatModel(CountingModel(), make_settings(), path), messages([chunk(0)]))
    inner = CountingModel()
    reloaded = CachedChatModel(inner, make_settings(), path)
    collect(reloaded, messages([chunk(0)]))
    assert inner.calls == 0 and reloaded.hits == 1


@pytest.mark.parametrize(
    "other",
    [
        # Different context chunks (another prefix of the ranked list).
        messages([chunk(0), chunk(1, "The Customer shall pay within 30 days.")]),
        # A different question.
        messages([chunk(0)], question="Payment terms?"),
    ],
)
def test_a_different_input_is_a_cache_miss(other: list[dict[str, str]], tmp_path: Path) -> None:
    inner = CountingModel()
    model = CachedChatModel(inner, make_settings(), tmp_path / "cache.jsonl")
    collect(model, messages([chunk(0)]))
    collect(model, other)
    assert inner.calls == 2


def test_history_and_model_settings_are_part_of_the_key() -> None:
    settings = make_settings()
    base = messages([chunk(0)])
    with_history = [base[0], {"role": "user", "content": "Who?"}, *base[1:]]
    assert cache_key(base, settings) != cache_key(with_history, settings)
    for change in (
        {"groq_model": "another-model"},
        {"groq_temperature": 0.5},
        {"groq_reasoning_effort": "high"},
    ):
        assert cache_key(base, settings) != cache_key(base, make_settings(**change)), change


def test_a_failed_call_is_not_cached(tmp_path: Path) -> None:
    path = tmp_path / "cache.jsonl"
    model = CachedChatModel(CountingModel(fail=True), make_settings(), path)
    with pytest.raises(LlmUnavailableError):
        collect(model, messages([chunk(0)]))
    assert not path.exists()


def test_spent_tokens_come_from_real_calls_in_the_window(tmp_path: Path) -> None:
    model = CachedChatModel(CountingModel(), make_settings(), tmp_path / "cache.jsonl")
    collect(model, messages([chunk(0)]))
    collect(model, messages([chunk(0)]))  # a hit costs nothing
    assert model.tokens_spent_since(60) == 2120
    assert model.last_key is not None and model.tokens_of(model.last_key) == 2120
    time.sleep(0.01)
    assert model.tokens_spent_since(0.001) == 0
