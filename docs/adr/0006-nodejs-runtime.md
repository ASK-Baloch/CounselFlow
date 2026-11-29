# ADR-006: Node.js runtime

- **Status:** Accepted
- **Date:** 2026-11-29

## Context

The locked stack names Node.js 20, which reached end-of-life on 2026-04-30. Node 22 reaches EOL on 2027-04-30, before the FYP-2 final submission.

## Decision

Use Node.js 24 LTS (supported to April 2028). Pin it via `.nvmrc` (`24`) and `"engines": { "node": ">=24 <25" }` in the root `package.json`. CI uses Node 24.

## Alternatives considered

- Node 22 (EOL before submission).
- Node 26 (newer, less hosting coverage).

## Consequences

- Security-supported runtime for the whole project.
- Local development must also use Node 24 (via nvm or fnm), not 26, so local and CI match.
