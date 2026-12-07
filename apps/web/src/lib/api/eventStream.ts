import { chatStreamEventSchema, type ChatStreamEvent } from '@counselflow/shared';

/**
 * ADR-010: reads Server-Sent Events from a fetch body. Events are separated by a blank line; only
 * `data:` lines carry payloads, and comment lines (`: ping`) are heartbeats. Every payload is
 * validated against the shared schema, so a malformed event is an error rather than a guess.
 */
export async function* readEventStream(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<ChatStreamEvent> {
  const decoder = new TextDecoder();
  let buffered = '';
  const reader = body.getReader();
  try {
    for (;;) {
      const { done, value } = await reader.read();
      buffered += done ? decoder.decode() : decoder.decode(value, { stream: true });
      // Normalise CRLF so a proxy that rewrites line endings cannot break framing.
      buffered = buffered.replace(/\r\n/g, '\n');
      let boundary = buffered.indexOf('\n\n');
      while (boundary !== -1) {
        const event = parseBlock(buffered.slice(0, boundary));
        buffered = buffered.slice(boundary + 2);
        if (event) yield event;
        boundary = buffered.indexOf('\n\n');
      }
      if (done) {
        const event = parseBlock(buffered);
        if (event) yield event;
        return;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

function parseBlock(block: string): ChatStreamEvent | null {
  const data = block
    .split('\n')
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice('data:'.length).replace(/^ /, ''))
    .join('\n');
  if (!data) return null;
  return chatStreamEventSchema.parse(JSON.parse(data));
}
