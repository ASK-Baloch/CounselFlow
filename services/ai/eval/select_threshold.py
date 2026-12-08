"""End-to-end threshold selection on the calibration half (ADR-005, amended 2026-12-08).

    python -m eval.select_threshold

Needs eval/out/state.json (ingest). For every calibration question and every candidate threshold
(0.25 to 0.45, step 0.05) the outcome is what the user would get:

- in scope: correct when the answer is `answered` with at least one validated citation;
- out of scope: correct when it ends in the fallback (at the gate or by the model's reply).

Every (question, threshold) runs through the service's own `run_chat` in-process. LLM calls are
memoised (eval.llm_cache): thresholds that give a question the same context chunks, with the
same history, reuse one call, and the report counts how many calls the cache saved. Follow-ups
get their parent's answer at the same threshold as history (SRS-32); the split is grouped, so a
parent is always in the same half. The held-out half is never run here.

Rule: the candidate with the most correct calibration outcomes; ties go to the higher threshold
(fewer LLM calls, fewer out-of-scope answers).
"""

import asyncio
from collections.abc import Callable, Sequence
from typing import Any, cast

from app.chat import HistoryTurn
from eval.common import OUT_DIR, Question, in_answer_order, load_questions, read_json, write_json
from eval.runner import BudgetReachedError, EvalRunner

CANDIDATES = (0.25, 0.30, 0.35, 0.40, 0.45)


def calibration_questions(questions: Sequence[Question]) -> list[Question]:
    """Only the calibration half; the grouped split keeps every follow-up with its parent."""
    chosen = [q for q in questions if q.split == "calibration"]
    ids = {q.id for q in chosen}
    for q in chosen:
        if q.follows_up and q.follows_up not in ids:
            raise ValueError(f"{q.id} follows {q.follows_up}, which is in the other half")
    return chosen


def is_correct(question: Question, done: dict[str, Any]) -> bool:
    if question.in_scope:
        return done["status"] == "answered" and len(done["citations"]) > 0
    return done["status"] == "fallback"


def choose(
    questions: Sequence[Question],
    outcomes: dict[str, dict[float, bool]],
    grid: Sequence[float],
) -> tuple[float, list[dict[str, Any]]]:
    """The candidate with the most correct outcomes; ties go to the higher threshold."""
    in_scope = [q for q in questions if q.in_scope]
    out_scope = [q for q in questions if not q.in_scope]
    table = []
    for t in grid:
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


def call_counts(
    rows: Sequence[dict[str, Any]], tokens_of: Callable[[str], int]
) -> tuple[int, int, int]:
    """(LLM calls the selection asked for, distinct inputs actually sent to Groq, their tokens).
    Counting distinct inputs keeps the numbers right when a run resumes after the budget stop."""
    keys = [r["cacheKey"] for r in rows if r["done"]["llmCalled"]]
    distinct = set(keys)
    return len(keys), len(distinct), sum(tokens_of(k) for k in distinct)


def history_for(
    question: Question, by_id: dict[str, Question], answers: dict[str, dict[str, Any]]
) -> list[HistoryTurn]:
    if not question.follows_up:
        return []
    return [
        HistoryTurn(role="user", content=by_id[question.follows_up].question),
        HistoryTurn(role="assistant", content=answers[question.follows_up]["done"]["answer"]),
    ]


async def run() -> None:
    state = cast(dict[str, Any], read_json(OUT_DIR / "state.json"))
    questions = calibration_questions(load_questions())
    by_id = {q.id: q for q in questions}
    runner = EvalRunner()
    rows: list[dict[str, Any]] = []
    try:
        await runner.warm_up(
            workspace_id=state["workspaceId"], document_id=state["documents"][questions[0].contract]
        )
        for t in CANDIDATES:
            answers: dict[str, dict[str, Any]] = {}
            for q in in_answer_order(questions):
                result = await runner.ask(
                    q,
                    workspace_id=state["workspaceId"],
                    document_id=state["documents"][q.contract],
                    history=history_for(q, by_id, answers),
                    threshold=t,
                    request_id=f"select-{q.id}-{t}",
                )
                if "done" not in result:
                    raise SystemExit(f"{q.id} t={t}: no answer after retries; re-run to resume")
                answers[q.id] = result
                rows.append({"id": q.id, "threshold": t, **result})
                done = result["done"]
                print(
                    f"t={t} {q.id}: {done['status']} citations={len(done['citations'])} "
                    f"llm={done['llmCalled']} cached={result['cached']} "
                    f"spent={result['tokensSpent']}"
                )
    except BudgetReachedError:
        print("Daily token budget reached; re-run after the window resets (the cache resumes).")
        return
    finally:
        await runner.close()

    outcomes: dict[str, dict[float, bool]] = {q.id: {} for q in questions}
    for row in rows:
        outcomes[row["id"]][row["threshold"]] = is_correct(by_id[row["id"]], row["done"])
    chosen, table = choose(questions, outcomes, CANDIDATES)
    requested, made, tokens = call_counts(rows, runner.model.tokens_of)
    write_json(
        OUT_DIR / "selection.json",
        {
            "chosen": chosen,
            "rule": (
                "most correct calibration outcomes (in scope answered with a validated citation, "
                "out of scope ending in the fallback); ties to the higher threshold"
            ),
            "candidates": list(CANDIDATES),
            "table": table,
            "llmCallsRequested": requested,
            "llmCallsMade": made,
            "llmCallsSavedByCache": requested - made,
            "tokensSpent": tokens,
        },
    )
    print(f"chosen threshold: {chosen}; LLM calls {made} made, {requested - made} from the cache")


def main() -> None:
    asyncio.run(run())


if __name__ == "__main__":
    main()
