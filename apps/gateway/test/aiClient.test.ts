import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { AiServiceError, HttpAiClient, type ProgressEvent } from '../src/ai/aiClient.js';

// Fake test-only key; never a real credential.
const KEY = 'test-service-key-0123456789abcdef0123'; // gitleaks:allow
const REQUEST = { workspaceId: 'a'.repeat(24), documentId: 'b'.repeat(24), fileUrl: 'https://x/y' };

let server: Server | undefined;
afterEach(
  () => new Promise<void>((resolve) => (server ? server.close(() => resolve()) : resolve())),
);

interface Seen {
  path?: string;
  key?: string;
  body?: unknown;
}

/** A local AI service stand-in that writes `parts` with a pause between them. */
async function serve(status: number, parts: string[], seen: Seen = {}): Promise<HttpAiClient> {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    let raw = '';
    req.on('data', (c: Buffer) => (raw += c.toString()));
    req.on('end', async () => {
      seen.path = req.url;
      seen.key = req.headers['x-service-key'] as string;
      seen.body = JSON.parse(raw);
      res.writeHead(status, { 'Content-Type': 'application/x-ndjson' });
      for (const part of parts) {
        res.write(part);
        await new Promise((r) => setTimeout(r, 5));
      }
      res.end();
    });
  });
  await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  return new HttpAiClient({
    baseUrl: `http://127.0.0.1:${port}`,
    apiKey: KEY,
    ingestTimeoutMs: 5000,
    requestTimeoutMs: 5000,
  });
}

const line = (o: object) => `${JSON.stringify(o)}\n`;
const done = {
  type: 'done',
  pageCount: 1,
  chunkCount: 1,
  embedTokens: 9,
  embedRequestTokens: [9],
  maxChunkTokens: 9,
};

describe('HttpAiClient', () => {
  it('sends the service key and reads NDJSON events split across chunks', async () => {
    const seen: Seen = {};
    const text =
      line({ type: 'progress', stage: 'extracting' }) +
      line({ type: 'progress', stage: 'chunking', pageCount: 1 }) +
      line(done);
    // Split mid-line to check buffering.
    const client = await serve(200, [text.slice(0, 20), text.slice(20, 61), text.slice(61)], seen);
    const progress: ProgressEvent[] = [];
    const result = await client.ingest(REQUEST, async (e) => {
      progress.push(e);
    });
    expect(seen).toEqual({ path: '/internal/ingest', key: KEY, body: REQUEST });
    expect(progress.map((e) => e.stage)).toEqual(['extracting', 'chunking']);
    expect(result).toEqual(done);
  });

  it('returns an error event as the result', async () => {
    const error = { type: 'error', code: 'NO_TEXT', message: 'No text.', retryable: false };
    const client = await serve(200, [line(error)]);
    expect(await client.ingest(REQUEST, async () => {})).toEqual(error);
  });

  it.each([
    ['a stream without a result', 200, [line({ type: 'progress', stage: 'extracting' })]],
    ['a malformed line', 200, ['not json\n']],
    ['an unknown event', 200, [line({ type: 'progress', stage: 'teleporting' })]],
    ['a non-2xx status', 500, ['']],
  ])('throws AiServiceError on %s', async (_name, status, parts) => {
    const client = await serve(status, parts);
    await expect(client.ingest(REQUEST, async () => {})).rejects.toBeInstanceOf(AiServiceError);
  });

  it('deletes vectors and fails on an unreachable service', async () => {
    const seen: Seen = {};
    const client = await serve(200, ['{"deleted":true}'], seen);
    await client.deleteVectors('a'.repeat(24), 'b'.repeat(24));
    expect(seen.path).toBe('/internal/vectors/delete');
    expect(seen.body).toEqual({ workspaceId: 'a'.repeat(24), documentId: 'b'.repeat(24) });

    const offline = new HttpAiClient({
      baseUrl: 'http://127.0.0.1:9',
      apiKey: KEY,
      ingestTimeoutMs: 1000,
      requestTimeoutMs: 1000,
    });
    await expect(offline.deleteVectors('a', 'b')).rejects.toBeInstanceOf(AiServiceError);
  });
});
