'use client';
import {
  AI_UNAVAILABLE_MESSAGE,
  type PublicConversation,
  type PublicMessage,
} from '@counselflow/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiError } from '@/lib/api/client';
import {
  askQuestion,
  chatKeys,
  createConversation,
  listConversations,
  listMessages,
} from './chatApi';

const GENERIC_ERROR = 'Something went wrong. Please try again.';
// The selection meaning "start a new conversation with the next question".
const NEW_CONVERSATION = 'new';

export interface ChatError {
  message: string;
  retryAfterSeconds?: number;
}

/**
 * UC-07 for one document: the caller's conversations (SRS-31), the selected transcript, and asking
 * a question with the answer streamed in (SRS-28). The question shows at once; the saved pair from
 * the `done` event replaces it, so the transcript always matches what the server stored.
 */
export function useDocumentChat(documentId: string, enabled: boolean) {
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [pendingQuestion, setPendingQuestion] = useState<string | null>(null);
  const [streamingText, setStreamingText] = useState('');
  const [isStreaming, setIsStreaming] = useState(false);
  const [error, setError] = useState<ChatError | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const conversations = useQuery({
    queryKey: chatKeys.conversations(documentId),
    queryFn: () => listConversations(documentId),
    enabled,
  });
  // Resume the latest conversation by default (plan D8).
  const conversationId =
    selectedId === NEW_CONVERSATION ? null : (selectedId ?? conversations.data?.[0]?.id ?? null);

  const messages = useQuery({
    queryKey: chatKeys.messages(conversationId ?? 'none'),
    queryFn: () => listMessages(conversationId as string),
    enabled: enabled && conversationId !== null,
    // Only this hook changes a transcript, and it writes each saved pair into the cache itself;
    // a background refetch could otherwise race an answer and overwrite it.
    staleTime: Number.POSITIVE_INFINITY,
  });

  useEffect(() => () => abortRef.current?.abort(), []);

  const ask = useCallback(
    async (question: string) => {
      setError(null);
      setPendingQuestion(question);
      setStreamingText('');
      setIsStreaming(true);
      const controller = new AbortController();
      abortRef.current = controller;
      try {
        let id = conversationId;
        if (!id) {
          const created = await createConversation(documentId);
          id = created.id;
          queryClient.setQueryData<PublicConversation[]>(
            chatKeys.conversations(documentId),
            (old) => [created, ...(old ?? [])],
          );
          queryClient.setQueryData<PublicMessage[]>(chatKeys.messages(id), []);
          setSelectedId(id);
        }
        for await (const event of askQuestion(id, question, controller.signal)) {
          if (event.type === 'token') {
            setStreamingText((text) => text + event.text);
          } else if (event.type === 'done') {
            await queryClient.cancelQueries({ queryKey: chatKeys.messages(id) });
            queryClient.setQueryData<PublicMessage[]>(chatKeys.messages(id), (old) => [
              ...(old ?? []),
              event.userMessage,
              event.assistantMessage,
            ]);
            void queryClient.invalidateQueries({ queryKey: chatKeys.conversations(documentId) });
          } else if (event.type === 'error') {
            setError({
              message: event.message,
              ...(event.retryAfterSeconds ? { retryAfterSeconds: event.retryAfterSeconds } : {}),
            });
          }
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError({
            message:
              err instanceof ApiError
                ? err.code === 'SERVICE_UNAVAILABLE'
                  ? AI_UNAVAILABLE_MESSAGE
                  : err.message
                : GENERIC_ERROR,
          });
        }
      } finally {
        setPendingQuestion(null);
        setStreamingText('');
        setIsStreaming(false);
        abortRef.current = null;
      }
    },
    [conversationId, documentId, queryClient],
  );

  /** Stops the answer: the server aborts generation and saves nothing (plan D9). */
  const stop = useCallback(() => abortRef.current?.abort(), []);

  const startNew = useCallback(() => {
    abortRef.current?.abort();
    setError(null);
    setSelectedId(NEW_CONVERSATION);
  }, []);

  return {
    conversations: conversations.data ?? [],
    conversationId,
    select: setSelectedId,
    startNew,
    messages: conversationId ? (messages.data ?? []) : [],
    loading: conversations.isLoading || (conversationId !== null && messages.isLoading),
    pendingQuestion,
    streamingText,
    isStreaming,
    error,
    ask,
    stop,
  };
}
