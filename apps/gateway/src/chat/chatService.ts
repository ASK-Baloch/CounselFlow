import {
  AI_UNAVAILABLE_MESSAGE,
  CONVERSATION_TITLE_MAX_LENGTH,
  type ChatStreamEvent,
  type Citation,
  type PublicConversation,
  type PublicMessage,
} from '@counselflow/shared';
import mongoose, { Types } from 'mongoose';
import type { Logger } from 'pino';
import type { AiChatDone, AiClient, ChatTurn } from '../ai/aiClient.js';
import type { DocumentService } from '../documents/documentService.js';
import { HttpError } from '../lib/httpError.js';
import {
  ConversationModel,
  MessageModel,
  type ConversationRecordDocument,
  type MessageRecordDocument,
} from '../models/index.js';
import type { WorkspaceScope } from '../workspaces/workspaceScope.js';

// Newest first; enough for a resume list without paging (plan D8).
export const CONVERSATION_LIST_LIMIT = 50;

const NOT_READY_MESSAGE = 'This document is not ready for questions yet.';

export interface ChatServiceConfig {
  /** SRS-32: question-answer pairs sent to the model as history. */
  historyPairs: number;
}

/** Everything checked before the answer stream opens (so failures are plain JSON errors). */
export interface PreparedQuestion {
  scope: WorkspaceScope;
  conversation: ConversationRecordDocument;
  documentId: string;
  history: ChatTurn[];
}

const UNAVAILABLE: ChatStreamEvent = {
  type: 'error',
  code: 'SERVICE_UNAVAILABLE',
  message: AI_UNAVAILABLE_MESSAGE,
};

function conversationNotFound(): HttpError {
  return new HttpError(404, 'NOT_FOUND', 'Conversation not found.');
}

export function toPublicConversation(conversation: ConversationRecordDocument): PublicConversation {
  return {
    id: conversation._id.toString(),
    activeDocumentId: conversation.activeDocumentId.toString(),
    title: conversation.title,
    createdAt: conversation.createdAt.toISOString(),
    updatedAt: conversation.updatedAt.toISOString(),
  };
}

export function toPublicMessage(message: MessageRecordDocument): PublicMessage {
  return {
    id: message._id.toString(),
    conversationId: message.conversationId.toString(),
    sender: message.sender,
    textContent: message.textContent,
    ...(message.status ? { status: message.status } : {}),
    citations: message.citations.map((c): Citation => ({
      marker: c.marker,
      documentId: c.documentId.toString(),
      pageStart: c.pageStart,
      pageEnd: c.pageEnd,
      chunkIndex: c.chunkIndex,
      quote: c.quote,
      score: c.score,
    })),
    timestamp: message.timestamp.toISOString(),
  };
}

/** UC-07: conversations per document (SRS-31), history (SRS-32) and the grounded answer. */
export class ChatService {
  constructor(
    private readonly documents: DocumentService,
    private readonly ai: AiClient,
    private readonly config: ChatServiceConfig,
    private readonly logger: Logger,
    private readonly now: () => Date = () => new Date(),
  ) {}

  /** The caller's own conversations about a document (plan D8: private to their user). */
  async listConversations(
    scope: WorkspaceScope,
    userId: string,
    documentId: string,
  ): Promise<ConversationRecordDocument[]> {
    const document = await this.documents.getDocument(scope, documentId);
    return ConversationModel.find({
      workspaceId: scope.workspaceId,
      activeDocumentId: document._id,
      userId: new Types.ObjectId(userId),
    })
      .sort({ updatedAt: -1, _id: -1 })
      .limit(CONVERSATION_LIST_LIMIT);
  }

  /** UC-07 pre-condition 2: only a Ready document can be asked about. */
  async createConversation(
    scope: WorkspaceScope,
    userId: string,
    documentId: string,
  ): Promise<ConversationRecordDocument> {
    const document = await this.documents.getDocument(scope, documentId);
    if (document.status !== 'ready') {
      throw new HttpError(409, 'DOCUMENT_NOT_READY', NOT_READY_MESSAGE);
    }
    return ConversationModel.create({
      workspaceId: scope.workspaceId,
      userId: new Types.ObjectId(userId),
      activeDocumentId: document._id,
    });
  }

  async listMessages(
    scope: WorkspaceScope,
    userId: string,
    conversationId: string,
  ): Promise<MessageRecordDocument[]> {
    const conversation = await this.findConversation(scope, userId, conversationId);
    return MessageModel.find({
      workspaceId: scope.workspaceId,
      conversationId: conversation._id,
    }).sort({ timestamp: 1, _id: 1 });
  }

  async prepareQuestion(
    scope: WorkspaceScope,
    userId: string,
    conversationId: string,
  ): Promise<PreparedQuestion> {
    const conversation = await this.findConversation(scope, userId, conversationId);
    const document = await this.documents.getDocument(
      scope,
      conversation.activeDocumentId.toString(),
    );
    if (document.status !== 'ready') {
      throw new HttpError(409, 'DOCUMENT_NOT_READY', NOT_READY_MESSAGE);
    }
    return {
      scope,
      conversation,
      documentId: document._id.toString(),
      history: await this.history(scope, conversation._id),
    };
  }

