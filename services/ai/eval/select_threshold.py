"""End-to-end threshold selection on the calibration half (ADR-005, amended 2026-12-08).

    python -m eval.select_threshold [--step 0.05]

Needs eval/out/state.json (ingest) and eval/out/sweep.json (retrieval-only sweep). For every
calibration question and every candidate threshold, the outcome is what the user would get:

- in scope: correct when the answer is `answered` with at least one validated citation;
- out of scope: correct when it ends in the fallback (at the gate or by the model's reply).

The chunks the model sees at threshold t are the top-k candidates scoring at least t, so they are
always a prefix of the same ranked list. One LLM call per distinct prefix covers every t that gives
it (follow-ups also key on their parent's prefix, whose answer is their history). Each call runs
the service's own `run_chat` in-process with the threshold overridden: the same retrieval, prompt,
validation and fallback code as production. Only calibration outcomes are scored; a held-out
parent of a calibration follow-up is run only to give the follow-up its history.

Rule: the candidate with the most correct calibration outcomes; ties go to the higher threshold
(fewer LLM calls, fewer out-of-scope answers). Paced under the Groq limits like eval.answer, and
re-running resumes from eval/out/selection.jsonl.
"""

import argparse
import asyncio
import json
from collections.abc import Sequence
from typing import Any, cast

from app.chat import ChatDoneEvent, ChatErrorEvent, ChatRequest, HistoryTurn, run_chat
from app.llm import GroqChatModel
from app.settings import get_settings
from app.vectors import PineconeVectorStore
from eval.answer import DAILY_TOKEN_BUDGET, ESTIMATED_TOKENS, MAX_ATTEMPTS, WINDOW_SECONDS, Pacer
from eval.common import OUT_DIR, Question, in_answer_order, load_questions, read_json, write_json

CANDIDATE_START = 0.25
CANDIDATE_END = 0.45
DEFAULT_STEP = 0.05
RUNS = OUT_DIR / "selection.jsonl"

# (number of chunks the model sees, the parent's key or None): one LLM call each.
RunKey = tuple[int, Any]


def candidates(step: float) -> list[float]:
    count = round((CANDIDATE_END - CANDIDATE_START) / step)
    return [round(CANDIDATE_START + i * step, 2) for i in range(count + 1)]


def scored_questions(questions: Sequence[Question]) -> list[Question]:
    """Only the calibration half is scored; the held-out half never influences the choice."""
    return [q for q in questions if q.split == "calibration"]


def with_context_parents(scored: Sequence[Question], every: dict[str, Question]) -> list[Question]:
    """A scored follow-up needs its parent's answer as history (SRS-32). A parent from the other
    half is run for that context only: its outcome is never scored."""
    ids = {q.id for q in scored}
    parents = [every[q.follows_up] for q in scored if q.follows_up and q.follows_up not in ids]
    return [*scored, *parents]


def prefix_size(scores: Sequence[float], t: float) -> int:
    return sum(score >= t for score in scores)


def run_keys(
    questions: Sequence[Question], scores: dict[str, list[float]], grid: Sequence[float]
) -> dict[str, dict[float, RunKey]]:
    """For each question and threshold, the run whose outcome applies there."""
    keys: dict[str, dict[float, RunKey]] = {}
    for q in in_answer_order(questions):
        parent = keys.get(q.follows_up) if q.follows_up else None
        keys[q.id] = {
            t: (prefix_size(scores[q.id], t), parent[t] if parent else None) for t in grid
        }
    return keys


def is_correct(question: Question, done: dict[str, Any]) -> bool:
    if question.in_scope:
        return done["status"] == "answered" and len(done["citations"]) > 0
    return done["status"] == "fallback"


def choose(
    questions: Sequence[Question], outcomes: dict[str, dict[float, bool]], grid: Sequence[float]
) -> tuple[float, list[dict[str, Any]]]:
    """The candidate with the most correct outcomes; ties go to the higher threshold."""
    table = []
    for t in grid:
        in_scope = [q for q in questions if q.in_scope]
        out_scope = [q for q in questions if not q.in_scope]
        row = {
            "threshold": t,
            "inScope": len(in_scope),
            "inScopeAnsweredWithCitation": sum(outcomes[q.id][t] for q in in_scope),
            "outOfScope": len(out_scope),
            "outOfScopeRefused": sum(outcomes[q.id][t] for q in out_scope),
        }
        row["correct"] = row["inScopeAnsweredWithCitation"] + row["outOfScopeRefused"]
        table.append(row)
    best = max(table, key=lambda r: (r["correct"], r["threshold"]))
    return best["threshold"], table


def load_runs() -> dict[str, dict[str, Any]]:
    runs: dict[str, dict[str, Any]] = {}
    if RUNS.exists():
        for line in RUNS.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            runs[row["key"]] = row
    return runs


