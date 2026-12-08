import { GetBucketCorsCommand, PutBucketCorsCommand, type CORSRule } from '@aws-sdk/client-s3';
import type { S3Client } from '@aws-sdk/client-s3';

// How long a browser may cache the preflight answer.
const PREFLIGHT_MAX_AGE_SECONDS = 3600;

/**
 * ADR-008: the browser PUTs uploads and GETs the viewer's file directly from R2, so the bucket
 * must allow exactly the web app's origin. Content-Type is the only header the browser sets
 * itself (Content-Length is set by the browser and cannot be scripted); ETag is exposed as in
 * the R2 CORS docs.
 */
export function documentBucketCorsRules(allowedOrigins: string[]): CORSRule[] {
  return [
    {
      AllowedOrigins: allowedOrigins,
      AllowedMethods: ['PUT', 'GET'],
      AllowedHeaders: ['Content-Type'],
      ExposeHeaders: ['ETag'],
      MaxAgeSeconds: PREFLIGHT_MAX_AGE_SECONDS,
    },
  ];
}

/**
 * The origins for `npm run r2:cors`: R2_CORS_ORIGINS (comma-separated) when set, else WEB_ORIGIN.
 * Development and the Phase 3 test deployment share one bucket, so the policy must list both
 * origins at once (the script replaces the whole policy). Each entry must be a bare http(s)
 * origin: a path, wildcard or typo would silently break uploads, so it fails here instead.
 */
export function corsOrigins(list: string | undefined, fallback: string): string[] {
  const entries = (list?.trim() ? list.split(',') : [fallback]).map((s) => s.trim());
  const origins = entries.map((entry) => {
    let url: URL;
    try {
      url = new URL(entry);
    } catch {
      throw new Error(`Not a valid origin: "${entry}"`);
    }
    const bare = url.origin === entry.replace(/\/$/, '');
    if (!['http:', 'https:'].includes(url.protocol) || !bare || entry.includes('*')) {
      throw new Error(`Not a bare http(s) origin: "${entry}"`);
    }
    return url.origin;
  });
  return [...new Set(origins)];
}

/** Replaces the bucket's CORS policy and reads it back. */
export async function applyDocumentBucketCors(
  client: S3Client,
  bucket: string,
  allowedOrigins: string[],
): Promise<CORSRule[]> {
  await client.send(
    new PutBucketCorsCommand({
      Bucket: bucket,
      CORSConfiguration: { CORSRules: documentBucketCorsRules(allowedOrigins) },
    }),
  );
  const current = await client.send(new GetBucketCorsCommand({ Bucket: bucket }));
  return current.CORSRules ?? [];
}