  /**
   * Streams the AI service's answer. The question and the answer are saved together, in one
   * transaction, only once the answer is complete; a failure or an aborted stream saves nothing
   * (UC-07 alt 2, plan D9). Throws only when `signal` is aborted.
   */
  async *answer(
    prepared: PreparedQuestion,
    question: string,
    requestId: string,
    signal: AbortSignal,
  ): AsyncGenerator<ChatStreamEvent> {
    const askedAt = this.now();
    let done: AiChatDone | undefined;
    try {
      const events = this.ai.chat(
        {
          requestId,
          workspaceId: prepared.scope.workspaceId.toString(),
          documentId: prepared.documentId,
          question,
          history: prepared.history,
        },
        signal,
      );
      for await (const event of events) {
        if (event.type === 'token') {
          yield { type: 'token', text: event.text };
        } else if (event.type === 'retrieval') {
          this.logger.info(
            { requestId, chunkCount: event.chunkCount, topScore: event.topScore },
            'Chat retrieval',
          );
        } else if (event.type === 'error') {
          this.logger.warn({ requestId, code: event.code }, 'Chat answer failed');
          yield {
            ...UNAVAILABLE,
            ...(event.retryAfterSeconds ? { retryAfterSeconds: event.retryAfterSeconds } : {}),
          };
          return;
        } else {
          done = event;
          break;
        }
      }
    } catch (err) {
      if (signal.aborted) throw err;
      this.logger.warn({ requestId, err: (err as Error).name }, 'AI service failed during chat');
      yield UNAVAILABLE;
      return;
    }
    if (!done) {
      this.logger.warn({ requestId }, 'Chat stream ended without an answer');
      yield UNAVAILABLE;
      return;
    }
    if (signal.aborted) return;

    const [userMessage, assistantMessage] = await this.save(prepared, question, askedAt, done);
    this.logger.info(
      {
        requestId,
        status: done.status,
        citations: assistantMessage.citations.length,
        dropped: done.dropped.length,
        llmCalled: done.llmCalled,
        usage: done.usage,
        timings: done.timings,
      },
      'Chat answered',
    );
    yield {
      type: 'done',
      userMessage: toPublicMessage(userMessage),
      assistantMessage: toPublicMessage(assistantMessage),
    };
  }

  private async findConversation(
    scope: WorkspaceScope,
    userId: string,
    conversationId: string,
  ): Promise<ConversationRecordDocument> {
    if (!Types.ObjectId.isValid(conversationId)) throw conversationNotFound();
    const conversation = await ConversationModel.findOne({
      _id: new Types.ObjectId(conversationId),
      workspaceId: scope.workspaceId,
      userId: new Types.ObjectId(userId),
    });
    if (!conversation) throw conversationNotFound();
    return conversation;
  }

  /** SRS-32: the last `historyPairs` completed pairs, oldest first. */
  private async history(
    scope: WorkspaceScope,
    conversationId: Types.ObjectId,
  ): Promise<ChatTurn[]> {
    if (this.config.historyPairs === 0) return [];
    const recent = await MessageModel.find({ workspaceId: scope.workspaceId, conversationId })
      .sort({ timestamp: -1, _id: -1 })
      .limit(this.config.historyPairs * 2);
    const turns = recent.reverse().map((m) => ({ role: m.sender, content: m.textContent }));
    // Pairs are saved together, so this only trims a window that starts mid-pair.
    return turns[0]?.role === 'assistant' ? turns.slice(1) : turns;
  }

  private async save(
    prepared: PreparedQuestion,
    question: string,
    askedAt: Date,
    done: AiChatDone,
  ): Promise<[MessageRecordDocument, MessageRecordDocument]> {
    const { scope, conversation, documentId } = prepared;
    // ADR-011: the AI service validated each citation against this document's chunks.
    const citations = done.citations.filter((c) => c.documentId === documentId);
    if (citations.length !== done.citations.length) {
      this.logger.warn({ documentId }, 'Dropped citations for another document');
    }
    const dbSession = await mongoose.startSession();
    try {
      return await dbSession.withTransaction(async () => {
        const [userMessage, assistantMessage] = await MessageModel.create(
          [
            {
              workspaceId: scope.workspaceId,
              conversationId: conversation._id,
              sender: 'user',
              textContent: question,
              timestamp: askedAt,
            },
            {
              workspaceId: scope.workspaceId,
              conversationId: conversation._id,
              sender: 'assistant',
              textContent: done.answer,
              status: done.status,
              citations: citations.map((c) => ({
                ...c,
                documentId: new Types.ObjectId(c.documentId),
              })),
              timestamp: this.now(),
            },
          ],
          { session: dbSession, ordered: true },
        );
        if (!userMessage || !assistantMessage) throw new Error('messages were not created');
        const update = conversation.title
          ? { $set: { updatedAt: this.now() } }
          : { $set: { title: question.slice(0, CONVERSATION_TITLE_MAX_LENGTH).trim() } };
        const result = await ConversationModel.updateOne(
          { _id: conversation._id, workspaceId: scope.workspaceId },
          update,
          { session: dbSession },
        );
        // The document (and its conversations) was deleted while the answer streamed.
        if (result.matchedCount !== 1) throw conversationNotFound();
        return [userMessage, assistantMessage];
      });
    } finally {
      await dbSession.endSession();
    }
  }
}
