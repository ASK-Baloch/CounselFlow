import { DELETE_FAILED_MESSAGE } from '@counselflow/shared';
import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  AiChatEvent,
  AiClient,
  IngestRequest,
  IngestResult,
  ProgressEvent,
} from '../src/ai/aiClient.js';
import { DocumentService } from '../src/documents/documentService.js';
import { IngestionService, PROCESSING_FAILED_MESSAGE } from '../src/documents/ingestionService.js';
import { createJobHandlers } from '../src/jobs/handlers.js';
import { MongoJobQueue } from '../src/jobs/jobQueue.js';
import { JobWorker } from '../src/jobs/jobWorker.js';
import { createLogger } from '../src/lib/logger.js';
import { DocumentModel, JobModel } from '../src/models/index.js';
import { documentObjectKey } from '../src/storage/documentStorage.js';
import { MemoryDocumentStorage } from '../src/storage/memoryStorage.js';
import { TestClock } from './helpers.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './testDatabase.js';

const TEST_TIMEOUT_MS = 60_000;
const QUEUE = {
  leaseSeconds: 300,
  backoffBaseSeconds: 30,
  backoffMaxSeconds: 600,
  succeededRetentionSeconds: 7 * 86_400,
  deadRetentionSeconds: 30 * 86_400,
};
const NO_TEXT = 'Unable to extract text from this document. Please ensure it is a text-based PDF.';
const DONE: IngestResult = {
  type: 'done',
  pageCount: 4,
  chunkCount: 2,
  embedTokens: 900,
  embedRequestTokens: [900],
  maxChunkTokens: 512,
};
const STAGES: ProgressEvent[] = [
  { type: 'progress', stage: 'extracting' },
  { type: 'progress', stage: 'chunking', pageCount: 4 },
  { type: 'progress', stage: 'embedding', chunkCount: 2 },
  { type: 'progress', stage: 'indexing' },
];

/** Stands in for the AI service; records calls and what the document looked like at each stage. */
class FakeAi implements AiClient {
  requests: IngestRequest[] = [];
  deleted: { workspaceId: string; documentId: string; objectPresent: boolean }[] = [];
  seenStatuses: string[] = [];
  results: (IngestResult | Error)[] = [DONE];
  duringIndexing: (() => Promise<void>) | null = null;
  deleteFails = false;

  constructor(private readonly storage: MemoryDocumentStorage) {}

  chat(): AsyncGenerator<AiChatEvent> {
    throw new Error('chat is not used by ingestion');
  }

  async ingest(
    request: IngestRequest,
    onProgress: (event: ProgressEvent) => Promise<void>,
  ): Promise<IngestResult> {
    this.requests.push(request);
    for (const event of STAGES) {
      await onProgress(event);
      const doc = await DocumentModel.findOne({
        _id: request.documentId,
        workspaceId: request.workspaceId,
      });
      this.seenStatuses.push(doc?.status ?? 'missing');
    }
    if (this.duringIndexing) await this.duringIndexing();
    const result = this.results.shift() ?? DONE;
    if (result instanceof Error) throw result;
    return result;
  }

  async deleteVectors(workspaceId: string, documentId: string): Promise<void> {
    if (this.deleteFails) throw new Error('AI service unreachable');
    const objectPresent = this.storage.has(documentObjectKey(workspaceId, documentId));
    this.deleted.push({ workspaceId, documentId, objectPresent });
  }
}

let clock: TestClock;
let storage: MemoryDocumentStorage;
let ai: FakeAi;
let worker: JobWorker;
let documents: DocumentService;
const logger = createLogger('silent');

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(async () => {
  await clearTestDatabase();
  clock = new TestClock();
  storage = new MemoryDocumentStorage();
  ai = new FakeAi(storage);
  documents = new DocumentService(
    storage,
    {
      uploadUrlTtlSeconds: 600,
      uploadExpirySeconds: 3600,
      maxPendingUploads: 5,
      downloadUrlTtlSeconds: 300,
    },
    logger,
    clock.now,
  );
  const ingestion = new IngestionService(storage, ai, { fileUrlTtlSeconds: 300 }, logger);
  worker = new JobWorker(
    new MongoJobQueue(QUEUE, clock.now),
    createJobHandlers(documents, ingestion),
    { pollIntervalMs: 10, heartbeatIntervalMs: 60_000 },
    logger,
  );
});

