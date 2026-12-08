"""Phase 3 eval metrics (plan §5.4) from eval/out/: sweep, calibration, answers and quote checks.

    python -m eval.report [--date YYYY-MM-DD]

Prints the report and writes it to eval/results/phase3-<date>.md. That file holds aggregates only
(no contract text, answers or quotes), so it can be committed.
"""

import argparse
import datetime as dt
import json
import re
from collections.abc import Sequence
from typing import Any, cast

from app.messages import ANSWER_NOT_FOUND_MESSAGE
from eval.common import (
    OUT_DIR,
    RESULTS_DIR,
    Question,
    load_questions,
    overlaps,
    percentile,
    rate,
    read_json,
)
from eval.grading import RUBRIC, check_grades, correctness, load_grades

MARKER = re.compile(r"\[\d+(?:\s*,\s*\d+)*\]")
SPLITS = ("calibration", "heldout", "all")


def answers() -> dict[str, dict[str, Any]]:
    rows = {}
    for line in (OUT_DIR / "answers.jsonl").read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        rows[row["id"]] = row  # a later attempt replaces an earlier one
    return rows


def in_split(questions: Sequence[Question], split: str) -> list[Question]:
    return [q for q in questions if split == "all" or q.split == split]


def selection_section(selection: dict[str, Any]) -> list[str]:
    lines = [
        "## Threshold selection (end to end, calibration half only)",
        "",
        f"Rule: {selection['rule']}. **Chosen: {selection['chosen']}**.",
        "",
        f"LLM calls: {selection['llmCallsRequested']} needed across the candidates, "
        f"{selection['llmCallsMade']} sent to Groq, {selection['llmCallsSavedByCache']} answered "
        f"from the memo cache; {selection['tokensSpent']:,} Groq tokens spent.",
        "",
        "| t | in scope answered with a validated citation | out of scope refused | correct |",
        "| --- | --- | --- | --- |",
    ]
    for row in selection["table"]:
        mark = " ←" if row["threshold"] == selection["chosen"] else ""
        total = row["inScope"] + row["outOfScope"]
        lines.append(
            f"| {row['threshold']:.2f}{mark} | "
            f"{rate(row['inScopeAnsweredWithCitation'], row['inScope'])} | "
            f"{rate(row['outOfScopeRefused'], row['outOfScope'])} | "
            f"{rate(row['correct'], total)} |"
        )
    return lines


def gate_section(calibration: dict[str, Any], chosen: float | None) -> list[str]:
    lines = [
        "## Retrieval-only gate (no LLM)",
        "",
        "Share of questions whose top-1 score clears t. For comparison, the 3i retrieval-only rule "
        f"({calibration['retrievalOnlyRule']}) would choose {calibration['retrievalOnlyChoice']}.",
        "",
        "| t | calibration in-scope pass | calibration out-of-scope refused "
        "| held-out in-scope pass | held-out out-of-scope refused |",
        "| --- | --- | --- | --- | --- |",
    ]
    for row in calibration["table"]:
        c, h = row["calibration"], row["heldout"]
        mark = " ←" if row["threshold"] == chosen else ""
        lines.append(
            f"| {row['threshold']:.2f}{mark} | {rate(c['inScopePass'], c['inScope'])} | "
            f"{rate(c['outOfScopeRefused'], c['outOfScope'])} | "
            f"{rate(h['inScopePass'], h['inScope'])} | "
            f"{rate(h['outOfScopeRefused'], h['outOfScope'])} |"
        )
    top = calibration["top1"]
    lines += [
        "",
        f"Top-1 scores, in scope (n={len(top['inScope'])}): min {min(top['inScope'])}, "
        f"median {percentile(top['inScope'], 50)}, max {max(top['inScope'])}.",
        f"Top-1 scores, out of scope (n={len(top['outOfScope'])}): min {min(top['outOfScope'])}, "
        f"median {percentile(top['outOfScope'], 50)}, max {max(top['outOfScope'])}.",
        "",
        "| Retrieval (in scope) | hit@1 | hit@5 | MRR |",
        "| --- | --- | --- | --- |",
    ]
    for split in ("calibration", "heldout"):
        r = calibration["retrieval"][split]
        lines.append(
            f"| {split} | {rate(r['hit1'], r['n'])} | {rate(r['hit5'], r['n'])} | {r['mrr']:.2f} |"
        )
    return lines


