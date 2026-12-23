/** Read a server-sent event stream as it arrives, so a test with fake timers can look at what has come in so far. */
export interface SseEvent {
  event: string;
  data: unknown;
}

export interface SseReader {
  /** Every block received, as text (comments and `retry` included). */
  raw: string[];
  events: SseEvent[];
  closed: boolean;
  /** Take the events received since the last call. */
  take(): SseEvent[];
  cancel(): Promise<void>;
}

export function readSse(stream: ReadableStream<Uint8Array>): SseReader {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let taken = 0;
  const out: SseReader = {
    raw: [],
    events: [],
    closed: false,
    take() {
      const fresh = out.events.slice(taken);
      taken = out.events.length;
      return fresh;
    },
    cancel: () => reader.cancel(),
  };
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let end: number;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        out.raw.push(block);
        const event = /^event: (.*)$/m.exec(block)?.[1];
        const data = /^data: (.*)$/m.exec(block)?.[1];
        if (event && data !== undefined) out.events.push({ event, data: JSON.parse(data) });
      }
    }
    out.closed = true;
  })();
  return out;
}
