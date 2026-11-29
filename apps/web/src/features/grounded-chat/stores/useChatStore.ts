'use client';
import { create } from 'zustand';
import type { ChatMessage, Citation } from '@/types/chat.types';
interface State {
  messages: ChatMessage[];
  streamingTokenBuffer: string;
  streamingCitations: Citation[];
  isStreaming: boolean;
  activeSessionId: string | null;
  setSessionId: (v: string) => void;
  appendUserMessage: (content: string, documentId: string, workspaceId: string) => void;
  startStreaming: () => void;
  appendStreamToken: (token: string) => void;
  setStreamCitations: (c: Citation[]) => void;
  finalizeAssistantMessage: () => void;
  abortStreaming: () => void;
  clearChat: () => void;
}
const initial: ChatMessage[] = [
  {
    id: 'welcome',
    sessionId: 'demo-session',
    workspaceId: 'demo-workspace',
    documentId: 'demo-contract',
    role: 'assistant',
    content:
      'I’m ready to review this agreement. Ask about termination, liability, payment terms, governing law, or any clause you want to verify.',
    createdAt: new Date().toISOString(),
  },
];
export const useChatStore = create<State>((set, get) => ({
  messages: initial,
  streamingTokenBuffer: '',
  streamingCitations: [],
  isStreaming: false,
  activeSessionId: 'demo-session',
  setSessionId: (activeSessionId) => set({ activeSessionId }),
  appendUserMessage: (content, documentId, workspaceId) =>
    set((s) => ({
      messages: [
        ...s.messages,
        {
          id: `client-${Date.now()}`,
          sessionId: get().activeSessionId || 'demo-session',
          workspaceId,
          documentId,
          role: 'user',
          content,
          createdAt: new Date().toISOString(),
        },
      ],
    })),
  startStreaming: () =>
    set({ isStreaming: true, streamingTokenBuffer: '', streamingCitations: [] }),
  appendStreamToken: (token) =>
    set((s) => ({ streamingTokenBuffer: s.streamingTokenBuffer + token })),
  setStreamCitations: (streamingCitations) => set({ streamingCitations }),
  finalizeAssistantMessage: () => {
    const s = get();
    if (!s.streamingTokenBuffer.trim()) return set({ isStreaming: false });
    set({
      messages: [
        ...s.messages,
        {
          id: `ai-${Date.now()}`,
          sessionId: s.activeSessionId || 'demo-session',
          workspaceId: 'demo-workspace',
          documentId: 'demo-contract',
          role: 'assistant',
          content: s.streamingTokenBuffer,
          citations: s.streamingCitations,
          createdAt: new Date().toISOString(),
        },
      ],
      streamingTokenBuffer: '',
      streamingCitations: [],
      isStreaming: false,
    });
  },
  abortStreaming: () => set({ isStreaming: false }),
  clearChat: () =>
    set({
      messages: initial,
      streamingTokenBuffer: '',
      streamingCitations: [],
      isStreaming: false,
    }),
}));