async function seedUploaded(status: 'uploaded' | 'deleting' = 'uploaded') {
  const workspaceId = new Types.ObjectId();
  const _id = new Types.ObjectId();
  const storagePath = documentObjectKey(workspaceId.toString(), _id.toString());
  storage.put(storagePath, new TextEncoder().encode('%PDF-1.7 test'));
  const doc = await DocumentModel.create({
    _id,
    workspaceId,
    uploadedBy: new Types.ObjectId(),
    title: 'Lease',
    originalFilename: 'Lease.pdf',
    storagePath,
    sizeBytes: 13,
    status,
    uploadedAt: clock.now(),
  });
  const type = status === 'deleting' ? 'delete-document' : 'ingest';
  await JobModel.create({ type, workspaceId, documentId: _id, runAfter: clock.now() });
  return doc;
}

const reload = (doc: { _id: Types.ObjectId; workspaceId: Types.ObjectId }) =>
  DocumentModel.findOne({ _id: doc._id, workspaceId: doc.workspaceId });
const jobOf = (doc: { _id: Types.ObjectId }) => JobModel.findOne({ documentId: doc._id });

describe('ingest job (UC-06, plan D1)', { timeout: TEST_TIMEOUT_MS }, () => {
  it('moves through the SRS-16 statuses to ready with page and chunk counts', async () => {
    const doc = await seedUploaded();
    expect(await worker.runOnce()).toBe(true);

    expect(ai.seenStatuses).toEqual(['extracting', 'chunking', 'embedding', 'indexing']);
    expect(ai.requests).toEqual([
      {
        workspaceId: doc.workspaceId.toString(),
        documentId: doc.id,
        fileUrl: expect.stringContaining(encodeURIComponent(doc.storagePath)),
      },
    ]);
    const ready = await reload(doc);
    expect(ready).toMatchObject({ status: 'ready', pageCount: 4, chunkCount: 2 });
    expect(ready?.statusRank).toBe(6);
    expect((await jobOf(doc))?.status).toBe('succeeded');
  });

  it('a text-free PDF fails at once with the UC-06 message and is not retried', async () => {
    ai.results = [{ type: 'error', code: 'NO_TEXT', message: NO_TEXT, retryable: false }];
    const doc = await seedUploaded();
    await worker.runOnce();
    expect(await reload(doc)).toMatchObject({ status: 'failed', failureReason: NO_TEXT });
    expect((await jobOf(doc))?.status).toBe('succeeded');
  });

  it('retries transient failures with backoff, then marks the document failed', async () => {
    const transient: IngestResult = {
      type: 'error',
      code: 'INDEXING_FAILED',
      message: 'The document could not be indexed. Please try again.',
      retryable: true,
    };
    ai.results = [transient, new Error('stream ended'), transient, transient];
    const doc = await seedUploaded();

    for (const wait of [60, 120, 240]) {
      await worker.runOnce();
      const job = await jobOf(doc);
      expect(job?.status).toBe('queued');
      // Still processing between attempts; the user sees it as in progress, not failed.
      expect((await reload(doc))?.status).toBe('indexing');
      expect(await worker.runOnce()).toBe(false);
      clock.advanceSeconds(wait);
    }
    await worker.runOnce();
    expect((await jobOf(doc))?.status).toBe('dead');
    expect(await reload(doc)).toMatchObject({
      status: 'failed',
      failureReason: PROCESSING_FAILED_MESSAGE,
    });
    expect(ai.requests).toHaveLength(4);
  });

  it('a document deleted mid-ingest is not marked ready and its new vectors are removed', async () => {
    const doc = await seedUploaded();
    ai.duringIndexing = async () => {
      await DocumentModel.updateOne(
        { _id: doc._id, workspaceId: doc.workspaceId },
        { $set: { status: 'deleting' } },
      );
    };
    await worker.runOnce();
    expect((await reload(doc))?.status).toBe('deleting');
    expect(ai.deleted).toEqual([
      { workspaceId: doc.workspaceId.toString(), documentId: doc.id, objectPresent: true },
    ]);
  });

  it('skips a document that is no longer awaiting ingestion', async () => {
    const doc = await seedUploaded();
    await DocumentModel.updateOne(
      { _id: doc._id, workspaceId: doc.workspaceId },
      { $set: { status: 'ready' } },
    );
    await worker.runOnce();
    expect(ai.requests).toHaveLength(0);
    expect((await jobOf(doc))?.status).toBe('succeeded');
  });
});

