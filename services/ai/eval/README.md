# Phase 3 RAG eval

ADR-005 amendment and Phase 3 plan §5: the threshold calibration and the end-to-end metrics for grounded chat (UC-07).

## Files

| File | In git | What it holds |
| --- | --- | --- |
| `contracts.json` | yes | The five eval contracts: file name, page count and public SEC EDGAR source URL |
| `questions.json` | yes | 60 questions with split, scope, expected pages, key facts and follow-up links |
| `*.py`, `../../../apps/web/scripts/evalQuoteFound.mts` | yes | The pipeline below |
| `results/phase3-<date>.md` | yes | Aggregated metrics only |
| `out/` | **no** | Raw outputs (answers, model quotes): they contain contract text |

The contract PDFs are never committed (plan D14). They are read from `EVAL_CONTRACTS_DIR` (default `E:\documents\CounselFlow\eval-contracts`).

## Running it

All commands run from `services/ai` unless stated. Every run uses a `@test.counselflow.local` account and ends with the cleanup (CLAUDE.md §7).

1. **Start the gateway, worker and AI service:** `npm run dev`, or each one on its own.
2. **Ingest through the gateway**, the real upload and ingestion path: `python -m eval.ingest_contracts`. This writes `out/state.json`.
3. **Run the retrieval-only sweep**, with no LLM calls: `python -m eval.sweep`. It writes `out/sweep.json` and `out/calibration.json`: the gate table, hit rates, and the old retrieval-only rule's choice for comparison.
4. **Choose the threshold end to end** on the calibration half (ADR-005, amended 2026-12-08): `python -m eval.select_threshold`, or add `--step 0.01` for 21 candidates instead of 5.
   - It makes one LLM call per distinct chunk prefix, paced like step 6, and resumes from `out/selection.jsonl`.
   - It writes `out/selection.json` with the chosen value.
5. **Restart the AI service** with `SIMILARITY_THRESHOLD=<chosen>`.
6. **Get the answers:** `python -m eval.answer`.
   - Requests are paced under Groq's 8K tokens per minute, and the run stops before the 200K daily budget (ADR-012).
   - Re-running resumes where the last run stopped.
   - Diagnostics are on, so dropped citations carry the model's quote. They go into `out/`, never into the service logs.
7. **Check quotes on the text layer**, from the repo root: `npx tsx apps/web/scripts/evalQuoteFound.mts`.
8. **Build the report:** `python -m eval.report`. It writes `results/phase3-<date>.md`.
9. **Clean up**, from the repo root: `npm run cleanup:test-data`, then `npm run cleanup:test-data -- --confirm`.

## Ground truth

The questions, expected pages and key facts were drafted from the contracts on 2026-12-08. The owner's review of them is still pending. Expected pages are 1-based PDF pages. A citation or retrieved chunk counts as a hit when its page range overlaps them.
