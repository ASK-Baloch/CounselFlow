import {
  FILE_TOO_LARGE_MESSAGE,
  INVALID_FILE_TYPE_MESSAGE,
  MAX_DOCUMENT_BYTES,
  UPLOAD_INCOMPLETE_MESSAGE,
  completeUploadResponseSchema,
  createUploadResponseSchema,
} from '@counselflow/shared';
import type { Express } from 'express';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DocumentService } from '../src/documents/documentService.js';
import { createLogger } from '../src/lib/logger.js';
import { DocumentModel, JobModel } from '../src/models/index.js';
import { MemoryDocumentStorage } from '../src/storage/memoryStorage.js';
import { InMemoryMailer, TestClock, buildTestApp, testConfig } from './helpers.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './testDatabase.js';

const TEST_TIMEOUT_MS = 60_000;
// Fake test-only password; never a real credential.
const PASSWORD = 'violet-anchor-meadow-1987'; // gitleaks:allow
const PDF_BYTES = new TextEncoder().encode('%PDF-1.7\n% test document\n');

interface Caller {
  token: string;
  workspaceId: string;
}

let app: Express;
let storage: MemoryDocumentStorage;
let clock: TestClock;

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(async () => {
  await clearTestDatabase();
  storage = new MemoryDocumentStorage();
  clock = new TestClock();
  app = buildTestApp({}, () => 'up', clock.now, new InMemoryMailer(), storage);
});

async function registerAndLogin(email: string, firmName = 'Khan & Co'): Promise<Caller> {
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({ fullName: 'Test User', email, password: PASSWORD, firmName });
  expect(reg.status, `register ${email}`).toBe(201);
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  return {
    token: res.body.accessToken as string,
    workspaceId: res.body.user.workspaceId as string,
  };
}

function createUpload(caller: Caller, body: Record<string, unknown> = {}) {
  return request(app)
    .post('/api/v1/documents/uploads')
    .set('Authorization', `Bearer ${caller.token}`)
    .send({
      filename: 'Lease Agreement.pdf',
      contentType: 'application/pdf',
      sizeBytes: PDF_BYTES.byteLength,
      ...body,
    });
}

function complete(caller: Caller, id: string) {
  return request(app)
    .post(`/api/v1/documents/${id}/complete`)
    .set('Authorization', `Bearer ${caller.token}`);
}

async function storedKey(id: string, workspaceId: string): Promise<string> {
  return `workspaces/${workspaceId}/documents/${id}.pdf`;
}

describe('POST /api/v1/documents/uploads (UC-05)', () => {
  it(
    'creates an uploading record, an expiry job and a signed upload URL',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const res = await createUpload(caller);
      expect(res.status).toBe(201);
      const body = createUploadResponseSchema.parse(res.body);
      expect(body.document).toMatchObject({
        title: 'Lease Agreement',
        originalFilename: 'Lease Agreement.pdf',
        status: 'uploading',
        pageCount: null,
      });
      expect(body.upload.headers).toEqual({ 'Content-Type': 'application/pdf' });
      const key = await storedKey(body.document.id, caller.workspaceId);
      expect(storage.issuedUploads.get(key)).toEqual({
        contentType: 'application/pdf',
        contentLength: PDF_BYTES.byteLength,
      });
      const jobs = await JobModel.find({ documentId: body.document.id });
      expect(jobs).toHaveLength(1);
      expect(jobs[0]?.type).toBe('expire-upload');
      expect(jobs[0]?.runAfter.getTime()).toBe(
        clock.now().getTime() + testConfig.UPLOAD_EXPIRY_SECONDS * 1000,
      );
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'rejects a non-PDF type or name and an oversized file with the UC-05 messages',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const wrongType = await createUpload(caller, { contentType: 'text/plain' });
      expect(wrongType.status).toBe(400);
      expect(wrongType.body.error.details[0].message).toBe(INVALID_FILE_TYPE_MESSAGE);
      const wrongName = await createUpload(caller, { filename: 'notes.txt' });
      expect(wrongName.body.error.details[0].message).toBe(INVALID_FILE_TYPE_MESSAGE);
      // Same code and status as a stored file found too large at completion (UC-05).
      const tooBig = await createUpload(caller, { sizeBytes: MAX_DOCUMENT_BYTES + 1 });
      expect(tooBig.status).toBe(413);
      expect(tooBig.body.error).toMatchObject({
        code: 'FILE_TOO_LARGE',
        message: FILE_TOO_LARGE_MESSAGE,
      });
      const pathName = await createUpload(caller, { filename: '../../etc/passwd.pdf' });
      expect(pathName.status).toBe(400);
      expect(await DocumentModel.countDocuments({ workspaceId: caller.workspaceId })).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'allows at most 5 pending uploads per user (plan D8)',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      for (let i = 0; i < testConfig.MAX_PENDING_UPLOADS; i += 1) {
        expect((await createUpload(caller)).status).toBe(201);
      }
      const res = await createUpload(caller);
      expect(res.status).toBe(429);
      expect(res.body.error.code).toBe('RATE_LIMITED');
    },
    TEST_TIMEOUT_MS,
  );

  it('requires authentication', async () => {
    const res = await request(app).post('/api/v1/documents/uploads').send({});
    expect(res.status).toBe(401);
  });
});

