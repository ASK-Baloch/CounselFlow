# Phase 3 requirements baseline (from accepted SRS v1.2 + Chapter 3)

- **Extracted:** 2026-12-07, from the accepted documents. They are kept out of git in `E:\documents\CounselFlow\`.
- **Images:** Chapter 3's Schema 02 (Figure 3.13) is an image, so its conversation fields are transcribed below.
- **Precedence:** where this file and the original documents disagree, the originals win.
- **Approved:** by the project owner on 2026-12-07. Plan: `docs/plans/phase-3-plan.md`.

## 1. Requirements (SRS v1.2, section 2.4)

| ID     | Requirement (summary)                                                                                                                               |
| ------ | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| SRS-25 | Chat interface for natural-language questions about the selected document, up to 1,000 characters                                                   |
| SRS-26 | Embed the query and run a cosine similarity search in Pinecone, returning the top 5 chunks "from the document namespace"                            |
| SRS-27 | Build a prompt from the retrieved chunks and the query that tells Llama 3 (via Groq) to answer only from that context                               |
| SRS-28 | Stream the token response to the client for real-time display                                                                                       |
| SRS-29 | Show citations with every AI response (source document, page number, chunk index); citations are clickable and scroll the PDF viewer to the passage |
| SRS-30 | Return a transparent, non-hallucinated response when the document cannot answer the question                                                        |
| SRS-31 | Persist chat histories per document session in MongoDB; users can resume prior conversations                                                        |
| SRS-32 | Include the last 4 message pairs in the context prompt                                                                                              |

**Non-functional requirements**

- **SRS §3.3 Performance:** AI chat first token < 800 ms (Groq LPU inference); full response < 3 s (average 200-word response).
- **SRS §3.7:** a disclaimer before each session states that CounselFlow is an analytical tool and not legal advice.
- **SRS §4.4:**
  - Client → gateway: HTTPS / WSS, JWT bearer token.
  - AI service → Groq: HTTPS, "OpenAI-compatible, streamed".
  - AI service → Pinecone: HTTPS, Pinecone API key.

## 2. Use case (SRS section 5)

**UC-07 Query Document (RAG Chat)**

- **Actors:** Legal Professional, Law Firm Administrator.
- **Pre-conditions:** a valid JWT session; the document is "Ready for Analysis"; its vectors are indexed in the workspace namespace.
- **Main scenario:**
  - The chat tab shows prior history.
  - The user submits a question (≤ 1,000 characters).
  - The system embeds it with the ingestion model and retrieves the top 5 chunks (minimum similarity 0.75).
  - It builds a prompt from the top 5 chunks, the last 4 message pairs and a strict no-fabrication instruction.
  - Llama 3 via Groq streams the answer.
  - The answer shows clickable citations (document, page, chunk index).
  - A citation click scrolls to and highlights the source passage.
  - The exchange is saved under the Workspace ID and Document ID.
- **Alternative and extension flows:**
  1. No chunk meets the threshold → "The answer to your question could not be found in this document." No fabricated content.
  2. Groq unavailable → "AI service temporarily unavailable. Please try again shortly." The query is not saved.
  3. Empty query → highlight the input and show "Please enter a question."
  4. System failure → graceful error within 5 seconds.

**Chapter 3 design**

- **SSD 05 (Figure 3.7):** the user asks; the system retrieves and generates, then streams the response with clickable page-level citations.
- **SD 03 (Figure 3.11):**
  - The query is embedded with the ingestion model.
  - A cosine search runs in the workspace namespace.
  - Only chunks at or above 0.75 enter the prompt, which forbids content outside the context.
  - The response streams token by token from Groq through the AI service and gateway to the UI.
  - The exchange and its citation metadata are saved to MongoDB.
  - The design note says: `temperature=0.0`.

## 3. Collections (Chapter 3, Figure 3.13 and §3.6.4)

| Collection      | Fields (Figure 3.13)                                                                                                              | Key indexes (§3.6.4)             | Retention |
| --------------- | --------------------------------------------------------------------------------------------------------------------------------- | -------------------------------- | --------- |
| `conversations` | `_id`, `workspaceId` → workspaces, `userId` → users, `title`, `activeDocumentId` → documents, `updatedAt`                         | `workspaceId, userId, updatedAt` | Permanent |
| `messages`      | `_id`, `conversationId` → conversations, `sender: user \| assistant`, `textContent`, `citations: Array of page refs`, `timestamp` | `conversationId, timestamp`      | Permanent |

## 4. Conflicts and approved resolutions

See plan §1 (K1–K19) for the full table. These are the ones that change the design:

| ID     | Conflict                                                                                                                                     | Approved resolution                                                                                                                                               |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1     | "Llama 3 via Groq": Groq retired `llama-3.3-70b-versatile` for free and developer tiers (2026-08-16); the live API returns `model_not_found` | `openai/gpt-oss-120b` on Groq, model ID from env (ADR-012, C25)                                                                                                   |
| K2     | SRS §4.4 WSS                                                                                                                                 | SSE over HTTPS through the `/api` proxy (ADR-010, C26)                                                                                                            |
| K3     | SD 03: temperature 0 makes hallucination "architecturally impossible"                                                                        | Temperature 0 plus a seed are kept; determinism is not guaranteed by Groq. The enforced guarantees are the threshold gate and citation validation (clarification) |
| K4     | SRS-29 / UC-07 step 9: scroll to and highlight the passage                                                                                   | Each citation carries an exact quote validated against the chunk; the viewer highlights it, with a page-jump fallback (ADR-011)                                   |
| K5     | 0.75 threshold                                                                                                                               | Configurable and calibrated on the eval set (ADR-005 amendment); a deviation (C28) only if the value changes                                                      |
| K6     | SRS-26 "document namespace"                                                                                                                  | Workspace namespace filtered by `documentId` (clarification)                                                                                                      |
| K8, K9 | Figure 3.13 fields                                                                                                                           | Additive fields and indexes for tenant scoping and citation highlights (C27)                                                                                      |
| K10    | SRS-31 "per document session"                                                                                                                | Conversations per user per document, several allowed, private to the user (clarification)                                                                         |
| K15    | SRS §3.3 800 ms first token, 3 s full response                                                                                               | Measured against time to the first content token; a shortfall is recorded with numbers, not assumed                                                               |

## 5. Approved plan decisions (2026-12-07)

- **D1–D20:** approved, as recorded in the plan.
- **D1:** gpt-oss-120b.
- **D2:** `reasoning_effort` low, `include_reasoning` false, temperature 0, measure time to first content token.
- **D3:** org limits 30 RPM, 1K RPD, 8K TPM, 200K TPD; report input, reasoning and output tokens per question; `SERVICE_UNAVAILABLE` with a retry hint on a Groq 429.
- **D14, changed by the owner:** the eval questions, expected pages and each contract's public source URL are committed; the PDFs never are.
- **Test deployment:** Render free tier (gateway and AI service) and Vercel (web).

## 6. Flagged for later phases

- **SRS-44, chat transcript export (PDF / .txt):** belongs with the export use case, not UC-07.
- **Cross-document chat:** Proposal future scope.
- **Admin view of other users' conversations:** conversations are private in Phase 3 (D8). Any admin view is a Phase 6 decision.
