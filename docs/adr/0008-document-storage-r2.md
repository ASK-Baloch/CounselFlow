# ADR-008: Document storage on Cloudflare R2

- **Status:** Accepted
- **Date:** 2026-12-02
- **Supersedes:** ADR-001 (File storage in MongoDB GridFS)

## Context

SRS-14 requires uploaded PDFs to live in "a private, access-controlled cloud storage bucket", and SRS §4.4 has the client upload through a presigned URL. ADR-001 chose GridFS, which conflicts with both and with the 512 MB Atlas M0 limit. UC-05 requires a real-time upload progress indicator (SRS-12), validation of type and the 50 MB limit (SRS-13), and UC-05 alternatives 3–4 require that interrupted or failed uploads leave no data behind.

Facts from Cloudflare's R2 documentation (checked 2026-12-02):

- Presigned URLs support GET, HEAD, PUT and DELETE; "POST (multipart form uploads via HTML forms) is not currently supported", so there is no `content-length-range` upload policy. ([presigned URLs](https://developers.cloudflare.com/r2/api/s3/presigned-urls/))
- Content-Type can be signed into a presigned PUT (a mismatch fails with 403 SignatureDoesNotMatch); signing Content-Length is not documented. Expiry is 1 second to 7 days. (same page)
- Browser uploads and downloads through presigned URLs need a bucket CORS policy (AllowedMethods, AllowedHeaders such as Content-Type, ExposeHeaders such as ETag). ([CORS](https://developers.cloudflare.com/r2/buckets/cors/))
- S3 endpoint `https://<ACCOUNT_ID>.r2.cloudflarestorage.com`, region `auto`; a single PUT may be up to about 5 GiB. ([S3 API](https://developers.cloudflare.com/r2/api/s3/api/), [limits](https://developers.cloudflare.com/r2/platform/limits/))

## Decision

- Store PDFs in a private R2 bucket (`counselflow-dev-documents` for development), accessed through the S3 API with the AWS SDK for JavaScript v3 from the gateway only.
- Object key: `workspaces/{workspaceId}/documents/{documentId}.pdf`. The original filename is kept only in MongoDB, so no user input ever forms part of a key.
- **Upload (UC-05):** the gateway creates the `documents` record in state `uploading` and returns a presigned PUT valid for 10 minutes, one per document, with Content-Type `application/pdf` signed. The browser uploads directly to R2 and reports progress. On `complete`, the gateway checks the stored object itself — size ≤ 50 MB (HeadObject) and the first five bytes equal `%PDF-` (ranged GetObject) — and only then marks the document `uploaded` and enqueues ingestion. Invalid objects and their records are deleted with the UC-05 messages.
- Because R2 does not document signed Content-Length, the size limit is enforced server-side after upload (the authoritative check). The presigned PUT also signs the declared Content-Length as an extra guard: measured on 2026-12-02 against `counselflow-dev-documents`, a body one byte larger than the signed length and a wrong Content-Type were each rejected with 403 SignatureDoesNotMatch and stored nothing, while the exact length succeeded. Because this behaviour is undocumented it may change, so the server-side check stays.
- **Read:** the viewer and the AI service get presigned GET URLs valid for 5 minutes; the AI service never holds R2 credentials.
- Unconfirmed uploads (still `uploading`) older than 1 hour are swept: object and record deleted. At most 5 uploads may be pending per user.
- Bucket CORS: AllowedOrigins `http://localhost:3000` for development (the production origin is added in Phase 7), methods PUT and GET, header Content-Type, exposed ETag. Setting CORS needs an R2 token with Admin Read & Write; the gateway's token is scoped to Object Read & Write on this bucket only (least privilege) and is refused (measured 2026-12-02). The policy is therefore set in the Cloudflare dashboard, or with `npm run r2:cors` run once with temporary admin credentials that are not kept in `.env`.

## Alternatives considered

- **GridFS (ADR-001):** no private bucket, no presigned upload, uses the 512 MB Atlas allowance.
- **Uploading through the gateway:** simple size enforcement, but every byte passes through the gateway (memory, timeouts on Render free) and SRS §4.4 names presigned uploads.
- **AWS S3:** equivalent API, but egress fees and no permanent free tier comparable to R2's.

## Consequences

- With the signed Content-Length, an object larger than the size the client declared cannot be stored at all; a client that declares a false size up front is still caught by the check at `complete` or by the sweep, and the 10-minute single-use URL bounds the exposure.
- The gateway needs R2 credentials (`R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`); the AI service does not.
- Presigned URLs only work on the S3 API domain, not on custom domains.
- Moving storage provider later means changing only the gateway's storage implementation behind its interface.
