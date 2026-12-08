# Phase 3 RAG eval

ADR-005 amendment and Phase 3 plan §5: the threshold calibration and the end-to-end metrics for grounded chat (UC-07).

## Files

| File | In git | What it holds |
| --- | --- | --- |
| `contracts.json` | yes | The five eval contracts: file name, page count and public SEC EDGAR source URL |
| `questions.json` | yes | 60 questions with split, scope, expected pages, key facts and follow-up links |
| `*.py`, `../../../apps/web/scripts/evalQuoteFound.mts` | yes | The pipeline below |
| `grades.json` | yes | Hand grades of the in-scope answers: verdict, stated key-fact indices, answer hash (no contract text) |
| `results/phase3-<date>.md` | yes | Aggregated metrics only |
| `out/` | **no** | Raw outputs (answers, model quotes): they contain contract text |

The contract PDFs are never committed (plan D14). They are read from `EVAL_CONTRACTS_DIR` (default `E:\documents\CounselFlow\eval-contracts`).

## Running it

All commands run from `services/ai` unless stated. Every run uses a `@test.counselflow.local` account and ends with the cleanup (CLAUDE.md §7).

Steps 4 and 5 run the service's own chat code in-process (`eval/runner.py`). Only ingestion needs the running servers. Both steps share the memoised LLM cache `out/llm_cache.jsonl`, which is also the ledger for the daily Groq budget. If a run stops at the budget, re-running it after the window resets resumes from the cache.

0. **Start a fresh run:** move the previous run's `out/` files aside, so its answers and cache are not reused.
1. **Start the gateway, worker and AI service:** `npm run dev`, or each one on its own.
2. **Ingest through the gateway**, the real upload and ingestion path: `python -m eval.ingest_contracts`. This writes `out/state.json`.
3. **Run the retrieval-only sweep**, with no LLM calls: `python -m eval.sweep`. It writes `out/sweep.json` and `out/calibration.json`: the gate table, hit rates, and the old retrieval-only rule's choice for comparison.
4. **Choose the threshold end to end** on the calibration half (ADR-005, amended 2026-12-08): `python -m eval.select_threshold`.
   - It covers t = 0.25 to 0.45 in steps of 0.05.
   - It writes `out/selection.json`: the chosen value, its table, and the LLM calls needed, made, and saved by the cache.
5. **Get the answers for all 60 questions** at the chosen value: `python -m eval.answer`, or pass `--threshold T` to override.
   - Calibration questions whose input matches a selection call are replayed from the cache and marked `cached`.
   - Requests are paced under Groq's 8K tokens per minute, and the run stops before the 200K daily budget (ADR-012).
   - Re-running resumes where the last run stopped.
   - Diagnostics are on, so dropped citations carry the model's quote. They go into `out/`, never into the service logs.
6. **Check quotes on the text layer**, from the repo root: `npx tsx apps/web/scripts/evalQuoteFound.mts`.
7. **Grade the in-scope answers** against `keyFacts` by hand in `grades.json` (rubric in `eval/grading.py`). Each grade names the stated key facts by index and carries the SHA-256 of the answer it grades; the report refuses ungraded answers and grades from another run.
8. **Build the report:** `python -m eval.report`. It writes `results/phase3-<date>.md`.
9. **Clean up**, from the repo root: `npm run cleanup:test-data`, then `npm run cleanup:test-data -- --confirm`.

## Ground truth

The questions, expected pages and key facts were drafted from the contracts on 2026-12-08. The same day an independent reviewer checked each one against the PDFs (PyMuPDF text per page; the review stays local in `review/` because it quotes the contracts) and the owner approved the fixes. Out-of-scope questions carry `oosDomain`: `near` for a contract question this contract does not answer (an absent clause or another contract's terms), `off` for a general question; the report gives refusal rates for each. The split is grouped: each follow-up is in the same half as its parent (ADR-005 amendment). Expected pages are 1-based PDF pages. A citation or retrieved chunk counts as a hit when its page range overlaps them.
