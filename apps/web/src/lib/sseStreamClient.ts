import type { Citation, SSEStreamEvent } from '@/types/chat.types';
export interface SSEStreamOptions {
  url: string;
  body: Record<string, unknown>;
  onToken: (t: string) => void;
  onCitations: (c: Citation[]) => void;
  onError: (e: Error) => void;
  onComplete: () => void;
  signal?: AbortSignal;
}
export async function consumeSSEStream({
  url,
  body,
  onToken,
  onCitations,
  onError,
  onComplete,
  signal,
}: SSEStreamOptions) {
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
      credentials: 'include',
      body: JSON.stringify(body),
      signal,
    });
    if (!response.ok) throw new Error(`Stream connection rejected with status: ${response.status}`);
    if (!response.body) throw new Error('ReadableStream unavailable on response body.');
    const reader = response.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const blocks = buffer.split('\n\n');
      buffer = blocks.pop() || '';
      for (const block of blocks) {
        if (block.includes('event: complete')) {
          onComplete();
          return;
        }
        const dataLine = block.split('\n').find((l) => l.startsWith('data: '));
        if (!dataLine) continue;
        const raw = dataLine.replace('data: ', '').trim();
        if (!raw || raw === '{}') continue;
        const parsed = JSON.parse(raw) as SSEStreamEvent;
        if (parsed.type === 'token') onToken(parsed.content);
        else onCitations(parsed.citations);
      }
    }
    onComplete();
  } catch (error: unknown) {
    if (error instanceof Error && error.name === 'AbortError') return;
    onError(error instanceof Error ? error : new Error(String(error)));
  }
}