describe('delete-document job (SRS-17, plan D7)', { timeout: TEST_TIMEOUT_MS }, () => {
  it('removes vectors, then the file, then the record and its jobs', async () => {
    const doc = await seedUploaded('deleting');
    // A leftover queued job (not yet due), removed with the record.
    await JobModel.create({
      type: 'ingest',
      workspaceId: doc.workspaceId,
      documentId: doc._id,
      runAfter: new Date(clock.now().getTime() + 3_600_000),
    });

    await worker.runOnce();
    // The file was still there when the vectors went: vectors are deleted first.
    expect(ai.deleted).toEqual([
      { workspaceId: doc.workspaceId.toString(), documentId: doc.id, objectPresent: true },
    ]);
    expect(storage.has(doc.storagePath)).toBe(false);
    expect(await reload(doc)).toBeNull();
    expect(await JobModel.countDocuments({ documentId: doc._id, status: 'queued' })).toBe(0);
  });

  it('keeps the file and record when the vector delete fails, so the retry can finish', async () => {
    const doc = await seedUploaded('deleting');
    ai.deleteFails = true;
    await worker.runOnce();
    expect((await jobOf(doc))?.status).toBe('queued');
    expect(storage.has(doc.storagePath)).toBe(true);
    expect((await reload(doc))?.status).toBe('deleting');

    ai.deleteFails = false;
    clock.advanceSeconds(60);
    await worker.runOnce();
    expect(await reload(doc)).toBeNull();
    expect(storage.has(doc.storagePath)).toBe(false);
  });
  it('marks the document delete_failed after the last attempt; deleting again retries', async () => {
    const doc = await seedUploaded('deleting');
    ai.deleteFails = true;
    for (const wait of [60, 120, 240, 0]) {
      await worker.runOnce();
      clock.advanceSeconds(wait);
    }
    expect((await jobOf(doc))?.status).toBe('dead');
    expect(await reload(doc)).toMatchObject({
      status: 'delete_failed',
      failureReason: DELETE_FAILED_MESSAGE,
    });
    // Shown in the library, with its file and record still in place.
    const scope = { workspaceId: doc.workspaceId };
    const listed = await documents.listDocuments(scope, {
      page: 1,
      pageSize: 20,
      sort: 'uploadedAt',
      order: 'desc',
    });
    expect(listed.documents.map((d) => d.status)).toEqual(['delete_failed']);
    expect(storage.has(doc.storagePath)).toBe(true);

    ai.deleteFails = false;
    const actor = { userId: doc.uploadedBy.toString(), role: 'standard' as const };
    const retried = await documents.requestDeletion(scope, actor, doc.id);
    expect(retried).toMatchObject({ status: 'deleting', failureReason: null });
    expect(await JobModel.countDocuments({ documentId: doc._id, status: 'queued' })).toBe(1);
    await worker.runOnce();
    expect(await reload(doc)).toBeNull();
    expect(storage.has(doc.storagePath)).toBe(false);
  });
});