def answer_metrics(
    questions: Sequence[Question], rows: dict[str, dict[str, Any]], found: dict[str, Any]
) -> dict[str, str]:
    in_scope = [q for q in questions if q.in_scope]
    out_scope = [q for q in questions if not q.in_scope]
    done = {q.id: rows[q.id]["done"] for q in questions if "done" in rows.get(q.id, {})}
    answered = [q for q in in_scope if done.get(q.id, {}).get("status") == "answered"]
    oos_fallback = [q for q in out_scope if done.get(q.id, {}).get("status") == "fallback"]
    oos_by_gate = [q for q in oos_fallback if not done[q.id]["llmCalled"]]
    with_citations = [q for q in answered if done[q.id]["citations"]]
    page_hit = [
        q
        for q in with_citations
        if any(
            overlaps(q.expected_pages, c["pageStart"], c["pageEnd"])
            for c in done[q.id]["citations"]
        )
    ]
    llm = [d for d in done.values() if d["llmCalled"]]
    kept = sum(len(d["citations"]) for d in llm)
    dropped = sum(len(d["dropped"]) for d in llm)
    checks = [r for q in questions for r in found.get(q.id, [])]
    answered_all = [d for d in done.values() if d["status"] == "answered"]
    with_markers = [d for d in answered_all if MARKER.search(d["answer"])]
    ungrounded = [
        q
        for q in in_scope
        if q.id in done
        and done[q.id]["llmCalled"]
        and done[q.id]["status"] == "fallback"
        and done[q.id]["dropped"]
    ]
    follow_ups = [q for q in answered if q.follows_up]

    def refused(domain: str) -> str:
        group = [q for q in out_scope if q.oos_domain == domain]
        return rate(sum(q in oos_fallback for q in group), len(group))

    return {
        "In-scope answer rate": rate(len(answered), len(in_scope)),
        "Out-of-scope fallback correct": rate(len(oos_fallback), len(out_scope)),
        "… near-domain (contract questions this contract does not answer)": refused("near"),
        "… off-domain (general questions)": refused("off"),
        "… of which by the threshold (no LLM call)": rate(len(oos_by_gate), len(oos_fallback)),
        "Citation page-hit rate (answered in scope)": rate(len(page_hit), len(answered)),
        "Quote-validated rate (model citations kept)": rate(kept, kept + dropped),
        "Quote found on the text layer": rate(sum(c["found"] for c in checks), len(checks)),
        "Marker-present rate (answered)": rate(len(with_markers), len(answered_all)),
        "Ungrounded answers replaced by the fallback (in scope)": rate(
            len(ungrounded), len(in_scope)
        ),
        "Follow-ups answered": rate(len(follow_ups), sum(1 for q in in_scope if q.follows_up)),
    }


def correctness_section(
    questions: Sequence[Question], rows: dict[str, dict[str, Any]]
) -> list[str]:
    grades = load_grades()
    if not grades:
        return [
            "## Answer correctness (key facts)",
            "",
            "Not graded yet (no eval/grades.json).",
            "",
        ]
    done = {qid: row["done"] for qid, row in rows.items() if "done" in row}
    check_grades(questions, grades, done)
    lines = [
        "## Answer correctness (key facts)",
        "",
        f"Rubric: {RUBRIC} Grades: `eval/grades.json`.",
        "",
        "| Metric (in scope) | calibration | held-out | all |",
        "| --- | --- | --- | --- |",
    ]
    by_split = {s: correctness(in_split(questions, s), grades) for s in SPLITS}
    for metric in by_split["all"]:
        lines.append(f"| {metric} | " + " | ".join(by_split[s][metric] for s in SPLITS) + " |")
    return [*lines, ""]


FAILED_ATTEMPT = re.compile(r"^(\S+?)(?: t=[\d.]+)?: (\w+) \(attempt \d+\)", re.M)
GAVE_UP = re.compile(r"^\S+(?: t=[\d.]+)?: no answer after retries", re.M)


def infrastructure_section(logs: Sequence[str]) -> list[str]:
    """Pinecone/Groq failures from the run logs (eval/out/*.log). A question run that failed after
    all retries is re-run before scoring, so it never counts as unanswered or wrong."""
    text = "\n".join(logs)
    attempts = FAILED_ATTEMPT.findall(text)
    codes: dict[str, int] = {}
    for _, code in attempts:
        codes[code] = codes.get(code, 0) + 1
    gave_up = GAVE_UP.findall(text)
    return [
        "## Infrastructure failures (not scored)",
        "",
        f"- Failed attempts retried by the runner: {len(attempts)} {codes or ''}".rstrip(),
        f"- Question runs that failed after all retries and were re-run: {len(gave_up)}",
        "- Every scored question has a completed answer: none of these count as unanswered "
        "or wrong.",
        "",
    ]


