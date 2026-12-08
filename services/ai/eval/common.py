"""Shared loading and maths for the eval scripts."""

import json
import math
import os
from collections.abc import Sequence
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, Field, model_validator

EVAL_DIR = Path(__file__).resolve().parent
# Raw outputs (answers, quotes) contain contract text: kept out of git (eval/out/ is ignored).
OUT_DIR = EVAL_DIR / "out"
RESULTS_DIR = EVAL_DIR / "results"
# The contract PDFs are never committed (plan D14).
CONTRACTS_DIR = Path(
    os.environ.get("EVAL_CONTRACTS_DIR", r"E:\documents\CounselFlow\eval-contracts")
)

Split = Literal["calibration", "heldout"]
# Out of scope only. near: a contract question this contract does not answer (an absent clause or
# another contract's terms: hard negatives); off: a general question (owner decision 2026-12-08).
OosDomain = Literal["near", "off"]


class Contract(BaseModel):
    id: str
    file: str
    title: str
    pages: int
    source_url: str = Field(alias="sourceUrl")


class Question(BaseModel):
    id: str
    contract: str
    kind: Literal["single", "clause", "cross", "followup", "absent", "other-contract", "general"]
    split: Split
    in_scope: bool = Field(alias="inScope")
    question: str
    expected_pages: list[int] = Field(alias="expectedPages")
    key_facts: list[str] = Field(alias="keyFacts")
    follows_up: str | None = Field(default=None, alias="followsUp")
    oos_domain: OosDomain | None = Field(default=None, alias="oosDomain")
    # A grading caveat, e.g. a provision redacted in the public filing.
    note: str | None = None

    @model_validator(mode="after")
    def _domain_only_out_of_scope(self) -> "Question":
        if self.in_scope == (self.oos_domain is not None):
            raise ValueError(f"{self.id}: oosDomain is required out of scope and only there")
        return self


def load_contracts() -> list[Contract]:
    data = json.loads((EVAL_DIR / "contracts.json").read_text(encoding="utf-8"))
    return [Contract.model_validate(c) for c in data["contracts"]]


def load_questions() -> list[Question]:
    data = json.loads((EVAL_DIR / "questions.json").read_text(encoding="utf-8"))
    return [Question.model_validate(q) for q in data["questions"]]


def in_answer_order(questions: Sequence[Question]) -> list[Question]:
    """Parents before their follow-ups, otherwise file order."""
    return sorted(questions, key=lambda q: q.follows_up is not None)


def overlaps(expected: Sequence[int], page_start: int, page_end: int) -> bool:
    return any(page_start <= page <= page_end for page in expected)


def percentile(values: Sequence[float], p: float) -> float | None:
    """Nearest-rank percentile; None for no values."""
    if not values:
        return None
    ordered = sorted(values)
    rank = max(1, math.ceil(p / 100 * len(ordered)))
    return ordered[rank - 1]


def rate(numerator: int, denominator: int) -> str:
    return f"{numerator}/{denominator} ({numerator / denominator:.0%})" if denominator else "n/a"


def write_json(path: Path, data: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def read_json(path: Path) -> object:
    return json.loads(path.read_text(encoding="utf-8"))
