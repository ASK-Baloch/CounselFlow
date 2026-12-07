import {
  AI_UNAVAILABLE_MESSAGE,
  ANSWER_NOT_FOUND_MESSAGE,
  EMPTY_QUESTION_MESSAGE,
  chatStreamEventSchema,
  conversationResponseSchema,
  listConversationsResponseSchema,
  listMessagesResponseSchema,
  type ChatStreamEvent,
  type DocumentStatus,
} from '@counselflow/shared';
import bcrypt from 'bcrypt';
import type { Express } from 'express';
import { Types } from 'mongoose';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  AiChatDone,
  AiChatEvent,
  AiChatRequest,
  AiClient,
  AiCitation,
} from '../src/ai/aiClient.js';
import { IngestionService } from '../src/documents/ingestionService.js';
import { createLogger } from '../src/lib/logger.js';
import { ConversationModel, DocumentModel, MessageModel, UserModel } from '../src/models/index.js';
import { documentObjectKey } from '../src/storage/documentStorage.js';
import { MemoryDocumentStorage } from '../src/storage/memoryStorage.js';
import { InMemoryMailer, buildTestApp, type testConfig } from './helpers.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './testDatabase.js';

// Fake test-only password; never a real credential.
const PASSWORD = 'violet-anchor-meadow-1987'; // gitleaks:allow
const TEST_TIMEOUT_MS = 60_000;

type Script = (request: AiChatRequest, signal: AbortSignal) => AsyncGenerator<AiChatEvent>;

/** Stands in for the AI service's /internal/chat. */
class ChatAi implements AiClient {
  requests: AiChatRequest[] = [];
  script: Script = answered;

  async ingest(): Promise<never> {
    throw new Error('not used');
  }

  async deleteVectors(): Promise<void> {}

  chat(request: AiChatRequest, signal: AbortSignal): AsyncGenerator<AiChatEvent> {
    this.requests.push(request);
    return this.script(request, signal);
  }
}

function citation(documentId: string, overrides: Partial<AiCitation> = {}): AiCitation {
  return {
    marker: 1,
    documentId,
    pageStart: 2,
    pageEnd: 3,
    chunkIndex: 4,
    quote: 'thirty (30) days after written notice',
    score: 0.82,
    ...overrides,
  };
}

function done(overrides: Partial<AiChatDone>): AiChatDone {
  return {
    type: 'done',
    status: 'answered',
    answer: 'Thirty days [1].',
    citations: [],
    dropped: [],
    llmCalled: true,
    usage: { queryTokens: 5, inputTokens: 900, reasoningTokens: 20, outputTokens: 40 },
    timings: { firstContentMs: 400, totalMs: 900 },
    ...overrides,
  };
}

async function* answered(req: AiChatRequest): AsyncGenerator<AiChatEvent> {
  yield { type: 'retrieval', chunkCount: 2, topScore: 0.82, threshold: 0.75 };
  yield { type: 'token', text: 'Thirty ' };
  yield { type: 'token', text: 'days [1].' };
  yield done({ citations: [citation(req.documentId)] });
}

interface Caller {
  token: string;
  userId: string;
  workspaceId: string;
}

let app: Express;
let ai: ChatAi;

function build(overrides: Partial<typeof testConfig> = {}) {
  ai = new ChatAi();
  app = buildTestApp(
    overrides,
    () => 'up',
    undefined,
    new InMemoryMailer(),
    new MemoryDocumentStorage(),
    ai,
  );
}

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(async () => {
  await clearTestDatabase();
  build();
});

async function registerAndLogin(email: string): Promise<Caller> {
  const reg = await request(app)
    .post('/api/v1/auth/register')
    .send({ fullName: 'Test User', email, password: PASSWORD, firmName: 'Khan & Co' });
  expect(reg.status).toBe(201);
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return {
    token: res.body.accessToken as string,
    userId: res.body.user.id as string,
    workspaceId: res.body.user.workspaceId as string,
  };
}

let passwordHash: string | undefined;
async function addMember(workspaceId: string, email: string): Promise<Caller> {
  passwordHash ??= await bcrypt.hash(PASSWORD, 12);
  await UserModel.create({ workspaceId, fullName: email, email, passwordHash, role: 'standard' });
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  return { token: res.body.accessToken as string, userId: res.body.user.id as string, workspaceId };
}

