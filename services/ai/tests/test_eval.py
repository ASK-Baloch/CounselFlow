"""Slice 3i: the eval set's shape and the calibration maths (plan §5)."""

from collections import Counter
from typing import Any

from eval.common import (
    in_answer_order,
    load_contracts,
    load_questions,
    overlaps,
    percentile,
)
from eval.sweep import REQUIRED_IN_SCOPE_PASS, choose, gate_counts, retrieval_metrics

QUESTIONS_PER_CONTRACT = 12
IN_SCOPE_PER_CONTRACT = 9


def test_the_eval_set_has_the_planned_shape() -> None:
    questions = load_questions()
    contracts = {c.id: c for c in load_contracts()}
    assert len(contracts) == 5
    assert all(c.source_url.startswith("https://www.sec.gov/Archives/") for c in contracts.values())
    assert len(questions) == 60
    assert len({q.id for q in questions}) == 60
    per_contract = Counter(q.contract for q in questions)
    assert set(per_contract.values()) == {QUESTIONS_PER_CONTRACT}
    in_scope = Counter(q.contract for q in questions if q.in_scope)
    assert set(in_scope.values()) == {IN_SCOPE_PER_CONTRACT}
    assert sum(not q.in_scope for q in questions) == 15
    kinds = Counter(q.kind for q in questions)
    assert kinds == {
        "single": 25,
        "clause": 10,
        "cross": 5,
        "followup": 5,
        "absent": 5,
        "other-contract": 5,
        "general": 5,
    }


def test_expected_pages_and_follow_ups_are_consistent() -> None:
    questions = load_questions()
    contracts = {c.id: c for c in load_contracts()}
    by_id = {q.id: q for q in questions}
    for q in questions:
        assert bool(q.expected_pages) == q.in_scope, q.id
        assert all(1 <= p <= contracts[q.contract].pages for p in q.expected_pages), q.id
        if q.follows_up:
            parent = by_id[q.follows_up]
            assert parent.contract == q.contract and parent.in_scope, q.id


def test_both_halves_have_in_and_out_of_scope_questions() -> None:
    questions = load_questions()
    for split in ("calibration", "heldout"):
        half = [q for q in questions if q.split == split]
        assert sum(q.in_scope for q in half) >= 20
        assert sum(not q.in_scope for q in half) >= 7


def test_parents_are_answered_before_their_follow_ups() -> None:
    order = [q.id for q in in_answer_order(load_questions())]
    for q in load_questions():
        if q.follows_up:
            assert order.index(q.follows_up) < order.index(q.id)


def test_page_overlap_and_percentiles() -> None:
    assert overlaps([3, 4], 4, 5)
    assert not overlaps([3], 4, 5)
    assert percentile([10, 20, 30, 40], 50) == 20
    assert percentile([10, 20, 30, 40], 95) == 40
    assert percentile([], 50) is None


def row(score: float, page: int = 1) -> dict[str, Any]:
    return {"candidates": [{"score": score, "pageStart": page, "pageEnd": page}]}


def test_the_threshold_is_the_highest_that_passes_90_percent_of_in_scope_questions() -> None:
    questions = [q for q in load_questions() if q.split == "calibration"]
    in_scope = [q for q in questions if q.in_scope]
    # All but two in-scope questions score 0.70; two score 0.45.
    rows = {q.id: row(0.70) for q in in_scope}
    for q in in_scope[:2]:
        rows[q.id] = row(0.45)
    for q in questions:
        if not q.in_scope:
            rows[q.id] = row(0.30)
    chosen = choose(questions, rows)
    assert chosen is not None
    counts = gate_counts(questions, rows, chosen)
    assert counts["inScopePass"] / counts["inScope"] >= REQUIRED_IN_SCOPE_PASS
    # 21 of 23 pass at 0.70 (91%), so 0.70 is the highest qualifying value.
    assert chosen == 0.70
    assert counts["outOfScopeRefused"] == counts["outOfScope"]


def test_retrieval_metrics_count_hits_by_page() -> None:
    q = next(q for q in load_questions() if q.id == "c01-q02")
    rows = {
        q.id: {
            "candidates": [
                {"score": 0.6, "pageStart": 5, "pageEnd": 5},
                {"score": 0.5, "pageStart": 1, "pageEnd": 2},
            ]
        }
    }
    metrics = retrieval_metrics([q], rows)
    assert (metrics["hit1"], metrics["hit5"], metrics["mrr"]) == (0, 1, 0.5)
