import { z } from 'zod';

/**
 * The AI service's internal API (plan D1, D11): `/internal/ingest` streams NDJSON events and
 * `/internal/vectors/delete` removes a document's vectors. Only the worker calls it.
 */

export const INGEST_STAGES = ['extracting', 'chunking', 'embedding', 'indexing'] as const;
export type IngestStage = (typeof INGEST_STAGES)[number];

const progressEventSchema = z.object({
  type: z.literal('progress'),
  stage: z.enum(INGEST_STAGES),
  pageCount: z.number().int().nonnegative().nullish(),
  chunkCount: z.number().int().nonnegative().nullish(),
});
const doneEventSchema = z.object({
  type: z.literal('done'),
  pageCount: z.number().int().nonnegative(),
  chunkCount: z.number().int().nonnegative(),
  embedTokens: z.number().int().nonnegative(),
  embedRequestTokens: z.array(z.number().int().nonnegative()),
  maxChunkTokens: z.number().int().nonnegative(),
});
const errorEventSchema = z.object({
  type: z.literal('error'),
  code: z.string().min(1),
  message: z.string().min(1),
  retryable: z.boolean(),
});
const ingestEventSchema = z.discriminatedUnion('type', [
  progressEventSchema,
  doneEventSchema,
  errorEventSchema,
]);

export type ProgressEvent = z.infer<typeof progressEventSchema>;
export type DoneEvent = z.infer<typeof doneEventSchema>;
export type ErrorEvent = z.infer<typeof errorEventSchema>;
export type IngestResult = DoneEvent | ErrorEvent;

export interface IngestRequest {
  workspaceId: string;
  documentId: string;
  fileUrl: string;
}

// `/internal/chat` (ADR-010, ADR-011): NDJSON events from the AI service.
const aiCitationSchema = z.object({
  marker: z.number().int().min(1),
  documentId: z.string(),
  pageStart: z.number().int().min(1),
  pageEnd: z.number().int().min(1),
  chunkIndex: z.number().int().min(0),
  quote: z.string().min(1),
  score: z.number(),
});
const chatEventSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('retrieval'),
    chunkCount: z.number().int().nonnegative(),
    topScore: z.number().nullable(),
    threshold: z.number(),
  }),
  z.object({ type: z.literal('token'), text: z.string() }),
  z.object({
    type: z.literal('done'),
    status: z.enum(['answered', 'fallback']),
    answer: z.string().min(1),
    citations: z.array(aiCitationSchema),
    dropped: z.array(z.object({ marker: z.number().int().nullable(), reason: z.string() })),
    llmCalled: z.boolean(),
    usage: z.object({
      queryTokens: z.number().int().nonnegative(),
      inputTokens: z.number().int().nonnegative(),
      reasoningTokens: z.number().int().nonnegative(),
      outputTokens: z.number().int().nonnegative(),
    }),
    timings: z.object({
      firstContentMs: z.number().int().nonnegative().nullable(),
      totalMs: z.number().int().nonnegative(),
    }),
  }),
  z.object({
    type: z.literal('error'),
    code: z.enum(['SERVICE_UNAVAILABLE', 'INTERNAL_ERROR']),
    message: z.string().min(1),
    retryAfterSeconds: z.number().int().positive().nullish(),
  }),
]);

export type AiChatEvent = z.infer<typeof chatEventSchema>;
export type AiChatDone = Extract<AiChatEvent, { type: 'done' }>;
export type AiCitation = z.infer<typeof aiCitationSchema>;

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
}

export interface AiChatRequest {
  requestId: string;
  workspaceId: string;
  documentId: string;
  question: string;
  history: ChatTurn[];
}

export interface AiClient {
  /** Runs ingestion; `onProgress` is awaited for each stage. Throws if no final event arrives. */
  ingest(
    request: IngestRequest,
    onProgress: (event: ProgressEvent) => Promise<void>,
  ): Promise<IngestResult>;
  deleteVectors(workspaceId: string, documentId: string): Promise<void>;
  /** UC-07: the grounded answer as it streams. Aborting `signal` cancels the AI service call. */
  chat(request: AiChatRequest, signal: AbortSignal): AsyncGenerator<AiChatEvent>;
}

/** A failure talking to the AI service; the job is retried (ADR-009). */
export class AiServiceError extends Error {
  override name = 'AiServiceError';
}

export interface HttpAiClientConfig {
  baseUrl: string;
  apiKey: string;
  ingestTimeoutMs: number;
  requestTimeoutMs: number;
}

const SERVICE_KEY_HEADER = 'X-Service-Key';

export class HttpAiClient implements AiClient {
  constructor(
    private readonly config: HttpAiClientConfig,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  async ingest(
    request: IngestRequest,
    onProgress: (event: ProgressEvent) => Promise<void>,
  ): Promise<IngestResult> {
    const response = await this.post('/internal/ingest', request, this.config.ingestTimeoutMs);
    if (!response.body) throw new AiServiceError('Ingest response has no body');
    for await (const line of readLines(response.body)) {
      const parsed = ingestEventSchema.safeParse(parseJson(line));
      if (!parsed.success) throw new AiServiceError('Malformed ingest event');
      const event = parsed.data;
      if (event.type === 'progress') await onProgress(event);
      else return event;
    }
    throw new AiServiceError('Ingest stream ended without a result');
  }

  async deleteVectors(workspaceId: string, documentId: string): Promise<void> {
    await this.post(
      '/internal/vectors/delete',
      { workspaceId, documentId },
      this.config.requestTimeoutMs,
    );
  }

  async *chat(request: AiChatRequest, signal: AbortSignal): AsyncGenerator<AiChatEvent> {
    // The caller's signal bounds the whole stream (ADR-010 cap, client disconnect).
    const response = await this.post('/internal/chat', request, undefined, signal);
    if (!response.body) throw new AiServiceError('Chat response has no body');
    for await (const line of readLines(response.body)) {
      const parsed = chatEventSchema.safeParse(parseJson(line));
      if (!parsed.success) throw new AiServiceError('Malformed chat event');
      yield parsed.data;
    }
  }

  private async post(
    path: string,
    body: unknown,
    timeoutMs: number | undefined,
    signal?: AbortSignal,
  ): Promise<Response> {
    const url = new URL(path, this.config.baseUrl);
    let response: Response;
    try {
      response = await this.fetchFn(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', [SERVICE_KEY_HEADER]: this.config.apiKey },
        body: JSON.stringify(body),
        signal: signal ?? AbortSignal.timeout(timeoutMs ?? this.config.requestTimeoutMs),
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      throw new AiServiceError(`AI service unreachable: ${(err as Error).name}`);
    }
    if (!response.ok) {
      await response.body?.cancel();
      throw new AiServiceError(`AI service returned ${response.status} for ${path}`);
    }
    return response;
  }
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line);
  } catch {
    throw new AiServiceError('Malformed AI service event');
  }
}

/** Splits a byte stream into non-empty lines; a line may arrive split across chunks. */
async function* readLines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  let buffered = '';
  for await (const chunk of body) {
    buffered += decoder.decode(chunk, { stream: true });
    let newline = buffered.indexOf('\n');
    while (newline !== -1) {
      const line = buffered.slice(0, newline).trim();
      buffered = buffered.slice(newline + 1);
      if (line) yield line;
      newline = buffered.indexOf('\n');
    }
  }
  const last = (buffered + decoder.decode()).trim();
  if (last) yield last;
}
