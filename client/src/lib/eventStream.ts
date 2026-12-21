/** The connection stayed silent for longer than the reader allows. */
export class StreamTimeoutError extends Error {
  constructor() {
    super("The connection stayed silent for too long.");
    this.name = "StreamTimeoutError";
  }
}

/**
 * Read the JSON events of a server-sent event stream, one per `data:` line.
 * Lines that aren't JSON are skipped. The connection is closed when the
 * caller stops reading, for whatever reason.
 *
 * `silenceLimitMs` is asked before each wait, so the limit can depend on what
 * has arrived so far.
 */
export async function* readEvents<Event>(
  body: ReadableStream<Uint8Array>,
  silenceLimitMs: () => number = () => Infinity
): AsyncGenerator<Event, void, void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let unfinished = "";
  try {
    while (true) {
      const { done, value } = await within(silenceLimitMs(), reader.read());
      unfinished += done
        ? decoder.decode()
        : decoder.decode(value, { stream: true });
      const lines = unfinished.split("\n");
      unfinished = done ? "" : (lines.pop() ?? "");
      for (const line of lines) {
        const event = parseEvent<Event>(line);
        if (event) yield event;
      }
      if (done) return;
    }
  } finally {
    // Fails if the connection is already broken, which is fine.
    reader.cancel().catch(() => {});
  }
}

function parseEvent<Event>(line: string): Event | null {
  if (!line.startsWith("data:")) return null;
  try {
    const event = JSON.parse(line.slice("data:".length));
    return typeof event === "object" ? event : null;
  } catch {
    return null;
  }
}

async function within<T>(limitMs: number, work: Promise<T>): Promise<T> {
  if (limitMs === Infinity) return work;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StreamTimeoutError()), limitMs);
  });
  try {
    return await Promise.race([work, timeout]);
  } finally {
    clearTimeout(timer);
  }
}