async function seedDocument(caller: Caller, status: DocumentStatus = 'ready') {
  const _id = new Types.ObjectId();
  return DocumentModel.create({
    _id,
    workspaceId: caller.workspaceId,
    uploadedBy: caller.userId,
    title: 'Lease',
    originalFilename: 'Lease.pdf',
    storagePath: documentObjectKey(caller.workspaceId, _id.toString()),
    sizeBytes: 1000,
    status,
    pageCount: 4,
  });
}

const auth = (caller: Caller) => ({ Authorization: `Bearer ${caller.token}` });

async function startConversation(caller: Caller, documentId: string): Promise<string> {
  const res = await request(app)
    .post(`/api/v1/documents/${documentId}/conversations`)
    .set(auth(caller));
  expect(res.status).toBe(201);
  return conversationResponseSchema.parse(res.body).conversation.id;
}

function parseEvents(text: string): ChatStreamEvent[] {
  return text
    .split('\n\n')
    .map((block) => block.trim())
    .filter((block) => block.startsWith('data: '))
    .map((block) => chatStreamEventSchema.parse(JSON.parse(block.slice('data: '.length))));
}

async function ask(caller: Caller, conversationId: string, question: string) {
  const res = await request(app)
    .post(`/api/v1/conversations/${conversationId}/messages`)
    .set(auth(caller))
    .send({ question });
  return { res, events: res.status === 200 ? parseEvents(res.text) : [] };
}

describe('conversations (SRS-31, UC-07)', { timeout: TEST_TIMEOUT_MS }, () => {
  it('starts a conversation on a Ready document and lists only the caller’s own', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const member = await addMember(owner.workspaceId, 'member@test.counselflow.local');
    const doc = await seedDocument(owner);
    const mine = await startConversation(owner, doc._id.toString());
    await startConversation(member, doc._id.toString());

    const res = await request(app)
      .get(`/api/v1/documents/${doc._id.toString()}/conversations`)
      .set(auth(owner));
    expect(res.status).toBe(200);
    const { conversations } = listConversationsResponseSchema.parse(res.body);
    expect(conversations.map((c) => c.id)).toEqual([mine]);
    expect(conversations[0]?.title).toBe('');
  });

  it.each(['uploaded', 'embedding', 'failed'] as const)(
    'refuses to start a conversation on a %s document (409)',
    async (status) => {
      const owner = await registerAndLogin('owner@test.counselflow.local');
      const doc = await seedDocument(owner, status);
      const res = await request(app)
        .post(`/api/v1/documents/${doc._id.toString()}/conversations`)
        .set(auth(owner));
      expect(res.status).toBe(409);
      expect(res.body.error.code).toBe('DOCUMENT_NOT_READY');
    },
  );

  it('returns 404 for another workspace’s document and conversations', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const other = await registerAndLogin('other@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());

    for (const res of [
      await request(app)
        .post(`/api/v1/documents/${doc._id.toString()}/conversations`)
        .set(auth(other)),
      await request(app)
        .get(`/api/v1/documents/${doc._id.toString()}/conversations`)
        .set(auth(other)),
      await request(app).get(`/api/v1/conversations/${conversationId}/messages`).set(auth(other)),
      (await ask(other, conversationId, 'What is the term?')).res,
    ]) {
      expect(res.status).toBe(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
    }
    expect(ai.requests).toHaveLength(0);
    expect(await ConversationModel.countDocuments({ workspaceId: other.workspaceId })).toBe(0);
  });

  it('keeps a conversation private from other members of the same workspace (plan D8)', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const member = await addMember(owner.workspaceId, 'member@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());

    const res = await request(app)
      .get(`/api/v1/conversations/${conversationId}/messages`)
      .set(auth(member));
    expect(res.status).toBe(404);
    expect((await ask(member, conversationId, 'Who signed?')).res.status).toBe(404);
  });

  it('requires a login', async () => {
    const res = await request(app).get(`/api/v1/conversations/${'a'.repeat(24)}/messages`);
    expect(res.status).toBe(401);
  });
});

