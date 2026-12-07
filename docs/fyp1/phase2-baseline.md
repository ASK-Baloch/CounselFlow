# Phase 2 requirements baseline (from accepted SRS v1.2 + Chapter 3)

Extracted 2026-12-02 from the accepted documents, which are kept out of git in
`E:\documents\CounselFlow\`. Chapter 3's documents schema (Figure 3.13) is an image; its fields
are transcribed below. Where this file and the original documents disagree, the originals win.
Approved by the project owner on 2026-12-02. Plan: `docs/plans/phase-2-plan.md`.

## 1. Requirements (SRS v1.2, sections 2.2.2–2.3.6)

| ID     | Requirement (summary)                                                                                       |
| ------ | ----------------------------------------------------------------------------------------------------------- |
| SRS-12 | Upload legal PDFs from the dashboard with a real-time upload progress indicator                             |
| SRS-13 | Validate the file is a genuine PDF within the limit; reject invalid files with a descriptive message        |
| SRS-14 | Store files in a private, access-controlled cloud storage bucket                                            |
| SRS-15 | Paginated, sortable document list: name, upload date, processing status, page count                         |
| SRS-16 | Real-time status: Uploaded → Extracting → Chunking → Embedding → Indexing → Ready                           |
| SRS-17 | Permanent delete after explicit confirmation: file, MongoDB record and all Pinecone vectors                 |
| SRS-18 | Metadata: Document ID, Workspace ID, filename, storage URL, upload timestamp, file size, page count, status |
| SRS-19 | Extract text with PyMuPDF, preserving page boundaries and paragraph structure                               |
| SRS-20 | Clean text: remove headers/footers, redundant whitespace, hyphenation artifacts                             |
| SRS-21 | Chunk to ~512 tokens with 64-token overlap, keeping document ID, page number, chunk index                   |
| SRS-22 | Embed each chunk asynchronously with the configured model                                                   |
| SRS-23 | Store embeddings in Pinecone in the workspace's namespace, with chunk text and metadata                     |
| SRS-24 | Delete a document's existing vectors before re-running ingestion when it is replaced                        |

**Non-functional:** SRS §3.5 — the processing pipeline is asynchronous and queue-based. SRS §4.4 — client ↔ gateway over HTTPS/WSS; gateway → AI service over internal HTTPS with a service API key; only the gateway talks to MongoDB.

## 2. Use cases (SRS section 5)

**UC-05 Upload Legal Document**

- Drag-and-drop or browse; validate genuine PDF ≤ 50 MB; real-time progress; store in a private bucket scoped to the Workspace ID; create the metadata record (status "Uploaded"); trigger UC-06; show the document in the library.
- Invalid type → "Invalid file type. Please upload a PDF document." Over 50 MB → "File size exceeds the 50 MB limit."
- Upload interrupted → discard partially stored data. System failure → log; no file stored and no record created.

**UC-06 AI Document Processing** (automatic, triggered by UC-05)

- Retrieve the PDF; extract (PyMuPDF); clean; chunk (512/64); embed; index in the workspace namespace; mark ready; notify the library.
- Stage failure → retry up to 3 times with exponential backoff, then "Processing Failed".
- Empty or unreadable text → failed with "Unable to extract text from this document. Please ensure it is a text-based PDF."
- Pinecone indexing failure → retry up to 3 times; if exhausted, discard the generated embeddings and mark failed.

## 3. Collections (Chapter 3, Figure 3.13 and index summary)

| Collection | Fields (Chapter 3)                                                                                                                                                                       | Indexes (Chapter 3)     |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- |
| documents  | `_id`, `workspaceId: ObjectId → workspaces`, `title: String`, `storagePath: String`, `fileUrl: String`, `pageCount: Number`, `status: processing \| ready \| failed`, `uploadedAt: Date` | `workspaceId`, `status` |

Chapter 3 SD 02: the gateway writes the record and returns 202, then triggers the AI service, which runs extraction, cleaning, chunking (512/64), embedding and Pinecone upsert under the workspace namespace; completion is broadcast to the client over WebSocket.

## 4. Conflicts and approved resolutions

| #   | Document says                                                                                                                                                                                              | Resolution                                                                                                                                                                                        | Type          |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------- |
| P1  | Status names differ: SRS-16 vs UC-05 "Processing" vs UC-06 "Extracting Text / Preprocessing / Generating Embeddings / Ready for Analysis / Processing Failed" vs Fig. 3.13 `processing \| ready \| failed` | **SRS-16 exactly**, plus `failed` with a reason. UC-06's preprocessing runs inside Extracting.                                                                                                    | Scope         |
| P2  | UC-05 step 7 creates the record after storage; presigned upload needs it first                                                                                                                             | Pre-state `uploading` before SRS-16's first state; abandoned uploads expire and are swept                                                                                                         | Technical     |
| P3  | SRS-18 "storage URL", Fig. 3.13 `fileUrl`; presigned URLs expire                                                                                                                                           | Persist `storagePath` (object key) only; generate short-lived URLs on demand                                                                                                                      | Technical     |
| P4  | Fig. 3.13 has no file size; page count known only after parsing                                                                                                                                            | Add `sizeBytes`, `failureReason`, `chunkCount`, `uploadedBy`, `updatedAt`; set `pageCount` during Extracting                                                                                      | Technical     |
| P5  | ADR-001 GridFS                                                                                                                                                                                             | Superseded by ADR-008 (Cloudflare R2)                                                                                                                                                             | Scope         |
| P6  | ADR-002 FastAPI background tasks; SRS §3.5 queue-based                                                                                                                                                     | Superseded by ADR-009 (durable MongoDB queue)                                                                                                                                                     | Scope         |
| P7  | Chapter 3 defines 9 collections                                                                                                                                                                            | Add a 10th: `jobs`                                                                                                                                                                                | Technical     |
| P8  | SRS-22 "configured sentence transformer model"                                                                                                                                                             | Keep ADR-003 (`llama-text-embed-v2` via Pinecone)                                                                                                                                                 | Technical     |
| P9  | UC-06 "retries the failed stage up to 3 times"                                                                                                                                                             | Per-call retries (3) inside the AI service + job-level retries (4 attempts) for infrastructure failures; every attempt deletes the document's vectors first                                       | Technical     |
| P10 | UC-06 alt 3: discard embeddings on Pinecone failure                                                                                                                                                        | On final failure, delete partial vectors by `documentId`                                                                                                                                          | Clarification |
| P11 | Ch3 SD 02 / SRS §4.4: WebSocket status push                                                                                                                                                                | Poll every 3 s while any document is non-terminal; WebSocket decision stays in Phase 3                                                                                                            | Technical     |
| P12 | SRS §4.4: only the gateway talks to MongoDB                                                                                                                                                                | The worker (gateway codebase) calls the AI service's internal endpoint; the AI service never touches MongoDB or R2                                                                                | Clarification |
| P13 | SRS-24 re-index "when the document is replaced"                                                                                                                                                            | **Reprocess** (`POST /documents/:id/reprocess`, Retry button) re-indexes after deleting old vectors; **no "replace file" feature**. SRS-24 is satisfied by reprocess re-indexing (deviation C22). | Scope         |
| P14 | SRS-13 / CLAUDE.md: MIME + `%PDF-` + 50 MB; R2 cannot enforce size on a presigned PUT                                                                                                                      | Client pre-check for UX; server HEAD + ranged GET at `complete` for security; invalid objects deleted with UC-05's messages                                                                       | Technical     |
| P15 | Pinecone Starter: 100 namespaces per index                                                                                                                                                                 | Keep one namespace per workspace; at most 100 workspaces on the free tier (ADR-009)                                                                                                               | Clarification |

## 5. Approved plan decisions (2026-12-02)

Approved as proposed: D1, D3, D5–D9, D11–D14, D16, D17 (details in `docs/plans/phase-2-plan.md`).

Changed by the owner:

- **D2 (Pinecone index type):** use Pinecone's current (non-legacy) index type if it supports our own vectors, metadata, delete-by-filter and namespaces. Use the legacy type only if Pinecone's documentation shows no announced end-of-life before July 2027; cite the source in the ADR written in slice 2g.
- **D4 (token counting):** `tiktoken` `cl100k_base` approved as an approximation. Also log the token usage Pinecone returns per embed call, and report the max/average tokens per chunk in the 2j exit check.
- **D10 (worker hosting):** approved; the worker keeps its own entrypoint (`npm run worker`) so it can move to a separate service later without code changes.
- **P13/D15:** build reprocess/Retry now; no "replace file" feature.
- **D18 (shared-environment scripts):** pre-authorised against the dev accounts: `npm run r2:cors` (AllowedOrigins `http://localhost:3000` only; production origin added in Phase 7), the Pinecone index-creation script, and manual runs with `@test.counselflow.local` accounts, provided everything created is cleaned up and MongoDB, R2-object and Pinecone-vector counts are reported before and after.
- **D19 (PyMuPDF licence):** AGPL-3.0, acceptable for the FYP; commercial use requires an Artifex licence or a switch to a permissively licensed parser (recorded in ADR-009).

## 6. Flagged for later phases

| Phase | Item                                                                                                          |
| ----- | ------------------------------------------------------------------------------------------------------------- |
| 3     | WebSocket vs SSE for chat (SRS §4.4); status polling may move to it                                           |
| 7     | Add the production origin to the R2 CORS policy; verify running the worker next to the gateway on Render free |
