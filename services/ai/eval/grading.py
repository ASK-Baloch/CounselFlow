"""Answer correctness against keyFacts (ADR-005 amendment metrics; plan §5.4 answer accuracy).

Grades are made by hand and committed in eval/grades.json. They hold no contract or answer text:
key facts are named by their index in questions.json. Each grade carries the SHA-256 of the answer
it grades, so the report refuses grades left over from a different run.
"""

import hashlib
from collections.abc import Sequence
from pathlib import Path
from typing import Any, Literal, cast

from pydantic import BaseModel, Field, model_validator

from eval.common import EVAL_DIR, Question, rate, read_json

GRADES_FILE = EVAL_DIR / "grades.json"

RUBRIC = (
    "Strict, by hand, per in-scope answer. A key fact is stated when the answer gives it in any "
    "wording, with numbers, names, periods and conditions exact. correct: every key fact stated "
    "and nothing contradicts them or the contract. partial: at least one key fact stated, some "
    "missing, nothing contradicting. wrong: no key fact stated, or any statement that contradicts "
    "a key fact or the contract. fallback: the fixed fallback reply (not graded on facts, counts "
    "as not correct)."
)

Verdict = Literal["correct", "partial", "wrong", "fallback"]
VERDICTS: tuple[Verdict, ...] = ("correct", "partial", "wrong", "fallback")


class Grade(BaseModel):
    verdict: Verdict
    answer_sha256: str = Field(alias="answerSha256")
    # 0-based indices into the question's keyFacts that the answer states.
    stated: list[int] = []
    # Why the verdict is not `correct`, without quoting the contract or the answer.
    comment: str = ""

    @model_validator(mode="after")
    def _verdict_matches_facts(self) -> "Grade":
        if self.verdict == "fallback" and self.stated:
            raise ValueError("a fallback states no key facts")
        if self.verdict == "partial" and not self.stated:
            raise ValueError("partial needs at least one stated key fact")
        return self


def answer_sha256(answer: str) -> str:
    return hashlib.sha256(answer.encode("utf-8")).hexdigest()


def load_grades(path: Path = GRADES_FILE) -> dict[str, Grade]:
    if not path.exists():
        return {}
    data = cast(dict[str, Any], read_json(path))
    return {qid: Grade.model_validate(g) for qid, g in data["grades"].items()}


def check_grades(
    questions: Sequence[Question], grades: dict[str, Grade], done: dict[str, dict[str, Any]]
) -> None:
    """Every in-scope answer is graded, against this run's answer text and the current key."""
    by_id = {q.id: q for q in questions}
    for q in questions:
        if q.in_scope and q.id in done and q.id not in grades:
            raise ValueError(f"{q.id}: answer not graded")
    for qid, grade in grades.items():
        q = by_id.get(qid)
        if q is None or not q.in_scope:
            raise ValueError(f"{qid}: grades are for in-scope questions only")
        if grade.answer_sha256 != answer_sha256(done[qid]["answer"]):
            raise ValueError(f"{qid}: grade is for a different answer (stale grades.json)")
        if any(not 0 <= i < len(q.key_facts) for i in grade.stated):
            raise ValueError(f"{qid}: key fact index out of range")
        if grade.verdict == "correct" and sorted(set(grade.stated)) != list(
            range(len(q.key_facts))
        ):
            raise ValueError(f"{qid}: correct needs every key fact stated")
        if (grade.verdict == "fallback") != (done[qid]["status"] == "fallback"):
            raise ValueError(f"{qid}: fallback verdict must match the reply status")


def correctness(questions: Sequence[Question], grades: dict[str, Grade]) -> dict[str, str]:
    in_scope = [q for q in questions if q.in_scope and q.id in grades]
    counts = {v: sum(grades[q.id].verdict == v for q in in_scope) for v in VERDICTS}
    facts = sum(len(q.key_facts) for q in in_scope)
    stated = sum(len(set(grades[q.id].stated)) for q in in_scope)
    return {
        "Correct (all key facts, no contradiction)": rate(counts["correct"], len(in_scope)),
        "Partial": rate(counts["partial"], len(in_scope)),
        "Wrong": rate(counts["wrong"], len(in_scope)),
        "Fallback (not answered)": rate(counts["fallback"], len(in_scope)),
        "Key facts stated (all in-scope key facts)": rate(stated, facts),
    }
