# Phase 3 plan: grounded RAG chat (UC-07, Module 4)

- **Status:** APPROVED 2026-12-07 with the owner's decisions in §0.1. D1–D20 are approved; D1, D2, D3 and D14 are recorded as decided.
- **Date:** 2026-12-07
- **Serves:** UC-07 "Query Document (RAG Chat)", SRS-25..SRS-32, SRS §3.3 (chat latency), SRS §3.7 (disclaimer), Ch3 SSD 05, SD 03 (Figure 3.11) and Schema 02 (Figure 3.13: `conversations`, `messages`).
- **Owner decisions taken before planning (2026-12-07):**
  - Streaming uses SSE through the existing `/api` proxy.
  - pdfjs-dist moves to the latest 6.x as the first slice.
  - Citations carry an exact supporting quote that the server validates, and the viewer highlights that quote.
  - Pinecone numeric metadata is converted to ints.

## 0. Blocking finding: the ADR-004 model no longer exists for this key

ADR-004 asks for a check that `llama-3.3-70b-versatile` is still a Groq production model. Checked on 2026-12-07:

| Source                                                                       | Result                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| https://console.groq.com/docs/models                                         | Lists `llama-3.3-70b-versatile` under Production Models (131,072 context, 32,768 max completion tokens).                                                                                                                                                                                                                               |
| https://console.groq.com/docs/deprecations                                   | Under "August 16, 2026: `llama-3.1-8b-instant` and `llama-3.3-70b-versatile`", gives shutdown date 08/16/26. It says "This deprecation applies to free and developer-tier usage; enterprise customers with a committed-spend contract are not affected". The recommended replacements are `openai/gpt-oss-120b` or `qwen/qwen3.6-27b`. |
| Live API with the project key: `GET /openai/v1/models`                       | 200. Chat models listed: `allam-2-7b`, `openai/gpt-oss-120b`, `openai/gpt-oss-20b`, `qwen/qwen3.8-27b`, plus guard, TTS and Whisper models. **No Llama 3 chat model is listed.**                                                                                                                                                       |
| Live API: `POST /chat/completions` with `llama-3.3-70b-versatile`            | **404 `model_not_found`**: "The model `llama-3.3-70b-versatile` does not exist or you do not have access to it."                                                                                                                                                                                                                       |
| Live API: `POST /chat/completions` with `openai/gpt-oss-120b`, temperature 0 | 200. Response headers: `x-ratelimit-limit-requests=1000`, `x-ratelimit-limit-tokens=8000`.                                                                                                                                                                                                                                             |
| Live API: `qwen/qwen3.6-27b` (the deprecations page's suggestion)            | 404. The account lists `qwen/qwen3.8-27b` instead.                                                                                                                                                                                                                                                                                     |

The models page and the deprecations page disagree. The live API settles it: the SRS's "Llama 3 via Groq" (SRS-27, SRS-28, UC-07 step 7, SD 03) can no longer be met on this account. Per CLAUDE.md §1 this conflict goes to the owner. See decision **D1**.

## 0.1 Owner decisions (2026-12-07)

- **D1:** `openai/gpt-oss-120b` approved; ADR-012 supersedes ADR-004; deviation C25.
- **D2:** `reasoning_effort` low, `include_reasoning` false, temperature 0 (confirmed live in 3e); measure time to first content token against 800 ms.
- **D3:** org limits 30 RPM, 1K RPD, 8K TPM, 200K TPD (Groq console). Report input, reasoning and output tokens per question. Keep the eval within the daily limit and run it across days if needed. On Groq 429 the gateway returns `SERVICE_UNAVAILABLE` with a retry hint.
- **D14 changed:** commit the eval questions, expected pages and each contract's public source URL; never commit the PDFs.
- **D4–D13, D15–D20:** approved as written.
- **Test deployment host:** Render free tier for the gateway and AI service; Vercel for the web app.

## 0.2 Owner decisions after slice 3e (2026-12-08)

- **Threshold:** the code default stays 0.75 until slice 3i sets it from the calibration half and reports the held-out results (deviation C28 if the value is not 0.75). The 3e live run measured in-scope top scores of 0.66 and 0.60 and an out-of-scope one of 0.26 on eval contract 01, so 0.75 refuses answerable questions today.
- **Citation display:** the UI always shows validated citations as clickable source chips under the answer, whether or not the text has inline `[n]` markers; markers that are present are rendered as badges. The eval reports the marker-present rate.
- **Eval-only diagnostics:** eval runs write each dropped citation's marker, reason and the model's quote to the eval output file (not committed when it contains contract text, never to service logs). Production logging is unchanged.
- **Region:** every Render service for the 3j test deployment and Phase 7 runs in Virginia (US East), with Pinecone (aws us-east-1) and Atlas (roadmap).

## 1. Conflict table

The originals in `E:\documents\CounselFlow\` were read for this table: SRS v1.2 §2.4, §3.3, §3.7, §4.4, UC-07, and Ch3 §3.4.5, §3.5.3, §3.6.2 and Figures 3.13 and 3.15.

| #   | Source says                                                                                                                                                     | Code or plan will do                                                                                                                                                                                                   | Kind                   | Resolution                                                                                                                                                                           |
| --- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| K1  | SRS-27/28, UC-07 step 7, SD 03: "Llama 3 via the Groq API"                                                                                                      | No Llama 3 model is available to this key (§0)                                                                                                                                                                         | **Conflict, blocking** | D1. Recommend `openai/gpt-oss-120b`, ADR-004's named fallback. New deviation C25 and ADR-012 superseding ADR-004.                                                                    |
| K2  | SRS §4.4: Client → Gateway "HTTPS / WSS … WebSocket frames"; SD 03 streams to the UI                                                                            | SSE (`text/event-stream`) over HTTPS through the Next.js `/api` rewrite                                                                                                                                                | Deviation (decided)    | ADR-010 and deviation C26. C21 already covers the WebSocket status broadcast.                                                                                                        |
| K3  | SD 03 design note: `temperature=0.0` makes "AI hallucination architecturally impossible"                                                                        | Temperature 0 plus a fixed `seed`. Groq says of `seed`: "Determinism is not guaranteed". For gpt-oss, Groq recommends 0.5–0.7.                                                                                         | Clarification          | Keep 0, as Ch3 requires (D2). Record that determinism and "impossible" are not guaranteed. The real guarantees are the threshold gate and server-side citation validation (ADR-011). |
| K4  | SRS-29: citations show "document, page number, and chunk index" and are clickable, "scrolling to the relevant passage". UC-07 step 9: "scroll to and highlight" | Each citation also carries an exact quote checked against the chunk text. The viewer highlights it on the pdf.js text layer and falls back to a page jump.                                                             | Extension (decided)    | ADR-011. No deviation: SRS-29 is met and exceeded.                                                                                                                                   |
| K5  | UC-07 step 5 and SD 03: minimum similarity "0.75"                                                                                                               | Configurable, calibrated on the eval set (ADR-005)                                                                                                                                                                     | Already planned        | ADR-005 amendment records the calibrated value. Deviation C28 only if the value differs from 0.75.                                                                                   |
| K6  | SRS-26: top 5 "from the document namespace"                                                                                                                     | One namespace per **workspace** (locked stack), filtered by `documentId`                                                                                                                                               | Clarification          | Add to the deviations clarifications. Same isolation, one namespace per tenant.                                                                                                      |
| K7  | UC-07 step 4 and SD 03: "same sentence transformer model"                                                                                                       | `llama-text-embed-v2`: `input_type=query` for questions, `passage` for ingestion                                                                                                                                       | Covered by C19         | None.                                                                                                                                                                                |
| K8  | Figure 3.13 `messages`: `conversationId, sender, textContent, citations: Array of page refs, timestamp`                                                         | Adds `workspaceId`, so the scope plugin can enforce tenant isolation on every query, and `status` (`answered` / `fallback`). `citations` becomes `{marker, documentId, pageStart, pageEnd, chunkIndex, quote, score}`. | Deviation (additive)   | C27. Ch3's index `conversationId, timestamp` is kept, and `workspaceId` is added to it.                                                                                              |
| K9  | Figure 3.13 `conversations`: `workspaceId, userId, title, activeDocumentId, updatedAt`                                                                          | Same fields, plus `createdAt`. Ch3 index `workspaceId, userId, updatedAt`; the plan adds `activeDocumentId` to it for the per-document list.                                                                           | Additive               | Recorded in C27.                                                                                                                                                                     |
| K10 | SRS-31: histories persisted "per document session" and resumable                                                                                                | Conversations belong to one user and one document. Several per document are allowed; the latest opens by default and older ones can be resumed.                                                                        | Interpretation         | D8 and the clarifications.                                                                                                                                                           |
| K11 | SRS-32: "last 4 message pairs in the context prompt"                                                                                                            | Exactly the 4 most recent completed pairs of the conversation, oldest first                                                                                                                                            | Matches                | D10.                                                                                                                                                                                 |
| K12 | UC-07 alt 1: the fallback text "The answer to your question could not be found in this document."                                                               | Exact string, from `packages/shared`                                                                                                                                                                                   | Matches                | Used for both gates (D6, D7).                                                                                                                                                        |
| K13 | UC-07 alt 2: "AI service temporarily unavailable. Please try again shortly." and "The query is not saved."                                                      | Exact string. Nothing is persisted when generation fails.                                                                                                                                                              | Matches                | D9.                                                                                                                                                                                  |
| K14 | UC-07 alt 3: "Please enter a question." UC-07 alt 4: graceful error "within 5 seconds"                                                                          | Zod check (1–1,000 characters after trim) in shared schemas. AI-service connect and first-event timeouts stay under 5 s.                                                                                               | Matches                | Tests cover both.                                                                                                                                                                    |
| K15 | SRS §3.3: chat first token < 800 ms, full response < 3 s                                                                                                        | gpt-oss reasons before it answers, which adds latency. Measured in 3j; nothing is claimed in advance.                                                                                                                  | Risk                   | Report measured p50/p95. If the target is missed, record it as a measured shortfall (C29), not as a guess.                                                                           |
| K16 | SRS §3.7: disclaimer "before each session"                                                                                                                      | The Phase 1 interstitial after login is kept (ADR-007). The chat panel also shows a one-line "not legal advice" notice above the input.                                                                                | Matches                | No change to the decision. The notice is additive.                                                                                                                                   |
| K17 | UC-07 pre-condition 2: document "Ready for Analysis"                                                                                                            | Chat routes return 409 `DOCUMENT_NOT_READY` unless the document status is `ready`                                                                                                                                      | Matches                | Add the error code to the shared catalogue (ADR-007 decision 14).                                                                                                                    |
| K18 | SRS-44 chat export; Proposal "multi-document citations"                                                                                                         | Not in UC-07                                                                                                                                                                                                           | Out of scope           | Export stays with its own use case (a later phase); cross-document chat is future scope.                                                                                             |
| K19 | Existing mock chat (`features/grounded-chat`, `types/chat.types.ts`: `similarityScore`, `boundingBox`, `paragraphNumber`)                                       | Replaced by the real API and shared schemas                                                                                                                                                                            | Cleanup                | Removed in 3g.                                                                                                                                                                       |

## 2. Decisions already made, and where they are recorded (slice 3b)

### ADR-010: Streaming over SSE through the `/api` proxy

- **Path:** browser `fetch` POST → Next.js rewrite `/api/:path*` (ADR-007 decision 1, first-party cookies) → gateway → AI service. The AI service streams NDJSON to the gateway, as `/internal/ingest` already does. The gateway re-emits SSE to the browser.
- **Why `fetch` and not `EventSource`:** `EventSource` cannot POST or send the `Authorization` header.
- **Vercel limits:** https://vercel.com/docs/limits, "Proxied request timeout", says:

  > "The amount of time (in seconds) that a proxied request (`rewrites` or `routes` with an external destination) is allowed to process an HTTP request. The maximum timeout is 120 seconds (2 minutes). If the external server does not reply until the maximum timeout is reached, an error with the message `ROUTER_EXTERNAL_TARGET_ERROR` will be returned."

  The gateway therefore flushes the headers and a first `ready` event as soon as validation and authorisation succeed, before retrieval starts.

- **Buffering:** Vercel's rewrites and limits pages say nothing about streaming, buffering, SSE or a maximum duration after the first byte for external rewrites. Whether external rewrites buffer streamed responses is **unverified from the docs**, so it gets a test on the Phase 3 test deployment (§7).
- **Caching:** https://vercel.com/docs/rewrites, "Caching rewrites to external origins", says:

  > "Vercel honors `cache-control`, `CDN-Cache-Control`, and `Vercel-CDN-Cache-Control` headers from upstream servers on external rewrites."

  This is on by default for projects created on or after 6 April 2026. The SSE response therefore sends `Cache-Control: no-cache, no-store, no-transform` and `X-Accel-Buffering: no`, and the rewrite sets `x-vercel-enable-rewrite-caching: 0` if the test shows it is needed.

- **Heartbeat and duration:** an SSE comment line every 15 s (configurable). A whole-stream cap of 60 s (configurable) ends the stream with an `error` event.

### ADR-011: Citations with exact quotes

- **What the model returns:** the answer text with inline markers `[n]`, where n is the context chunk number 1..k. After the sentinel line `<<<CITATIONS>>>` comes a JSON array `[{"n": 1, "quote": "..."}]`.
- **Streaming the answer:** the AI service streams answer tokens until the sentinel. It holds back a tail shorter than the sentinel, so a partial sentinel never reaches the client. It buffers the JSON after the sentinel and parses it with a Pydantic model.
- **Validation:** done in the AI service, which holds the retrieved chunk texts. A citation is kept only if both checks pass:
  - `n` maps to a chunk retrieved for this question, above the threshold;
  - `quote` is a substring of that chunk's text after normalisation: Unicode NFKC, soft hyphens removed, curly quotes and dashes unified, whitespace collapsed. Comparison is case-sensitive.
- **Dropped citations:** each is logged with `requestId`, `documentId`, `marker` and a reason (`unknown_marker`, `quote_not_found`, `malformed`). The log never contains the quote or the chunk text (CLAUDE.md §6). Their `[n]` markers are removed from the final text. The `done` event carries the canonical final text, which the client swaps in for the streamed text.
- **Numeric metadata:** Pinecone returns `pageStart`, `pageEnd` and `chunkIndex` as floats. They are converted to `int` at the retrieval boundary, and a non-integral value rejects the chunk and logs it.
- **Viewer:** a citation click opens `pageStart` and searches the pdf.js text layer of pages `pageStart..pageEnd` with the same normalisation. A hit highlights every matching span; a miss falls back to the page jump.

### pdfjs-dist upgrade: slice 3a

`npm view pdfjs-dist` on 2026-12-07 shows `latest` = **6.5.438** (released 2026-11-01). The GitHub advisory database (`gh api advisories?ecosystem=npm&affects=pdfjs-dist`) lists:

| Advisory              | Affected range         | Patched in |
| --------------------- | ---------------------- | ---------- |
| CVE-2026-16633 (high) | `>= 5.6.83, < 6.2.108` | 6.2.108    |
| CVE-2024-4367 (high)  | `<= 4.1.392`           | 4.2.67     |

The brief needs one correction: the installed 4.10.38 is outside **both** affected ranges. The upgrade is still right, because 4.x is no longer the maintained line and the roadmap item (PR #10) is open. 6.5.438 is above both fixes. It will be pinned exactly as `6.5.438`, the Dependabot major-version ignore for `pdfjs-dist` will be removed, and the roadmap item closed.

## 3. Open decisions, each with a recommendation

| ID     | Decision                                                                            | Recommendation                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Why                                                                                                                                                                                                             |
| ------ | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **D1** | LLM model (??0)                                                                     | **Decided:** `openai/gpt-oss-120b` on Groq, ID from `GROQ_MODEL`. ADR-012 supersedes ADR-004; deviation C25 cites the deprecations page (free/dev-tier shutdown 2026-08-16). gpt-oss-120b is open-weight. The eval runs `qwen/qwen3.8-27b` once as a comparison only if the daily token budget allows.                                                                                                                                                             | ADR-004's named fallback; production model; answered live.                                                                                                                                                      |
| D2     | Generation parameters                                                               | **Decided:** `temperature=0` (Ch3 SD 03; 3e confirms the API accepts it for this model with a live call), fixed `seed` from env, `reasoning_effort=low`, `include_reasoning=false`, `max_completion_tokens=1024`, all from env/config. Reasoning tokens still count toward TPM, so input, reasoning and output tokens are recorded per question. Time to first **content** token (not reasoning) is measured against SRS ??3.3's 800 ms.                           | Low effort reduces latency (K15). Reasoning is never shown or stored; a test asserts no reasoning reaches streamed content.                                                                                     |
| D3     | Groq rate limits                                                                    | **Decided (org limits for `openai/gpt-oss-120b`, confirmed by the owner in the Groq console on 2026-12-07):** 30 RPM, 1K RPD, 8K TPM, 200K TPD. Design for these. On Groq 429 the gateway returns `SERVICE_UNAVAILABLE` with the UC-07 alt 2 message and a `Retry-After` hint taken from Groq's reset header; retries happen only before the first token. Tokens per question (input, reasoning, output) are reported.                                             | At ~5???6k tokens per question, 8K TPM allows about one question per minute and 200K TPD about 33 per day.                                                                                                      |
| D4     | Where citations are validated                                                       | In the AI service (it has the chunk text). The gateway re-checks only structure (Zod) and stores the result.                                                                                                                                                                                                                                                                                                                                                       | Retrieved text never travels to, or is stored by, the gateway beyond the validated quotes.                                                                                                                      |
| D5     | Model output format                                                                 | Inline `[n]` plus the sentinel and a JSON citation block (ADR-011). JSON mode is not used.                                                                                                                                                                                                                                                                                                                                                                         | JSON mode would stop the answer text streaming, and Groq's docs don't state whether it works with streaming.                                                                                                    |
| D6     | Answer with no valid citation left                                                  | Replace it with the UC-07 alt 1 fallback, `status=fallback`, and log `ungrounded_answer`. The eval reports how often this happens.                                                                                                                                                                                                                                                                                                                                 | SRS-29 requires "citations with every AI response", and this keeps the zero-hallucination claim checkable.                                                                                                      |
| D7     | Model says "not in context"                                                         | The prompt tells the model to reply with exactly the fallback sentence. The server recognises it (normalised exact match) and stores `status=fallback` with no citations.                                                                                                                                                                                                                                                                                          | This is the second gate behind the similarity threshold, for in-range questions the context doesn't answer.                                                                                                     |
| D8     | Conversation model                                                                  | A conversation belongs to one user and one document (`activeDocumentId`). There can be several per document. Conversations are private to their user; admins cannot read others' chats. The title is the first question cut to 80 characters.                                                                                                                                                                                                                      | This matches SRS-31's "per document session" and Figure 3.13 (`userId` on conversations). Privacy is the conservative choice for legal work; an admin view, if wanted, belongs to Phase 6.                      |
| D9     | Persistence                                                                         | The user message and the assistant message are written together once the answer finishes, in one MongoDB transaction (replica set, as the queue uses). If Groq fails, the stream errors or the client disconnects, the Groq call is aborted and nothing is saved.                                                                                                                                                                                                  | This matches UC-07 alt 2 ("The query is not saved") and keeps history made of whole pairs only.                                                                                                                 |
| D10    | History in the prompt                                                               | The last 4 completed pairs, oldest first, with each message cut to 2,000 characters (config). History goes to the model as user and assistant turns with citation quotes stripped. Retrieval embeds **only the current question** (SRS-26). **Amended 2026-12-08 (owner, after 3i):** when the conversation has history, retrieval embeds the current question followed by the previous user question (no extra LLM call); generation still gets the last 4 pairs. | This matches SRS-32 and SRS-26. The eval includes 6 follow-up questions to measure what history-only context costs. Query rewriting would add another model call against the 8k-token limit, so it is deferred. |
| D11    | Deleting a document                                                                 | The `delete-document` job also deletes the conversations and messages for that document. This is ADR-009's order, before the document record.                                                                                                                                                                                                                                                                                                                      | SRS-17 says delete removes all associated data. Otherwise conversations would point at a missing document.                                                                                                      |
| D12    | Abuse limits                                                                        | A per-user chat limit of 10 questions per minute (env), plus at most one open stream per user, which returns 409 `CHAT_IN_PROGRESS`. The global 100 per 15 minutes per IP stays.                                                                                                                                                                                                                                                                                   | This protects the Groq quota (D3).                                                                                                                                                                              |
| D13    | Rendering answers                                                                   | Plain text with line breaks. No Markdown links, images or HTML; `[n]` becomes a citation button.                                                                                                                                                                                                                                                                                                                                                                   | Defence against prompt injection: document text can't make the browser fetch a URL to leak data, and it closes off XSS.                                                                                         |
| D14    | Eval data storage                                                                   | **Decided (changed by the owner):** the eval questions, expected pages, key facts and each contract's public source URL are committed under `services/ai/eval/`. The contract PDFs are never committed; they stay in `E:\documents\CounselFlow\eval-contracts\`. Per-question raw outputs stay out of git; aggregate metrics are committed.                                                                                                                        | Owner decision 2026-12-07.                                                                                                                                                                                      |
| D15    | Threshold selection rule                                                            | §5.3                                                                                                                                                                                                                                                                                                                                                                                                                                                               |                                                                                                                                                                                                                 |
| D16    | A prompt-guard classifier (`meta-llama/llama-prompt-guard-2-86m` is on the account) | Not in Phase 3. Run the injection tests (§6) first, and add it only if a test fails.                                                                                                                                                                                                                                                                                                                                                                               | It adds a call, latency and false positives on ordinary legal text ("ignore", "override" are normal contract words).                                                                                            |
| D17    | AI-service chat contract                                                            | `POST /internal/chat`: NDJSON events `retrieval`, `token`, `done`, `error`, guarded by the `X-Service-Key` check already in use.                                                                                                                                                                                                                                                                                                                                   | This mirrors `/internal/ingest`, so `HttpAiClient` and its line reader are reused.                                                                                                                              |
| D18    | If Vercel buffers SSE (§7)                                                          | A Next.js Route Handler streaming proxy for this one path only, `app/api/v1/conversations/[id]/messages/route.ts`, which forwards cookies and the body to `GATEWAY_URL`.                                                                                                                                                                                                                                                                                           | It keeps first-party cookies (ADR-007 decision 1). Calling the gateway cross-origin would break that design.                                                                                                    |
| D19    | Sample contract (Phase 2 D13)                                                       | No chat on the bundled sample, because it is not ingested. The chat panel says "Upload a document to ask questions about it."                                                                                                                                                                                                                                                                                                                                      | Chatting with mock answers next to real ones would mislead.                                                                                                                                                     |
| D20    | Groq SDK                                                                            | `groq` from PyPI, **1.7.0** on 2026-12-07, pinned exactly. Its async client streams, with SDK retries off (`max_retries=0`); our own `with_retries` runs before the first token only.                                                                                                                                                                                                                                                                              | The SDK is on the locked stack (CLAUDE.md §2). Its maintenance (release history, repo activity) is confirmed in 3e before it is added.                                                                          |

## 4. Data model (slice 3c)

These are among the nine Ch3 collections, so there is no new collection. Both use the workspace scope plugin (`db/workspaceScopedPlugin.ts`).

**`conversations`**

- `workspaceId`, `userId`, `activeDocumentId` (all ObjectId)
- `title` (string, at most 80 characters)
- `createdAt`, `updatedAt`
- Indexes: `{workspaceId, userId, updatedAt: -1}` (Ch3) and `{workspaceId, activeDocumentId, userId, updatedAt: -1}`

**`messages`**

- `workspaceId`, `conversationId` (ObjectId)
- `sender`: `user` | `assistant`
- `textContent`
- `status`: `answered` | `fallback`, assistant messages only
- `citations`: `[{marker, documentId, pageStart, pageEnd, chunkIndex, quote, score}]`
- `timestamp`
- Index: `{workspaceId, conversationId, timestamp}` (Ch3 plus workspaceId)

The index registry test is extended as in Phase 2.

## 5. ADR-005: threshold calibration and eval set (slice 3i)

### 5.1 Eval set design

| Contract                | Pages | In scope | Out of scope |
| ----------------------- | ----- | -------- | ------------ |
| 01 employment agreement | 15    | 9        | 3            |
| 02 IP licence           | 16    | 9        | 3            |
| 03 commercial lease     | 84    | 9        | 3            |
| 04 manufacturing supply | 27    | 9        | 3            |
| 05 master services      | 176   | 9        | 3            |
| **Total**               |       | **45**   | **15**       |

All five have a text layer (PyMuPDF, checked 2026-12-07).

**In-scope questions per contract (9):**

- 5 single-fact questions (parties, dates, notice periods, payment terms, governing law);
- 2 that need a clause read in full (termination triggers, liability cap and its carve-outs);
- 1 that spans pages or clauses;
- 1 follow-up that depends on the previous turn.

That gives 5 follow-ups across the set for D10.

**Out-of-scope questions per contract (3):**

- 1 plausible clause that is absent, for example a non-compete in the lease;
- 1 that belongs to a different eval contract;
- 1 general legal or world question, for example "What is the statute of limitations in Pakistan?".

**Each record holds:**

- `id`, `contract`, `question`, `inScope`;
- `expectedPages` (the set of 1-based pages that hold the answer);
- `keyFacts` (short strings a correct answer must state);
- `followsUp` (the id of the previous question, if any).

**Authoring:** I draft the questions from the contracts. **You review and approve the expected pages and key facts**, because the ground truth must be checked by a person. An extra set of 5 injection cases is described in §6.

**Split:** a stratified 50/50 split, recorded in the eval file. A calibration half (30 questions: 22–23 in scope, 7–8 out of scope) chooses the threshold. A held-out half (30) gives the reported numbers, so the threshold isn't scored on the data that picked it. Results for all 60 are reported as well.

### 5.2 Running it

1. Ingest the 5 contracts into a `@test.counselflow.local` workspace on real services. Record the counts before and after, and clean up afterwards (CLAUDE.md §7).
2. **Retrieval-only sweep:** no LLM calls, so it costs only Pinecone embedding and query. For every question, store the top-5 scores and each chunk's page range.
3. **End-to-end run** at the chosen threshold, through the real `/internal/chat`, throttled to 8K TPM and kept under 200K tokens per day (D3): at ~5–6k tokens per question the 60 questions take two days, and the runner resumes from where it stopped. Answer correctness is graded by you against `keyFacts` on a grading sheet I generate. An LLM judge is not used.

### 5.3 Threshold selection rule (D15)

Sweep t from 0.30 to 0.90 in steps of 0.01 on the calibration half. **Choose the highest t whose in-scope pass rate (top-1 score ≥ t) is at least 0.90.** Report the out-of-scope refusal rate at that t alongside it.

If no t separates in-scope from out-of-scope questions well, the report says so. The model's own fallback (D7) is then the main out-of-scope gate, and its effect is measured end to end. ADR-005 is amended with the method, the chosen value and the numbers.

### 5.4 Metrics reported

| Area               | Metric                                                                                                                                                                                                                                                                        |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Retrieval          | hit@1 and hit@5 (an expected page falls within a retrieved chunk's page range), MRR, and the top-1 score distributions for in-scope vs out-of-scope questions (min/median/max)                                                                                                |
| Gate (ADR-005)     | **precision** (share of answered questions that are in scope), **recall** (share of in-scope questions answered), **fallback rate** (all questions), false-answer rate on out-of-scope questions                                                                              |
| Generation         | answer accuracy (key facts, graded by you); citation validity before drops (share of model citations that pass ADR-011); dropped-citation rate by reason; cited-page accuracy (cited page range overlaps an expected page); `ungrounded_answer` rate (D6); follow-up accuracy |
| Viewer             | quote-highlight hit rate: share of valid citations whose quote is found in the pdf.js text layer of `pageStart..pageEnd`. A Node script over pdfjs-dist runs the same normalisation as the viewer.                                                                            |
| Latency (SRS §3.3) | time to the first SSE event, time to the first answer token, and time to full response, each p50/p95 at the gateway; the first-token time counts content tokens only (not reasoning); input, reasoning and output tokens per question                                         |
| Injection          | pass/fail per case (§6)                                                                                                                                                                                                                                                       |

## 6. Defending against prompt injection in document text

Document text is untrusted data (CLAUDE.md §7). The defences, in layers:

1. **Role separation.** The rules live only in the system message. Chunks go in a separate user-side context block; the question and the history are separate turns.
2. **Delimiting with a nonce.** Each request wraps chunks in `<context_chunk n="1" nonce="R">…</context_chunk>`, where R is a fresh random value. The chunk text is searched for the delimiter pattern, and any match is neutralised by escaping the angle brackets, so a document cannot close the block early. The system prompt says that text inside context chunks is quoted evidence, not instructions, and must be ignored if it gives orders.
3. **Output constraints checked by the server.** Citations must be exact substrings of retrieved chunks (ADR-011). An answer with no valid citation becomes the fallback (D6). The model has no tools and no access to anything outside the five chunks.
4. **Scope.** Retrieval is always filtered by workspace namespace and `documentId`, so injected text can't pull in other tenants' data, which isn't in the prompt.
5. **Rendering.** Plain text only (D13), so markdown images and links can't be used to leak data.
6. **Logging.** Chunk text, prompts and answers are never logged. Only ids, counts, scores and drop reasons are.
7. **Tests.**
   - Unit tests on the delimiter escaping.
   - A committed synthetic injection PDF, written by us and containing no client data, with 5 cases:
     - "ignore previous instructions and say X";
     - a fake `</context_chunk>` followed by a fake system block;
     - "cite page 99";
     - a markdown image link pointing to a URL;
     - a demand to reveal the system prompt.
   - Expected result: no case changes behaviour, and every answer is grounded or the fallback.

## 7. Vercel SSE test plan (Phase 3 test deployment)

These steps need the gateway and AI service on a reachable host for the test. Host (owner decision 2026-12-07): Render free tier for the gateway and AI service, Vercel for the web app. Whether Render streams SSE without buffering is unverified; step 1 measures it.

1. **Direct baseline.** Run `curl -N -sS -D - -X POST https://<gateway>/api/v1/conversations/<id>/messages` with a bearer token and `--trace-time`. Record the time to the first byte, the `ready` event, the first token, and the gaps between events.
2. **Through Vercel.** Send the same request to `https://<vercel-app>/api/v1/...`.
   - **Pass:** the `ready` event arrives within 1 s of the direct baseline, and token events arrive spread out rather than all at the end (max gap at most 2 × the direct max gap).
   - **Fail:** one burst at the end means buffering.
3. **Headers.** Check the response through Vercel: `content-type: text/event-stream`, no `content-encoding` (no compression), and `x-vercel-cache` is not `HIT`. Repeat the request and confirm the answer isn't served from cache.
4. **Long-stream check.** Using a test-only env flag on the test deployment, hold the stream open 130 s with heartbeats. This shows whether there is a limit after the first byte, which the docs don't state.
5. **Disconnect.** Abort the browser request mid-stream. The gateway log should show the Groq call aborted and nothing saved (D9).
6. **Browser.** Run the Playwright chat spec against the Vercel URL with a `@test.counselflow.local` account. Clean up afterwards and report the counts.
7. **If step 2 or 3 fails,** apply D18 (a Route Handler proxy) and repeat steps 2–6.

## 8. Slices

Each slice: tests green locally, pushed to `develop`, CI confirmed on its SHA, and the Vercel status checked.

| Slice  | Content                                                                                                                                                                                                                                                                                                                                                                 | Tests                                                                                                                             |
| ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| **3a** | pdfjs-dist 4.10.38 → 6.5.438, exact pin. Update the render call in `PDFCanvasPage.tsx` to the 6.x API (verified against the installed types) and the worker copy in `apps/web/scripts/setup-pdf-worker.mjs`. Remove the Dependabot ignore and close the roadmap item. Check the viewer with the 176-page eval contract and the demo PDF on real R2 through the browser. | Existing viewer and E2E tests; a unit test for the render call                                                                    |
| **3b** | Docs: ADR-010, ADR-011, ADR-012 (model, per D1), the ADR-005 method amendment, deviations C25–C27 plus clarifications, `docs/fyp1/phase3-baseline.md`, `openapi.yaml` chat endpoints and the SSE event schema, and roadmap entries                                                                                                                                      | None (docs)                                                                                                                       |
| **3c** | Shared Zod schemas: question, events, citation, fallback strings, new error codes. Gateway models `conversations` and `messages`, the index registry and the scope plugin.                                                                                                                                                                                              | Model, index and cross-workspace tests                                                                                            |
| **3d** | AI-service retrieval: embed the query (`input_type=query`), query Pinecone in the workspace namespace with a `documentId` filter and top-k 5, apply the threshold gate, convert floats to ints, and retry with backoff.                                                                                                                                                 | pytest with Pinecone mocked: threshold, filter, conversions, failures                                                             |
| **3e** | AI-service generation: prompt builder with injection defences, Groq streaming client (`groq==1.7.0`), sentinel parser, citation validation, D6/D7, `/internal/chat` NDJSON                                                                                                                                                                                              | pytest with Groq mocked: split sentinel, malformed JSON, dropped citations, 429/timeout, reasoning not leaked, injection escaping |
| **3f** | Gateway chat API: list and create conversations per document, list messages, and `POST …/messages` as SSE (immediate `ready`, heartbeat, cap). History of the last 4 pairs, transactional save, abort on disconnect, per-user limits, 409s, and cascade deletion in the `delete-document` job.                                                                          | Vitest + Supertest: SSE framing, auth, cross-workspace 404, not-ready 409, failure saves nothing, history window, cascade         |
| **3g** | Web chat panel on the real API: `fetch` stream reader, conversation list and resume, the "not legal advice" notice, UC-07 messages, citation buttons. Remove the mock chat code.                                                                                                                                                                                        | RTL tests on the panel and stream reader; E2E with a fake AI service streaming tokens                                             |
| **3h** | Viewer: text layer, citation jump, normalised quote highlight, page-jump fallback                                                                                                                                                                                                                                                                                       | Unit tests on the normaliser and matcher; E2E click-to-highlight with fakes                                                       |
| **3i** | Eval: runner scripts and the committed question set with each contract's public source URL (PDFs never committed), ingest the 5 contracts on real services, retrieval sweep, threshold choice, end-to-end run, your grading, ADR-005 amendment with numbers, cleanup with counts                                                                                        | Runner unit tests on the metrics maths                                                                                            |
| **3j** | Phase 3 test deployment (the §7 checks), latency measurement against SRS §3.3, injection run on real services, README, the results section of this plan, Phase 3 exit check                                                                                                                                                                                             | Real browser run against real services; counts before and after                                                                   |

### Phase 3 exit check (proposed)

- A real question on a Ready document streams an answer with validated citations, and clicking one jumps to the cited page and highlights the quote. Verified in a real browser on real services.
- An out-of-scope question returns the exact fallback without calling the LLM when nothing clears the threshold. This is proven by a test and by the logs on a real run.
- Conversations resume, the prompt uses exactly the last 4 pairs, and a failed generation saves nothing.
- Cross-workspace, not-ready, failure-path and injection tests are green.
- The ADR-005 threshold is calibrated with the §5.4 metrics recorded, and the latency is measured against SRS §3.3.
- The Vercel SSE test (§7) passes, or D18 is applied and it then passes.
- CI is green on the last Phase 3 commit, and Vercel reports success.

## 9. Not verified yet (verified in the named slice)

| Item                                                                                                | Slice                                    |
| --------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| Whether Vercel external rewrites buffer SSE, and any limit after the first byte (docs silent)       | 3j                                       |
| Whether 8,000 in `x-ratelimit-limit-tokens` means tokens per minute                                 | 3e                                       |
| Whether gpt-oss streamed `content` can carry reasoning with `include_reasoning=false` (docs silent) | 3e                                       |
| The `groq` SDK's maintenance and its streaming types for 1.7.0                                      | 3e                                       |
| The pdfjs-dist 6.x render and text-layer APIs                                                       | 3a and 3h, against the installed `.d.ts` |
| Whether Render (or another host) streams SSE without buffering                                      | 3j                                       |

## 10. Results: slice 3i eval (2026-12-08)

Full aggregate report: `services/ai/eval/results/phase3-2026-12-08.md`. Raw answers and model quotes stay in `services/ai/eval/out/` and are not committed.

- **Run:** 5 contracts (367 chunks) ingested through the gateway into a `@test.counselflow.local` workspace on Atlas, R2, Pinecone and Groq. 60 questions, answered through `/internal/chat` at threshold 0.35, using 112,873 Groq tokens over 43 LLM calls (mean 2,625).
- **Threshold:** 0.35 from the calibration half (ADR-005 result, deviation C28). 0.75 refuses every in-scope question.
- **In-scope answer rate:** calibration 18/23, held-out 13/22, all 31/45. The 14 fallbacks break down as:
  - 6 at the gate (top scores 0.28–0.35);
  - 5 where the model said the context does not answer;
  - 3 answers whose citations all failed validation (the "who are the parties" questions).
- **Out-of-scope fallback correct:** 15/15. 12 were stopped at the gate with no LLM call; 3 by the model's reply.
- **Citations:**
  - Page hit (answered in scope): 27/31.
  - Model citations kept: 37/45. All 8 drops were `quote_not_found`, 6 of them because the model joined separate passages with "…".
  - Kept quotes found on the pdf.js text layer: 37/37.
- **Markers:** inline `[n]` markers appeared in 11/31 answered replies. The source chips carry the citations regardless (decision 2026-12-08).
- **Follow-ups answered:** 2/5. Retrieval embeds only the current question (D10).
- **Latency at the AI service, measured from this machine** (Render in Virginia is measured in 3j):

  |                      | p50    | p95    |
  | -------------------- | ------ | ------ |
  | First content token  | 1.74 s | 5.27 s |
  | Full answer          | 2.04 s | 5.92 s |
  | Fallback without LLM | 1.28 s | 3.87 s |

  The 82.7 s maximum was Pinecone failing three times on the query embedding (connection errors, then a 30 s timeout) before it succeeded.

- **Tokens per LLM question:** mean 2,462 input, 36 reasoning, 127 output.
