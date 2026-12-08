# ADR-005: Similarity threshold

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

The SRS sets a 0.75 cosine similarity gate. Score ranges depend on the embedding model.

## Decision

Start at 0.75, configurable via env. Calibrate in Phase 3 against the eval set (~60 questions, 15 out-of-scope) and record precision, recall and fallback rate.

## Alternatives considered

- Keep 0.75 fixed without calibration.

## Consequences

- The final value may differ from 0.75; the report documents the measured justification.

## Amendment (2026-12-07): calibration method

Approved with the Phase 3 plan (`docs/plans/phase-3-plan.md` §5). The calibrated value and its numbers are added here in slice 3i.

- **Eval set.** 60 questions over the 5 eval contracts, 12 per contract.
  - **In scope (45):** per contract, 5 single-fact questions, 2 whole-clause questions, 1 that spans pages or clauses, and 1 follow-up.
  - **Out of scope (15):** per contract, 1 plausible but absent clause, 1 question about another contract, and 1 general legal question.
  - **Each record:** the question, `inScope`, `expectedPages`, `keyFacts` and `followsUp`.
  - **Ground truth:** the owner approves the expected pages and key facts.
  - **Storage:** the questions and each contract's public source URL are committed; the PDFs are not.
- **Split.** Stratified 50/50: a calibration half chooses the value; a held-out half gives the reported numbers. The full set is also reported.
- **Sweep.** A retrieval-only sweep, with no LLM calls, of t = 0.30 to 0.90 in steps of 0.01 over each question's top-1 score, using the same embedding model and `input_type=query`.
- **Selection rule.** The highest t whose in-scope pass rate (top-1 score ≥ t) on the calibration half is at least 0.90. The out-of-scope refusal rate at that t is reported alongside it. If no t separates the two groups usefully, the report says so, and the model's exact-fallback reply (ADR-011) becomes the main out-of-scope gate, measured end to end.
- **Metrics.**
  - **Gate:** precision (share of answered questions that are in scope), recall (share of in-scope questions answered), the fallback rate, and the false-answer rate on out-of-scope questions.
  - **Retrieval:** hit@1, hit@5, MRR, and the top-1 score distributions.
  - **End to end at the chosen value:** answer accuracy (owner-graded key facts), citation validity, cited-page accuracy, `ungrounded_answer` rate, quote-highlight hit rate, latency (first SSE event, first content token, full response), and tokens per question (input, reasoning, output).
- **Deviation.** If the chosen value differs from 0.75 (UC-07 step 5, SD 03), it is recorded as a deviation with these numbers.

## Result (2026-12-08): 0.35

Run on Atlas, R2, Pinecone and Groq against the 5 eval contracts (367 chunks), ingested through the gateway. Full report: `services/ai/eval/results/phase3-2026-12-08.md`.

- **Chosen value: 0.35** (`SIMILARITY_THRESHOLD`, now the default). Recorded as deviation C28.
  - Calibration half: 21/23 in-scope questions pass; 7/8 out-of-scope are refused at the gate.
  - Held-out half: 19/22 in-scope pass; 5/7 out-of-scope refused.
- **Why not 0.75:** no in-scope question reaches it. In-scope top-1 scores run from 0.277 to 0.657 (median 0.447). Out-of-scope ones run from 0.037 to 0.436 (median 0.243).
- **Overlap:** the two ranges overlap, so the gate alone cannot separate them. End to end, all 15 out-of-scope questions ended in the fallback: 12 at the gate and 3 by the model's exact-fallback reply (ADR-011).
- **Retrieval (in scope):**
  - Calibration: hit@1 16/23, hit@5 20/23, MRR 0.76.
  - Held-out: hit@1 15/22, hit@5 21/22, MRR 0.79.

## Amendment (2026-12-08): select by end-to-end outcome

Approved by the owner after reviewing 3i. The retrieval-only rule above counts a question as passing when its top-1 score clears t, but users get the end-to-end outcome. In 3i, 5 in-scope questions that cleared the gate still ended in the fallback, and 3 out-of-scope questions that cleared it were refused by the model. The selection rule therefore changes. The 0.35 result above stands until the rerun replaces it.

- **Candidates.** t = 0.25, 0.30, 0.35, 0.40 and 0.45 (owner decision: step 0.05).
- **Outcome per question and t (calibration half only):**
  - in scope: correct when the answer is `answered` with at least one validated citation (ADR-011);
  - out of scope: correct when it ends in the fallback, at the gate or by the model's reply.
- **Rule.** Choose the candidate with the most correct calibration outcomes. Ties go to the higher t, which means fewer LLM calls and fewer out-of-scope answers.
- **The held-out half is never used to choose.** It is reported once, at the chosen value.
- **Grouped split** (owner decision 2026-12-08). Each follow-up is in the same half as its parent, so a follow-up's history never comes from the other half.
  - Four follow-ups moved to their parent's half. One single-fact question of the same contract moved the other way for each, so every contract keeps the same in-scope and out-of-scope counts in each half.
  - Calibration has 23 in scope and 8 out of scope; held-out has 22 and 7.
- **Cost control: memoised LLM calls** (`services/ai/eval/llm_cache.py`). The key is the exact model input: system prompt (the prompt version), history, the numbered context chunks with pages and text, and the question, with the random nonce masked. It also includes the model ID and the generation settings.
  - The chunks the model sees at t are the top-k candidates scoring at least t, so thresholds that give a question the same chunks, with the same history, reuse one call.
  - A hit replays the recorded answer. This does not rely on Groq repeating itself at temperature 0, which it does not guarantee.
  - The answer run at the chosen value reuses the selection's calibration answers. Its report times only live calls.
  - The selection reports how many calls the cache saved, counted as distinct inputs, so the count stays correct across a resumed run.
  - Each call runs the service's own `run_chat` in-process with the threshold overridden: the same retrieval, prompt, validation and fallback as production.
  - Tool: `services/ai/eval/select_threshold.py`. The retrieval-only sweep still reports the gate table and hit rates, and shows the old rule's choice for comparison.
