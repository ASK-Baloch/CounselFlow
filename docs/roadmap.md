# FYP-2 build roadmap: additions

The FYP-2 build roadmap is maintained by the project owner. This file records items added to it during development, so they are tracked in git next to the code. Each entry names the phase it belongs to and where it was decided.

## Phase 1f: frontend authentication

- **Serialise token refresh across browser tabs.** Use the Web Locks API (`navigator.locks.request`) so only one tab calls `POST /api/v1/auth/refresh` at a time; other tabs wait for the lock and then use the rotated cookie instead of presenting the old one. The server keeps strict reuse detection (ADR-007 decision 3), so without this, two tabs refreshing at once would log the user out. Decided 2026-12-01.

## Phase 7: deployment

- **Measure the client-IP chain and set `TRUST_PROXY_HOPS`.** Measured locally in slice 1f (2026-12-01) through the Next.js `/api` proxy with `AUTH_RATE_LIMIT_MAX=3`: with `TRUST_PROXY_HOPS=1` the 4th login from one client returned 429, and a request carrying a client-supplied `X-Forwarded-For` got a fresh bucket (self-hosted Next keeps a client's header, so it can be spoofed); with `TRUST_PROXY_HOPS=0` the forwarded header was ignored, so every client behind a proxy would share one bucket. On the real deployment (Vercel → Render → gateway), repeat the rate-limit test from two real client IPs, set the hop count from what the gateway actually sees (likely 2), and confirm Vercel overwrites a client-supplied `X-Forwarded-For`. Until then the global 100-per-15-minutes limit (SRS §3.4) is not trustworthy in production.

- **Render region: Virginia (US East).** Every Render service (gateway, worker, AI service) for the Phase 3 test deployment and for Phase 7 runs in Virginia (US East), the same region as the Pinecone index (aws us-east-1) and MongoDB Atlas, so retrieval and database calls stay in-region. Owner decision 2026-12-08.

- **Share the chat limits across gateway instances.** "One open answer per user" and the per-user question rate are held in each gateway process's memory (ADR-010 amendment), which is correct only with a single instance (Render free = 1). Before running more than one instance, move the open-answer check to a MongoDB lock with a TTL (unique `userId`, TTL on `expiresAt` just above `CHAT_STREAM_MAX_SECONDS`) and the rate limit to a shared store. Decided 2026-12-08.

- **Re-run the chat streaming checks on the production deployment.** The Phase 3 test deployment (Render free + Vercel) runs the SSE checks in `docs/plans/phase-3-plan.md` §7: no buffering or caching through the Vercel rewrite, behaviour after the first byte, and abort on disconnect. Repeat them on the final hosts, and apply the Route Handler fallback (plan D18) if a host buffers. Decided 2026-12-07.

- **Production email through an HTTP mail API.** Render free blocks outbound SMTP (ports 25, 465 and 587), so UC-04's reset email needs an HTTP email API, for example Resend or Postmark on a free tier; choose and approve it in Phase 7 (new vendor, CLAUDE.md §2 and §11). Until then the Phase 3 test deployment runs with `MAIL_TRANSPORT=disabled`: forgot-password still answers 202 with the generic message, nothing is sent, the gateway warns at boot and `/health` reports `"mail": "disabled"`. Decided 2026-12-08.

- **Groq limits for the final demo.** The org limits for `openai/gpt-oss-120b` are 30 RPM, 1K RPD, 8K TPM and 200K TPD (ADR-012), about one question per minute at the measured tokens per question. Before the evaluation demo, decide with these numbers whether the free tier is enough; a paid Groq tier needs the owner's approval (CLAUDE.md §11). Decided 2026-12-07.

## Phase 2: documents and ingestion

- **Workspace-scope plugin on every tenant collection from day one.** Apply `workspaceScopedPlugin` (`apps/gateway/src/db/workspaceScopedPlugin.ts`) to `documents`, `risk_flags`, `conversations`, `messages` and `audit_logs` in the same commit that creates each model, so any query without `workspaceId` throws (SRS §3.4). Add each collection to the index-registry and cross-workspace tests at the same time. Decided 2026-12-01.

- **Upgrade pdfjs-dist from 4.x to the current major with the viewer rework.** Dependabot PR #10 (4.10.38 → 6.5.438) failed the type check: `PDFCanvasPage.tsx` passes `canvasContext` to `page.render()`, which the newer API replaced. Update the render call and the copied worker (`apps/web/scripts/setup-pdf-worker.mjs`) together, and verify the viewer with a real PDF. Major updates are ignored in `.github/dependabot.yml` until then. Decided 2026-12-02. **Done in Phase 3 slice 3a (2026-12-07):** pinned to 6.5.438 (above the CVE-2026-16633 fix in 6.2.108), render call uses `canvas`, worker copy updated, Dependabot ignore removed.

## Phase 6: administration

- **Delete the Pinecone namespace with the workspace.** Namespaces follow the workspace lifecycle (ADR-009, SRS-11): document deletion keeps the namespace; workspace deletion must remove the namespace (`delete_namespace`) along with the workspace's documents, R2 objects and jobs. Decided 2026-12-05.

- **Revoke sessions immediately when access is withdrawn.** Blocking a user (`users.status = blocked`) must revoke all of that user's sessions, and deactivating a workspace (`workspaces.isActive = false`) must revoke the sessions of every user in it, so access ends at once rather than when the current access token expires (up to 15 minutes). Login and refresh already refuse blocked users and inactive workspaces (slice 1c). Decided 2026-12-01.
