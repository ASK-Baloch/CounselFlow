import {
  documentFileResponseSchema,
  documentResponseSchema,
  listDocumentsResponseSchema,
  type DocumentStatus,
} from '@counselflow/shared';
import bcrypt from 'bcrypt';
import type { Express } from 'express';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { DocumentModel, JobModel, UserModel } from '../src/models/index.js';
import { documentObjectKey } from '../src/storage/documentStorage.js';
import { MemoryDocumentStorage } from '../src/storage/memoryStorage.js';
import { InMemoryMailer, TestClock, buildTestApp } from './helpers.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './testDatabase.js';

const TEST_TIMEOUT_MS = 60_000;
// Fake test-only password; never a real credential.
const PASSWORD = 'violet-anchor-meadow-1987'; // gitleaks:allow
const MINUTE_MS = 60_000;

interface Caller {
  token: string;
  userId: string;
  workspaceId: string;
}

let app: Express;
let clock: TestClock;

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(async () => {
  await clearTestDatabase();
  clock = new TestClock();
  app = buildTestApp({}, () => 'up', clock.now, new InMemoryMailer(), new MemoryDocumentStorage());
});

async function registerAndLogin(email: string, firmName = 'Khan & Co'): Promise<Caller> {
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({ fullName: 'Test User', email, password: PASSWORD, firmName });
  expect(reg.status, `register ${email}`).toBe(201);
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return {
    token: res.body.accessToken as string,
    userId: res.body.user.id as string,
    workspaceId: res.body.user.workspaceId as string,
  };
}

let passwordHash: string | undefined;
/** Adds a standard member directly (there is no invite endpoint yet) and logs them in. */
async function addMember(workspaceId: string, email: string): Promise<Caller> {
  passwordHash ??= await bcrypt.hash(PASSWORD, 12);
  await UserModel.create({ workspaceId, fullName: email, email, passwordHash, role: 'standard' });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(res.status, `login ${email}`).toBe(200);
  return { token: res.body.accessToken as string, userId: res.body.user.id as string, workspaceId };
}

let seq = 0;
async function seed(
  caller: Caller,
  fields: {
    title: string;
    status?: DocumentStatus;
    pageCount?: number | null;
    ageMinutes?: number;
  },
) {
  seq += 1;
  const _id = new Types.ObjectId();
  return DocumentModel.create({
    _id,
    workspaceId: caller.workspaceId,
    uploadedBy: caller.userId,
    title: fields.title,
    originalFilename: `${fields.title}.pdf`,
    storagePath: documentObjectKey(caller.workspaceId, _id.toString()),
    sizeBytes: 1000 + seq,
    status: fields.status ?? 'ready',
    pageCount: fields.pageCount ?? null,
    uploadedAt: new Date(clock.now().getTime() - (fields.ageMinutes ?? seq) * MINUTE_MS),
  });
}

const get = (caller: Caller, path: string) =>
  request(app).get(path).set('Authorization', `Bearer ${caller.token}`);
const del = (caller: Caller, id: string) =>
  request(app).delete(`/api/v1/documents/${id}`).set('Authorization', `Bearer ${caller.token}`);
const reprocess = (caller: Caller, id: string) =>
  request(app)
    .post(`/api/v1/documents/${id}/reprocess`)
    .set('Authorization', `Bearer ${caller.token}`);