describe('asking a question (UC-07, ADR-010)', { timeout: TEST_TIMEOUT_MS }, () => {
  it('streams ready, the answer tokens and the saved pair as SSE', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());

    const { res, events } = await ask(owner, conversationId, '  How much notice is needed?  ');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/^text\/event-stream/);
    expect(res.headers['cache-control']).toBe('no-cache, no-store, no-transform');
    expect(res.headers['x-accel-buffering']).toBe('no');
    expect(res.headers['content-encoding']).toBeUndefined();

    expect(events.map((e) => e.type)).toEqual(['ready', 'token', 'token', 'done']);
    expect(events[0]).toEqual({ type: 'ready', conversationId });
    const last = events.at(-1);
    if (last?.type !== 'done') throw new Error('expected done');
    expect(last.userMessage.textContent).toBe('How much notice is needed?');
    expect(last.assistantMessage).toMatchObject({
      sender: 'assistant',
      status: 'answered',
      textContent: 'Thirty days [1].',
      citations: [{ marker: 1, documentId: doc._id.toString(), pageStart: 2, pageEnd: 3 }],
    });

    // The AI service was asked about this workspace's document, with the trimmed question.
    expect(ai.requests[0]).toMatchObject({
      workspaceId: owner.workspaceId,
      documentId: doc._id.toString(),
      question: 'How much notice is needed?',
      history: [],
    });
    const transcript = await request(app)
      .get(`/api/v1/conversations/${conversationId}/messages`)
      .set(auth(owner));
    const { messages } = listMessagesResponseSchema.parse(transcript.body);
    expect(messages.map((m) => m.sender)).toEqual(['user', 'assistant']);
    const conversation = await ConversationModel.findOne({
      _id: conversationId,
      workspaceId: owner.workspaceId,
    });
    expect(conversation?.title).toBe('How much notice is needed?');
  });

  it('sends exactly the last 4 completed pairs as history, oldest first (SRS-32)', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());
    for (let i = 1; i <= 5; i += 1) await ask(owner, conversationId, `Question ${i}`);

    await ask(owner, conversationId, 'Question 6');
    const history = ai.requests.at(-1)?.history ?? [];
    expect(history).toHaveLength(8);
    expect(history.filter((t) => t.role === 'user').map((t) => t.content)).toEqual([
      'Question 2',
      'Question 3',
      'Question 4',
      'Question 5',
    ]);
    expect(history[0]?.role).toBe('user');
    expect(history.at(-1)).toEqual({ role: 'assistant', content: 'Thirty days [1].' });
  });

  it('saves the UC-07 fallback when nothing clears the threshold', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());
    ai.script = async function* () {
      yield { type: 'retrieval', chunkCount: 0, topScore: 0.3, threshold: 0.75 };
      yield done({ status: 'fallback', answer: ANSWER_NOT_FOUND_MESSAGE, llmCalled: false });
    };

    const { events } = await ask(owner, conversationId, 'What is the rent?');
    const last = events.at(-1);
    if (last?.type !== 'done') throw new Error('expected done');
    expect(last.assistantMessage).toMatchObject({
      status: 'fallback',
      textContent: ANSWER_NOT_FOUND_MESSAGE,
      citations: [],
    });
  });

  it('drops a citation that names another document', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());
    ai.script = async function* (req) {
      yield done({
        citations: [
          citation(req.documentId),
          citation(new Types.ObjectId().toString(), { marker: 2 }),
        ],
      });
    };
    const { events } = await ask(owner, conversationId, 'Notice?');
    const last = events.at(-1);
    if (last?.type !== 'done') throw new Error('expected done');
    expect(last.assistantMessage.citations.map((c) => c.marker)).toEqual([1]);
  });

  it('reports Groq being unavailable with the retry hint and saves nothing (UC-07 alt 2)', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());
    ai.script = async function* () {
      yield { type: 'retrieval', chunkCount: 2, topScore: 0.8, threshold: 0.75 };
      yield {
        type: 'error',
        code: 'SERVICE_UNAVAILABLE',
        message: AI_UNAVAILABLE_MESSAGE,
        retryAfterSeconds: 12,
      };
    };

    const { events } = await ask(owner, conversationId, 'Notice?');
    expect(events.at(-1)).toEqual({
      type: 'error',
      code: 'SERVICE_UNAVAILABLE',
      message: AI_UNAVAILABLE_MESSAGE,
      retryAfterSeconds: 12,
    });
    expect(await MessageModel.countDocuments({ workspaceId: owner.workspaceId })).toBe(0);
  });

  it('reports an unreachable AI service as unavailable and saves nothing', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());
    ai.script = async function* () {
      yield { type: 'token', text: 'Par' };
      throw new Error('connection reset');
    };

    const { events } = await ask(owner, conversationId, 'Notice?');
    expect(events.map((e) => e.type)).toEqual(['ready', 'token', 'error']);
    expect(events.at(-1)).toMatchObject({ code: 'SERVICE_UNAVAILABLE' });
    expect(await MessageModel.countDocuments({ workspaceId: owner.workspaceId })).toBe(0);
  });

  it('ends a stream that runs past its time limit and saves nothing (ADR-010)', async () => {
    build({ CHAT_STREAM_MAX_SECONDS: 1 });
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());
    ai.script = async function* (_req, signal) {
      yield { type: 'token', text: 'Slow' };
      await new Promise<void>((_resolve, reject) => {
        signal.addEventListener('abort', () => reject(new Error('aborted')));
      });
    };

    const { events } = await ask(owner, conversationId, 'Notice?');
    expect(events.at(-1)).toEqual({
      type: 'error',
      code: 'SERVICE_UNAVAILABLE',
      message: AI_UNAVAILABLE_MESSAGE,
    });
    expect(await MessageModel.countDocuments({ workspaceId: owner.workspaceId })).toBe(0);
  });

  it.each([
    ['', EMPTY_QUESTION_MESSAGE],
    ['   ', EMPTY_QUESTION_MESSAGE],
    ['q'.repeat(1001), 'Questions can be at most 1000 characters.'],
  ])('refuses an invalid question (%#) before streaming', async (question, message) => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());
    const { res } = await ask(owner, conversationId, question);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_ERROR');
    expect(res.body.error.details[0].message).toBe(message);
    expect(ai.requests).toHaveLength(0);
  });

  it('refuses a question once the document is no longer Ready (409)', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());
    await DocumentModel.updateOne(
      { _id: doc._id, workspaceId: owner.workspaceId },
      { $set: { status: 'embedding' } },
    );
    const { res } = await ask(owner, conversationId, 'Notice?');
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('DOCUMENT_NOT_READY');
  });

  it('allows one open answer per user (409 CHAT_IN_PROGRESS)', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());
    let release: () => void = () => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let started: () => void = () => {};
    const streaming = new Promise<void>((resolve) => {
      started = resolve;
    });
    ai.script = async function* (req) {
      started();
      await held;
      yield done({ citations: [citation(req.documentId)] });
    };

    const first = ask(owner, conversationId, 'First?');
    await streaming;
    const second = await ask(owner, conversationId, 'Second?');
    expect(second.res.status).toBe(409);
    expect(second.res.body.error.code).toBe('CHAT_IN_PROGRESS');
    release();
    expect((await first).events.at(-1)?.type).toBe('done');
  });

  it('limits questions per user per minute (plan D12)', async () => {
    build({ CHAT_RATE_LIMIT_PER_MINUTE: 2 });
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const conversationId = await startConversation(owner, doc._id.toString());
    expect((await ask(owner, conversationId, 'One?')).res.status).toBe(200);
    expect((await ask(owner, conversationId, 'Two?')).res.status).toBe(200);
    const third = await ask(owner, conversationId, 'Three?');
    expect(third.res.status).toBe(429);
    expect(third.res.body.error.code).toBe('RATE_LIMITED');
  });
});

