# Phase 3 test deployment (slice 3j)

Status: **prepared, not deployed** (2026-12-08; revised 2026-12-09). Config: [`render.yaml`](../../render.yaml). Test plan source: `docs/plans/phase-3-plan.md` §7 and the 3j row of §8.

| Part                     | Host                                                                               | Notes                                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| Web app                  | Vercel (existing project, Root Directory `apps/web`), **`develop` Preview**        | Production builds from `main`, which has no Phase 3 code. `/api/*` is rewritten to the gateway (ADR-007 decision 1) |
| Gateway API + job worker | Render web service `counselflow-gateway`, free, Virginia                           | Two processes in one service (Phase 2 D10), started by `apps/gateway/scripts/render-start.sh`                       |
| AI service               | Render web service `counselflow-ai`, free, Virginia                                | Reached over its public URL: free services can't receive private network traffic                                    |
| Data                     | Atlas `counselflow_db`, R2 `counselflow-dev-documents`, Pinecone `counselflow-dev` | The development stores. Only `@test.counselflow.local` accounts are used, then cleaned up                           |

**The web URL for 3j** is the `develop` branch URL: `https://<project>-git-develop-<scope>.vercel.app`. Vercel keeps it pointing at the latest `develop` deployment ("won't change if you push new commits"). Copy the exact value from the project's **Deployments** page. Below it is called `<preview-url>`.

## What is verified and what is not

Verified from the docs on 2026-12-08: the Blueprint keys (`runtime`, `region: virginia`, `plan: free`, `rootDir`, `healthCheckPath`, `autoDeployTrigger`, `envVarGroups`, `generateValue`, `sync: false`), that Render adds uv when the root directory has `uv.lock`, that `PYTHON_VERSION` must be a full version, that `NODE_VERSION` overrides `.nvmrc`, the free-plan limits (15-minute spin-down, about one minute to start, 0.1 CPU / 512 MB, no inbound private networking, SMTP ports blocked), and that Vercel needs a redeploy after an env change.

Verified from the Vercel docs on 2026-12-09 (deployment-protection, protection-bypass-automation, vercel-authentication, generated-urls, environment-variables):

- New projects default to **Standard Protection** with Vercel Authentication: it "protects all domains except production domains", so the `develop` branch URL is protected. Visitors without access get a Vercel login redirect, and protection applies to "all requests, including those to Routing Middleware".
- **Protection Bypass for Automation** is on all plans. A project can have several secrets; each bypasses protection "on all deployments in a project until the secret is revoked". It is sent as the `x-vercel-protection-bypass` header. Adding `x-vercel-set-bypass-cookie: true` sets the bypass as a cookie through a redirect, for follow-up requests. It does not change which deployments are protected.
- A Preview variable can apply to all non-production branches or to one specific branch. A branch-specific value overrides the general Preview value. Env changes apply only to new deployments.

Verified locally on 2026-12-09: with `tsx --env-file-if-exists=.env` (how `npm run r2:cors` loads its env), a variable set in the PowerShell session wins over the same key in `.env`.

Not verified until the first deploy:

