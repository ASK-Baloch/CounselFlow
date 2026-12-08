import { HeadObjectCommand, NotFound, S3Client } from '@aws-sdk/client-s3';
import { describe, expect, it, vi } from 'vitest';
import { documentObjectKey } from '../src/storage/documentStorage.js';
import { MemoryDocumentStorage } from '../src/storage/memoryStorage.js';
import { corsOrigins, documentBucketCorsRules } from '../src/storage/r2Cors.js';
import { R2DocumentStorage, createR2Client } from '../src/storage/r2Storage.js';

const WORKSPACE_ID = '665f1c2a9b1e8a0012345678';
const DOCUMENT_ID = '665f1c2a9b1e8a0012345679';
const KEY = documentObjectKey(WORKSPACE_ID, DOCUMENT_ID);

// Fake values: the client never reaches the network in these tests.
const r2Client = () =>
  createR2Client({
    accountId: '0123456789abcdef0123456789abcdef',
    accessKeyId: 'test-access-key',
    secretAccessKey: 'test-secret-key', // gitleaks:allow
    bucket: 'counselflow-test',
  });

describe('documentObjectKey (plan D12)', () => {
  it('builds the key from ids only', () => {
    expect(KEY).toBe(`workspaces/${WORKSPACE_ID}/documents/${DOCUMENT_ID}.pdf`);
  });
});

describe('R2DocumentStorage', () => {
  it('signs Content-Type and Content-Length into the upload URL', async () => {
    const storage = new R2DocumentStorage(r2Client(), 'counselflow-test');
    const upload = await storage.presignUpload(KEY, {
      contentType: 'application/pdf',
      contentLength: 2048,
      expiresInSeconds: 600,
    });
    const url = new URL(upload.url);
    expect(url.hostname).toBe('0123456789abcdef0123456789abcdef.r2.cloudflarestorage.com');
    expect(url.pathname).toBe(`/counselflow-test/${KEY}`);
    expect(url.searchParams.get('X-Amz-Expires')).toBe('600');
    const signed = url.searchParams.get('X-Amz-SignedHeaders')?.split(';') ?? [];
    expect(signed).toEqual(expect.arrayContaining(['content-length', 'content-type', 'host']));
    expect(upload.headers).toEqual({ 'Content-Type': 'application/pdf' });
  });

  it('issues a short-lived download URL', async () => {
    const storage = new R2DocumentStorage(r2Client(), 'counselflow-test');
    const url = new URL(await storage.presignDownload(KEY, 300));
    expect(url.searchParams.get('X-Amz-Expires')).toBe('300');
  });

  it('returns null from head when the object does not exist', async () => {
    const client = r2Client();
    const send = vi
      .spyOn(client, 'send')
      .mockRejectedValue(new NotFound({ message: 'Not Found', $metadata: {} }));
    const storage = new R2DocumentStorage(client, 'counselflow-test');
    await expect(storage.head(KEY)).resolves.toBeNull();
    expect(send.mock.calls[0]?.[0]).toBeInstanceOf(HeadObjectCommand);
  });

  it('propagates other storage errors from head', async () => {
    const client: S3Client = r2Client();
    vi.spyOn(client, 'send').mockRejectedValue(new Error('network down'));
    const storage = new R2DocumentStorage(client, 'counselflow-test');
    await expect(storage.head(KEY)).rejects.toThrow('network down');
  });
});

describe('documentBucketCorsRules (ADR-008)', () => {
  it('allows only the given origin to PUT and GET with Content-Type', () => {
    expect(documentBucketCorsRules(['http://localhost:3000'])).toEqual([
      {
        AllowedOrigins: ['http://localhost:3000'],
        AllowedMethods: ['PUT', 'GET'],
        AllowedHeaders: ['Content-Type'],
        ExposeHeaders: ['ETag'],
        MaxAgeSeconds: 3600,
      },
    ]);
  });
});

describe('corsOrigins (r2:cors origin list)', () => {
  it('falls back to WEB_ORIGIN when R2_CORS_ORIGINS is unset or blank', () => {
    expect(corsOrigins(undefined, 'http://localhost:3000')).toEqual(['http://localhost:3000']);
    expect(corsOrigins('  ', 'http://localhost:3000')).toEqual(['http://localhost:3000']);
  });

  it('accepts a comma-separated list, trims, drops a trailing slash and de-duplicates', () => {
    expect(
      corsOrigins(
        'http://localhost:3000, https://counselflow.vercel.app/ ,http://localhost:3000',
        'http://unused',
      ),
    ).toEqual(['http://localhost:3000', 'https://counselflow.vercel.app']);
  });

  it.each([
    ['a path', 'https://counselflow.vercel.app/login'],
    ['a wildcard', 'https://*.vercel.app'],
    ['another scheme', 'ftp://files.example'],
    ['no scheme', 'counselflow.vercel.app'],
    ['an empty entry', 'http://localhost:3000,'],
  ])('rejects %s', (_label, value) => {
    expect(() => corsOrigins(value, 'http://localhost:3000')).toThrow(/origin/);
  });
});

describe('MemoryDocumentStorage', () => {
  it('reports size, reads a prefix and deletes idempotently', async () => {
    const storage = new MemoryDocumentStorage();
    expect(await storage.head(KEY)).toBeNull();
    storage.put(KEY, new TextEncoder().encode('%PDF-1.7 body'));
    expect(await storage.head(KEY)).toEqual({ sizeBytes: 13 });
    expect(new TextDecoder().decode(await storage.readPrefix(KEY, 5))).toBe('%PDF-');
    await storage.delete(KEY);
    await storage.delete(KEY);
    expect(storage.has(KEY)).toBe(false);
  });
});
