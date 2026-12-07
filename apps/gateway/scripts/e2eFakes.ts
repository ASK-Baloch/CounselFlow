/**
 * Test-only stand-ins for R2 and the AI service in the Playwright run (Phase 2 plan D14).
 * Never used by the real gateway or worker.
 */
import { ANSWER_NOT_FOUND_MESSAGE } from '@counselflow/shared';
import express, { Router } from 'express';
import type {
  AiChatEvent,
  AiChatRequest,
  AiClient,
  IngestRequest,
  IngestResult,
  ProgressEvent,
} from '../src/ai/aiClient.js';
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

  /**
   * UC-07 against `public/demo-contract.pdf`: a question about rent is out of scope (fallback, no
   * LLM); anything else gets a streamed answer citing page 2 with a quote copied from that page.
   */
  async *chat(request: AiChatRequest): AsyncGenerator<AiChatEvent> {
    const usage = { queryTokens: 5, inputTokens: 0, reasoningTokens: 0, outputTokens: 0 };
    if (/\brent\b/i.test(request.question)) {
      yield { type: 'retrieval', chunkCount: 0, topScore: 0.2, threshold: 0.75 };
      yield {
        type: 'done',
        status: 'fallback',
        answer: ANSWER_NOT_FOUND_MESSAGE,
        citations: [],
        dropped: [],
        llmCalled: false,
        usage,
        timings: { firstContentMs: null, totalMs: 5 },
      };
      return;
    }
    yield { type: 'retrieval', chunkCount: 1, topScore: 0.9, threshold: 0.75 };
    // e2e/fixtures/bottom-quote.pdf: the cited sentence is at the bottom of page 2.
    const bottom = /notice period/i.test(request.question);
    const answer = bottom ? BOTTOM_ANSWER : FAKE_ANSWER;
    const quote = bottom ? BOTTOM_QUOTE : FAKE_QUOTE;
    for (const text of answer.match(/.{1,12}/g) ?? []) {
      await new Promise((resolve) => setTimeout(resolve, TOKEN_DELAY_MS));
      yield { type: 'token', text };
    }
    yield {
      type: 'done',
      status: 'answered',
      answer,
      citations: [
        {
          marker: 1,
          documentId: request.documentId,
          pageStart: 2,
          pageEnd: 2,
          chunkIndex: 0,
          quote,
          score: 0.9,
        },
      ],
      dropped: [],
      llmCalled: true,
      usage: { ...usage, inputTokens: 100, reasoningTokens: 5, outputTokens: 20 },
      timings: { firstContentMs: 50, totalMs: 200 },
    };
  }
}

const TOKEN_DELAY_MS = 40;
// Copied from page 2 of apps/web/public/demo-contract.pdf, so the viewer can highlight it.
const FAKE_QUOTE =
  'Either party may terminate this Agreement for a material breach that remains uncured thirty (30) days after written notice.';
const FAKE_ANSWER =
  'Either party may terminate for a material breach left uncured 30 days after written notice [1].';
// Copied from page 2 of apps/web/e2e/fixtures/bottom-quote.pdf (near the bottom of the page).
const BOTTOM_QUOTE = 'The notice period for termination for convenience is ninety (90) days.';
const BOTTOM_ANSWER = 'The notice period for termination for convenience is 90 days [1].';
