import { z } from 'zod';

// UC-07 grounded chat: the contract shared by the gateway and the web app (ADR-010, ADR-011,
// docs/openapi.yaml). Conversations and messages follow Ch3 Figure 3.13 with deviation C27.

// SRS-25: questions of up to 1,000 characters.
export const MAX_QUESTION_LENGTH = 1000;
// A conversation's title is its first question, cut to this length (Phase 3 plan D8).
export const CONVERSATION_TITLE_MAX_LENGTH = 80;

// UC-07 alternative flows: the exact user-facing messages.
export const EMPTY_QUESTION_MESSAGE = 'Please enter a question.';
export const ANSWER_NOT_FOUND_MESSAGE =
  'The answer to your question could not be found in this document.';
export const AI_UNAVAILABLE_MESSAGE =
  'AI service temporarily unavailable. Please try again shortly.';

export const MESSAGE_SENDERS = ['user', 'assistant'] as const;
export type MessageSender = (typeof MESSAGE_SENDERS)[number];

// `fallback` is the UC-07 alt 1 answer: nothing cleared the similarity threshold, the model said
// the context does not answer, or no citation survived validation (ADR-011).
export const ANSWER_STATUSES = ['answered', 'fallback'] as const;
export type AnswerStatus = (typeof ANSWER_STATUSES)[number];

// POST /api/v1/conversations/:id/messages (UC-07 step 3, alt 3).
export const askQuestionRequestSchema = z.object({
  question: z
    .string({ error: EMPTY_QUESTION_MESSAGE })
    .trim()
    .min(1, { error: EMPTY_QUESTION_MESSAGE })
    .max(MAX_QUESTION_LENGTH, {
      error: `Questions can be at most ${MAX_QUESTION_LENGTH} characters.`,
    }),
});
export type AskQuestionRequest = z.infer<typeof askQuestionRequestSchema>;

// ADR-011: a citation that passed server validation; `quote` is an exact substring of the chunk.
export const citationSchema = z.object({
  marker: z.number().int().min(1),
  documentId: z.string(),
  pageStart: z.number().int().min(1),
  pageEnd: z.number().int().min(1),
  chunkIndex: z.number().int().min(0),
  quote: z.string().min(1),
  score: z.number(),
});
export type Citation = z.infer<typeof citationSchema>;

export const publicConversationSchema = z.object({
  id: z.string(),
  activeDocumentId: z.string(),
  title: z.string(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type PublicConversation = z.infer<typeof publicConversationSchema>;

export const publicMessageSchema = z.object({
  id: z.string(),
  conversationId: z.string(),
  sender: z.enum(MESSAGE_SENDERS),
  textContent: z.string(),
  // Assistant messages only.
  status: z.enum(ANSWER_STATUSES).optional(),
  citations: z.array(citationSchema),
  timestamp: z.string(),
});
export type PublicMessage = z.infer<typeof publicMessageSchema>;

export const conversationResponseSchema = z.object({ conversation: publicConversationSchema });
export type ConversationResponse = z.infer<typeof conversationResponseSchema>;

export const listConversationsResponseSchema = z.object({
  conversations: z.array(publicConversationSchema),
});
export type ListConversationsResponse = z.infer<typeof listConversationsResponseSchema>;

export const listMessagesResponseSchema = z.object({ messages: z.array(publicMessageSchema) });
export type ListMessagesResponse = z.infer<typeof listMessagesResponseSchema>;

// ADR-010: the payload of each SSE `data:` line on the answer stream.
export const chatStreamEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ready'), conversationId: z.string() }),
  z.object({ type: z.literal('token'), text: z.string() }),
  z.object({
    type: z.literal('done'),
    userMessage: publicMessageSchema,
    assistantMessage: publicMessageSchema,
  }),
  z.object({
    type: z.literal('error'),
    code: z.enum(['SERVICE_UNAVAILABLE', 'INTERNAL_ERROR']),
    message: z.string(),
    retryAfterSeconds: z.number().int().min(1).optional(),
  }),
]);
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;
