import { MAX_DOCUMENT_BYTES } from '@counselflow/shared';
import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UnscopedQueryError } from '../src/db/workspaceScopedPlugin.js';
import { DEFAULT_JOB_MAX_ATTEMPTS, DocumentModel, JobModel } from '../src/models/index.js';
import { documentObjectKey } from '../src/storage/documentStorage.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './testDatabase.js';

const DUPLICATE_KEY_ERROR = 11000;

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(clearTestDatabase);

function newDocument(overrides: Record<string, unknown> = {}) {
  const workspaceId = new Types.ObjectId();
  const documentId = new Types.ObjectId();
  return {
    _id: documentId,
    workspaceId,
    uploadedBy: new Types.ObjectId(),
    title: 'Lease agreement',
    originalFilename: 'lease agreement.pdf',
    storagePath: documentObjectKey(workspaceId.toString(), documentId.toString()),
    sizeBytes: 1024,
    ...overrides,
  };
}

describe('DocumentModel', () => {
  it('starts in the uploading pre-state with empty extraction fields (C15, C17)', async () => {
    const doc = await DocumentModel.create(newDocument());
    expect(doc.status).toBe('uploading');
    expect(doc.pageCount).toBeNull();
    expect(doc.chunkCount).toBeNull();
    expect(doc.failureReason).toBeNull();
    expect(doc.uploadedAt).toBeInstanceOf(Date);
    expect(doc.updatedAt).toBeInstanceOf(Date);
  });

  it('rejects a status outside SRS-16 (C14)', async () => {
    await expect(DocumentModel.create(newDocument({ status: 'processing' }))).rejects.toThrow(
      /status/,
    );
  });

  it('rejects a size above the 50 MB limit (SRS-13)', async () => {
    await expect(
      DocumentModel.create(newDocument({ sizeBytes: MAX_DOCUMENT_BYTES + 1 })),
    ).rejects.toThrow(/sizeBytes/);
  });

  it('rejects a duplicate object key', async () => {
    const first = await DocumentModel.create(newDocument());
    await expect(
      DocumentModel.create(newDocument({ storagePath: first.storagePath })),
    ).rejects.toMatchObject({ code: DUPLICATE_KEY_ERROR });
  });

  it('refuses queries without workspaceId (SRS §3.4)', async () => {
    const doc = await DocumentModel.create(newDocument());
    await expect(DocumentModel.findById(doc._id)).rejects.toThrow(UnscopedQueryError);
    await expect(DocumentModel.countDocuments({ status: 'uploading' })).rejects.toThrow(
      UnscopedQueryError,
    );
  });

  it('does not return another workspace’s document', async () => {
    const doc = await DocumentModel.create(newDocument());
    const other = await DocumentModel.findOne({
      _id: doc._id,
      workspaceId: new Types.ObjectId(),
    });
    expect(other).toBeNull();
    const own = await DocumentModel.findOne({ _id: doc._id, workspaceId: doc.workspaceId });
    expect(own?.title).toBe('Lease agreement');
  });
});

describe('JobModel', () => {
  it('defaults to queued, due now, with 4 attempts (ADR-009)', async () => {
    const before = Date.now();
    const job = await JobModel.create({
      type: 'ingest',
      workspaceId: new Types.ObjectId(),
      documentId: new Types.ObjectId(),
    });
    expect(job.status).toBe('queued');
    expect(job.attempts).toBe(0);
    expect(job.maxAttempts).toBe(DEFAULT_JOB_MAX_ATTEMPTS);
    expect(DEFAULT_JOB_MAX_ATTEMPTS).toBe(4);
    expect(job.runAfter.getTime()).toBeGreaterThanOrEqual(before);
    expect(job.leaseExpiresAt).toBeNull();
  });

  it('rejects an unknown job type', async () => {
    // Typed loosely on purpose: the point is what the schema does with a bad value at runtime.
    const invalid: Record<string, unknown> = {
      type: 'resize-image',
      workspaceId: new Types.ObjectId(),
      documentId: new Types.ObjectId(),
    };
    await expect(JobModel.create(invalid)).rejects.toThrow(/type/);
  });
});
