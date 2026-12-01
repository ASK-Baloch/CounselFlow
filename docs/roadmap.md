# FYP-2 build roadmap: additions

The FYP-2 build roadmap is maintained by the project owner. This file records items added to it during development, so they are tracked in git next to the code. Each entry names the phase it belongs to and where it was decided.

## Phase 1f: frontend authentication

- **Serialise token refresh across browser tabs.** Use the Web Locks API (`navigator.locks.request`) so only one tab calls `POST /api/v1/auth/refresh` at a time; other tabs wait for the lock and then use the rotated cookie instead of presenting the old one. The server keeps strict reuse detection (ADR-007 decision 3), so without this, two tabs refreshing at once would log the user out. Decided 2026-12-01.

## Phase 7: deployment

- **Measure the client-IP chain and set `TRUST_PROXY_HOPS`.** Measured locally in slice 1f (2026-12-01) through the Next.js `/api` proxy with `AUTH_RATE_LIMIT_MAX=3`: with `TRUST_PROXY_HOPS=1` the 4th login from one client returned 429, and a request carrying a client-supplied `X-Forwarded-For` got a fresh bucket (self-hosted Next keeps a client's header, so it can be spoofed); with `TRUST_PROXY_HOPS=0` the forwarded header was ignored, so every client behind a proxy would share one bucket. On the real deployment (Vercel → Render → gateway), repeat the rate-limit test from two real client IPs, set the hop count from what the gateway actually sees (likely 2), and confirm Vercel overwrites a client-supplied `X-Forwarded-For`. Until then the global 100-per-15-minutes limit (SRS §3.4) is not trustworthy in production.

## Phase 2: documents and ingestion

- **Workspace-scope plugin on every tenant collection from day one.** Apply `workspaceScopedPlugin` (`apps/gateway/src/db/workspaceScopedPlugin.ts`) to `documents`, `risk_flags`, `conversations`, `messages` and `audit_logs` in the same commit that creates each model, so any query without `workspaceId` throws (SRS §3.4). Add each collection to the index-registry and cross-workspace tests at the same time. Decided 2026-12-01.

## Phase 6: administration

- **Revoke sessions immediately when access is withdrawn.** Blocking a user (`users.status = blocked`) must revoke all of that user's sessions, and deactivating a workspace (`workspaces.isActive = false`) must revoke the sessions of every user in it, so access ends at once rather than when the current access token expires (up to 15 minutes). Login and refresh already refuse blocked users and inactive workspaces (slice 1c). Decided 2026-12-01.
