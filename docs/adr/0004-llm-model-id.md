# ADR-004: LLM model ID

- **Status:** Superseded by [ADR-012](0012-llm-model-gpt-oss.md) on 2026-12-07. Groq retired `llama-3.3-70b-versatile` for free and developer tiers on 2026-08-16, and the live API returns `model_not_found`.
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
