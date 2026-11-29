# ADR-004: LLM model ID

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

The SRS specifies Llama 3 via Groq. Groq retires models over time.

## Decision

Use `llama-3.3-70b-versatile`, read from the env var `GROQ_MODEL`, never hard-coded.

## Alternatives considered

- `openai/gpt-oss-120b` (Groq production model) as fallback.

## Consequences

- A model retirement is fixed by changing one env var and re-running the RAG eval set.
- Verify the model is listed as production on Groq's models page before each demo.
