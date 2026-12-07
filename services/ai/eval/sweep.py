"""Retrieval-only threshold sweep (ADR-005 amendment; plan §5.2-5.3). No LLM calls.

    python -m eval.sweep            # retrieves for every question, then calibrates
    python -m eval.sweep --reuse    # recalibrates from eval/out/sweep.json

For each question: embed (input_type=query) and search the contract's top-k chunks in the eval
workspace's namespace, with no threshold, and record every candidate's score and page range.
Calibration: t from 0.30 to 0.90 in steps of 0.01 over each question's top-1 score; choose the
highest t whose in-scope pass rate on the calibration half is at least 0.90.
"""

import argparse
import asyncio
from collections.abc import Sequence
from typing import Any, cast

from app.retrieval import retrieve
from app.settings import get_settings
from app.vectors import PineconeVectorStore
from eval.common import OUT_DIR, Question, load_questions, overlaps, read_json, write_json

SWEEP_START = 0.30
SWEEP_END = 0.90
SWEEP_STEP = 0.01
REQUIRED_IN_SCOPE_PASS = 0.90
NO_THRESHOLD = -1.0
# The table prints every 0.05 plus the chosen value.
TABLE_EVERY = 5


async def collect(questions: Sequence[Question]) -> list[dict[str, Any]]:
    state = cast(dict[str, Any], read_json(OUT_DIR / "state.json"))
    settings = get_settings().model_copy(update={"similarity_threshold": NO_THRESHOLD})
    store = PineconeVectorStore(settings)
    rows: list[dict[str, Any]] = []
    try:
        for q in questions:
            result = await retrieve(
                store,
                settings,
                namespace=state["workspaceId"],
                document_id=state["documents"][q.contract],
                question=q.question,
                request_id=f"sweep-{q.id}",
            )
            candidates = [
                {
                    "score": c.score,
                    "chunkIndex": c.chunk_index,
                    "pageStart": c.page_start,
                    "pageEnd": c.page_end,
                }
                for c in result.candidates
            ]
            rows.append({"id": q.id, "candidates": candidates, "queryTokens": result.query_tokens})
            print(f"{q.id} top={candidates[0]['score'] if candidates else None}")
    finally:
        await store.close()
    return rows


def thresholds() -> list[float]:
    steps = round((SWEEP_END - SWEEP_START) / SWEEP_STEP)
    return [round(SWEEP_START + i * SWEEP_STEP, 2) for i in range(steps + 1)]


def top1(row: dict[str, Any]) -> float:
    candidates = row["candidates"]
    return float(candidates[0]["score"]) if candidates else NO_THRESHOLD


def gate_counts(
    questions: Sequence[Question], rows: dict[str, dict[str, Any]], t: float
) -> dict[str, int]:
    in_scope = [q for q in questions if q.in_scope]
    out_scope = [q for q in questions if not q.in_scope]
    return {
        "inScope": len(in_scope),
        "inScopePass": sum(top1(rows[q.id]) >= t for q in in_scope),
        "outOfScope": len(out_scope),
        "outOfScopeRefused": sum(top1(rows[q.id]) < t for q in out_scope),
    }


def choose(questions: Sequence[Question], rows: dict[str, dict[str, Any]]) -> float | None:
    calibration = [q for q in questions if q.split == "calibration"]
    chosen = None
    for t in thresholds():
        counts = gate_counts(calibration, rows, t)
        if counts["inScopePass"] / counts["inScope"] >= REQUIRED_IN_SCOPE_PASS:
            chosen = t
    return chosen


def retrieval_metrics(
    questions: Sequence[Question], rows: dict[str, dict[str, Any]]
) -> dict[str, Any]:
    in_scope = [q for q in questions if q.in_scope]
    hit1 = hit5 = 0
    reciprocal = 0.0
    for q in in_scope:
        candidates = rows[q.id]["candidates"]
        ranks = [
            i
            for i, c in enumerate(candidates, start=1)
            if overlaps(q.expected_pages, c["pageStart"], c["pageEnd"])
        ]
        if ranks:
            hit5 += 1
            hit1 += ranks[0] == 1
            reciprocal += 1 / ranks[0]
    return {"n": len(in_scope), "hit1": hit1, "hit5": hit5, "mrr": reciprocal / len(in_scope)}


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--reuse", action="store_true")
    args = parser.parse_args()
    questions = load_questions()
    if args.reuse:
        data = cast(list[dict[str, Any]], read_json(OUT_DIR / "sweep.json"))
    else:
        data = asyncio.run(collect(questions))
        write_json(OUT_DIR / "sweep.json", data)
    rows = {r["id"]: r for r in data}
    chosen = choose(questions, rows)
    table = []
    for i, t in enumerate(thresholds()):
        if i % TABLE_EVERY and t != chosen:
            continue
        row: dict[str, Any] = {"threshold": t}
        for split in ("calibration", "heldout"):
            row[split] = gate_counts([q for q in questions if q.split == split], rows, t)
        table.append(row)
    calibration = {
        "chosen": chosen,
        "rule": f"highest t with calibration in-scope pass >= {REQUIRED_IN_SCOPE_PASS}",
        "table": table,
        "retrieval": {
            split: retrieval_metrics([q for q in questions if q.split == split], rows)
            for split in ("calibration", "heldout")
        },
        "top1": {
            "inScope": sorted(round(top1(rows[q.id]), 3) for q in questions if q.in_scope),
            "outOfScope": sorted(round(top1(rows[q.id]), 3) for q in questions if not q.in_scope),
        },
    }
    write_json(OUT_DIR / "calibration.json", calibration)
    print(f"chosen threshold: {chosen}")


if __name__ == "__main__":
    main()
