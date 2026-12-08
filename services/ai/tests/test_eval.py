"""Slice 3i: the eval set's shape and the calibration maths (plan §5)."""

import asyncio
from collections import Counter
from typing import Any

import pytest

from eval import grading, report
from eval import runner as runner_module
from eval import select_threshold as select
from eval.common import (
    Question,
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


def test_end_to_end_candidates_are_0_25_to_0_45_in_steps_of_0_05() -> None:
    assert select.CANDIDATES == (0.25, 0.30, 0.35, 0.40, 0.45)


def test_the_split_is_grouped_and_balanced() -> None:
    """Owner decision 2026-12-08: each follow-up sits in its parent's half, and each half keeps
    the same in-scope and out-of-scope counts per contract as before the regrouping."""
    questions = load_questions()
    by_id = {q.id: q for q in questions}
    for q in questions:
        if q.follows_up:
            assert by_id[q.follows_up].split == q.split, q.id
    counts = Counter((q.split, q.in_scope) for q in questions)
    assert counts == {
        ("calibration", True): 23,
        ("calibration", False): 8,
        ("heldout", True): 22,
        ("heldout", False): 7,
    }
    for contract in {q.contract for q in questions}:
        per_half = Counter(q.split for q in questions if q.contract == contract)
        assert sorted(per_half.values()) == [5, 7], contract
    # The selection accepts the real set and refuses a follow-up whose parent is in the other half.
    assert all(q.split == "calibration" for q in select.calibration_questions(questions))
    child = next(q for q in questions if q.follows_up and q.split == "calibration")
    moved = by_id[child.follows_up].model_copy(update={"split": "heldout"})
    with pytest.raises(ValueError, match="other half"):
        select.calibration_questions([moved if q.id == moved.id else q for q in questions])


def test_call_counts_use_distinct_llm_inputs_so_a_resumed_run_counts_right() -> None:
    def row(key: str | None) -> dict[str, Any]:
        return {"cacheKey": key, "done": {"llmCalled": key is not None}}

    rows = [row("a"), row("a"), row("b"), row(None), row("a")]
    requested, made, tokens = select.call_counts(rows, {"a": 2_000, "b": 2_500}.__getitem__)
    assert (requested, made, tokens) == (4, 2, 4_500)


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


def test_out_of_scope_questions_are_tagged_near_or_off_domain() -> None:
    """Owner decision 2026-12-08: absent clauses and other contracts' terms are near-domain."""
    questions = load_questions()
    assert all(q.oos_domain is None for q in questions if q.in_scope)
    domain = {q.id: q.oos_domain for q in questions if not q.in_scope}
    kind = {q.id: q.kind for q in questions if not q.in_scope}
    assert all(domain[i] == ("off" if kind[i] == "general" else "near") for i in domain)
    counts = Counter((q.split, q.oos_domain) for q in questions if not q.in_scope)
    assert counts == {
        ("calibration", "near"): 6,
        ("calibration", "off"): 2,
        ("heldout", "near"): 4,
        ("heldout", "off"): 3,
    }
    first = questions[0].model_dump(by_alias=True)
    with pytest.raises(ValueError, match="oosDomain"):
        Question.model_validate({**first, "oosDomain": "near"})
    with pytest.raises(ValueError, match="oosDomain"):
        Question.model_validate({**first, "inScope": False, "oosDomain": None})


def test_report_gives_refusal_rates_per_out_of_scope_domain() -> None:
    questions = load_questions()
    out_scope = [q for q in questions if not q.in_scope]
    rows = {
        q.id: {
            "done": {
                # Every off-domain question refused, one near-domain question answered.
                "status": "answered" if q.id == "c01-q10" else "fallback",
                "llmCalled": False,
                "citations": [],
                "dropped": [],
                "answer": "",
            }
        }
        for q in out_scope
    }
    metrics = report.answer_metrics(out_scope, rows, {})
    assert metrics["… near-domain (contract questions this contract does not answer)"] == (
        "9/10 (90%)"
    )
    assert metrics["… off-domain (general questions)"] == "5/5 (100%)"


def test_report_counts_infrastructure_retries_and_re_runs_from_the_logs() -> None:
    select_log = "\n".join(
        [
            "t=0.25 c01-q01: answered citations=1 llm=True cached=False spent=2752",
            "c03-q10: SERVICE_UNAVAILABLE (attempt 1); waiting 60.0s",
            "c01-q01: SERVICE_UNAVAILABLE (attempt 1); waiting 60.0s",
            "c01-q01: SERVICE_UNAVAILABLE (attempt 2); waiting 60.0s",
            "c01-q01: SERVICE_UNAVAILABLE (attempt 3); waiting 60.0s",
            "c01-q01 t=0.3: no answer after retries; re-run to resume",
        ]
    )
    answer_log = "c02-q04: no answer after retries; re-run to resume"
    lines = report.infrastructure_section([select_log, answer_log])
    assert "- Failed attempts retried by the runner: 4 {'SERVICE_UNAVAILABLE': 4}" in lines
    assert "- Question runs that failed after all retries and were re-run: 2" in lines


def graded(verdict: str, answer: str, stated: list[int]) -> grading.Grade:
    return grading.Grade.model_validate(
        {"verdict": verdict, "answerSha256": grading.answer_sha256(answer), "stated": stated}
    )


def test_grades_must_match_this_runs_answers_and_the_key() -> None:
    questions = [q for q in load_questions() if q.id in ("c01-q01", "c01-q02")]
    done = {
        "c01-q01": {"status": "answered", "answer": "President and CEO, reporting to the Board."},
        "c01-q02": {"status": "fallback", "answer": "not found"},
    }
    grades = {
        "c01-q01": graded("correct", done["c01-q01"]["answer"], [0, 1]),
        "c01-q02": graded("fallback", "not found", []),
    }
    grading.check_grades(questions, grades, done)
    assert grading.correctness(questions, grades) == {
        "Correct (all key facts, no contradiction)": "1/2 (50%)",
        "Partial": "0/2 (0%)",
        "Wrong": "0/2 (0%)",
        "Fallback (not answered)": "1/2 (50%)",
        "Key facts stated (all in-scope key facts)": "2/3 (67%)",
    }
    stale = {**grades, "c01-q01": graded("correct", "an older answer", [0, 1])}
    with pytest.raises(ValueError, match="different answer"):
        grading.check_grades(questions, stale, done)
    incomplete = {**grades, "c01-q01": graded("correct", done["c01-q01"]["answer"], [0])}
    with pytest.raises(ValueError, match="every key fact"):
        grading.check_grades(questions, incomplete, done)
    with pytest.raises(ValueError, match="not graded"):
        grading.check_grades(questions, {"c01-q02": grades["c01-q02"]}, done)
    with pytest.raises(ValueError, match="partial needs"):
        graded("partial", "x", [])


class ColdStore:
    """Times out `cold` times, then answers, like a cold Pinecone client."""

    def __init__(self, cold: int) -> None:
        self.cold = cold
        self.calls = 0

    async def embed_query(self, text: str) -> Any:
        self.calls += 1
        if self.calls <= self.cold:
            raise TimeoutError
        return type("Q", (), {"vector": [0.0]})()

    async def search_document(self, *args: Any) -> list[Any]:
        return []


def test_the_runner_warms_pinecone_up_before_the_first_question(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(runner_module, "WARM_UP_PAUSE_SECONDS", 0.0)
    runner = runner_module.EvalRunner.__new__(runner_module.EvalRunner)
    warm = ColdStore(cold=3)
    runner.store = warm  # type: ignore[assignment]  # a fake store for this test
    asyncio.run(runner.warm_up(workspace_id="w", document_id="d"))
    assert warm.calls == 4
    runner.store = ColdStore(cold=runner_module.WARM_UP_ATTEMPTS)  # type: ignore[assignment]
    with pytest.raises(RuntimeError, match="did not answer"):
        asyncio.run(runner.warm_up(workspace_id="w", document_id="d"))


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
