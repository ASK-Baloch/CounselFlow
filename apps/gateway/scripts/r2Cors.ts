/**
 * npm run r2:cors — sets the document bucket's CORS policy (ADR-008).
 *
 * Reads R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET and WEB_ORIGIN from
 * apps/gateway/.env. The allowed origins are R2_CORS_ORIGINS (comma-separated) when set, else
 * WEB_ORIGIN alone. The whole policy is replaced, so list every origin that uses this bucket,
 * e.g. R2_CORS_ORIGINS=http://localhost:3000,https://<app>.vercel.app for development plus the
 * Phase 3 test deployment. Prints the applied rules, never the credentials. Safe to repeat.
 *
 * Needs an R2 token with Admin Read & Write. The gateway's own Object Read & Write token gets
 * "Access Denied" (ADR-008), so run this with temporary admin credentials, or set the same
 * policy in the Cloudflare dashboard instead.
 */
import { createR2Client } from '../src/storage/r2Storage.js';
import { applyDocumentBucketCors, corsOrigins } from '../src/storage/r2Cors.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set in apps/gateway/.env.`);
  return value;
}

async function main(): Promise<void> {
  const bucket = required('R2_BUCKET');
  const origins = corsOrigins(process.env.R2_CORS_ORIGINS, required('WEB_ORIGIN'));
  const client = createR2Client({
    accountId: required('R2_ACCOUNT_ID'),
    accessKeyId: required('R2_ACCESS_KEY_ID'),
    secretAccessKey: required('R2_SECRET_ACCESS_KEY'),
    bucket,
  });
  const rules = await applyDocumentBucketCors(client, bucket, origins);
  console.log(`CORS policy on ${bucket}:`);
  console.log(JSON.stringify(rules, null, 2));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
