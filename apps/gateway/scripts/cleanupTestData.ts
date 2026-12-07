/**
 * npm run cleanup:test-data [-- --confirm]
 *
 * Removes every workspace whose users are all @test.counselflow.local accounts, with its Pinecone
 * namespace, R2 objects and MongoDB records (CLAUDE.md §7). Dry run by default: prints what it
 * would delete. Reads apps/gateway/.env (MongoDB, R2) and services/ai/.env (Pinecone).
 */
import {
  DeleteObjectCommand,
  ListObjectsV2Command,
  type ListObjectsV2CommandOutput,
  type S3Client,
} from '@aws-sdk/client-s3';
import mongoose from 'mongoose';
import { z } from 'zod';
import {
  cleanupTestData,
  type NamespaceStore,
  type PrefixStore,
} from '../src/maintenance/testDataCleanup.js';
import { createR2Client } from '../src/storage/r2Storage.js';

// Pinecone REST, as used by pinecone==10.3.0 (services/ai): control plane at api.pinecone.io,
// data plane at the index host; API version 2026-07.
const PINECONE_CONTROL_PLANE = 'https://api.pinecone.io';
const PINECONE_API_VERSION = '2026-07';
const NOT_FOUND = 404;

const env = z
  .object({
    MONGODB_URI: z.string().min(1),
    MONGODB_DB_NAME: z.string().min(1),
    R2_ACCOUNT_ID: z.string().min(1),
    R2_ACCESS_KEY_ID: z.string().min(1),
    R2_SECRET_ACCESS_KEY: z.string().min(1),
    R2_BUCKET: z.string().min(1),
    PINECONE_API_KEY: z.string().min(1),
    PINECONE_INDEX: z.string().min(1),
  })
  .parse(process.env);

class R2Prefixes implements PrefixStore {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
  ) {}

  private async keys(prefix: string): Promise<string[]> {
    const keys: string[] = [];
    let token: string | undefined;
    do {
      const page: ListObjectsV2CommandOutput = await this.client.send(
        new ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }),
      );
      for (const o of page.Contents ?? []) if (o.Key) keys.push(o.Key);
      token = page.IsTruncated ? page.NextContinuationToken : undefined;
    } while (token);
    return keys;
  }

  async countPrefix(prefix: string): Promise<number> {
    return (await this.keys(prefix)).length;
  }

  async deletePrefix(prefix: string): Promise<number> {
    // One request per object, like the app's own deletes (test workspaces hold few files).
    const keys = await this.keys(prefix);
    for (const Key of keys) {
      await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key }));
    }
    return keys.length;
  }
}

class PineconeNamespaces implements NamespaceStore {
  private host: string | undefined;

  private headers(): Record<string, string> {
    return { 'Api-Key': env.PINECONE_API_KEY, 'X-Pinecone-Api-Version': PINECONE_API_VERSION };
  }

  private async indexHost(): Promise<string> {
    if (this.host) return this.host;
    const res = await fetch(
      `${PINECONE_CONTROL_PLANE}/indexes/${encodeURIComponent(env.PINECONE_INDEX)}`,
      { headers: this.headers() },
    );
    if (!res.ok) throw new Error(`Pinecone describe index returned ${res.status}`);
    const { host } = z.object({ host: z.string().min(1) }).parse(await res.json());
    this.host = host;
    return host;
  }

  async vectorCount(namespace: string): Promise<number | null> {
    const res = await fetch(`https://${await this.indexHost()}/describe_index_stats`, {
      method: 'POST',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: '{}',
    });
    if (!res.ok) throw new Error(`Pinecone describe_index_stats returned ${res.status}`);
    const stats = z
      .object({
        namespaces: z.record(z.string(), z.object({ vectorCount: z.number() })).optional(),
      })
      .parse(await res.json());
    return stats.namespaces?.[namespace]?.vectorCount ?? null;
  }

  async deleteNamespace(namespace: string): Promise<void> {
    const res = await fetch(
      `https://${await this.indexHost()}/namespaces/${encodeURIComponent(namespace)}`,
      { method: 'DELETE', headers: this.headers() },
    );
    if (!res.ok && res.status !== NOT_FOUND) {
      throw new Error(`Pinecone delete namespace returned ${res.status}`);
    }
  }
}

const confirm = process.argv.includes('--confirm');
await mongoose.connect(env.MONGODB_URI, { dbName: env.MONGODB_DB_NAME });
try {
  const report = await cleanupTestData(
    new R2Prefixes(
      createR2Client({
        accountId: env.R2_ACCOUNT_ID,
        accessKeyId: env.R2_ACCESS_KEY_ID,
        secretAccessKey: env.R2_SECRET_ACCESS_KEY,
        bucket: env.R2_BUCKET,
      }),
      env.R2_BUCKET,
    ),
    new PineconeNamespaces(),
    { confirm },
  );
  for (const w of report.testWorkspaces) {
    console.log(`${w.workspaceId} ${w.emails.join(', ')}`);
    console.log(`  ${JSON.stringify(w.counts)}`);
  }
  console.log(
    `${report.testWorkspaces.length} test workspace(s); skipped ${report.skippedWithRealUsers} ` +
      `with non-test users and ${report.skippedWithoutUsers} without users.`,
  );
  console.log(report.deleted ? 'Deleted.' : 'Dry run: nothing deleted. Re-run with --confirm.');
} finally {
  await mongoose.disconnect();
}