def drop_reasons(rows: dict[str, dict[str, Any]]) -> dict[str, int]:
    reasons: dict[str, int] = {}
    for row in rows.values():
        for d in row.get("done", {}).get("dropped", []):
            reasons[d["reason"]] = reasons.get(d["reason"], 0) + 1
    return reasons


def latency_and_tokens(rows: dict[str, dict[str, Any]]) -> list[str]:
    llm = [r for r in rows.values() if r.get("done", {}).get("llmCalled")]
    # A replayed answer (eval.llm_cache) has no real Groq latency, so only live calls are timed.
    live = [r for r in llm if not r.get("cached")]
    gated = [r for r in rows.values() if "done" in r and not r["done"]["llmCalled"]]
    first = [r["done"]["timings"]["firstContentMs"] for r in live]
    total = [r["done"]["timings"]["totalMs"] for r in live]
    gated_total = [r["done"]["timings"]["totalMs"] for r in gated]
    usage = [r["done"]["usage"] for r in llm]

    def stats(values: Sequence[float]) -> str:
        if not values:
            return "n/a"
        p50, p95 = percentile(values, 50), percentile(values, 95)
        return f"p50 {p50} ms, p95 {p95} ms, max {max(values)} ms"

    def tokens(key: str) -> str:
        values = [u[key] for u in usage]
        return f"mean {sum(values) / len(values):.0f}, max {max(values)}" if values else "n/a"

    # Tokens actually sent to Groq in this run: live calls only (replays cost nothing).
    totals = [
        r["done"]["usage"]["inputTokens"]
        + r["done"]["usage"]["reasoningTokens"]
        + r["done"]["usage"]["outputTokens"]
        for r in live
    ]
    return [
        "## Latency (AI service, from request to …) and tokens",
        "",
        f"- LLM answers: {len(llm)}, of which {len(llm) - len(live)} replayed from the eval "
        "cache (same input as a selection call; not timed)",
        f"- First content token (live LLM calls, n={len(first)}): {stats(first)}",
        f"- Full answer (live LLM calls): {stats(total)}",
        f"- Fallback without LLM (n={len(gated_total)}): {stats(gated_total)}",
        f"- Input tokens per question: {tokens('inputTokens')}",
        f"- Reasoning tokens per question: {tokens('reasoningTokens')}",
        f"- Output tokens per question: {tokens('outputTokens')}",
        f"- Groq tokens spent by the answer run: {sum(totals)} over {len(totals)} live calls "
        f"(mean {sum(totals) / len(totals):.0f})"
        if totals
        else "- Total Groq tokens: 0",
    ]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--date", default=dt.date.today().isoformat())
    args = parser.parse_args()
    questions = load_questions()
    calibration = cast(dict[str, Any], read_json(OUT_DIR / "calibration.json"))
    selection = cast(dict[str, Any], read_json(OUT_DIR / "selection.json"))
    rows = answers()
    unanswered = [q.id for q in questions if "done" not in rows.get(q.id, {})]
    if unanswered:
        raise SystemExit(f"re-run eval.answer first; no completed answer for {unanswered}")
    found_path = OUT_DIR / "quote_found.json"
    found = cast(dict[str, Any], read_json(found_path)) if found_path.exists() else {}
    threshold = next((r["retrieval"]["threshold"] for r in rows.values() if "retrieval" in r), None)
    lines = [
        f"# Phase 3 eval results ({args.date})",
        "",
        "Generated by `python -m eval.report` from eval/out (not committed). Aggregates only.",
        f"Questions: {len(questions)}; the AI service answered at threshold {threshold}.",
        f"Fallback text: “{ANSWER_NOT_FOUND_MESSAGE}”",
        "",
        *selection_section(selection),
        "",
        *gate_section(calibration, selection["chosen"]),
        "",
        "## End-to-end answers",
        "",
        "| Metric | calibration | held-out | all |",
        "| --- | --- | --- | --- |",
    ]
    by_split = {s: answer_metrics(in_split(questions, s), rows, found) for s in SPLITS}
    for metric in by_split["all"]:
        lines.append(f"| {metric} | " + " | ".join(by_split[s][metric] for s in SPLITS) + " |")
    lines += ["", f"Dropped citations by reason: {drop_reasons(rows) or 'none'}", ""]
    lines += correctness_section(questions, rows)
    logs = [p.read_text(encoding="utf-8", errors="replace") for p in sorted(OUT_DIR.glob("*.log"))]
    lines += infrastructure_section(logs)
    lines += latency_and_tokens(rows)
    report = "\n".join(lines) + "\n"
    print(report)
    RESULTS_DIR.mkdir(parents=True, exist_ok=True)
    (RESULTS_DIR / f"phase3-{args.date}.md").write_text(report, encoding="utf-8")


if __name__ == "__main__":
    main()