describe('POST /api/v1/documents/:id/complete (UC-05, C23)', () => {
  it(
    'accepts a valid PDF, marks it uploaded and queues ingestion once',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const { document } = createUploadResponseSchema.parse((await createUpload(caller)).body);
      storage.put(await storedKey(document.id, caller.workspaceId), PDF_BYTES);

      const first = await complete(caller, document.id);
      expect(first.status).toBe(202);
      expect(completeUploadResponseSchema.parse(first.body).document.status).toBe('uploaded');

      // Double complete: same answer, no second ingest job.
      const second = await complete(caller, document.id);
      expect(second.status).toBe(202);
      expect(second.body.document.status).toBe('uploaded');
      const jobs = await JobModel.find({ documentId: document.id });
      expect(jobs.map((j) => j.type)).toEqual(['ingest']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'rejects a stored file over 50 MB and deletes it',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const { document } = createUploadResponseSchema.parse((await createUpload(caller)).body);
      const key = await storedKey(document.id, caller.workspaceId);
      const oversized = new Uint8Array(MAX_DOCUMENT_BYTES + 1);
      oversized.set(PDF_BYTES);
      storage.put(key, oversized);

      const res = await complete(caller, document.id);
      expect(res.status).toBe(413);
      expect(res.body.error).toMatchObject({
        code: 'FILE_TOO_LARGE',
        message: FILE_TOO_LARGE_MESSAGE,
      });
      expect(storage.has(key)).toBe(false);
      expect(await DocumentModel.countDocuments({ workspaceId: caller.workspaceId })).toBe(0);
      expect(await JobModel.countDocuments({ documentId: document.id })).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'rejects a renamed text file by its magic bytes and deletes it',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const { document } = createUploadResponseSchema.parse((await createUpload(caller)).body);
      const key = await storedKey(document.id, caller.workspaceId);
      storage.put(key, new TextEncoder().encode('just some text, not a PDF'));

      const res = await complete(caller, document.id);
      expect(res.status).toBe(400);
      expect(res.body.error.message).toBe(INVALID_FILE_TYPE_MESSAGE);
      expect(storage.has(key)).toBe(false);
      expect(await DocumentModel.countDocuments({ workspaceId: caller.workspaceId })).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'discards the record when nothing was uploaded (expired or interrupted upload)',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const { document } = createUploadResponseSchema.parse((await createUpload(caller)).body);
      clock.advanceSeconds(testConfig.UPLOAD_URL_TTL_SECONDS + 1);

      const res = await complete(caller, document.id);
      expect(res.status).toBe(400);
      expect(res.body.error.message).toBe(UPLOAD_INCOMPLETE_MESSAGE);
      expect(await DocumentModel.countDocuments({ workspaceId: caller.workspaceId })).toBe(0);
      // The record is gone, so a retry is a plain 404.
      expect((await complete(caller, document.id)).status).toBe(404);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'returns 404 for another workspace’s or another user’s document, and leaves it alone',
    async () => {
      const owner = await registerAndLogin('owner@test.counselflow.local');
      const outsider = await registerAndLogin('outsider@test.counselflow.local', 'Other Firm');
      const { document } = createUploadResponseSchema.parse((await createUpload(owner)).body);
      const key = await storedKey(document.id, owner.workspaceId);
      storage.put(key, PDF_BYTES);

      const res = await complete(outsider, document.id);
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(storage.has(key)).toBe(true);
      const record = await DocumentModel.findOne({
        _id: document.id,
        workspaceId: owner.workspaceId,
      });
      expect(record?.status).toBe('uploading');
      expect((await complete(owner, 'not-an-id')).status).toBe(404);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('expire-upload handler (C15)', () => {
  it(
    'deletes an upload that was never completed and leaves completed ones',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const service = new DocumentService(
        storage,
        {
          uploadUrlTtlSeconds: 600,
          uploadExpirySeconds: 3600,
          maxPendingUploads: 5,
          downloadUrlTtlSeconds: 300,
        },
        createLogger('silent'),
        clock.now,
      );
      const workspaceId = new Types.ObjectId(caller.workspaceId);
      const abandoned = createUploadResponseSchema.parse((await createUpload(caller)).body);
      const abandonedKey = await storedKey(abandoned.document.id, caller.workspaceId);
      storage.put(abandonedKey, PDF_BYTES); // uploaded but never confirmed
      const finished = createUploadResponseSchema.parse((await createUpload(caller)).body);
      storage.put(await storedKey(finished.document.id, caller.workspaceId), PDF_BYTES);
      await complete(caller, finished.document.id);

      expect(
        await service.expireUpload(workspaceId, new Types.ObjectId(abandoned.document.id)),
      ).toBe(true);
      expect(storage.has(abandonedKey)).toBe(false);
      expect(
        await service.expireUpload(workspaceId, new Types.ObjectId(finished.document.id)),
      ).toBe(false);
      const remaining = await DocumentModel.find({ workspaceId });
      expect(remaining.map((d) => d.status)).toEqual(['uploaded']);
    },
    TEST_TIMEOUT_MS,
  );
});
