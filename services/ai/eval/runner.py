"""In-process question runner shared by eval.select_threshold and eval.answer.

Each question runs through the service's own `run_chat` (retrieval, prompt, validation, fallback),
with the threshold overridden per call, and through the memoised model (eval.llm_cache), so an
input already answered is replayed instead of spending Groq tokens. Real calls are paced under
the per-minute limit, and the run stops before the daily budget (ADR-012 org limits).
"""

import asyncio
import time
from collections import deque
from typing import Any

from app.chat import ChatDoneEvent, ChatErrorEvent, ChatRequest, HistoryTurn, run_chat
from app.llm import GroqChatModel
from app.settings import Settings, get_settings
from app.vectors import PineconeVectorStore
from eval.common import OUT_DIR, Question
from eval.llm_cache import DAY_SECONDS, CachedChatModel

# ADR-012 org limits for openai/gpt-oss-120b: 8K tokens per minute, 200K per day.
TOKENS_PER_MINUTE = 7_500
DAILY_TOKEN_BUDGET = 190_000
# The cost assumed for a call before its usage is known (mean 2,625 measured in 3i).
ESTIMATED_TOKENS = 2_700
WINDOW_SECONDS = 60.0
MAX_ATTEMPTS = 3
CACHE_FILE = OUT_DIR / "llm_cache.jsonl"
WARM_UP_ATTEMPTS = 10
WARM_UP_PAUSE_SECONDS = 2.0
WARM_UP_QUERY = "warm-up"


class BudgetReachedError(Exception):
    """The next real call could pass the daily token budget; re-run later to resume."""


class Pacer:
    """Sliding one-minute window of Groq tokens actually spent (cache hits spend none)."""

    def __init__(self) -> None:
        self.window: deque[tuple[float, int]] = deque()

    async def wait(self) -> None:
        while True:
            now = time.monotonic()
            while self.window and now - self.window[0][0] > WINDOW_SECONDS:
                self.window.popleft()
            if sum(t for _, t in self.window) + ESTIMATED_TOKENS <= TOKENS_PER_MINUTE:
                return
            await asyncio.sleep(1.0)

    def record(self, tokens: int) -> None:
        self.window.append((time.monotonic(), tokens))


class EvalRunner:
    def __init__(self, settings: Settings | None = None) -> None:
        self.settings = settings or get_settings()
        self.store = PineconeVectorStore(self.settings)
        self.model = CachedChatModel(GroqChatModel(self.settings), self.settings, CACHE_FILE)
        self.pacer = Pacer()

    async def warm_up(self, *, workspace_id: str, document_id: str) -> None:
        """Open the Pinecone connection before the first measured question. A cold client's first
        calls can exceed the chat path's 2 s timeout (measured 2026-12-08: three timeouts, then
        0.3-1.5 s), and each cancelled attempt discards the half-open connection, so the run would
        fail on question one. The throwaway calls use the production timeouts unchanged."""
        for attempt in range(1, WARM_UP_ATTEMPTS + 1):
            try:
                query = await self.store.embed_query(WARM_UP_QUERY)
                await self.store.search_document(workspace_id, document_id, query.vector, 1)
                return
            except (TimeoutError, OSError) as exc:
                print(f"warm-up attempt {attempt}: {type(exc).__name__}")
                await asyncio.sleep(WARM_UP_PAUSE_SECONDS)
        raise RuntimeError("Pinecone did not answer within the chat timeout; try again later")

    def spent_today(self) -> int:
        return self.model.tokens_spent_since(DAY_SECONDS)

    async def ask(
        self,
        question: Question,
        *,
        workspace_id: str,
        document_id: str,
        history: list[HistoryTurn],
        threshold: float,
        request_id: str,
    ) -> dict[str, Any]:
        """One answer as the user would get it, plus whether it came from the cache."""
        body = ChatRequest(
            request_id=request_id,
            workspace_id=workspace_id,
            document_id=document_id,
            question=question.question,
            history=history,
            include_diagnostics=True,
        )
        settings = self.settings.model_copy(update={"similarity_threshold": threshold})
        for attempt in range(1, MAX_ATTEMPTS + 1):
            if self.spent_today() + ESTIMATED_TOKENS > DAILY_TOKEN_BUDGET:
                raise BudgetReachedError
            await self.pacer.wait()
            misses_before = self.model.misses
            self.model.last_key = None
            result: dict[str, Any] = {}
            async for event in run_chat(body, settings, self.store, self.model):
                if isinstance(event, ChatDoneEvent | ChatErrorEvent):
                    result[event.type] = event.model_dump(by_alias=True)
                elif event.type == "retrieval":
                    result["retrieval"] = event.model_dump(by_alias=True)
            error = result.get("error")
            if not error:
                cached = self.model.misses == misses_before and result["done"]["llmCalled"]
                usage = result["done"]["usage"]
                tokens = usage["inputTokens"] + usage["reasoningTokens"] + usage["outputTokens"]
                spent = 0 if cached else tokens
                self.pacer.record(spent)
                return {
                    **result,
                    "cached": cached,
                    "tokensSpent": spent,
                    # The memo key of the LLM input (None when the gate meant no LLM call).
                    "cacheKey": self.model.last_key if result["done"]["llmCalled"] else None,
                }
            wait = error.get("retryAfterSeconds") or WINDOW_SECONDS
            print(f"{question.id}: {error['code']} (attempt {attempt}); waiting {wait}s")
            self.pacer.record(0)
            await asyncio.sleep(wait)
        return result

    async def close(self) -> None:
        await self.store.close()
        await self.model.close()
