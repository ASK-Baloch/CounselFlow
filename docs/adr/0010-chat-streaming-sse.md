# ADR-010: Chat streaming over Server-Sent Events through the `/api` proxy

- **Status:** Accepted
- **Date:** 2026-12-07
- **Deviation:** C26 (SRS §4.4 lists HTTPS / WSS with WebSocket frames between client and gateway)

## Context

SRS-28 requires the answer to be streamed to the chat as it is generated, and SD 03 (Figure 3.11) shows tokens flowing from Groq through the AI service and gateway to the UI. SRS §4.4 names WSS for the client–gateway path.

The browser reaches the gateway only through the Next.js rewrite `/api/:path*` (ADR-007 decision 1), so the auth cookies stay first-party. On Vercel that rewrite is an external rewrite. The stream only flows one way: the server sends answer tokens. The question is a single POST.

Vercel's limits page, "Proxied request timeout" (https://vercel.com/docs/limits), says:

> "The amount of time (in seconds) that a proxied request (`rewrites` or `routes` with an external destination) is allowed to process an HTTP request. The maximum timeout is 120 seconds (2 minutes). If the external server does not reply until the maximum timeout is reached, an error with the message `ROUTER_EXTERNAL_TARGET_ERROR` will be returned."

Vercel's rewrites page (https://vercel.com/docs/rewrites, "Caching rewrites to external origins") says:

> "Vercel honors `cache-control`, `CDN-Cache-Control`, and `Vercel-CDN-Cache-Control` headers from upstream servers on external rewrites."

That behaviour is on by default for projects created on or after 6 April 2026. Neither page says whether external rewrites stream or buffer a response, or whether there is a limit after the first byte (checked 2026-12-07).

## Decision

1. **Browser → gateway.** The browser POSTs `/api/v1/conversations/{id}/messages`, reads `text/event-stream` with `fetch` and a stream reader, and keeps using the in-memory bearer token. `EventSource` is not used: it cannot POST or send an `Authorization` header.
2. **Gateway → AI service.** The AI service streams NDJSON events to the gateway (`POST /internal/chat`, `X-Service-Key`), the same pattern as `/internal/ingest`. The gateway re-emits them as SSE events.
3. **First byte.** The gateway sends the headers and a `ready` event as soon as the request is validated and authorised, before retrieval or generation starts. This keeps the time to first byte well under Vercel's 120 s.
4. **Headers.** The response carries `Content-Type: text/event-stream`, `Cache-Control: no-cache, no-store, no-transform` and `X-Accel-Buffering: no`. No compression is applied to the stream.
5. **Heartbeat and cap.** An SSE comment line is sent every `CHAT_HEARTBEAT_SECONDS` (default 15). The whole stream is capped at `CHAT_STREAM_MAX_SECONDS` (default 60) and then ends with an `error` event. The defaults are config, not literals.
6. **Disconnects.** When the client disconnects, the gateway aborts the AI-service request, the AI service aborts the Groq call, and nothing is saved.
7. **Verification.** Whether Vercel buffers the proxied stream is verified on the Phase 3 test deployment (plan §7). That deployment runs the gateway and AI service on Render's free tier and the web app on Vercel. If the stream is buffered or cached, a Next.js Route Handler streaming proxy replaces the rewrite for this one path (plan D18). It keeps first-party cookies.

## Amendment (2026-12-08): one open answer per user is per process

The gateway allows one open answer stream per user (plan D12; 409 `CHAT_IN_PROGRESS`). That check is an in-memory set in the gateway process, so it is correct only while one gateway instance runs. That holds for the Phase 3 test deployment, where Render's free tier runs a single instance. With more than one instance, a user could open one stream per instance.

Scaling fix (roadmap, Phase 7): a MongoDB lock with a TTL. Acquire it by inserting `{ userId, expiresAt }` into a collection with a unique index on `userId` and a TTL index on `expiresAt` set just above `CHAT_STREAM_MAX_SECONDS`, and release it when the stream ends. The TTL frees a lock held by a crashed instance. The per-user question rate limit (`express-rate-limit`, in-memory store) has the same per-process scope and would move to a shared store at the same time.

## Amendment (2026-12-08): chat retrieval fails within 5 seconds

In the 3i eval, one question waited 82.7 s: the question's embed call failed with connection errors and then a 30 s timeout. These are the ingestion retry settings (deviation C20), which are too slow for UC-07 alt 4.

- **Chat calls.** In the AI service, the question's embed call and the document search each get `CHAT_RETRIEVAL_TIMEOUT_SECONDS` (default 2) per attempt and one retry after `CHAT_RETRIEVAL_RETRY_DELAYS_SECONDS` (default `[0.25]`).
  - Each attempt is bounded with `asyncio.wait_for`, because the Pinecone SDK's `embed` takes no per-call timeout. A timed-out attempt counts as transient.
- **Deadline.** The whole retrieval, including the index lookup on first use, also runs under `CHAT_RETRIEVAL_DEADLINE_SECONDS` (default 4.5). When it passes, the stream ends with the UC-07 `error` event (`SERVICE_UNAVAILABLE`) and nothing is saved.
- **Ingestion is unchanged.** Passage embeds, upserts and deletes keep `EXTERNAL_TIMEOUT_SECONDS` (30) and `EXTERNAL_RETRY_DELAYS_SECONDS` (`[1, 2, 4]`).

## Alternatives considered

- **WebSockets (as SRS §4.4 states).** The stream only flows one way, so a socket adds a connection protocol, its own auth handshake, reconnection logic and a separate path past the `/api` rewrite, for no benefit here. Vercel rewrites are documented for HTTP requests. Nothing in the docs covers WebSocket upgrades through an external rewrite.
- **Calling the gateway directly from the browser for this endpoint.** This breaks ADR-007 decision 1 (first-party cookies, a single origin) and needs CORS with credentials.
- **Long polling.** It adds latency per token batch and fails SRS-28's real-time display.

## Consequences

- One protocol (HTTPS) carries every client–gateway call, including the stream. Recorded as deviation C26.
- The 120 s proxied-request limit applies to the first byte, which the immediate `ready` event meets. Behaviour after the first byte is not documented. The plan §7 test measures it.
- The SSE event schema is part of the API contract (`docs/openapi.yaml`) and of `packages/shared`.