describe('document deletion cascade (SRS-17, plan D11)', { timeout: TEST_TIMEOUT_MS }, () => {
  it('removes the document’s conversations and messages, and keeps other documents’', async () => {
    const owner = await registerAndLogin('owner@test.counselflow.local');
    const doc = await seedDocument(owner);
    const keep = await seedDocument(owner);
    const gone = await startConversation(owner, doc._id.toString());
    const kept = await startConversation(owner, keep._id.toString());
    await ask(owner, gone, 'Notice?');
    await ask(owner, kept, 'Notice?');
    await DocumentModel.updateOne(
      { _id: doc._id, workspaceId: owner.workspaceId },
      { $set: { status: 'deleting' } },
    );

    const ingestion = new IngestionService(
      new MemoryDocumentStorage(),
      ai,
      { fileUrlTtlSeconds: 300 },
      createLogger('silent'),
    );
    await ingestion.deleteDocument({
      workspaceId: new Types.ObjectId(owner.workspaceId),
      documentId: doc._id,
    });

    const workspaceId = owner.workspaceId;
    expect(await ConversationModel.countDocuments({ workspaceId, _id: gone })).toBe(0);
    expect(await MessageModel.countDocuments({ workspaceId, conversationId: gone })).toBe(0);
    expect(await ConversationModel.countDocuments({ workspaceId, _id: kept })).toBe(1);
    expect(await MessageModel.countDocuments({ workspaceId, conversationId: kept })).toBe(2);
  });
});
