# ADR-002: Async ingestion jobs

- **Status:** Superseded by ADR-009 (durable MongoDB job queue), 2026-12-02
- **Date:** 2026-11-29

## Context

The SRS requires upload to return 202 immediately and process the PDF asynchronously (Uploaded → Extracting → Preprocessing → Chunking → Generating Embeddings → Indexing → Ready). The accepted stack has no message queue.

## Decision

Use FastAPI background tasks. Status is persisted in `documents.status` in MongoDB. On service startup, re-queue any document stuck in an in-progress status.

## Alternatives considered

- Redis + Celery/RQ worker queue.

## Consequences

- No extra infrastructure.
- Jobs don't survive a crash mid-run without the startup re-queue.
- Not horizontally scalable. This is acceptable for FYP load; a queue is the upgrade path.
