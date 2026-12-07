'use client';
import {
  EMPTY_QUESTION_MESSAGE,
  MAX_QUESTION_LENGTH,
  type DocumentStatus,
  type PublicMessage,
} from '@counselflow/shared';
import { Bot, Loader2, Plus, Send, Square } from 'lucide-react';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { useDocumentChat } from '../useDocumentChat';
import { AnswerText, SourceChips } from './Citations';

// SRS §3.7: shown with every chat, in addition to the notice accepted after login.
export const CHAT_DISCLAIMER =
  'CounselFlow is an analytical tool and does not constitute legal advice.';

function Bubble({ message }: { message: PublicMessage }) {
  if (message.sender === 'user') {
    return (
      <div className="ml-8 rounded-2xl bg-[#0b1f33] px-4 py-3 text-sm leading-6 whitespace-pre-wrap text-white">
        {message.textContent}
      </div>
    );
  }
  const fallback = message.status === 'fallback';
  return (
    <div className="mr-4" data-testid="assistant-message">
      <div
        className={`rounded-2xl border px-4 py-3 text-sm leading-6 ${fallback ? 'border-amber-200 bg-amber-50 text-amber-900' : 'bg-slate-50 text-slate-700'}`}
      >
        <AnswerText text={message.textContent} citations={message.citations} />
      </div>
      <SourceChips citations={message.citations} />
    </div>
  );
}

/**
 * UC-07: ask questions about one Ready document. The answer streams in (SRS-28); validated
 * citations show as source chips and inline badges that jump the viewer (SRS-29, ADR-011).
 */
export function ChatPanel({
  documentId,
  status,
  isSample = false,
}: {
  documentId: string;
  status: DocumentStatus;
  isSample?: boolean;
}) {
  const ready = status === 'ready' && !isSample;
  const chat = useDocumentChat(documentId, ready);
  const [question, setQuestion] = useState('');
  const [inputError, setInputError] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [chat.messages.length, chat.streamingText, chat.pendingQuestion]);

  const submit = (event?: FormEvent) => {
    event?.preventDefault();
    const value = question.trim();
    // UC-07 alt 3: highlight the input and say what is needed.
    if (!value) {
      setInputError(EMPTY_QUESTION_MESSAGE);
      return;
    }
    if (chat.isStreaming) return;
    setInputError('');
    setQuestion('');
    void chat.ask(value);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) submit(event);
  };

  if (!ready) {
    return (
      <div className="h-full bg-slate-50 p-6">
        <div className="mx-auto mt-12 max-w-md rounded-2xl border bg-white p-6 text-center text-sm text-slate-600 shadow-sm">
          {isSample
            ? 'Upload a document to ask questions about it.'
            : 'Questions can be asked once this document is ready for analysis.'}
        </div>
      </div>
    );
  }

  return (
    <section className="flex h-full flex-col bg-white" aria-label="Ask about this document">
      <div className="flex items-center justify-between gap-2 border-b px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#0b1f33] text-teal-300">
            <Bot size={18} aria-hidden="true" />
          </div>
          <div className="text-sm font-semibold">Grounded AI Review</div>
        </div>
        <div className="flex items-center gap-2">
          {chat.conversations.length > 0 && (
            <select
              aria-label="Conversation"
              value={chat.conversationId ?? ''}
              onChange={(e) => {
                if (e.target.value) chat.select(e.target.value);
              }}
              disabled={chat.isStreaming}
              className="max-w-40 rounded-lg border bg-white px-2 py-1 text-xs"
            >
              {chat.conversationId === null && <option value="">New conversation</option>}
              {chat.conversations.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.title || 'Untitled conversation'}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={chat.startNew}
            disabled={chat.isStreaming}
            className="rounded-lg p-2 text-slate-500 hover:bg-slate-100 disabled:opacity-40"
            title="New conversation"
            aria-label="New conversation"
          >
            <Plus size={15} />
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-auto p-4" aria-live="polite">
        <div className="space-y-4">
          {chat.loading ? (
            <div className="flex items-center gap-2 text-sm text-slate-500">
              <Loader2 className="animate-spin" size={16} aria-hidden="true" /> Loading
              conversation…
            </div>
          ) : chat.messages.length === 0 && !chat.pendingQuestion ? (
            <p className="rounded-2xl border bg-slate-50 p-4 text-sm leading-6 text-slate-600">
              Ask a question about this document. Answers come only from the document, with
              clickable sources so you can check each one in the PDF.
            </p>
          ) : null}
          {chat.messages.map((m) => (
            <Bubble key={m.id} message={m} />
          ))}
          {chat.pendingQuestion && (
            <>
              <div className="ml-8 rounded-2xl bg-[#0b1f33] px-4 py-3 text-sm leading-6 whitespace-pre-wrap text-white">
                {chat.pendingQuestion}
              </div>
              <div
                className="mr-4 rounded-2xl border bg-slate-50 px-4 py-3 text-sm leading-6 whitespace-pre-wrap text-slate-700"
                data-testid="streaming-answer"
              >
                {chat.streamingText}
                <span className="ml-1 inline-block h-4 w-1.5 animate-pulse bg-teal-600 align-middle" />
              </div>
            </>
          )}
          {chat.error && (
            <div
              role="alert"
              className="rounded-xl border border-red-200 bg-red-50 p-3 text-sm text-red-700"
            >
              {chat.error.message}
              {chat.error.retryAfterSeconds
                ? ` Try again in ${chat.error.retryAfterSeconds} seconds.`
                : ''}
            </div>
          )}
          <div ref={endRef} />
        </div>
      </div>

      <form onSubmit={submit} className="border-t bg-white p-3">
        <p className="mb-2 px-1 text-[11px] text-slate-500">{CHAT_DISCLAIMER}</p>
        <div
          className={`flex items-end gap-2 rounded-2xl border bg-white p-2 shadow-sm focus-within:border-teal-400 ${inputError ? 'border-red-400 ring-2 ring-red-100' : ''}`}
        >
          <textarea
            rows={2}
            value={question}
            maxLength={MAX_QUESTION_LENGTH}
            onChange={(e) => {
              setQuestion(e.target.value);
              if (inputError) setInputError('');
            }}
            onKeyDown={onKeyDown}
            aria-label="Your question"
            aria-invalid={inputError ? true : undefined}
            aria-describedby={inputError ? 'chat-input-error' : undefined}
            placeholder="Ask about this document…"
            className="flex-1 resize-none bg-transparent px-2 py-1 text-sm outline-none"
          />
          {chat.isStreaming ? (
            <button
              type="button"
              onClick={chat.stop}
              className="rounded-xl bg-slate-900 p-2.5 text-white"
              aria-label="Stop answer"
            >
              <Square size={16} />
            </button>
          ) : (
            <button
              type="submit"
              className="rounded-xl bg-[#0b1f33] p-2.5 text-white hover:bg-[#123a5a]"
              aria-label="Send question"
            >
              <Send size={16} />
            </button>
          )}
        </div>
        <div className="mt-1 flex justify-between px-1 text-[10px] text-slate-400">
          <span id="chat-input-error" className="text-red-600">
            {inputError}
          </span>
          <span>
            {question.length}/{MAX_QUESTION_LENGTH}
          </span>
        </div>
      </form>
    </section>
  );
}
