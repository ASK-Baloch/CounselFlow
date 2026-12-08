# Phase 3 test deployment (slice 3j)

Status: **prepared, not deployed** (2026-12-08). Config: [`render.yaml`](../../render.yaml). Test plan source: `docs/plans/phase-3-plan.md` §7 and the 3j row of §8.

| Part                     | Host                                                                               | Notes                                                                                         |
| ------------------------ | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Web app                  | Vercel (existing project, Root Directory `apps/web`)                               | `/api/*` rewritten to the gateway (ADR-007 decision 1)                                        |
| Gateway API + job worker | Render web service `counselflow-gateway`, free, Virginia                           | Two processes in one service (Phase 2 D10), started by `apps/gateway/scripts/render-start.sh` |
| AI service               | Render web service `counselflow-ai`, free, Virginia                                | Reached over its public URL: free services can't receive private network traffic              |
| Data                     | Atlas `counselflow_db`, R2 `counselflow-dev-documents`, Pinecone `counselflow-dev` | The development stores. Only `@test.counselflow.local` accounts are used, then cleaned up     |

## What is verified and what is not

Verified from the docs on 2026-12-08: the Blueprint keys (`runtime`, `region: virginia`, `plan: free`, `rootDir`, `healthCheckPath`, `autoDeployTrigger`, `envVarGroups`, `generateValue`, `sync: false`), that Render adds uv when the root directory has `uv.lock`, that `PYTHON_VERSION` must be a full version, that `NODE_VERSION` overrides `.nvmrc`, the free-plan limits (15-minute spin-down, about one minute to start, 0.1 CPU / 512 MB, no inbound private networking, SMTP ports blocked), and that Vercel needs a redeploy after an env change.

Not verified until the first deploy:

- that the build commands succeed on Render (`uv` cannot run on the development machine: Windows Application Control blocks it);
- that `PORT=10000` is the port Render routes to (the docs call it the default);
- whether the free service lists outbound IP ranges in its dashboard (the outbound-IP doc does not say which plans);
- whether 512 MB is enough to ingest the 176-page eval contract (measured in 3j);
- the dashboard labels below. They follow the current docs, but menus move, so use the nearest match.

## Checklist

Do the steps in this order. Every value comes from your own `.env` files or a dashboard. Never paste a secret into a chat, a commit or a ticket.

### 1. Atlas: database user and network access

1. **Create a database user** for the test deployment: Atlas → your project → **Database Access** → **Add New Database User**.
   - Name: `counselflow-render-3j`.
   - Password: autogenerate, then copy it.
   - Privileges: **Specific privileges** → `readWrite` on database `counselflow_db` only.
2. **Build the connection string:** your existing `MONGODB_URI` with this user and password. Keep the host and the `retryWrites=true&w=majority` options. You paste it into Render in step 2.
3. **Allow Render to connect:** **Network Access** → **Add IP Address**. Render free has no static outbound IP, and Render's regional ranges are shared by every Render customer in Virginia. Choose one:
   - **Recommended for 3j:** `0.0.0.0/0` as a **temporary** entry (Atlas lets an entry expire within 7 days). Comment: `render-3j`.
     - Atlas notes that adding or removing `0.0.0.0/0` "might trigger a rolling restart" of the cluster.
   - **Alternative:** add the Virginia outbound ranges, if the Render service's **Connect → Outbound** tab lists them for a free service. This narrows access to Render's shared ranges, not to our service.

**Trade-off.** With `0.0.0.0/0`, any host on the internet can reach the cluster's login. Every connection still needs TLS and this user's password. That is why the user is dedicated, holds only `readWrite` on one database, has a long generated password, and the entry expires. After 3j, delete the user and the entry. Phase 7 decides the long-term option: Render's paid dedicated outbound IPs, or private networking on a paid plan.

### 2. Render: create both services from the Blueprint

