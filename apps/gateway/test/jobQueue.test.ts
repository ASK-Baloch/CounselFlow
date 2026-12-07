import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DocumentService } from '../src/documents/documentService.js';
import { IngestionService } from '../src/documents/ingestionService.js';
import { createJobHandlers } from '../src/jobs/handlers.js';
import { MongoJobQueue, backoffSeconds, type ClaimedJob } from '../src/jobs/jobQueue.js';
import { JobWorker, type JobHandlers } from '../src/jobs/jobWorker.js';
import { createLogger } from '../src/lib/logger.js';
import { DocumentModel, JobModel, type JobType } from '../src/models/index.js';
import { documentObjectKey } from '../src/storage/documentStorage.js';
import { MemoryDocumentStorage } from '../src/storage/memoryStorage.js';
import { TestClock } from './helpers.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './testDatabase.js';

// ADR-009 values.
const CONFIG = {
  leaseSeconds: 300,
  backoffBaseSeconds: 30,
  backoffMaxSeconds: 600,
  succeededRetentionSeconds: 7 * 86_400,
  deadRetentionSeconds: 30 * 86_400,
};
const WORKER_CONFIG = { pollIntervalMs: 10, heartbeatIntervalMs: 60_000 };
const logger = createLogger('silent');

let clock: TestClock;
let queue: MongoJobQueue;

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(async () => {
  await clearTestDatabase();
  clock = new TestClock();
  queue = new MongoJobQueue(CONFIG, clock.now);
});

async function enqueue(type: JobType = 'ingest', overrides: Record<string, unknown> = {}) {
  return JobModel.create({
    type,
    workspaceId: new Types.ObjectId(),
    documentId: new Types.ObjectId(),
    runAfter: clock.now(),
    ...overrides,
  });
}

const reload = async (id: Types.ObjectId) => JobModel.findById(id).orFail();

describe('MongoJobQueue (ADR-009)', () => {
  it('lets exactly one of many concurrent workers claim a job', async () => {
    await enqueue();
    const claims = await Promise.all(
      Array.from({ length: 8 }, (_, i) => queue.claim(`worker-${i}`, ['ingest'])),
    );
    expect(claims.filter((c) => c !== null)).toHaveLength(1);
  });

  it('claims only due jobs of the requested types', async () => {
    await enqueue('ingest', { runAfter: new Date(clock.now().getTime() + 1000) });
    await enqueue('delete-document');
    expect(await queue.claim('w', ['ingest'])).toBeNull();
    const job = await queue.claim('w', ['ingest', 'delete-document']);
    expect(job?.type).toBe('delete-document');
    expect(job?.attempts).toBe(1);
  });

  it('recovers a job whose worker died once its lease expires', async () => {
    const { _id } = await enqueue();
    const first = (await queue.claim('crashed', ['ingest'])) as ClaimedJob;
    clock.advanceSeconds(CONFIG.leaseSeconds - 1);
    expect(await queue.claim('rescuer', ['ingest'])).toBeNull();
    clock.advanceSeconds(2);
    const recovered = await queue.claim('rescuer', ['ingest']);
    expect(recovered?.attempts).toBe(2);
    // The crashed worker no longer holds it.
    expect(await queue.complete(first, 'crashed')).toBe(false);
    expect((await reload(_id)).workerId).toBe('rescuer');
  });

  it('heartbeat extends the lease so a live job is not reclaimed', async () => {
    await enqueue();
    const job = (await queue.claim('w', ['ingest'])) as ClaimedJob;
    clock.advanceSeconds(CONFIG.leaseSeconds - 10);
    expect(await queue.heartbeat(job, 'w')).toBe(true);
    clock.advanceSeconds(20);
    expect(await queue.claim('other', ['ingest'])).toBeNull();
  });

  it('backs off 60 s, 120 s, 240 s, then dead-letters after the 4th attempt', async () => {
    const { _id } = await enqueue();
    const waits: number[] = [];
    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const job = (await queue.claim('w', ['ingest'])) as ClaimedJob;
      expect(job.attempts).toBe(attempt);
      expect(await queue.fail(job, 'w', 'boom')).toBe('retry');
      const saved = await reload(_id);
      waits.push((saved.runAfter.getTime() - clock.now().getTime()) / 1000);
      expect(await queue.claim('w', ['ingest'])).toBeNull();
      clock.advanceSeconds(waits.at(-1) ?? 0);
    }
    expect(waits).toEqual([60, 120, 240]);
    const last = (await queue.claim('w', ['ingest'])) as ClaimedJob;
    expect(await queue.fail(last, 'w', 'still broken')).toBe('dead');
    const dead = await reload(_id);
    expect(dead.status).toBe('dead');
    expect(dead.lastError).toBe('still broken');
    // ADR-009 retention: a dead job expires 30 days after it finished.
    expect(dead.expireAt?.getTime()).toBe(clock.now().getTime() + 30 * 86_400_000);
    clock.advanceSeconds(3600);
    expect(await queue.claim('w', ['ingest'])).toBeNull();
  });

  it('caps the backoff at 10 minutes', () => {
    expect(backoffSeconds(10, CONFIG)).toBe(600);
  });
});

