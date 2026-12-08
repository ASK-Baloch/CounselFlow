"""Slice 3i: the eval set's shape and the calibration maths (plan §5)."""

from collections import Counter
from typing import Any

from eval import select_threshold as select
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


def test_the_3i_retrieval_only_rule_still_computes_for_comparison() -> None:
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


def test_end_to_end_candidates_cover_0_25_to_0_45() -> None:
    assert select.candidates(0.05) == [0.25, 0.3, 0.35, 0.4, 0.45]
    assert len(select.candidates(0.01)) == 21


def test_one_llm_run_covers_every_threshold_that_gives_the_same_chunks() -> None:
    questions = load_questions()
    parent = next(q for q in questions if q.id == "c01-q02")
    child = next(q for q in questions if q.id == "c01-q09")
    assert child.follows_up == parent.id
    scores = {parent.id: [0.50, 0.33, 0.28], child.id: [0.41, 0.40]}
    keys = select.run_keys([child, parent], scores, [0.25, 0.30, 0.35, 0.40, 0.45])
    assert keys[parent.id] == {
        0.25: (3, None),
        0.30: (2, None),
        0.35: (1, None),
        0.40: (1, None),
        0.45: (1, None),
    }
    # A follow-up's history is its parent's answer at the same t, so the parent's run is part of
    # its key: 0.25 and 0.30 see the same two chunks but a different parent answer.
    assert keys[child.id][0.25] == (2, (3, None))
    assert keys[child.id][0.30] == (2, (2, None))
    assert keys[child.id][0.45] == (0, (1, None))
    distinct = {k for per_t in keys.values() for k in per_t.values()}
    assert len(distinct) == 3 + 4


def test_an_outcome_is_correct_only_when_the_user_gets_the_right_kind_of_reply() -> None:
    questions = {q.id: q for q in load_questions()}
    in_scope, out_scope = (
        questions["c01-q02"],
        next(q for q in questions.values() if not q.in_scope),
    )
    answered = {"status": "answered", "citations": [{"marker": 1}]}
    fallback = {"status": "fallback", "citations": []}
    assert select.is_correct(in_scope, answered)
    assert not select.is_correct(in_scope, fallback)
    assert not select.is_correct(in_scope, {"status": "answered", "citations": []})
    assert select.is_correct(out_scope, fallback)
    assert not select.is_correct(out_scope, answered)


def test_selection_takes_the_most_correct_outcomes_and_breaks_ties_upwards() -> None:
    questions = load_questions()
    in_scope = next(q for q in questions if q.in_scope)
    out_scope = next(q for q in questions if not q.in_scope)
    grid = [0.25, 0.30, 0.35]
    outcomes = {
        # In scope: answered at 0.25 and 0.30, lost at 0.35.
        in_scope.id: {0.25: True, 0.30: True, 0.35: False},
        # Out of scope: answered (wrongly) at 0.25, refused above.
        out_scope.id: {0.25: False, 0.30: True, 0.35: True},
    }
    chosen, table = select.choose([in_scope, out_scope], outcomes, grid)
    assert chosen == 0.30
    assert [r["correct"] for r in table] == [1, 2, 1]
    # A tie goes to the higher threshold.
    outcomes[in_scope.id][0.35] = True
    assert select.choose([in_scope, out_scope], outcomes, grid)[0] == 0.35


def test_only_calibration_outcomes_are_scored_and_held_out_parents_are_context_only() -> None:
    questions = load_questions()
    every = {q.id: q for q in questions}
    scored = select.scored_questions(questions)
    assert scored and all(q.split == "calibration" for q in scored)
    runs_for = select.with_context_parents(scored, every)
    extra = [q for q in runs_for if q.split != "calibration"]
    # Exactly the held-out parents of calibration follow-ups, nothing else from that half.
    assert {q.id for q in extra} == {
        q.follows_up for q in scored if q.follows_up and every[q.follows_up].split != "calibration"
    }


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
