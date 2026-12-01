# Phase 1 requirements baseline (from accepted SRS v1.2 + Chapter 3)

Extracted 2026-11-30 from the accepted documents, which are kept out of git in
`E:\documents\CounselFlow\`. Chapter 3's schema
diagram (Figure 3.12) is an image; its fields are transcribed below. Where this file and
the original documents disagree, the originals win. Report any mismatch.

## 1. Requirements (SRS v1.2, section 2.1 and 2.2.1)

| ID     | Requirement (summary)                                                             |
| ------ | --------------------------------------------------------------------------------- |
| SRS-01 | Authenticate with email + password; issue a signed JWT; redirect to dashboard     |
| SRS-02 | Reject incorrect credentials **and blocked accounts**                             |
| SRS-03 | Register with **full name, email, password, organization / law firm name**        |
| SRS-04 | Validate all fields; ensure email uniqueness                                      |
| SRS-05 | Provision an isolated workspace for the organization on registration              |
| SRS-06 | Two roles: **Administrator** and **Standard User**, enforced on all API endpoints |
| SRS-07 | Administrators can update user role assignments                                   |
| SRS-08 | Password reset via emailed link that **expires in 30 minutes**                    |
| SRS-09 | New passwords must meet minimum security standards                                |
| SRS-10 | Logout immediately invalidates the session; redirect to login page                |
| SRS-11 | Unique, isolated workspace namespace in MongoDB and Pinecone per organization     |

**Security (SRS 3.4):** HS256 JWT on all endpoints except login and registration;
expired or tampered tokens → 401. Every query scoped to the user's Workspace ID. TLS 1.2+.
bcrypt cost ≥ 12. Rate limit 100 requests / 15 min / IP. Validate and sanitize input on
client and server.

**UI (SRS 4.1):** Login/registration forms with inline validation and a **password
strength indicator**.

## 2. Use cases (SRS section 5)

**UC-01 Sign Up**

- Form fields: Full Name, Email, Password, Organization Name.
- On success: user created (bcrypt cost 12), workspace provisioned, success message,
  **user is redirected to the login page** (no automatic login).
- Errors: inline field errors; duplicate email → "An account with this email already
  exists" and a link to login; weak password → show the specific unmet requirement;
  system failure → "Try again later" and **no user or workspace is created**.

**UC-02 Login**

- Verify email, bcrypt hash, and account status; issue HS256 JWT; redirect to workspace
  dashboard showing the user's name and workspace summary.
- Invalid credentials → "Invalid email or password".
  **After three consecutive failures, the account is temporarily locked.**
- Blocked/deactivated account → "Your account has been deactivated. Please contact your
  administrator".
- Forgot Password link → UC-04. System failure → "Try again later", no session created.

**UC-03 Logout**

- Confirmation prompt: "Are you sure you want to log out?"
- Invalidate the token, clear all local session and cached workspace data, redirect to
  login page.

**UC-04 Password Reset**

- Request form → if email exists, send a reset link expiring in 30 minutes.
- Unknown email → generic message: "If this email is registered, a reset link will be
  sent".
- Link → validate token and expiry → new password form → validate password → save new
  bcrypt hash → invalidate the used token → redirect to login with success message.
- Expired/invalid token → "This reset link is invalid or has expired".
- Email service failure → log, "Try again later", no token generated.

## 3. Collections (Chapter 3, Figure 3.12 and index summary)

Database name: **`counselflow_db`**

| Collection            | Fields (Chapter 3)                                                                                                                                                                                               | Indexes (Chapter 3)                          |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| workspaces            | `_id`, `firmName: String`, `subscriptionTier: String`, `isActive: Boolean`, `createdAt: Date`                                                                                                                    | `_id` unique                                 |
| users                 | `_id`, `workspaceId: ObjectId → workspaces`, `fullName: String`, `email: String unique`, `passwordHash: String (bcrypt)`, `role: owner \| attorney \| paralegal`, `status: active \| blocked`, `createdAt: Date` | `email` unique, `workspaceId`                |
| sessions              | `_id`, `userId: ObjectId → users`, `jwtToken: String`, `expiresAt: Date`, `ipAddress: String`                                                                                                                    | `userId`, `expiresAt` TTL                    |
| password_reset_tokens | `_id`, `userId: ObjectId → users`, `tokenCode: String unique`, `expiresAt: Date`, `isUsed: Boolean`                                                                                                              | `tokenCode` unique, `expiresAt` TTL (30 min) |

Chapter 3 SD 01: the controller checks email uniqueness, hashes with bcrypt cost 12,
and **atomically** creates the workspace and user.

## 4. Conflicts and approved resolutions

| #   | Document says                                                                    | Resolution                                                                                                                                                                                                                                                                                                                                                                    | Type      |
| --- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------- |
| C1  | Ch3 roles: owner / attorney / paralegal. SRS-06: Administrator / Standard User   | **Follow SRS-06:** `role: admin \| standard`. First user of a workspace is `admin`. Log in deviations.md (Ch3 internal inconsistency resolved in favour of the SRS).                                                                                                                                                                                                          | Scope     |
| C2  | Database `counselflow_db`                                                        | **Use `counselflow_db`** (MONGODB_DB_NAME). Atlas user privilege and URI path must match.                                                                                                                                                                                                                                                                                     | Scope     |
| C3  | UC-01: after sign-up, redirect to login page                                     | **No automatic login on register.** `POST /register` returns 201 with user + workspace, no tokens, no cookie.                                                                                                                                                                                                                                                                 | Scope     |
| C4  | UC-02: lock account after 3 consecutive failed logins                            | **Implement it:** add `failedLoginCount` and `lockedUntil` to users; lock for 15 minutes after 3 consecutive failures; reset counter on success. Locked login returns the same generic "Invalid email or password" message plus a 15-minute retry hint that does not confirm the account exists (OWASP: avoid enumeration). Log in deviations.md: lock duration chosen by us. | Scope     |
| C5  | SRS-02 / Ch3: `status: active \| blocked`                                        | **Add `status`** to users (plan omitted it). Blocked → 403 with the UC-02 message.                                                                                                                                                                                                                                                                                            | Scope     |
| C6  | Ch3 `sessions.jwtToken` stores the token                                         | **Store only a SHA-256 hash** of the opaque refresh token in `tokenHash`. Keep `userId`, `expiresAt` (TTL), `ipAddress`; add `userAgent`, `revokedAt`, `familyId` (rotation reuse detection). Deviation: storing raw tokens lets a database leak hijack sessions (OWASP Session Management).                                                                                  | Technical |
| C7  | Ch3 `tokenCode` unique; UC-04 "cryptographically signed reset link"              | **Random 32-byte token, stored only as SHA-256 hash** in `tokenHash` (unique), keep `isUsed` and `expiresAt` TTL. Deviation: OWASP Forgot Password Cheat Sheet recommends random single-use tokens stored hashed; equivalent tamper-resistance without a signing key.                                                                                                         | Technical |
| C8  | Ch3 workspaces has no slug                                                       | **Drop `slug`** from the plan. Keep `firmName`, `subscriptionTier` (default `"free"`), `isActive` (default true).                                                                                                                                                                                                                                                             | Scope     |
| C9  | SRS-10 "immediately invalidating"; UC-03 "invalidates JWT on the client side"    | Revoke the session server-side on logout and put the session id (`sid`) in the access token; `requireAuth` rejects tokens whose session is revoked. Makes logout immediate on the server, not just the client.                                                                                                                                                                | Technical |
| C10 | SRS 3.4: all endpoints except login and registration need a JWT                  | Also public: `refresh` (cookie-authenticated), `forgot-password`, `reset-password` (token-authenticated). Log as clarification.                                                                                                                                                                                                                                               | Technical |
| C11 | SRS-09 "minimum security standards"; UC-01 "show the specific unmet requirement" | NIST SP 800-63B Rev 4: min 15 characters (single-factor), max 64 characters and 72 bytes (bcrypt), no composition rules, not equal to / containing the email, reject common passwords (local blocklist). Return the specific failed rule. Strength indicator in the UI.                                                                                                       | Technical |
| C12 | Fields not in Ch3 but needed                                                     | Add `updatedAt` (Mongoose timestamps) to all four; users `lastLoginAt`. Additions only, no Ch3 field removed.                                                                                                                                                                                                                                                                 | Technical |

## 5. Flagged for later phases (do not act in Phase 1)

| Phase | Document says                                                                                                | Conflicts with                                              |
| ----- | ------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| 2     | SRS-14: private, access-controlled **cloud storage bucket**; SRS 4.4: client uploads via **presigned URL**   | ADR-001 (GridFS). Revisit ADR-001 before Phase 2.           |
| 2     | SRS 3.5: processing pipeline is **queue-based**                                                              | ADR-002 (FastAPI background tasks). Revisit before Phase 2. |
| 2     | SRS-16 status: Uploaded → Extracting → Chunking → Embedding → Indexing → Ready (Ch3 uses "Processing" first) | Roadmap status list. Use SRS-16.                            |
| 3     | SRS 4.4: Client ↔ Gateway over **HTTPS / WSS, WebSocket frames**                                             | Roadmap uses SSE. Decide before Phase 3.                    |
| 3     | Ch3 SD 03: temperature-zero LLM inference                                                                    | Must be set in the RAG call.                                |
| 6     | Ch3 3.6.3: audit_logs written by a MongoDB user with **insert-only** permissions                             | Needs a second Atlas user / custom role.                    |
