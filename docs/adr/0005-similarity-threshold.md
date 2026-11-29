# ADR-005: Similarity threshold

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

The SRS sets a 0.75 cosine similarity gate. Score ranges depend on the embedding model.

## Decision

Start at 0.75, configurable via env. Calibrate in Phase 3 against the eval set (~60 questions, 15 out-of-scope) and record precision, recall and fallback rate.

## Alternatives considered

- Keep 0.75 fixed without calibration.

## Consequences

- The final value may differ from 0.75; the report documents the measured justification.
