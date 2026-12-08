"""End-to-end answers for all 60 questions at the chosen threshold (plan §5.2 step 3).

    python -m eval.answer [--threshold T]

The threshold defaults to the one eval.select_threshold chose (eval/out/selection.json). Each
question runs in-process through the service's own `run_chat` (eval.runner), with the memoised
model: a calibration question whose input matches a selection call replays that answer instead
of spending Groq tokens again, and is marked `cached` (not timed in the report). Follow-up
questions get their parent's question and answer as history (SRS-32). Real calls are paced under
the Groq per-minute limit and stop before the daily budget (ADR-012); re-running resumes.
Diagnostics are on, so dropped citations carry the model's quote: eval/out/answers.jsonl holds
contract text and is not committed.
"""

import argparse
import asyncio
import json
from typing import Any, cast

from app.chat import HistoryTurn
from eval.common import OUT_DIR, in_answer_order, load_questions, read_json
from eval.runner import BudgetReachedError, EvalRunner

ANSWERS = OUT_DIR / "answers.jsonl"


def load_answers() -> dict[str, dict[str, Any]]:
    done: dict[str, dict[str, Any]] = {}
    if ANSWERS.exists():
        for line in ANSWERS.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            if "done" in row:
                done[row["id"]] = row
    return done


async def run(threshold: float) -> None:
    state = cast(dict[str, Any], read_json(OUT_DIR / "state.json"))
    questions = load_questions()
    by_id = {q.id: q for q in questions}
    done = load_answers()
    runner = EvalRunner()
    try:
        await runner.warm_up(
            workspace_id=state["workspaceId"], document_id=state["documents"][questions[0].contract]
        )
        for q in in_answer_order(questions):
            if q.id in done:
                continue
            history: list[HistoryTurn] = []
            if q.follows_up:
                history = [
                    HistoryTurn(role="user", content=by_id[q.follows_up].question),
                    HistoryTurn(role="assistant", content=done[q.follows_up]["done"]["answer"]),
                ]
            result = await runner.ask(
                q,
                workspace_id=state["workspaceId"],
                document_id=state["documents"][q.contract],
                history=history,
                threshold=threshold,
                request_id=f"eval-{q.id}",
            )
            row = {"id": q.id, "question": q.question, **result}
            with ANSWERS.open("a", encoding="utf-8") as out:
                out.write(json.dumps(row, ensure_ascii=False) + "\n")
            if "done" not in result:
                print(f"{q.id}: no answer after retries; re-run to resume")
                continue
            done[q.id] = row
            print(
                f"{q.id}: {result['done']['status']} llm={result['done']['llmCalled']} "
                f"citations={len(result['done']['citations'])} cached={result['cached']} "
                f"spent={result['tokensSpent']}"
            )
    except BudgetReachedError:
        print("Daily token budget reached; re-run after the window resets to resume.")
    finally:
        await runner.close()
    print(f"Groq tokens spent in the last 24 h (all eval runs): {runner.spent_today()}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--threshold", type=float, default=None)
    args = parser.parse_args()
    threshold = args.threshold
    if threshold is None:
        selection = cast(dict[str, Any], read_json(OUT_DIR / "selection.json"))
        threshold = float(selection["chosen"])
    print(f"answering at threshold {threshold}")
    asyncio.run(run(threshold))


if __name__ == "__main__":
    main()