describe('GET /api/v1/documents (SRS-15)', () => {
  it(
    'lists newest first by default, hides uploads in progress and other workspaces',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const other = await registerAndLogin('other@test.counselflow.local', 'Other Firm');
      await seed(caller, { title: 'Old', ageMinutes: 30 });
      await seed(caller, { title: 'New', ageMinutes: 1 });
      await seed(caller, { title: 'Pending', status: 'uploading', ageMinutes: 0 });
      await seed(other, { title: 'Foreign', ageMinutes: 0 });

      const res = await get(caller, '/api/v1/documents');
      expect(res.status).toBe(200);
      const body = listDocumentsResponseSchema.parse(res.body);
      expect(body.documents.map((d) => d.title)).toEqual(['New', 'Old']);
      expect(body).toMatchObject({ page: 1, pageSize: 20, total: 2 });
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'sorts by name (case-insensitive), status and page count',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      await seed(caller, { title: 'banana', status: 'ready', pageCount: 3 });
      await seed(caller, { title: 'Apple', status: 'failed', pageCount: 10 });
      await seed(caller, { title: 'cherry', status: 'embedding', pageCount: 1 });
      const titles = async (qs: string) =>
        listDocumentsResponseSchema
          .parse((await get(caller, `/api/v1/documents?${qs}`)).body)
          .documents.map((d) => d.title);

      expect(await titles('sort=name&order=asc')).toEqual(['Apple', 'banana', 'cherry']);
      expect(await titles('sort=name&order=desc')).toEqual(['cherry', 'banana', 'Apple']);
      expect(await titles('sort=status&order=asc')).toEqual(['cherry', 'banana', 'Apple']);
      expect(await titles('sort=pageCount&order=desc')).toEqual(['Apple', 'banana', 'cherry']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'sorts status by pipeline order, failed last, and follows status changes',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const order: DocumentStatus[] = [
        'uploaded',
        'extracting',
        'chunking',
        'embedding',
        'indexing',
        'ready',
        'failed',
      ];
      // Inserted in reverse alphabetical order so an alphabetical sort would fail.
      const docs = new Map<DocumentStatus, string>();
      for (const status of [...order].sort().reverse()) {
        docs.set(status, (await seed(caller, { title: status, status })).id);
      }
      const titles = async (qs: string) =>
        listDocumentsResponseSchema
          .parse((await get(caller, `/api/v1/documents?${qs}`)).body)
          .documents.map((d) => d.title);
      expect(await titles('sort=status&order=asc')).toEqual(order);
      expect(await titles('sort=status&order=desc')).toEqual([...order].reverse());

      // Retry moves the failed document back to `uploaded`; its rank moves with it.
      expect((await reprocess(caller, docs.get('failed') ?? '')).status).toBe(202);
      expect((await titles('sort=status&order=asc')).slice(0, 2).sort()).toEqual([
        'failed',
        'uploaded',
      ]);
      expect((await titles('sort=status&order=asc')).at(-1)).toBe('ready');
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'paginates without overlap and validates the query',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      for (let i = 1; i <= 5; i += 1) await seed(caller, { title: `Doc ${i}`, ageMinutes: i });
      const page = async (n: number) =>
        listDocumentsResponseSchema.parse(
          (await get(caller, `/api/v1/documents?pageSize=2&page=${n}`)).body,
        );
      const pages = [await page(1), await page(2), await page(3)];
      expect(pages.map((p) => p.documents.map((d) => d.title))).toEqual([
        ['Doc 1', 'Doc 2'],
        ['Doc 3', 'Doc 4'],
        ['Doc 5'],
      ]);
      expect(pages[0]?.total).toBe(5);

      for (const bad of ['page=0', 'pageSize=101', 'sort=size', 'order=up']) {
        const res = await get(caller, `/api/v1/documents?${bad}`);
        expect(res.status, bad).toBe(400);
        expect(res.body.error.code).toBe('VALIDATION_ERROR');
      }
    },
    TEST_TIMEOUT_MS,
  );
});

