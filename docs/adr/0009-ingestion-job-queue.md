# ADR-009: Durable MongoDB job queue for document ingestion

- **Status:** Accepted
- **Date:** 2026-12-02
- **Supersedes:** ADR-002 (Async ingestion jobs as FastAPI background tasks)

## Context

SRS §3.5 requires the processing pipeline to be "asynchronous and queue-based". UC-06 requires each failing stage to be retried up to 3 times with exponential backoff, then the document marked as failed, and SRS-16 requires real-time status. ADR-002's FastAPI background tasks lose work on a crash and are not a queue. SRS §4.4 lets only the gateway talk to MongoDB and has the gateway call the AI service over internal HTTPS with a service key.

Hosting constraints (checked 2026-12-02):

- Render's free plan has no background workers: "Other service types don't support Free instances"; free web services spin down after 15 minutes without traffic and take about a minute to start; the cheapest paid instance is $7/month. ([Render free](https://render.com/docs/free), [pricing](https://render.com/pricing)) Whether one free web service may run two processes is not documented either way.
- Upstash Redis free tier: 500K commands per month; Upstash notes that BullMQ "accesses Redis regularly, even when there is no queue activity", so an idle BullMQ worker would consume the free allowance. ([pricing](https://upstash.com/pricing/redis), [BullMQ](https://upstash.com/docs/redis/integrations/bullmq))

## Decision

- A `jobs` collection in the existing MongoDB Atlas cluster (a 10th collection beyond Chapter 3's nine) holds queued work behind a `JobQueue` interface, so the storage can change without touching callers.
- **Claim:** atomic `findOneAndUpdate` of one job that is `queued` with `runAfter ≤ now`, or `running` with an expired lease; it sets `running`, a lease of 5 minutes, the worker id, and increments `attempts`. A heartbeat renews the lease every minute while a job runs.
- **Retries:** 4 attempts in total (1 + UC-06's 3 retries); the wait before attempt _n_ is 30 s × 2ⁿ, capped at 10 minutes. After the last attempt the job is `dead` (dead-letter) and the document is `failed` with a reason. Inside the AI service, each external call (download, embed, upsert) also retries 3 times at 1/2/4 s with timeouts.
- **Idempotency:** every ingestion attempt first deletes the document's existing vectors, so a retried or recovered job never duplicates data (also satisfies SRS-24 for reprocessing).
- **Worker:** a Node process in the gateway codebase with its own entrypoint (`npm run worker`), separate from the API process. It claims jobs and calls the AI service's `POST /internal/ingest`, which streams progress (`extracting`, `chunking`, `embedding`, `indexing`, `done`) as newline-delimited JSON; the worker turns each event into the SRS-16 status. The AI service receives a presigned GET URL for the PDF and never touches MongoDB or R2.
- **Hosting (development and Render free):** the worker runs as a second process next to the gateway API. Because it keeps its own entrypoint, it can move to a separate Render background worker later with no code change. The worker retries calls to the AI service while it wakes from a cold start.
- Abandoned-upload sweeping (ADR-008) runs as a periodic job on the same queue.

## Alternatives considered

- **FastAPI background tasks (ADR-002):** not durable, no retries, not a queue (SRS §3.5).
- **Redis + BullMQ on Upstash free:** idle polling exhausts the 500K monthly commands; adds a vendor.
- **A paid Render background worker:** cleanest isolation at $7/month; remains the upgrade path.
- **Python worker writing to MongoDB directly:** breaks SRS §4.4 (only the gateway talks to MongoDB) and adds a MongoDB driver to the AI service.

## Consequences

- On Render free, if the gateway's service spins down, the worker sleeps with it; queued jobs wait safely in MongoDB until the next request wakes it.
- Polling MongoDB for work (every 2 s when idle) is a small, constant load on Atlas M0.
- PyMuPDF (used by the AI service for extraction) is licensed **AGPL-3.0**. That is acceptable for this non-commercial FYP; **commercial use requires a commercial licence from Artifex or replacing PyMuPDF with a permissively licensed parser.**
- Pinecone's Starter plan allows 100 namespaces per index; with one namespace per workspace (SRS-11, SRS-23) the free tier supports at most 100 workspaces.
