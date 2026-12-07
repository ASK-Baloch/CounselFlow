import {
  conversationResponseSchema,
  listConversationsResponseSchema,
  listMessagesResponseSchema,
  type ChatStreamEvent,
  type PublicConversation,
  type PublicMessage,
} from '@counselflow/shared';
import { apiRequest, apiStream } from '@/lib/api/client';
import { readEventStream } from '@/lib/api/eventStream';

export const chatKeys = {
  conversations: (documentId: string) => ['chat', 'conversations', documentId] as const,
  messages: (conversationId: string) => ['chat', 'messages', conversationId] as const,
};

export async function listConversations(documentId: string): Promise<PublicConversation[]> {
  const body = await apiRequest(`/documents/${encodeURIComponent(documentId)}/conversations`, {
    schema: listConversationsResponseSchema,
  });
  return body.conversations;
}

export async function createConversation(documentId: string): Promise<PublicConversation> {
  const body = await apiRequest(`/documents/${encodeURIComponent(documentId)}/conversations`, {
    method: 'POST',
    schema: conversationResponseSchema,
  });
  return body.conversation;
}

export async function listMessages(conversationId: string): Promise<PublicMessage[]> {
  const body = await apiRequest(`/conversations/${encodeURIComponent(conversationId)}/messages`, {
    schema: listMessagesResponseSchema,
  });
  return body.messages;
}

/** UC-07 / ADR-010: asks a question; yields the answer stream's events as they arrive. */
export async function* askQuestion(
  conversationId: string,
  question: string,
  signal: AbortSignal,
): AsyncGenerator<ChatStreamEvent> {
  const response = await apiStream(
    `/conversations/${encodeURIComponent(conversationId)}/messages`,
    { question },
    signal,
  );
  if (!response.body) throw new Error('The answer stream could not be opened.');
  yield* readEventStream(response.body);
}
