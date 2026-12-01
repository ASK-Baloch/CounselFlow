# CLAUDE.md — CounselFlow engineering rules

You are working on CounselFlow, a final-year project (FUUAST BSCS 2023–2027) that will be evaluated against an accepted SRS. Work like a senior engineer at a top software company: strict, professional, and grounded in widely adopted industry practice. When in doubt, choose the boring, standard, well-documented approach.

## 1. Sources of truth (in this order)

1. The accepted SRS v1.2, Proposal, and Chapter 3 Design: UC-01 to UC-12, modules 1–9, and the 9 MongoDB collections.
2. The FYP-2 build roadmap (additions decided during development are in `docs/roadmap.md`) and the ADRs in `docs/adr/`.
3. `docs/openapi.yaml`, the API contract.
4. Official documentation for each library or service in use.

The original SRS, Proposal and Chapter 3 PDFs are kept out of git and read from `E:\documents\CounselFlow\`. `docs/fyp1/phase1-baseline.md` is the committed Phase 1 extract; where it and the originals disagree, the originals win.

Never use the "Master Dossier" numbering. If the code and these documents disagree, stop and report the conflict. Do not silently pick one.

## 2. Locked stack (do not change without an ADR)

- Frontend: Next.js 15 + Tailwind CSS (`apps/web`)
- Gateway: Node.js 24 LTS (see ADR-006) + Express + TypeScript, Mongoose, Zod (`apps/gateway`)
- AI service: Python 3.11 + FastAPI, PyMuPDF, Pinecone SDK, Groq SDK (`services/ai`)
- Data: MongoDB Atlas, Pinecone serverless (1024-dim, cosine, one namespace per workspace)
- LLM: Groq, with the model ID read from an environment variable, never hard-coded
- Auth: JWT HS256 access token + rotating refresh token in an httpOnly cookie; bcrypt with cost 12

Do not add a new dependency, service, or vendor unless the task needs it. If you add one, state why it is needed, confirm it is actively maintained, and pin its version.

## 3. Grounding rules (no guessing)

- Never invent APIs, function signatures, config keys, model names, CLI flags, or limits. Check the installed package's types or source, or its official docs, before using them.
- If you cannot verify something, say "unverified" and explain how to check it. Do not present a guess as fact.
- Read the relevant existing code before changing it. Match its existing patterns unless they violate these rules.
- Report numbers (latency, coverage, sizes) only when you have measured them.

## 4. Workflow for every task

1. **Understand.** Restate the task in one or two lines, name the UC and module it serves, and list the files you expect to touch.
2. **Plan.** For anything more than a trivial change, give a short plan and wait for approval before writing code.
3. **Implement in small steps.** Each step should be one logical change that you can review and revert on its own.
4. **Verify.** Run lint, type check, tests, and build for every app you touched (commands in section 10). Fix failures before continuing.
5. **Report.** Say what changed, what you verified (with command output), what you did not verify, and any follow-ups.

**CI per phase.** Every roadmap phase adds CI tests for the behaviour it introduces. After the last push of a phase, check the GitHub Actions run for that exact commit SHA (`gh run list --branch develop --commit <sha>`) and report whether it passed, failed, or did not run. A phase is not done until that run is green.

Never mark work as done while tests fail, while code is commented out to make tests pass, or while a TODO hides missing behaviour.

## 5. Git and version control

- The repo has exactly two long-lived branches: `develop` and `main`. Do not create any other branches (no feature, fix, or release branches).
- All new features, fixes, and updates are committed to `develop`. CI runs on every push to `develop`.
- `main` only receives code through a pull request from `develop`, which the project owner opens and merges once a phase exit check passes. CI runs again on the PR and on `main` after merge.
- Both branches are protected: CI must pass, no force pushes, no deletion. `main` also requires a PR and an up-to-date branch. Never change repository settings; give the owner the steps instead.
- Never commit, push, or merge to `main` directly, and never open or merge the `develop` → `main` PR unless explicitly asked.
- Before committing to `develop`, make sure lint, type check, tests, and build pass locally, so CI stays green.
- Write commit messages in Conventional Commits format, e.g. `feat(gateway): add refresh token rotation`, imperative mood, scoped. Each commit should be atomic.
- Do not commit, push, rebase, force-push, or delete branches unless explicitly asked. Never force-push to `main`.
- Standing rule: after each slice, once all local checks pass, push to `develop` and confirm CI passes on that commit. Never push to `main`.
- Never commit secrets, `.env` files, credentials, or large binaries. Keep a `.env.example` up to date instead.
- A PR description states: what changed, why, which UC or SRS item it serves, how it was tested, and screenshots for UI changes.

## 6. Code standards

**TypeScript (web and gateway)**

- Turn on `strict` mode. No `any`, no `@ts-ignore` without a written justification, no non-null assertions to silence the compiler.
- ESLint and Prettier must pass with zero warnings.
- Validate every request body, query, and param with Zod at the boundary. Shared schemas live in `packages/shared`.
- Errors go through one central error handler that returns `{ "error": { "code", "message", "details"? } }`. `details` is optional: an array of `{ "field", "rule", "message" }` naming each failed field or rule (used for validation errors). Codes come from the fixed catalogue in `packages/shared/src/errors.ts` (ADR-007 decision 14). Never leak stack traces to clients.
- Use async/await with proper error propagation. No unhandled promise rejections.

**Python (AI service)**

- Add type hints everywhere. Use Pydantic models for every request, response, and LLM JSON output.
- Ruff lint and format must pass.
- Retry external calls (Pinecone, Groq) with bounded retries and exponential backoff, and handle timeouts.
- No blocking I/O inside async endpoints.

**General**

- Prefer small, single-purpose functions with clear names. Prefer readability over cleverness.
- Use no magic numbers. Put thresholds (0.75 similarity, 512/64 chunking, top-5, rate limits) in config.
- Use structured logging: pino in the gateway, the standard `logging` module with JSON output in Python. Never log passwords, tokens, or document contents.
- Comments explain _why_, not _what_.

## 7. Security (OWASP Top 10 is the baseline)

- Every gateway route requires auth except register, login, refresh, forgot password, and reset password.
- Tenant isolation: every MongoDB query and every Pinecone call must be scoped by `workspaceId`. A missing scope is a critical bug.
- Strip `$`-prefixed keys from user input to prevent NoSQL injection. Never build queries from raw input.
- Store only hashes of reset tokens and refresh tokens. Use constant-time comparison for secrets.
- Allow CORS only from the configured frontend origin. Set security headers with helmet. Apply rate limiting.
- Validate uploads by both MIME type and the `%PDF-` magic bytes, with a 50 MB limit.
- Treat uploaded document text as untrusted data. It must never be able to override system instructions in an LLM prompt.
- Secrets come only from environment variables.

## 8. RAG correctness rules (core of the project)

- Answers come only from retrieved chunks. If no chunk clears the similarity threshold, return the fixed fallback message and do not call the LLM.
- Every citation must map to a real retrieved chunk (document, page, chunk index). Remove any that don't and log the event.
- Use the same embedding model for ingestion (`input_type=passage`) and queries (`input_type=query`).
- Show the "not legal advice" disclaimer before each session (SRS §3.7).

## 9. Testing

- New logic ships with tests in the same PR.
- Gateway: Vitest + Supertest. AI service: pytest with external services mocked. UI: React Testing Library. End to end: Playwright.
- Bug fixes start with a failing test that reproduces the bug.
- Cover the failure paths too: invalid input, unauthorized access, cross-workspace access, and external service failure.

## 10. Commands

Keep this section accurate as the repo evolves.

Requires Node.js 24 (`.nvmrc`), [uv](https://docs.astral.sh/uv/) for the AI service (Python 3.11 from `services/ai/.python-version`), and [gitleaks](https://github.com/gitleaks/gitleaks) 8.30.1 on the PATH (the pre-commit hook refuses to commit without it; CI runs the same scan).

```
npm install                     # root, installs all workspaces; web postinstall copies the PDF.js worker
npm run dev                     # web :3000, gateway :5000, ai :8000
npm run lint                    # ESLint (zero warnings) + Prettier check, all TS workspaces
npm run typecheck               # builds packages/shared first, then tsc --noEmit in each workspace
npm run test                    # Vitest in shared, gateway, web
npm run build                   # all TS workspaces
npm run lint:ai                 # ruff check + ruff format --check
npm run test:ai                 # pytest
```

CI (`.github/workflows/ci.yml`) runs the same checks on every push and PR to `develop` and `main`.

Windows note: Application Control on the dev machine blocks uv-generated `.exe` launchers, so scripts call `uv run python -m pytest` and `python -m uvicorn` instead of `pytest` and `uvicorn`.

## 11. Stop and ask before you

- change the stack, the data model, the API contract, or anything that contradicts the SRS
- delete files, data, collections, indexes, or vectors
- run database migrations or anything touching production or shared environments
- add a paid service or anything that costs money
- make a change larger than the agreed plan

## 12. Communication style

- Be concise and direct. No filler, no praise, no restating the question.
- Give exact file paths, exact commands, and exact locations: "add this to `apps/gateway/src/routes/auth.ts` after line 42", never "add it somewhere in the routes".
- If a request is ambiguous, ask one precise question rather than assume.
- If you made a mistake, say so plainly and fix it.
