import {
  AI_UNAVAILABLE_MESSAGE,
  ANSWER_NOT_FOUND_MESSAGE,
  EMPTY_QUESTION_MESSAGE,
  type ChatStreamEvent,
  type PublicConversation,
  type PublicMessage,
} from '@counselflow/shared';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDocumentViewerStore } from '@/features/document-viewer/stores/useDocumentViewerStore';
import { CHAT_DISCLAIMER, ChatPanel } from '@/features/grounded-chat/components/ChatPanel';
import { readEventStream } from '@/lib/api/eventStream';
import { setAccessToken } from '@/lib/api/session';

const DOC = 'd'.repeat(24);
const CONV = 'c'.repeat(24);
const QUOTE = 'Either party may terminate this Agreement for a material breach';

function json(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function streamOf(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
}

function sse(events: ChatStreamEvent[]): Response {
  const text = events.map((e) => `data: ${JSON.stringify(e)}\n\n`).join(': ping\n\n');
  return new Response(streamOf([text]), {
    status: 200,
    headers: { 'Content-Type': 'text/event-stream' },
  });
}

const conversation: PublicConversation = {
  id: CONV,
  activeDocumentId: DOC,
  title: 'How can it be terminated?',
  createdAt: '2026-12-08T10:00:00.000Z',
  updatedAt: '2026-12-08T10:01:00.000Z',
};

function message(overrides: Partial<PublicMessage>): PublicMessage {
  return {
    id: `m${Math.random()}`,
    conversationId: CONV,
    sender: 'assistant',
    textContent: 'Either party may terminate for an uncured material breach [1].',
    status: 'answered',
    citations: [
      {
        marker: 1,
        documentId: DOC,
        pageStart: 2,
        pageEnd: 3,
        chunkIndex: 1,
        quote: QUOTE,
        score: 0.8,
      },
    ],
    timestamp: '2026-12-08T10:01:00.000Z',
    ...overrides,
  };
}

const question = message({
  sender: 'user',
  textContent: 'How can it be terminated?',
  status: undefined,
  citations: [],
});

let fetchMock: ReturnType<typeof vi.fn>;
let routes: Record<string, () => Response>;

beforeEach(() => {
  setAccessToken('test-token');
  useDocumentViewerStore.getState().resetViewer();
  routes = {};
  fetchMock = vi.fn((url: string, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${url}`;
    const handler = routes[key];
    if (!handler) return Promise.resolve(json(404, { error: { code: 'NOT_FOUND', message: key } }));
    return Promise.resolve(handler());
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  setAccessToken(null);
});

function renderPanel(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

const LIST = `GET /api/v1/documents/${DOC}/conversations`;
const CREATE = `POST /api/v1/documents/${DOC}/conversations`;
const MESSAGES = `GET /api/v1/conversations/${CONV}/messages`;
const ASK = `POST /api/v1/conversations/${CONV}/messages`;

describe('readEventStream (ADR-010)', () => {
  it('parses events split across chunks, skips heartbeats and accepts CRLF', async () => {
    const body = streamOf([
      ': ping\r\n\r\ndata: {"type":"ready","conv',
      'ersationId":"c1"}\r\n\r\ndata: {"type":"token","text":"Hi"}\n',
      '\n',
    ]);
    const events: ChatStreamEvent[] = [];
    for await (const event of readEventStream(body)) events.push(event);
    expect(events).toEqual([
      { type: 'ready', conversationId: 'c1' },
      { type: 'token', text: 'Hi' },
    ]);
  });

  it('rejects a malformed event instead of guessing', async () => {
    const body = streamOf(['data: {"type":"token"}\n\n']);
    await expect(async () => {
      for await (const _ of readEventStream(body)) void _;
    }).rejects.toThrow();
  });
});

describe('ChatPanel (UC-07)', () => {
  it('resumes the latest conversation with source chips and inline badges that jump the viewer', async () => {
    routes[LIST] = () => json(200, { conversations: [conversation] });
    routes[MESSAGES] = () => json(200, { messages: [question, message({})] });
    renderPanel(<ChatPanel documentId={DOC} status="ready" />);

    const answer = await screen.findByTestId('assistant-message');
    expect(screen.getByText(CHAT_DISCLAIMER)).toBeInTheDocument();
    const chip = within(answer).getByRole('button', { name: /\[1\] Pages 2–3/ });
    await userEvent.click(chip);
    expect(useDocumentViewerStore.getState().activeTarget).toEqual({
      pageStart: 2,
      pageEnd: 3,
      quote: QUOTE,
    });
    useDocumentViewerStore.getState().resetViewer();
    await userEvent.click(within(answer).getByRole('button', { name: 'Citation 1: Pages 2–3' }));
    expect(useDocumentViewerStore.getState().activeTarget?.pageStart).toBe(2);
  });

  it('shows chips even when the answer has no inline markers (decision 2026-12-08)', async () => {
    routes[LIST] = () => json(200, { conversations: [conversation] });
    routes[MESSAGES] = () =>
      json(200, { messages: [question, message({ textContent: 'Uncured material breach.' })] });
    renderPanel(<ChatPanel documentId={DOC} status="ready" />);
    const answer = await screen.findByTestId('assistant-message');
    expect(within(answer).getByRole('button', { name: /\[1\] Pages 2–3/ })).toBeInTheDocument();
    expect(within(answer).queryByRole('button', { name: /^Citation/ })).toBeNull();
  });

  it('starts a conversation, streams the answer, then shows the saved pair', async () => {
    routes[LIST] = () => json(200, { conversations: [] });
    routes[CREATE] = () => json(201, { conversation: { ...conversation, title: '' } });
    routes[MESSAGES] = () => json(200, { messages: [] });
    routes[ASK] = () =>
      sse([
        { type: 'ready', conversationId: CONV },
        { type: 'token', text: 'Either party ' },
        { type: 'token', text: 'may terminate [1].' },
        { type: 'done', userMessage: question, assistantMessage: message({}) },
      ]);
    renderPanel(<ChatPanel documentId={DOC} status="ready" />);

    await userEvent.type(
      await screen.findByLabelText('Your question'),
      'How can it be terminated?',
    );
    await userEvent.click(screen.getByRole('button', { name: 'Send question' }));

    const answer = await screen.findByTestId('assistant-message');
    expect(within(answer).getByRole('button', { name: /\[1\] Pages 2–3/ })).toBeInTheDocument();
    expect(screen.queryByTestId('streaming-answer')).toBeNull();
    const ask = fetchMock.mock.calls.find((c) => `${c[1]?.method} ${c[0]}` === ASK);
    expect(JSON.parse(String(ask?.[1]?.body))).toEqual({ question: 'How can it be terminated?' });
    expect((ask?.[1]?.headers as Record<string, string>).Authorization).toBe('Bearer test-token');
  });

  it('shows the out-of-scope fallback without source chips', async () => {
    routes[LIST] = () => json(200, { conversations: [conversation] });
    routes[MESSAGES] = () =>
      json(200, {
        messages: [
          question,
          message({ status: 'fallback', textContent: ANSWER_NOT_FOUND_MESSAGE, citations: [] }),
        ],
      });
    renderPanel(<ChatPanel documentId={DOC} status="ready" />);
    const answer = await screen.findByTestId('assistant-message');
    expect(answer).toHaveTextContent(ANSWER_NOT_FOUND_MESSAGE);
    expect(within(answer).queryByRole('list', { name: 'Sources' })).toBeNull();
  });

  it('refuses an empty question with the UC-07 message and sends nothing', async () => {
    routes[LIST] = () => json(200, { conversations: [] });
    renderPanel(<ChatPanel documentId={DOC} status="ready" />);
    const input = await screen.findByLabelText('Your question');
    await userEvent.type(input, '   ');
    await userEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(screen.getByText(EMPTY_QUESTION_MESSAGE)).toBeInTheDocument();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(fetchMock.mock.calls.some((c) => c[1]?.method === 'POST')).toBe(false);
  });

  it('shows the UC-07 alt 2 message with the retry hint', async () => {
    routes[LIST] = () => json(200, { conversations: [conversation] });
    routes[MESSAGES] = () => json(200, { messages: [] });
    routes[ASK] = () =>
      sse([
        { type: 'ready', conversationId: CONV },
        {
          type: 'error',
          code: 'SERVICE_UNAVAILABLE',
          message: AI_UNAVAILABLE_MESSAGE,
          retryAfterSeconds: 12,
        },
      ]);
    renderPanel(<ChatPanel documentId={DOC} status="ready" />);
    await userEvent.type(await screen.findByLabelText('Your question'), 'Notice?');
    await userEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      `${AI_UNAVAILABLE_MESSAGE} Try again in 12 seconds.`,
    );
  });

  it('shows the gateway’s JSON error when the question is refused before streaming', async () => {
    routes[LIST] = () => json(200, { conversations: [conversation] });
    routes[MESSAGES] = () => json(200, { messages: [] });
    routes[ASK] = () =>
      json(409, {
        error: {
          code: 'DOCUMENT_NOT_READY',
          message: 'This document is not ready for questions yet.',
        },
      });
    renderPanel(<ChatPanel documentId={DOC} status="ready" />);
    await userEvent.type(await screen.findByLabelText('Your question'), 'Notice?');
    await userEvent.click(screen.getByRole('button', { name: 'Send question' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This document is not ready for questions yet.',
    );
  });

  it.each([
    ['embedding', false, 'Questions can be asked once this document is ready for analysis.'],
    ['ready', true, 'Upload a document to ask questions about it.'],
  ] as const)(
    'does not offer chat for a %s document (sample: %s)',
    async (status, isSample, text) => {
      renderPanel(<ChatPanel documentId={DOC} status={status} isSample={isSample} />);
      expect(screen.getByText(text)).toBeInTheDocument();
      await waitFor(() => expect(fetchMock).not.toHaveBeenCalled());
    },
  );
});