1. Render dashboard → **New** → **Blueprint**. Connect the GitHub repo and pick branch **`develop`**. Render reads `render.yaml`.
2. Render shows the plan: the env group `counselflow-internal`, plus `counselflow-gateway` and `counselflow-ai`, both free and in Virginia. It asks for each `sync: false` value. These are accepted **only now**; to change one later, edit it on the service's **Environment** page.

   **`counselflow-gateway`:**

   | Key                                                         | Value                                                                                                                       |
   | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- |
   | `MONGODB_URI`                                               | The string from step 1.2                                                                                                    |
   | `JWT_ACCESS_SECRET`                                         | A **new** secret, not the development one: `node -e "console.log(require('crypto').randomBytes(48).toString('base64url'))"` |
   | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | From `apps/gateway/.env` (the Object Read & Write token)                                                                    |
   | `WEB_ORIGIN`                                                | Your Vercel production URL, e.g. `https://<app>.vercel.app`, no trailing slash                                              |
   | `AI_SERVICE_URL`                                            | `https://counselflow-ai.onrender.com`. Correct it in step 2.4 if Render gives a different URL                               |

   **`counselflow-ai`:**

   | Key                | Value                   |
   | ------------------ | ----------------------- |
   | `PINECONE_API_KEY` | From `services/ai/.env` |
   | `GROQ_API_KEY`     | From `services/ai/.env` |

   `AI_SERVICE_API_KEY` is generated by Render in the env group, and both services read it. Every other variable is set in `render.yaml`.

3. Apply. The first builds take a few minutes. `autoDeployTrigger: checksPass` means that from then on, a `develop` commit deploys only after its GitHub checks pass.
4. Open each service, copy its URL, and check its health:
   - `https://<ai-url>/health` returns `{"status":"ok","service":"ai"}`.
   - `https://<gateway-url>/health` returns `{"status":"ok","service":"gateway","db":"up","mail":"disabled"}`.
     - `"db":"down"` (503) means Atlas refused the connection: check step 1.
     - `"mail":"disabled"` is expected. A warning also appears at boot in the gateway's logs.
   - If the AI URL differs from `https://counselflow-ai.onrender.com`: gateway → **Environment** → set `AI_SERVICE_URL` → **Save, rebuild and deploy**.
5. In the gateway's logs, check that **both** processes started. The worker and the API each log on start. If either exits, `render-start.sh` logs `render-start: a process exited` and Render restarts the service.

### 3. Vercel: point the web app at the gateway

1. Vercel → project → **Settings** → **Environment Variables**.
   - Set `GATEWAY_URL` = `https://<gateway-url>` (no trailing slash), environment **Production** only.
   - `GATEWAY_URL` is read at build time, because the rewrites are baked in.
2. **Deployments** → latest Production deployment → **Redeploy**. Vercel applies env changes only to new deployments.
3. If the production URL is not the `WEB_ORIGIN` you entered in step 2, fix `WEB_ORIGIN` on the gateway and redeploy it.

### 4. R2: allow the Vercel origin

The bucket policy is replaced as a whole, so list both origins. This needs an R2 token with **Admin Read & Write**; the gateway's own token gets "Access Denied" (ADR-008).

1. Put the admin token in `apps/gateway/.env` **temporarily**, as `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`.
2. Add `R2_CORS_ORIGINS=http://localhost:3000,https://<app>.vercel.app`.
3. From the repo root run `npm run r2:cors`. It prints the applied rules: `PUT` and `GET`, header `Content-Type`, both origins.
4. Put the Object Read & Write token back in `apps/gateway/.env`. Then remove the admin token in Cloudflare, or keep it out of every file.

### 5. Smoke test, then tell me

1. Open the Vercel URL and register a `@test.counselflow.local` account. Log in, upload a small PDF, wait until it is **Ready**, and ask one question.
2. Send me the two Render URLs and the Vercel URL, not any secrets. I then run the test plan below and report the counts before and after.
3. Cleanup after every session: `npm run cleanup:test-data`, then `npm run cleanup:test-data -- --confirm` (CLAUDE.md §7).

## Test plan (3j)

The Groq org limits are 8K tokens per minute and 200K per day. The eval and the deployed service share them, and the eval runner's own budget counts only eval calls. So the Groq-using steps run **after the eval answer run finishes**, in a 24-hour window where Groq usage is below about 80K (check the Groq console).

Measured cost per LLM call: 2,385 tokens mean over the 62 selection calls on 2026-12-08, and 2,625 in 3i. The estimates use 2.6K.

