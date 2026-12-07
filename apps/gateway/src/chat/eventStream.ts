import type { ChatStreamEvent } from '@counselflow/shared';
import type { Response } from 'express';

export interface EventStream {
  send(event: ChatStreamEvent): void;
  /** An SSE comment line: keeps proxies from closing an idle stream (ADR-010). */
  comment(text: string): void;
  end(): void;
}

/**
 * ADR-010: Server-Sent Events. Headers go out at once so the first byte reaches Vercel's proxy
 * well inside its 120 s limit; `no-store` and `no-transform` keep the stream out of caches
 * (Vercel honours upstream cache headers on rewrites) and away from compression.
 */
export function openEventStream(res: Response): EventStream {
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache, no-store, no-transform');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const write = (chunk: string) => {
    if (!res.writableEnded) res.write(chunk);
  };
  return {
    send: (event) => write(`data: ${JSON.stringify(event)}\n\n`),
    comment: (text) => write(`: ${text}\n\n`),
    end: () => {
      if (!res.writableEnded) res.end();
    },
  };
}
