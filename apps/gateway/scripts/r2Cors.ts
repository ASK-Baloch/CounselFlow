/**
 * npm run r2:cors — sets the document bucket's CORS policy (ADR-008).
 *
 * Reads R2_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY, R2_BUCKET and WEB_ORIGIN from
 * apps/gateway/.env. The only allowed origin is WEB_ORIGIN (http://localhost:3000 in development;
 * the production origin is added in Phase 7). Prints the applied rules, never the credentials.
 * Safe to run repeatedly: it replaces the policy with the same rules.
 *
 * Needs an R2 token with Admin Read & Write. The gateway's own Object Read & Write token gets
 * "Access Denied" (ADR-008), so run this with temporary admin credentials, or set the same
 * policy in the Cloudflare dashboard instead.
 */
import { createR2Client } from '../src/storage/r2Storage.js';
import { applyDocumentBucketCors } from '../src/storage/r2Cors.js';

function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} must be set in apps/gateway/.env.`);
  return value;
}

async function main(): Promise<void> {
  const bucket = required('R2_BUCKET');
  const origin = new URL(required('WEB_ORIGIN')).origin;
  const client = createR2Client({
    accountId: required('R2_ACCOUNT_ID'),
    accessKeyId: required('R2_ACCESS_KEY_ID'),
    secretAccessKey: required('R2_SECRET_ACCESS_KEY'),
    bucket,
  });
  const rules = await applyDocumentBucketCors(client, bucket, [origin]);
  console.log(`CORS policy on ${bucket}:`);
  console.log(JSON.stringify(rules, null, 2));
}

main().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