describe('single-document routes', () => {
  it(
    'returns the document and a short-lived file URL',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const doc = await seed(caller, { title: 'Lease' });
      const one = documentResponseSchema.parse(
        (await get(caller, `/api/v1/documents/${doc.id}`)).body,
      );
      expect(one.document.title).toBe('Lease');
      const file = await get(caller, `/api/v1/documents/${doc.id}/file`);
      expect(file.status).toBe(200);
      const body = documentFileResponseSchema.parse(file.body);
      expect(body.url).toContain(encodeURIComponent(doc.storagePath));
      expect(new Date(body.expiresAt).getTime()).toBe(clock.now().getTime() + 300_000);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'returns 404 for another workspace on every route and changes nothing',
    async () => {
      const owner = await registerAndLogin('owner@test.counselflow.local');
      const outsider = await registerAndLogin('outsider@test.counselflow.local', 'Other Firm');
      const doc = await seed(owner, { title: 'Private', status: 'failed' });
      const responses = [
        await get(outsider, `/api/v1/documents/${doc.id}`),
        await get(outsider, `/api/v1/documents/${doc.id}/file`),
        await del(outsider, doc.id),
        await reprocess(outsider, doc.id),
        await get(outsider, '/api/v1/documents/not-an-id'),
      ];
      for (const res of responses) {
        expect(res.status).toBe(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
      const after = await DocumentModel.findOne({ _id: doc._id, workspaceId: owner.workspaceId });
      expect(after?.status).toBe('failed');
      expect(await JobModel.countDocuments({ documentId: doc._id })).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );

  it('requires authentication', async () => {
    expect((await request(app).get('/api/v1/documents')).status).toBe(401);
  });
});

describe('DELETE /api/v1/documents/:id (SRS-17, plan D7)', () => {
  it(
    'marks the document deleting, queues one deletion job and cancels queued ingestion',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const doc = await seed(caller, { title: 'Lease', status: 'uploaded' });
      await JobModel.create({ type: 'ingest', workspaceId: doc.workspaceId, documentId: doc._id });

      const first = await del(caller, doc.id);
      expect(first.status).toBe(202);
      expect(first.body.document.status).toBe('deleting');
      const again = await del(caller, doc.id);
      expect(again.status).toBe(202);

      const jobs = await JobModel.find({ documentId: doc._id });
      expect(jobs.map((j) => j.type)).toEqual(['delete-document']);
      // A document being deleted no longer offers its file.
      expect((await get(caller, `/api/v1/documents/${doc.id}/file`)).status).toBe(404);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'allows only the uploader or an admin; any member may reprocess (SRS-17, SRS-06)',
    async () => {
      const admin = await registerAndLogin('admin@test.counselflow.local');
      const alice = await addMember(admin.workspaceId, 'alice@test.counselflow.local');
      const bob = await addMember(admin.workspaceId, 'bob@test.counselflow.local');
      const adminsDoc = await seed(admin, { title: 'Admin doc' });
      const alicesDoc = await seed(alice, { title: 'Alice doc' });
      const bobsDoc = await seed(bob, { title: 'Bob doc' });

      for (const doc of [adminsDoc, alicesDoc]) {
        const res = await del(bob, doc.id);
        expect(res.status).toBe(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
      // Refused deletions change nothing.
      expect(await JobModel.countDocuments({})).toBe(0);
      const untouched = await DocumentModel.findOne({
        _id: alicesDoc._id,
        workspaceId: admin.workspaceId,
      });
      expect(untouched?.status).toBe('ready');

      expect((await reprocess(bob, alicesDoc.id)).status).toBe(202);
      expect((await del(alice, alicesDoc.id)).status).toBe(202);
      expect((await del(admin, bobsDoc.id)).status).toBe(202);
      // A member still cannot delete once another deletion is under way.
      expect((await del(bob, alicesDoc.id)).status).toBe(403);
    },
    TEST_TIMEOUT_MS,
  );
});

describe('POST /api/v1/documents/:id/reprocess (plan D15, C22)', () => {
  it(
    'requeues a failed document and clears its failure',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const doc = await seed(caller, { title: 'Scan', status: 'failed' });
      await DocumentModel.updateOne(
        { _id: doc._id, workspaceId: doc.workspaceId },
        { failureReason: 'Unable to extract text', chunkCount: 4 },
      );
      const res = await reprocess(caller, doc.id);
      expect(res.status).toBe(202);
      expect(res.body.document).toMatchObject({
        status: 'uploaded',
        failureReason: null,
        chunkCount: null,
      });
      expect((await JobModel.find({ documentId: doc._id })).map((j) => j.type)).toEqual(['ingest']);
    },
    TEST_TIMEOUT_MS,
  );

  it(
    'leaves a document that is still processing unchanged',
    async () => {
      const caller = await registerAndLogin('owner@test.counselflow.local');
      const doc = await seed(caller, { title: 'Busy', status: 'embedding' });
      const res = await reprocess(caller, doc.id);
      expect(res.status).toBe(202);
      expect(res.body.document.status).toBe('embedding');
      expect(await JobModel.countDocuments({ documentId: doc._id })).toBe(0);
    },
    TEST_TIMEOUT_MS,
  );
});