describe('JobWorker', () => {
  function worker(handlers: JobHandlers) {
    return new JobWorker(queue, handlers, WORKER_CONFIG, logger);
  }

  it('marks a job succeeded when its handler resolves', async () => {
    const { _id } = await enqueue();
    const run = vi.fn().mockResolvedValue(undefined);
    expect(await worker({ ingest: { run } }).runOnce()).toBe(true);
    expect(run).toHaveBeenCalledOnce();
    const done = await reload(_id);
    expect(done.status).toBe('succeeded');
    // ADR-009 retention: a succeeded job expires 7 days after it finished.
    expect(done.expireAt?.getTime()).toBe(clock.now().getTime() + 7 * 86_400_000);
    expect(await worker({ ingest: { run } }).runOnce()).toBe(false);
  });

  it('never sets an expiry on queued or running jobs', async () => {
    const { _id } = await enqueue();
    expect((await reload(_id)).expireAt).toBeNull();
    await queue.claim('w', ['ingest']);
    expect((await reload(_id)).expireAt).toBeNull();
  });

  it('retries a failing handler and calls onDead once when attempts run out', async () => {
    const { _id } = await enqueue('ingest', { maxAttempts: 2 });
    const onDead = vi.fn().mockResolvedValue(undefined);
    const w = worker({ ingest: { run: () => Promise.reject(new Error('AI down')), onDead } });
    await w.runOnce();
    expect((await reload(_id)).status).toBe('queued');
    clock.advanceSeconds(60);
    await w.runOnce();
    expect((await reload(_id)).status).toBe('dead');
    expect(onDead).toHaveBeenCalledOnce();
    expect(onDead.mock.calls[0]?.[1]).toBe('Error: AI down');
  });

  it('dead-letters a job whose lease expired during the final attempt without rerunning it', async () => {
    const { _id } = await enqueue('ingest', { maxAttempts: 1 });
    await queue.claim('crashed', ['ingest']);
    clock.advanceSeconds(CONFIG.leaseSeconds + 1);
    const run = vi.fn();
    const onDead = vi.fn().mockResolvedValue(undefined);
    await worker({ ingest: { run, onDead } }).runOnce();
    expect(run).not.toHaveBeenCalled();
    expect((await reload(_id)).status).toBe('dead');
    expect(onDead).toHaveBeenCalledOnce();
  });

  it('never claims job types it has no handler for', async () => {
    const { _id } = await enqueue('ingest');
    expect(await worker({ 'expire-upload': { run: vi.fn() } }).runOnce()).toBe(false);
    expect((await reload(_id)).status).toBe('queued');
  });

  it('start/stop polls until stopped', async () => {
    await enqueue();
    const run = vi.fn().mockResolvedValue(undefined);
    const w = worker({ ingest: { run } });
    w.start();
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
    await w.stop();
  });
});

describe('expire-upload job (C15)', () => {
  it('removes an abandoned upload once its delay has passed', async () => {
    const storage = new MemoryDocumentStorage();
    const service = new DocumentService(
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
    const workspaceId = new Types.ObjectId();
    const documentId = new Types.ObjectId();
    const key = documentObjectKey(workspaceId.toString(), documentId.toString());
    await DocumentModel.create({
      _id: documentId,
      workspaceId,
      uploadedBy: new Types.ObjectId(),
      title: 'Abandoned',
      originalFilename: 'Abandoned.pdf',
      storagePath: key,
      sizeBytes: 10,
    });
    storage.put(key, new Uint8Array(10));
    await enqueue('expire-upload', {
      workspaceId,
      documentId,
      runAfter: new Date(clock.now().getTime() + 3600_000),
    });
    const unusedAi = {
      ingest: () => Promise.reject(new Error('not used')),
      deleteVectors: () => Promise.reject(new Error('not used')),
      chat: () => {
        throw new Error('not used');
      },
    };
    const ingestion = new IngestionService(storage, unusedAi, { fileUrlTtlSeconds: 300 }, logger);
    const w = new JobWorker(queue, createJobHandlers(service, ingestion), WORKER_CONFIG, logger);

    expect(await w.runOnce()).toBe(false);
    clock.advanceSeconds(3600);
    expect(await w.runOnce()).toBe(true);
    expect(await DocumentModel.countDocuments({ workspaceId })).toBe(0);
    expect(storage.has(key)).toBe(false);
  });
});