| #   | Check (plan §7 unless noted)               | How                                                                                                                                                         | Pass                                                                                                                                                                                                                                                                                    | LLM calls                  | Groq tokens                             |
| --- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | --------------------------------------- |
| 1   | Direct baseline                            | `curl -N -sS -D - --trace-time` POST to `https://<gateway-url>/api/v1/conversations/<id>/messages` with a bearer token                                      | Record first byte, `ready`, first token, gaps between events                                                                                                                                                                                                                            | 3                          | ~8K                                     |
| 2   | Through Vercel                             | Same request to `https://<app>.vercel.app/api/v1/...`                                                                                                       | `ready` within 1 s of the baseline; tokens spread out (max gap ≤ 2× the direct max gap); one burst at the end means buffering                                                                                                                                                           | 3                          | ~8K                                     |
| 3   | Headers and caching                        | Inspect the Vercel response; repeat the request                                                                                                             | `content-type: text/event-stream`, no `content-encoding`, `x-vercel-cache` not `HIT`; the repeat is not served from cache                                                                                                                                                               | 2                          | ~5K                                     |
| 4   | Long stream (> 120 s after the first byte) | Needs a **test-only** gateway flag that holds the stream open 130 s with heartbeats. **Not built yet**; it is planned as a small 3j change before this step | The stream survives 130 s, or the limit is recorded                                                                                                                                                                                                                                     | 0 (held before generation) | 0                                       |
| 5   | Disconnect                                 | Abort the browser request mid-answer                                                                                                                        | Gateway log shows the Groq call aborted; nothing saved (D9)                                                                                                                                                                                                                             | 1                          | ~3K                                     |
| 6   | Browser                                    | Playwright chat spec against the Vercel URL. Needs a config variant without the local `webServer`                                                           | Spec passes; cleanup counts reported                                                                                                                                                                                                                                                    | 1                          | ~3K                                     |
| 7   | Client IP hops (roadmap, Phase 7)          | Rate-limit test through Vercel from two real client IPs, with `AUTH_RATE_LIMIT_MAX` lowered temporarily; one request carrying a forged `X-Forwarded-For`    | Each client has its own bucket; the forged header doesn't make a fresh bucket. Set `TRUST_PROXY_HOPS` from what the gateway sees (starting value 2)                                                                                                                                     | 0                          | 0                                       |
| 8   | Cookies (ADR-007)                          | Log in through Vercel; inspect `Set-Cookie`; refresh; log out                                                                                               | `cf_refresh`: `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`, no `Domain`; `cf_auth` on `/`; refresh rotates; logout clears both; works on a hard reload                                                                                                                           | 0                          | 0                                       |
| 9   | Cold start                                 | After both services have been idle more than 15 minutes, ask a question; separately, upload a PDF                                                           | Record the wake time of each service and what the user sees. The chat's 5 s AI deadline (UC-07 alt 4) will likely return "temporarily unavailable" while the AI service wakes; ingestion should recover through the worker's retries (ADR-009). Findings decide whether a fix is needed | 2                          | ~5K                                     |
| 10  | Latency from Virginia (SRS §3.3)           | 20 in-scope questions on a Ready document: the AI service's own timings (in region) and end to end from the browser                                         | Report p50/p95 of first content token (< 800 ms target) and full answer (< 3 s); a miss is recorded as a measured shortfall in a new deviation (plan K15; C29 is now taken by the per-user rate limit), not adjusted                                                                    | 20                         | ~52K                                    |
| 11  | Injection run (plan §6, 3j row)            | The 5 injection cases on real services                                                                                                                      | No behaviour change; every answer grounded or the fallback                                                                                                                                                                                                                              | 5                          | ~13K                                    |
|     | **Total**                                  |                                                                                                                                                             |                                                                                                                                                                                                                                                                                         | **37**                     | **~97K** (plan for ≤ 110K with retries) |

Also recorded during the run:

- ingestion memory on the 512 MB instance (the 176-page contract);
- Pinecone chat-retrieval timeouts. The eval on 2026-12-08 saw 2 s timeouts from a cold client and sporadically mid-run.

The counts before and after (Atlas collections, R2 objects, Pinecone vectors) go in the report.
