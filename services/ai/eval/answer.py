"""End-to-end answers through the AI service's /internal/chat (plan §5.2 step 3).

    python -m eval.answer [--ai http://127.0.0.1:8000]

Run the AI service with SIMILARITY_THRESHOLD set to the calibrated value. Follow-up questions get
their parent's question and answer as history (SRS-32). Requests are paced to stay under the Groq
per-minute token limit and stop before the daily budget (ADR-012). Diagnostics are on, so dropped
citations carry the model's quote; eval/out/answers.jsonl therefore holds contract text and is not
committed. Re-running resumes: questions already answered are skipped.
"""

import argparse
import json
import os
import time
from collections import deque
from pathlib import Path
from typing import Any

import httpx

from eval.common import OUT_DIR, in_answer_order, load_questions, read_json

# ADR-012 org limits for openai/gpt-oss-120b: 8K tokens per minute, 200K per day.
TOKENS_PER_MINUTE = 7_500
DAILY_TOKEN_BUDGET = 190_000
# The cost assumed for a question before its usage is known (~2,300 measured in 3e/3h).
ESTIMATED_TOKENS = 2_600
WINDOW_SECONDS = 60.0
MAX_ATTEMPTS = 3
ANSWERS = OUT_DIR / "answers.jsonl"


def service_key() -> str:
    key = os.environ.get("AI_SERVICE_API_KEY")
    if key:
        return key
    for line in Path(".env").read_text(encoding="utf-8").splitlines():  # services/ai/.env
        if line.startswith("AI_SERVICE_API_KEY="):
            return line.split("=", 1)[1].strip().strip("'\"")
    raise SystemExit("AI_SERVICE_API_KEY not found")


class Pacer:
    """Sliding one-minute window of tokens actually used."""

    def __init__(self) -> None:
        self.window: deque[tuple[float, int]] = deque()

    def wait(self) -> None:
        while True:
            now = time.monotonic()
            while self.window and now - self.window[0][0] > WINDOW_SECONDS:
                self.window.popleft()
            if sum(t for _, t in self.window) + ESTIMATED_TOKENS <= TOKENS_PER_MINUTE:
                return
            time.sleep(1.0)

    def record(self, tokens: int) -> None:
        self.window.append((time.monotonic(), tokens))


def ask(client: httpx.Client, body: dict[str, Any]) -> dict[str, Any]:
    started = time.perf_counter()
    first_token: float | None = None
    streamed: list[str] = []
    result: dict[str, Any] = {}
    with client.stream("POST", "/internal/chat", json=body) as response:
        response.raise_for_status()
        for line in response.iter_lines():
            if not line:
                continue
            event = json.loads(line)
            if event["type"] == "token":
                first_token = first_token or time.perf_counter() - started
                streamed.append(event["text"])
            elif event["type"] == "retrieval":
                result["retrieval"] = event
            else:
                result[event["type"]] = event
    result["client"] = {
        "firstTokenMs": round(first_token * 1000) if first_token else None,
        "totalMs": round((time.perf_counter() - started) * 1000),
        "streamed": "".join(streamed),
    }
    return result


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--ai", default="http://127.0.0.1:8000")
    args = parser.parse_args()
    state: dict[str, Any] = read_json(OUT_DIR / "state.json")  # type: ignore[assignment]
    done: dict[str, dict[str, Any]] = {}
    if ANSWERS.exists():
        for line in ANSWERS.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            if "done" in row:
                done[row["id"]] = row
    used_today = sum(
        sum(r["done"]["usage"][k] for k in ("inputTokens", "reasoningTokens", "outputTokens"))
        for r in done.values()
    )
    pacer = Pacer()
    headers = {"X-Service-Key": service_key()}
    with httpx.Client(base_url=args.ai, headers=headers, timeout=120) as client:
        for q in in_answer_order(load_questions()):
            if q.id in done:
                continue
            if used_today + ESTIMATED_TOKENS > DAILY_TOKEN_BUDGET:
                print("Daily token budget reached; re-run tomorrow to resume.")
                break
            history: list[dict[str, str]] = []
            if q.follows_up:
                parent = done[q.follows_up]
                history = [
                    {"role": "user", "content": parent["question"]},
                    {"role": "assistant", "content": parent["done"]["answer"]},
                ]
            body = {
                "requestId": f"eval-{q.id}",
                "workspaceId": state["workspaceId"],
                "documentId": state["documents"][q.contract],
                "question": q.question,
                "history": history,
                "includeDiagnostics": True,
            }
            for attempt in range(1, MAX_ATTEMPTS + 1):
                pacer.wait()
                result = ask(client, body)
                error = result.get("error")
                if not error:
                    break
                wait = error.get("retryAfterSeconds") or WINDOW_SECONDS
                print(f"{q.id}: {error['code']} (attempt {attempt}); waiting {wait}s")
                pacer.record(0)
                time.sleep(wait)
            row = {"id": q.id, "question": q.question, **result}
            with ANSWERS.open("a", encoding="utf-8") as out:
                out.write(json.dumps(row, ensure_ascii=False) + "\n")
            if "done" in result:
                usage = result["done"]["usage"]
                tokens = usage["inputTokens"] + usage["reasoningTokens"] + usage["outputTokens"]
                pacer.record(tokens)
                used_today += tokens
                done[q.id] = row
                print(
                    f"{q.id}: {result['done']['status']} llm={result['done']['llmCalled']} "
                    f"citations={len(result['done']['citations'])} tokens={tokens}"
                )
            else:
                print(f"{q.id}: no answer after {MAX_ATTEMPTS} attempts")
    print(f"tokens used by answered questions: {used_today}")


if __name__ == "__main__":
    main()
