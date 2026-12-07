import { CONVERSATION_TITLE_MAX_LENGTH, MAX_QUESTION_LENGTH } from '@counselflow/shared';
import { Types } from 'mongoose';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { UnscopedQueryError } from '../src/db/workspaceScopedPlugin.js';
import { ConversationModel, MessageModel } from '../src/models/index.js';
import {
  TEST_DB_STARTUP_TIMEOUT_MS,
  clearTestDatabase,
  startTestDatabase,
  stopTestDatabase,
} from './testDatabase.js';

beforeAll(startTestDatabase, TEST_DB_STARTUP_TIMEOUT_MS);
afterAll(stopTestDatabase);
beforeEach(clearTestDatabase);

function newConversation(overrides: Record<string, unknown> = {}) {
  return {
    workspaceId: new Types.ObjectId(),
    userId: new Types.ObjectId(),
    activeDocumentId: new Types.ObjectId(),
    ...overrides,
  };
}

function citation(overrides: Record<string, unknown> = {}) {
  return {
    marker: 1,
    documentId: new Types.ObjectId(),
    pageStart: 3,
    pageEnd: 4,
    chunkIndex: 7,
    quote: 'Either party may terminate this Agreement on ninety days notice.',
    score: 0.81,
    ...overrides,
  };
}

async function newMessage(overrides: Record<string, unknown> = {}) {
  const conversation = await ConversationModel.create(newConversation());
  return {
    workspaceId: conversation.workspaceId,
    conversationId: conversation._id,
    sender: 'assistant',
    textContent: 'Either party may terminate on 90 days notice [1].',
    status: 'answered',
    citations: [citation()],
    ...overrides,
  };
}

// The model constructor accepts any object, so tests can hand it invalid values on purpose.
async function saveMessage(doc: Record<string, unknown>) {
  return new MessageModel(doc).save();
}

describe('ConversationModel (Figure 3.13, C27)', () => {
  it('stores an untitled conversation with both timestamps', async () => {
    const conversation = await ConversationModel.create(newConversation());
    expect(conversation.title).toBe('');
    expect(conversation.createdAt).toBeInstanceOf(Date);
    expect(conversation.updatedAt).toBeInstanceOf(Date);
  });

  it('rejects a title longer than the limit (plan D8)', async () => {
    await expect(
      ConversationModel.create(
        newConversation({ title: 'x'.repeat(CONVERSATION_TITLE_MAX_LENGTH + 1) }),
      ),
    ).rejects.toThrow(/title/);
  });

  it('refuses queries without workspaceId (SRS §3.4)', async () => {
    const conversation = await ConversationModel.create(newConversation());
    await expect(ConversationModel.findById(conversation._id)).rejects.toThrow(UnscopedQueryError);
    await expect(
      ConversationModel.deleteMany({ activeDocumentId: conversation.activeDocumentId }),
    ).rejects.toThrow(UnscopedQueryError);
  });

  it("does not return another workspace's conversation", async () => {
    const conversation = await ConversationModel.create(newConversation());
    const other = await ConversationModel.findOne({
      _id: conversation._id,
      workspaceId: new Types.ObjectId(),
    });
    expect(other).toBeNull();
  });
});

describe('MessageModel (Figure 3.13, C27, ADR-011)', () => {
  it('stores an assistant answer with integer citations and a timestamp', async () => {
    const message = await saveMessage(await newMessage());
    expect(message.status).toBe('answered');
    expect(message.citations[0]?.pageStart).toBe(3);
    expect(message.timestamp).toBeInstanceOf(Date);
  });

  it('stores a user question without status or citations', async () => {
    const message = await saveMessage(
      await newMessage({
        sender: 'user',
        textContent: 'Can we terminate?',
        status: null,
        citations: [],
      }),
    );
    expect(message.status).toBeNull();
    expect(message.citations).toHaveLength(0);
  });

  it('rejects an assistant message without a status', async () => {
    await expect(saveMessage(await newMessage({ status: null }))).rejects.toThrow(/status/);
  });

  it('rejects a user message with a status or citations', async () => {
    await expect(
      saveMessage(await newMessage({ sender: 'user', status: 'answered', citations: [] })),
    ).rejects.toThrow(/status/);
    await expect(saveMessage(await newMessage({ sender: 'user', status: null }))).rejects.toThrow(
      /citations/,
    );
  });

  it('rejects a question longer than SRS-25 allows', async () => {
    await expect(
      saveMessage(
        await newMessage({
          sender: 'user',
          status: null,
          citations: [],
          textContent: 'q'.repeat(MAX_QUESTION_LENGTH + 1),
        }),
      ),
    ).rejects.toThrow(/SRS-25/);
  });

  it('rejects a citation whose page or chunk index is not an integer', async () => {
    await expect(
      saveMessage(await newMessage({ citations: [citation({ pageStart: 3.5 })] })),
    ).rejects.toThrow(/pageStart/);
    await expect(
      saveMessage(await newMessage({ citations: [citation({ chunkIndex: 1.2 })] })),
    ).rejects.toThrow(/chunkIndex/);
  });

  it('rejects a citation with an empty quote', async () => {
    await expect(
      saveMessage(await newMessage({ citations: [citation({ quote: '' })] })),
    ).rejects.toThrow(/quote/);
  });

  it('refuses queries without workspaceId (SRS §3.4)', async () => {
    const message = await saveMessage(await newMessage());
    await expect(MessageModel.find({ conversationId: message.conversationId })).rejects.toThrow(
      UnscopedQueryError,
    );
  });

  it("does not return another workspace's messages", async () => {
    const message = await saveMessage(await newMessage());
    const found = await MessageModel.find({
      conversationId: message.conversationId,
      workspaceId: new Types.ObjectId(),
    });
    expect(found).toHaveLength(0);
  });
});
