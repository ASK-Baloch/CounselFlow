/**
 * Test-only stand-ins for R2 and the AI service in the Playwright run (Phase 2 plan D14).
 * Never used by the real gateway or worker.
 */
import express, { Router } from 'express';
import type { AiClient, IngestRequest, IngestResult, ProgressEvent } from '../src/ai/aiClient.js';
import { MemoryDocumentStorage } from '../src/storage/memoryStorage.js';

const MAX_BODY = '60mb';
const STAGE_DELAY_MS = 300;

/**
 * Serves the presigned upload and download URLs that MemoryDocumentStorage issues. Like R2, an
 * upload whose size differs from the signed Content-Length is refused with SignatureDoesNotMatch.
 */
export function fakeStorageRouter(storage: MemoryDocumentStorage): Router {
  const router = Router();
  router.put('/upload/:key', express.raw({ type: () => true, limit: MAX_BODY }), (req, res) => {
    const key = req.params.key;
    const signed = storage.issuedUploads.get(key);
    const body = req.body as Buffer;
    if (!signed || signed.contentLength !== body.length) {
      res
        .status(403)
        .type('application/xml')
        .send('<Error><Code>SignatureDoesNotMatch</Code></Error>');
      return;
    }
    storage.put(key, new Uint8Array(body));
    res.status(200).end();
  });
  router.get('/download/:key', async (req, res) => {
    const key = req.params.key;
    const head = await storage.head(key);
    if (!head) {
      res.status(404).end();
      return;
    }
    const bytes = await storage.readPrefix(key, head.sizeBytes);
    res.type('application/pdf').send(Buffer.from(bytes));
  });
  return router;
}

/** Walks the SRS-16 stages with short pauses, then reports one page and one chunk. */
export class FakeAiClient implements AiClient {
  async ingest(
    _request: IngestRequest,
    onProgress: (event: ProgressEvent) => Promise<void>,
  ): Promise<IngestResult> {
    const stages: ProgressEvent[] = [
      { type: 'progress', stage: 'extracting' },
      { type: 'progress', stage: 'chunking', pageCount: 1 },
      { type: 'progress', stage: 'embedding', chunkCount: 1 },
      { type: 'progress', stage: 'indexing' },
    ];
    for (const stage of stages) {
      await onProgress(stage);
      await new Promise((resolve) => setTimeout(resolve, STAGE_DELAY_MS));
    }
    return {
      type: 'done',
      pageCount: 1,
      chunkCount: 1,
      embedTokens: 10,
      embedRequestTokens: [10],
      maxChunkTokens: 10,
    };
  }

  async deleteVectors(): Promise<void> {}
}
