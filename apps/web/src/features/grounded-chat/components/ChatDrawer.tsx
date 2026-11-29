'use client';

import { FormEvent, useEffect, useState } from 'react';
import { Bot, Send, Sparkles, Square, Trash2 } from 'lucide-react';
import { useGroundedChat } from '../hooks/useGroundedChat';
import { CitationBadge } from './CitationBadge';

const prompts = [
  'Summarize key obligations',
  'What is the termination clause?',
  'Explain the liability cap',
  'What are the payment terms?',
];
export function ChatDrawer({
  documentId,
  allowDemoAnswers = true,
}: {
  documentId: string;
  allowDemoAnswers?: boolean;
}) {
  const [q, setQ] = useState('');
  const chat = useGroundedChat({
    documentId,
    workspaceId: 'demo-workspace',
    sessionId: `session-${documentId}`,
    allowDemoAnswers,
  });
  const { clearChat } = chat;
  useEffect(() => {
    clearChat();
  }, [documentId, clearChat]);
  const ask = (value: string) => {
    if (!value.trim() || chat.isStreaming) return;
    setQ('');
    chat.sendQuery(value);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    ask(q);
  };
  return (
    <div className="flex h-full flex-col bg-white">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="flex items-center gap-3">
          <div className="grid h-9 w-9 place-items-center rounded-xl bg-[#0b1f33] text-teal-300">
            <Bot size={18} />
          </div>
          <div>
            <div className="text-sm font-semibold">Grounded AI Counsel</div>
            <div className="text-[11px] text-slate-500">
              {allowDemoAnswers
                ? 'Source-linked review • Demo model'
                : 'Backend connection required for analysis'}
            </div>
          </div>
        </div>
        <button
          onClick={chat.clearChat}
          className="rounded-lg p-2 text-slate-400 hover:bg-slate-100"
          title="Clear conversation"
        >
          <Trash2 size={15} />
        </button>
      </div>
      <div className="flex-1 overflow-auto p-4">
        <div className="space-y-4">
          {chat.messages.length === 0 && (
            <div>
              <div className="rounded-2xl border border-slate-200 bg-slate-50 p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-teal-800">
                  <Sparkles size={14} />
                  Document assistant
                </div>
                <p className="mt-2 text-sm leading-6 text-slate-600">
                  {allowDemoAnswers
                    ? 'Ask a contract question and I’ll answer with clickable source citations so you can verify the clause in the PDF.'
                    : 'This PDF is stored only in your browser. Connect the RAG/SSE backend to enable grounded AI analysis for uploaded documents.'}
                </p>
              </div>
              {allowDemoAnswers && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {prompts.map((p) => (
                    <button
                      key={p}
                      onClick={() => ask(p)}
                      className="rounded-full border bg-white px-3 py-1.5 text-[11px] font-medium text-slate-600 hover:border-teal-300 hover:text-teal-800"
                    >
                      {p}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
          {chat.messages.map((m) => (
            <div key={m.id} className={m.role === 'user' ? 'ml-8' : 'mr-4'}>
              <div
                className={`rounded-2xl px-4 py-3 text-sm leading-6 ${m.role === 'user' ? 'bg-[#0b1f33] text-white' : 'border bg-slate-50 text-slate-700'}`}
              >
                {m.content}
              </div>
              {m.citations?.length ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {m.citations.map((c, i) => (
                    <CitationBadge key={i} citation={c} />
                  ))}
                </div>
              ) : null}
            </div>
          ))}
          {chat.isStreaming && (
            <div className="mr-4">
              <div className="rounded-2xl border bg-slate-50 px-4 py-3 text-sm leading-6 text-slate-700">
                {chat.streamingTokenBuffer}
                <span className="ml-1 inline-block h-4 w-1.5 animate-pulse bg-teal-600 align-middle" />
              </div>
            </div>
          )}
        </div>
      </div>
      <form onSubmit={submit} className="border-t bg-white p-3">
        <div className="flex items-end gap-2 rounded-2xl border bg-white p-2 shadow-sm focus-within:border-teal-400">
          <textarea
            rows={2}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={
              allowDemoAnswers
                ? 'Ask about this agreement…'
                : 'Connect backend to ask document questions…'
            }
            className="flex-1 resize-none bg-transparent px-2 py-1 text-sm outline-none"
          />
          {chat.isStreaming ? (
            <button
              type="button"
              onClick={chat.cancelGeneration}
              className="rounded-xl bg-slate-900 p-2.5 text-white"
            >
              <Square size={16} />
            </button>
          ) : (
            <button className="rounded-xl bg-[#0b1f33] p-2.5 text-white hover:bg-[#123a5a]">
              <Send size={16} />
            </button>
          )}
        </div>
        <div className="mt-2 flex items-center justify-between px-1 text-[10px] text-slate-400">
          <span>
            {allowDemoAnswers
              ? 'Demo answers are simulated and source-linked.'
              : 'Local PDF • not uploaded to a server'}
          </span>
          <span>Enter to send</span>
        </div>
      </form>
    </div>
  );
}
