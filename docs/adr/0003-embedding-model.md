# ADR-003: Embedding model

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

The SRS specifies a 1024-dim Pinecone index with cosine similarity; chunks are 512 tokens.

## Decision

Use Pinecone Inference `llama-text-embed-v2` at 1024 dimensions, with `input_type=passage` for ingestion and `input_type=query` for queries.

## Alternatives considered

- `multilingual-e5-large` (also 1024-dim, but 507-token input limit).

## Consequences

- No separate embedding vendor.
- The 2,048-token input limit fits 512-token chunks.
- The same model must be used for ingestion and query.
