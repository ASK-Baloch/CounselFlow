import { randomUUID } from 'node:crypto';
import {
  AI_UNAVAILABLE_MESSAGE,
  askQuestionRequestSchema,
  type AskQuestionRequest,
  type ConversationResponse,
  type ListConversationsResponse,
  type ListMessagesResponse,
} from '@counselflow/shared';
import { Router, type RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import type { Logger } from 'pino';
import { getAuthContext } from '../auth/requireAuth.js';
import { HttpError } from '../lib/httpError.js';
import { validateBody } from '../middleware/validateBody.js';
import { getWorkspaceScope, workspaceScope } from '../workspaces/workspaceScope.js';
import {
  toPublicConversation,
  toPublicMessage,
  type ChatService,
  type PreparedQuestion,
} from './chatService.js';
import { openEventStream } from './eventStream.js';

const MINUTE_MS = 60_000;
const SECOND_MS = 1000;

export interface ChatRouteConfig {
  heartbeatSeconds: number;
  streamMaxSeconds: number;
  questionsPerMinute: number;
}

/** GET/POST /api/v1/documents/:documentId/conversations (SRS-31, UC-07). */
export function documentConversationsRouter(
  service: ChatService,
  requireAuth: RequestHandler,
): Router {
  const router = Router({ mergeParams: true });
  router.use(requireAuth, workspaceScope);
  const documentIdOf = (params: unknown) => (params as { documentId: string }).documentId;

  router.get('/', async (req, res) => {
    const conversations = await service.listConversations(
      getWorkspaceScope(res),
      getAuthContext(res).userId,
      documentIdOf(req.params),
    );
    const body: ListConversationsResponse = {
      conversations: conversations.map(toPublicConversation),
    };
    res.json(body);
  });

  router.post('/', async (req, res) => {
    const conversation = await service.createConversation(
      getWorkspaceScope(res),
      getAuthContext(res).userId,
      documentIdOf(req.params),
    );
    const body: ConversationResponse = { conversation: toPublicConversation(conversation) };
    res.status(201).json(body);
  });

  return router;
}

/** GET/POST /api/v1/conversations/:id/messages: the transcript and the answer stream. */
export function conversationRouter(
  service: ChatService,
  requireAuth: RequestHandler,
  config: ChatRouteConfig,
  logger: Logger,
): Router {
  const router = Router();
  router.use(requireAuth, workspaceScope);
  // Plan D12: one open answer per user (this process), and a per-user question rate.
  const streaming = new Set<string>();
  const questionLimit = rateLimit({
    windowMs: MINUTE_MS,
    limit: config.questionsPerMinute,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (_req, res) => getAuthContext(res).userId,
    handler: (_req, _res, next) => {
      next(
        new HttpError(
          429,
          'RATE_LIMITED',
          'Too many questions. Please wait a moment and try again.',
        ),
      );
    },
  });

  router.get('/:id/messages', async (req, res) => {
    const messages = await service.listMessages(
      getWorkspaceScope(res),
      getAuthContext(res).userId,
      req.params.id,
    );
    const body: ListMessagesResponse = { messages: messages.map(toPublicMessage) };
    res.json(body);
  });

  router.post(
    '/:id/messages',
    validateBody(askQuestionRequestSchema),
    questionLimit,
    async (req, res) => {
      const { userId } = getAuthContext(res);
      if (streaming.has(userId)) {
        throw new HttpError(
          409,
          'CHAT_IN_PROGRESS',
          'An answer is still being written. Please wait for it to finish.',
        );
      }
      streaming.add(userId);
      try {
        const prepared = await service.prepareQuestion(
          getWorkspaceScope(res),
          userId,
          (req.params as { id: string }).id,
        );
        await streamAnswer(prepared, (req.body as AskQuestionRequest).question, res);
      } finally {
        streaming.delete(userId);
      }
    },
  );

  async function streamAnswer(
    prepared: PreparedQuestion,
    question: string,
    res: Parameters<RequestHandler>[1],
  ): Promise<void> {
    const requestId = randomUUID();
    const controller = new AbortController();
    let timedOut = false;
    // The browser went away: stop the AI call (and Groq) and save nothing (plan D9).
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    const stream = openEventStream(res);
    stream.send({ type: 'ready', conversationId: prepared.conversation._id.toString() });
    const heartbeat = setInterval(
      () => stream.comment('ping'),
      config.heartbeatSeconds * SECOND_MS,
    );
    const cap = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, config.streamMaxSeconds * SECOND_MS);
    try {
      for await (const event of service.answer(prepared, question, requestId, controller.signal)) {
        stream.send(event);
      }
    } catch (err) {
      if (timedOut) {
        logger.warn({ requestId }, 'Chat stream hit its time limit');
        stream.send({
          type: 'error',
          code: 'SERVICE_UNAVAILABLE',
          message: AI_UNAVAILABLE_MESSAGE,
        });
      } else if (!controller.signal.aborted) {
        logger.error({ requestId, err }, 'Chat stream failed');
        stream.send({
          type: 'error',
          code: 'INTERNAL_ERROR',
          message: 'Something went wrong. Please try again.',
        });
      }
    } finally {
      clearInterval(heartbeat);
      clearTimeout(cap);
      stream.end();
    }
  }

  return router;
}
