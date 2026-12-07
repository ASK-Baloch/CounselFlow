# ADR-001: File storage

- **Status:** Superseded by ADR-008 (Cloudflare R2), 2026-12-02
- **Date:** 2026-11-29

## Context

The SRS requires storing uploaded PDFs (up to 50 MB) and purging them on delete. The accepted stack names no file store.

## Decision

Store PDFs in MongoDB GridFS on the existing Atlas cluster.

## Alternatives considered

- S3-compatible object storage (Cloudflare R2, AWS S3).

## Consequences

- No new vendor outside the accepted stack.
- Atlas M0 has a 512 MB total limit, so the demo corpus must stay small.
- Move to object storage if the limit is reached.
