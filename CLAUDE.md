# CLAUDE.md — CounselFlow engineering rules

You are working on CounselFlow, a final-year project (FUUAST BSCS 2023–2027) that will be evaluated against an accepted SRS. Work like a senior engineer at a top software company: strict, professional, and grounded in widely adopted industry practice. When in doubt, choose the boring, standard, well-documented approach.

## 1. Sources of truth (in this order)

1. The accepted SRS v1.2, Proposal, and Chapter 3 Design: UC-01 to UC-12, modules 1–9, and the 9 MongoDB collections (plus `jobs`, added in Phase 2: deviation C18).
2. The FYP-2 build roadmap (additions decided during development are in `docs/roadmap.md`) and the ADRs in `docs/adr/`.
3. `docs/openapi.yaml`, the API contract.
4. Official documentation for each library or service in use.

The original SRS, Proposal and Chapter 3 PDFs are kept out of git and read from `E:\documents\CounselFlow\`. `docs/fyp1/phase1-baseline.md` is the committed Phase 1 extract; where it and the originals disagree, the originals win.

Never use the "Master Dossier" numbering. If the code and these documents disagree, stop and report the conflict. Do not silently pick one.

**Where decisions live.** Decisions must be recorded in the repo, never only in conversation or notes:

- `docs/adr/` — architecture decisions (ADR-007 holds the Phase 1 auth/session decisions 1–23).
- `docs/deviations.md` — every place the code departs from the SRS or Chapter 3 (C1–C29 so far).
- `docs/fyp1/phase1-baseline.md`, `docs/fyp1/phase2-baseline.md` — per-phase requirements extracts and approved conflict resolutions.
- `docs/plans/` — phase plans; a plan marked DRAFT is not approved yet.
- `docs/roadmap.md` — items added to the roadmap during development, by phase.
- `docs/openapi.yaml` — the API contract; `docs/security/accepted-risks.md` — accepted risks.

**Project status (update at each phase change).** Phase 0 and Phase 1 (auth, workspaces, roles; UC-01..UC-04) are complete and merged to `main` (`c974cff`, 2026-12-02). Phase 2 (documents and ingestion; UC-05, UC-06) is complete and merged to `main` (`4791e46`, PR #19, 2026-12-07). Phase 3 (grounded RAG chat; UC-07) is in progress: plan `docs/plans/phase-3-plan.md` (DRAFT until approved).

## 2. Locked stack (do not change without an ADR)

- Frontend: Next.js 15 + Tailwind CSS (`apps/web`)
- Gateway: Node.js 24 LTS (see ADR-006) + Express + TypeScript, Mongoose, Zod (`apps/gateway`)
- AI service: Python 3.11 + FastAPI, PyMuPDF, Pinecone SDK, Groq SDK (`services/ai`)
- Data: MongoDB Atlas, Pinecone serverless (1024-dim, cosine, one namespace per workspace)
- LLM: Groq, with the model ID read from an environment variable, never hard-coded
- Auth: JWT HS256 access token + rotating refresh token in an httpOnly cookie; bcrypt with cost 12
- File storage: Cloudflare R2, private bucket, browser upload via presigned PUT, reads via short-lived presigned GET (ADR-008, supersedes ADR-001)
- Job queue: durable MongoDB-backed queue (`jobs` collection) with leases, backoff retries and dead-letter; the worker is a separate process with its own entrypoint (`npm run worker`) (ADR-009, supersedes ADR-002)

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
- Intended protection: CI must pass, no force pushes, no deletion on both branches; `main` also requires a PR and an up-to-date branch. **As of 2026-12-02 neither branch has protection configured on GitHub** (no classic rules, no rulesets), so these rules are enforced by discipline only. Never change repository settings; give the owner the steps instead.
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
- Secrets come only from environment variables. Never print a secret: inspect `.env` files by key names only, and check URIs/keys with yes/no tests.
- Manual tests against shared services (Atlas, R2, Pinecone) may create data only with emails ending `@test.counselflow.local`, must delete everything they created afterwards, and must report collection/object/vector counts before and after. Clean up with `npm run cleanup:test-data` (dry run, then `-- --confirm`) after every manual and deployment run.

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
npm run dev                     # web :3000, gateway :5000, job worker, ai :8000
npm run lint                    # ESLint (zero warnings) + Prettier check, all TS workspaces
npm run typecheck               # builds packages/shared first, then tsc --noEmit in each workspace
npm run test                    # Vitest in shared, gateway, web
npm run build                   # all TS workspaces
npm run lint:ai                 # ruff check + ruff format --check
npm run setup:ai                # fetch + checksum the tiktoken vocabulary (required before dev:ai/test:ai; no runtime downloads)
npm run test:ai                 # pytest
npm run ai:index                # create the Pinecone index if missing (idempotent; shared environment)
npm run test:e2e                # Playwright: real web + gateway on an in-memory MongoDB
npm run seed:demo               # demo workspace + admin; needs SEED_DEMO_PASSWORD (15+ chars) in apps/gateway/.env
npm run worker                  # build, then run the job worker alone (ADR-009); dev uses dev:worker
npm run r2:cors                 # set the R2 bucket CORS policy; needs an admin-scoped R2 token (ADR-008)
npm run cleanup:test-data       # dry run: lists test-only workspaces (@test.counselflow.local) and their data
npm run cleanup:test-data -- --confirm   # deletes them: Pinecone namespace, R2 prefix, all MongoDB records
```

