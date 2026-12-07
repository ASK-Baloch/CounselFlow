# ADR-011: Grounded citations with exact, server-validated quotes

- **Status:** Accepted
- **Date:** 2026-12-07

## Context

- **SRS-29:** every AI response shows citations naming the source document, page number and chunk index, and a citation click scrolls to "the relevant passage" in the viewer.
- **UC-07 step 9:** the click should "scroll to and highlight the source passage".
- **CLAUDE.md §8:** every citation must map to a real retrieved chunk. Citations that don't are removed and logged.

A page number and chunk index alone can't highlight a passage. A chunk is about 512 tokens and can cross a page boundary. Each chunk's Pinecone metadata holds `documentId`, `chunkIndex`, `pageStart`, `pageEnd` and `text`, and Pinecone returns the numbers as floats (measured in Phase 2).

## Decision

1. **Model output.**
   - The answer text marks claims with `[n]`, where `n` is the number of a context chunk in this request (1..k).
   - After the answer comes the sentinel line `<<<CITATIONS>>>`, then a JSON array `[{"n": <int>, "quote": "<exact text copied from chunk n>"}]`.
   - JSON mode is not used, because it would stop the answer streaming.
2. **Streaming.**
   - The AI service streams answer text up to the sentinel. It holds back a tail shorter than the sentinel, so a partial sentinel never reaches the client.
   - It buffers everything after the sentinel and parses it with a Pydantic model.
3. **Validation (in the AI service, which holds the retrieved chunk texts).** A citation is kept only if:
   - `n` is the number of a chunk retrieved for this question at or above the similarity threshold; and
   - `quote` is non-empty and is a substring of that chunk's text after both are normalised. Normalisation is Unicode NFKC, soft hyphens removed, typographic quotes and dashes mapped to ASCII, and whitespace collapsed to single spaces. The comparison is case-sensitive.

   Duplicate citations (same `n` and quote) are merged.

4. **Dropped citations.** A citation that fails is dropped and logged with `requestId`, `documentId`, `marker` and a reason: `unknown_marker`, `quote_not_found`, `empty_quote` or `malformed`. Quote text and chunk text are never logged. The `[n]` markers of dropped citations are removed from the final answer text.
5. **Canonical answer.** The final `done` event carries the canonical answer text and the validated citations: `marker`, `documentId`, `pageStart`, `pageEnd`, `chunkIndex`, `quote`, `score`. The client replaces the streamed text with it, and the gateway stores exactly this.
6. **Answers without grounding.**
   - If no valid citation remains, the answer becomes the UC-07 alt 1 fallback ("The answer to your question could not be found in this document."), with `status=fallback`, and `ungrounded_answer` is logged (plan D6).
   - If the model replies with exactly the fallback sentence, it is stored as `status=fallback` with no citations (plan D7).
7. **Numeric metadata.** `pageStart`, `pageEnd` and `chunkIndex` are converted to `int` where retrieval results come in. A non-integral or missing value drops that chunk from the context and logs it.
8. **Viewer.**
   - A citation click opens `pageStart`, then searches the pdf.js text layer of pages `pageStart..pageEnd` for the quote using the same normalisation, mapped back to text-layer spans.
   - A match is highlighted across every span it covers. If there is no match (pdf.js and PyMuPDF extract text differently), the viewer falls back to the page jump.
   - The eval reports how often the quote is found (plan §5.4).

## Alternatives considered

- **Page and chunk index only (the SRS minimum).** It meets SRS-29 but cannot highlight the passage (UC-07 step 9) and cannot show that the model's claim is supported.
- **Highlighting the whole chunk.** About 512 tokens across up to two pages is too broad to point at the passage.
- **Bounding boxes from ingestion.** These would need PyMuPDF word coordinates stored per chunk, and a mapping to pdf.js's viewport. That is more stored data for the same result as the text-layer search.

## Consequences

- A citation can be shown only if its quote really appears in a retrieved chunk. This is a check the server can enforce, unlike a promise in the prompt.
- Answers whose citations all fail are replaced by the fallback. The eval measures how often this happens (`ungrounded_answer` rate).
- The model must copy text exactly. The eval reports citation validity before any drops, as a check on that.