- that the build commands succeed on Render (`uv` cannot run on the development machine: Windows Application Control blocks it);
- that `PORT=10000` is the port Render routes to (the docs call it the default);
- whether the free service lists outbound IP ranges in its dashboard (the outbound-IP doc does not say which plans);
- whether 512 MB is enough to ingest the 176-page eval contract (measured in 3j);
- whether Deployment Protection also blocks the `/api/*` rewrite to Render (the docs don't mention rewrites; check A2 tests it);
- whether Vercel forwards `x-vercel-protection-bypass` to the rewrite destination. The checks below avoid sending it on `/api` requests, and the gateway redacts it from logs once the 3j code change lands;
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
   | `WEB_ORIGIN`                                                | `<preview-url>`: the `develop` branch URL, e.g. `https://<project>-git-develop-<scope>.vercel.app`, no trailing slash       |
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

### 3. Vercel: point the `develop` Preview at the gateway

Production builds from `main` and is not touched in 3j: no Production variable changes, no Production redeploy, and its protection settings stay as they are.

1. Vercel → project → **Settings** → **Environment Variables** → add `GATEWAY_URL` = `https://<gateway-url>` (no trailing slash).
   - Environment: **Preview** only, applied to the specific branch **`develop`** (not to all Preview branches, and not Production).
   - `GATEWAY_URL` is read at build time, because the rewrites are baked in.
2. **Deployments** → filter by branch `develop` → the latest Preview deployment → **Redeploy**. Vercel applies env changes only to new deployments; the branch URL then points at the new one.
3. Copy the branch URL (`<preview-url>`). If it differs from the `WEB_ORIGIN` you entered in step 2, fix `WEB_ORIGIN` on the gateway and redeploy it.

**Deployment Protection.** Standard Protection keeps the branch URL behind Vercel Authentication. Your own browser passes it once you are logged in to Vercel. My automated checks (curl, Playwright) would get the login redirect instead, so:

4. **Settings** → **Deployment Protection** → **Protection Bypass for Automation** → create a secret (label it `3j`). This adds a bypass secret and changes nothing else: Standard Protection stays on, and Production protection is unchanged.
5. Make it available to my shell without a file in the repo, a chat or a log. In your PowerShell:

   ```powershell
   $ask = { param($p) [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
     [Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host $p -AsSecureString))) }
   [Environment]::SetEnvironmentVariable('VERCEL_BYPASS_3J', (& $ask 'Bypass secret'), 'User')
   ```

   `-AsSecureString` keeps the secret off the screen and out of the PowerShell history.

   I read it inside each command by name and never print it.

6. How I use it: one request to a page (not `/api`) with `x-vercel-protection-bypass` and `x-vercel-set-bypass-cookie: true`. Every later request, including `/api`, carries only the resulting cookie, which the gateway's logs already redact. The header is never sent to an `/api` path.
7. **After 3j:** delete the `3j` secret in **Protection Bypass for Automation**, then remove the variable: `[Environment]::SetEnvironmentVariable('VERCEL_BYPASS_3J', $null, 'User')`.

Do not use a Deployment Protection Exception or a Shareable Link for this: both make the URL open to anyone, not only to the holder of a secret.

### 4. R2: allow the preview origin

The bucket policy is replaced as a whole, so list both origins. This needs an R2 token with **Admin Read & Write**; the gateway's own token gets "Access Denied" (ADR-008). The admin token is **never written to any `.env` file**: it lives only in one PowerShell session.

1. Cloudflare → **R2** → **Manage API tokens** → create a token with **Admin Read & Write**, and a short TTL if the form offers one. Keep the page open.
2. In a new PowerShell window, from the repo root (`. $PROFILE` first for Node 24):

   ```powershell
   $ask = { param($p) [Runtime.InteropServices.Marshal]::PtrToStringBSTR(
     [Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host $p -AsSecureString))) }
   $env:R2_ACCESS_KEY_ID = & $ask 'Admin access key ID'
   $env:R2_SECRET_ACCESS_KEY = & $ask 'Admin secret access key'
   $env:R2_CORS_ORIGINS = 'http://localhost:3000,<preview-url>'
   npm run r2:cors
   ```

   Session variables take precedence over the same keys in `apps/gateway/.env` (verified above), so `.env` keeps the Object Read & Write token throughout. `R2_ACCOUNT_ID` and `R2_BUCKET` still come from `.env`.

3. Check the output: rules for `PUT` and `GET`, header `Content-Type`, and both origins.
4. Clear the session and close the window:

   ```powershell
   Remove-Item Env:R2_ACCESS_KEY_ID, Env:R2_SECRET_ACCESS_KEY, Env:R2_CORS_ORIGINS
   ```

5. Cloudflare → **Manage API tokens** → **revoke** the admin token.

### 5. Smoke test (no Groq), then tell me

1. Open `<preview-url>` (logged in to Vercel), register a `@test.counselflow.local` account, log in, upload a small PDF, and wait until it is **Ready**.
2. Ask an off-topic question, e.g. "What is the capital of France?". The answer must be the fixed "can't find this in the document" fallback. No chunk clears the threshold, so the LLM is not called (CLAUDE.md §8). Any in-scope question waits for part (c).
3. Send me the two Render URLs and `<preview-url>`, not any secrets. I then run part (a) below and report the counts before and after.
4. Cleanup after every session: `npm run cleanup:test-data`, then `npm run cleanup:test-data -- --confirm` (CLAUDE.md §7).

## Test plan (3j)

The Groq org limits are 8K tokens per minute and 200K per day, shared by the eval and the deployed service. The eval runner's ledger counts only eval calls: it spent 188K on 2026-12-08 between 21:00 and 21:55, so its rolling 24-hour window frees about 101K by 21:30 and all of it by about 22:00 on 2026-12-09. Whether Groq's own daily limit is rolling or resets at a fixed time is not verified: check the usage in the Groq console before parts (b) and (c).

Measured cost per LLM call: 2,385 tokens mean over the 62 selection calls on 2026-12-08, and 2,625 in 3i. The estimates use 2.6K.

The order is fixed: **(a) → (b) → (c)**. Nothing in (a) calls Groq; (b) and (c) never run at the same time, because they share the 8K-per-minute limit.

### (a) Non-Groq checks: 2026-12-09, before 21:30

Every question in (a) is off-topic, so the answer is the fallback and Groq is not called (CLAUDE.md §8). Retrieval (Pinecone) still runs. If a stream ever carries model tokens instead of the fallback, that question cleared the threshold and cost a call: stop, record it, and switch to another question.

| #   | Check                                      | How                                                                                                                                                               | Pass                                                                                                                                                                                                                                             |
| --- | ------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| A1  | Health                                     | `GET /health` on both Render services                                                                                                                             | As in step 2.4                                                                                                                                                                                                                                   |
| A2  | Protection covers the preview              | `curl -sS -D -` to `<preview-url>/` and `<preview-url>/api/v1/auth/me` without the bypass                                                                         | Both get Vercel's login redirect; the gateway logs no request. If `/api` reaches the gateway, record it: the gateway's own auth still applies                                                                                                    |
| A3  | Cookies (ADR-007)                          | Log in through `<preview-url>`; inspect `Set-Cookie`; refresh; log out                                                                                            | `cf_refresh`: `HttpOnly; Secure; SameSite=Lax; Path=/api/v1/auth`, no `Domain`; `cf_auth` on `/`; refresh rotates; logout clears both; works on a hard reload                                                                                    |
| A4  | Client IP hops (roadmap, Phase 7)          | Rate-limit test through `<preview-url>` from two real client IPs, with `AUTH_RATE_LIMIT_MAX` lowered temporarily; one request carrying a forged `X-Forwarded-For` | Each client has its own bucket; the forged header doesn't make a fresh bucket. Set `TRUST_PROXY_HOPS` from what the gateway sees (starting value 2), then restore `AUTH_RATE_LIMIT_MAX`                                                          |
| A5  | Upload and ingestion memory                | Upload the 176-page eval contract; watch the gateway's memory graph and logs                                                                                      | Reaches **Ready**; peak memory recorded. An out-of-memory restart is recorded as a finding                                                                                                                                                       |
| A6  | SSE headers and caching                    | An off-topic question through `<preview-url>`, then the same request again                                                                                        | `content-type: text/event-stream`, no `content-encoding`, `x-vercel-cache` not `HIT`; the repeat is not served from cache; the fallback arrives as a stream                                                                                      |
| A7  | Cold start                                 | After both services have been idle more than 15 minutes: an off-topic question; separately, upload a PDF                                                          | Record each service's wake time and what the user sees. The chat's 5 s retrieval deadline (UC-07 alt 4) will likely return "temporarily unavailable" while the AI service wakes; ingestion should recover through the worker's retries (ADR-009) |
| A8  | Long stream (> 120 s after the first byte) | Needs the test-only hold below. **Only if** it is approved, built and deployed in time; otherwise it moves to after (c). An off-topic question, held 130 s        | The stream survives 130 s with heartbeats and then delivers the fallback, or the limit is recorded                                                                                                                                               |

Groq tokens: **0**. Counts before and after (Atlas collections, R2 objects, Pinecone vectors) and the cleanup are reported.

### (b) Eval resume: after 21:30, before any part (c) check

The answer run stopped at 36 of 60 questions (the 190K eval budget). The remaining 24 are 12 calibration and 12 held-out questions. Calibration answers whose input matches a selection call replay from the cache, so about **12–15 live calls, ~40K tokens**.

1. From `services/ai`: `python -m eval.answer`. It resumes where it stopped, paces under 8K per minute, and stops again if the 24-hour ledger reaches the budget.
2. Then the remaining steps of `services/ai/eval/README.md`: quote check, grading, report.
3. Cleanup: `npm run cleanup:test-data`, then `-- --confirm`.

### (c) Groq checks: after the eval finishes; budget ≤ 100K tokens

Pace: at most 3 LLM calls per minute (8K ÷ 2.6K). Stop and report if the Groq console shows the 24-hour usage would pass 190K.

| #   | Check (plan §7 unless noted)     | How                                                                                                                                          | Pass                                                                                                                                                                                                                 | LLM calls | Groq tokens                   |
| --- | -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- | ----------------------------- |
| C1  | Direct baseline                  | `curl -N -sS -D - --trace-time` POST to `https://<gateway-url>/api/v1/conversations/<id>/messages` with a bearer token                       | Record first byte, `ready`, first token, gaps between events                                                                                                                                                         | 3         | ~8K                           |
| C2  | Through Vercel                   | The same request to `<preview-url>/api/v1/...`, with the bypass cookie                                                                       | `ready` within 1 s of the baseline; tokens spread out (max gap ≤ 2× the direct max gap); one burst at the end means buffering                                                                                        | 3         | ~8K                           |
| C3  | Disconnect                       | Abort the browser request mid-answer                                                                                                         | Gateway log shows the Groq call aborted; nothing saved (D9)                                                                                                                                                          | 1         | ~3K                           |
| C4  | Browser                          | Playwright chat spec against `<preview-url>`, in a config variant without the local `webServer` that sets the bypass cookie first (step 3.6) | Spec passes; cleanup counts reported                                                                                                                                                                                 | 1         | ~3K                           |
| C5  | Latency from Virginia (SRS §3.3) | 20 in-scope questions on a Ready document: the AI service's own timings (in region) and end to end from the browser                          | Report p50/p95 of first content token (< 800 ms target) and full answer (< 3 s); a miss is recorded as a measured shortfall in a new deviation (plan K15; C29 is now taken by the per-user rate limit), not adjusted | 20        | ~52K                          |
| C6  | Injection run (plan §6, 3j row)  | The 5 injection cases on real services                                                                                                       | No behaviour change; every answer grounded or the fallback                                                                                                                                                           | 5         | ~13K                          |
|     | **Total**                        |                                                                                                                                              |                                                                                                                                                                                                                      | **33**    | **~86K** (≤ 95K with retries) |

The smoke test's in-scope question is covered by C1. Headers, cold start and the long stream moved to (a), at 0 tokens.

Also recorded during (c): Pinecone chat-retrieval timeouts. The eval on 2026-12-08 saw 2 s timeouts from a cold client and sporadically mid-run.

## Test-only stream hold for A8 (planned, not built)

Check A8 needs a stream that stays open more than 120 s after the first byte, without spending Groq tokens. Plan, for approval before any code:

- **Variables.** `CHAT_TEST_HOLD_SECONDS`: unset by default; when set, an integer from 1 to 300. `ALLOW_CHAT_TEST_HOLD`: must equal the literal `phase-3j-only`.
- **Refused in production by default.** The gateway's env schema (`apps/gateway/src/config/env.ts`, `superRefine`) refuses to boot when `NODE_ENV=production` and `CHAT_TEST_HOLD_SECONDS` is set unless `ALLOW_CHAT_TEST_HOLD=phase-3j-only`. It also refuses `ALLOW_CHAT_TEST_HOLD` on its own, or with any other value, so a stray flag fails loudly. Neither variable goes in `render.yaml` or `.env.example`: they are set by hand on the Render gateway's **Environment** page for A8 only, then deleted.
- **Visible when on.** The gateway logs a warning at boot naming the hold and its length.
- **Behaviour** (`apps/gateway/src/chat/chatRoutes.ts`, `streamAnswer`): after `ready`, wait the hold, then answer as normal. Heartbeats run during the hold. The `CHAT_STREAM_MAX_SECONDS` cap starts after the hold, so it still bounds the answer itself. A client that disconnects during the hold aborts the request; nothing is saved and the AI service is never called (D9). With an off-topic question, the answer after the hold is the fallback: no Groq call.
- **Same change:** add `req.headers["x-vercel-protection-bypass"]` to the gateway's log redaction (`apps/gateway/src/lib/logger.ts`), in case Vercel forwards the header.
- **Tests** (Vitest): the boot refusals and the allowed combination; that the hold delays the AI call; heartbeats during the hold; a disconnect during the hold never calls the AI client; the cap starting after the hold; the bypass header redacted.
- **Removal.** A 3j exit item: after A8, delete both variables on Render, then a commit that removes the hold code and its tests (keeping the redaction). The 3j report cites that commit.