CI (`.github/workflows/ci.yml`) runs the same checks on every push and PR to `develop` and `main`: Node (lint, typecheck, test, build), E2E (Playwright), AI service (ruff, pytest) and Secret scan (gitleaks).

**Local setup.** Run `npm run setup:ai` once (the AI service refuses to start without the tokenizer file). Copy `apps/gateway/.env.example` → `apps/gateway/.env` and `apps/web/.env.example` → `apps/web/.env.local` (`GATEWAY_URL=http://localhost:5000`). `GATEWAY_URL` is read when the web server starts (rewrites), so restart `npm run dev` after changing it.

**Vercel.** The project's Root Directory is `apps/web`; Vercel runs `npm install` inside that workspace, which installs only `apps/web`'s own dependency tree. Anything the web build needs (e.g. `typescript`, `@types/node`) must be declared in `apps/web/package.json`, not only at the root. `GATEWAY_URL` must be set in Vercel at build time; without it every `/api` call returns 503. Check the Vercel status on each `develop` push, not only GitHub CI.

**Tooling notes for Claude on this machine.**

- Windows Application Control blocks uv-generated `.exe` launchers, so scripts call `uv run python -m pytest` and `python -m uvicorn`. Since 2026-12-04 it also blocks `services/ai/.venv/Scripts/python.exe`, so `uv run` fails locally; run the uv-managed base interpreter instead, from `services/ai` with `PYTHONPATH=.venv\Lib\site-packages;.` (path from the `home` line of `.venv/pyvenv.cfg`), e.g. `<base>\python.exe -m pytest`. CI is unaffected.
- Node 24 comes from fnm, which the tool shells do not load automatically: start every PowerShell command with `. $PROFILE` (the profile runs `fnm env --use-on-cd --version-file-strategy=recursive`) and run Node commands from the repo root. Confirm with `node -v`.
- Prefer the PowerShell tool; the Bash tool's environment is stale (no fnm) and has dropped output.
- PowerShell 5.1 splits native arguments at embedded double quotes: write commit messages and PR bodies to a file (with the Write tool: `Set-Content -Encoding utf8` adds a BOM that ends up in the commit subject) and pass `git commit -F <file>` / `gh pr create --body-file <file>`.
- After stopping dev servers, check ports 3000/5000/8000 and stop leftover processes (including uvicorn's reload worker).
- Never run `next build`, `npm run build`, `npm run test:e2e`, or anything else that writes `apps/web/.next` while a dev server may be running (check port 3000 first): it overwrites the dev server's `.next` and the running app starts returning 500. Rely on CI for the web build, or ask the owner first.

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