def key_text(question_id: str, key: RunKey) -> str:
    return json.dumps([question_id, key])


async def answer_once(
    body: ChatRequest, threshold: float, store: PineconeVectorStore, model: GroqChatModel
) -> dict[str, Any]:
    settings = get_settings().model_copy(update={"similarity_threshold": threshold})
    result: dict[str, Any] = {}
    async for event in run_chat(body, settings, store, model):
        if isinstance(event, ChatDoneEvent | ChatErrorEvent):
            result[event.type] = event.model_dump(by_alias=True)
        elif event.type == "retrieval":
            result["retrieval"] = event.model_dump(by_alias=True)
    return result


async def run(step: float) -> None:
    state = cast(dict[str, Any], read_json(OUT_DIR / "state.json"))
    sweep = cast(list[dict[str, Any]], read_json(OUT_DIR / "sweep.json"))
    scores = {r["id"]: [c["score"] for c in r["candidates"]] for r in sweep}
    every = {q.id: q for q in load_questions()}
    questions = scored_questions(list(every.values()))
    runs_for = with_context_parents(questions, every)
    by_id = {q.id: q for q in runs_for}
    grid = candidates(step)
    keys = run_keys(runs_for, scores, grid)
    runs = load_runs()
    used = sum(r.get("tokens", 0) for r in runs.values())
    pacer = Pacer()
    settings = get_settings()
    store = PineconeVectorStore(settings)
    model = GroqChatModel(settings)
    try:
        for q in in_answer_order(runs_for):
            for t in grid:
                key = keys[q.id][t]
                name = key_text(q.id, key)
                if name in runs:
                    continue
                if used + ESTIMATED_TOKENS > DAILY_TOKEN_BUDGET:
                    print("Daily token budget reached; re-run tomorrow to resume.")
                    return
                history: list[HistoryTurn] = []
                if q.follows_up:
                    parent = runs[key_text(q.follows_up, keys[q.follows_up][t])]
                    history = [
                        HistoryTurn(role="user", content=by_id[q.follows_up].question),
                        HistoryTurn(role="assistant", content=parent["done"]["answer"]),
                    ]
                body = ChatRequest(
                    request_id=f"select-{q.id}-{key[0]}",
                    workspace_id=state["workspaceId"],
                    document_id=state["documents"][q.contract],
                    question=q.question,
                    history=history,
                    include_diagnostics=True,
                )
                for attempt in range(1, MAX_ATTEMPTS + 1):
                    if key[0] > 0:
                        pacer.wait()
                    result = await answer_once(body, t, store, model)
                    error = result.get("error")
                    if not error:
                        break
                    wait = error.get("retryAfterSeconds") or WINDOW_SECONDS
                    print(f"{q.id} t={t}: {error['code']} (attempt {attempt}); waiting {wait}s")
                    pacer.record(0)
                    await asyncio.sleep(wait)
                if "done" not in result:
                    print(f"{q.id} t={t}: no answer after {MAX_ATTEMPTS} attempts; stopping")
                    return
                seen = result["retrieval"]["chunkCount"]
                if seen != key[0]:
                    # Scores moved since the sweep: the outcome is still real, but flag it.
                    print(
                        f"{q.id} t={t}: the sweep predicted {key[0]} chunks, retrieval gave {seen}"
                    )
                usage = result["done"]["usage"]
                tokens = usage["inputTokens"] + usage["reasoningTokens"] + usage["outputTokens"]
                pacer.record(tokens)
                used += tokens
                row = {"key": name, "id": q.id, "threshold": t, "tokens": tokens, **result}
                runs[name] = row
                with RUNS.open("a", encoding="utf-8") as out:
                    out.write(json.dumps(row, ensure_ascii=False) + "\n")
                print(
                    f"{q.id} t={t} chunks={key[0]}: {result['done']['status']} "
                    f"citations={len(result['done']['citations'])} tokens={tokens}"
                )
    finally:
        await store.close()
        await model.close()

    outcomes = {
        q.id: {t: is_correct(q, runs[key_text(q.id, keys[q.id][t])]["done"]) for t in grid}
        for q in questions
    }
    chosen, table = choose(questions, outcomes, grid)
    write_json(
        OUT_DIR / "selection.json",
        {
            "chosen": chosen,
            "rule": (
                "most correct calibration outcomes (in scope answered with a validated citation, "
                "out of scope ending in the fallback); ties to the higher threshold"
            ),
            "candidates": grid,
            "table": table,
            "llmCalls": sum(1 for r in runs.values() if r["done"]["llmCalled"]),
            "tokens": used,
        },
    )
    print(f"chosen threshold: {chosen}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--step", type=float, default=DEFAULT_STEP)
    asyncio.run(run(parser.parse_args().step))


if __name__ == "__main__":
    main()
