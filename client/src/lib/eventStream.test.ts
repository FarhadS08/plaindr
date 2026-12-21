import { afterEach, describe, expect, it, vi } from "vitest";
import { readEvents, StreamTimeoutError } from "./eventStream";

const encoder = new TextEncoder();

/** A response body that arrives in the given pieces and then ends. */
function body(...pieces: (string | Uint8Array)[]) {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const piece of pieces) {
        controller.enqueue(
          typeof piece === "string" ? encoder.encode(piece) : piece
        );
      }
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>) {
  const events: unknown[] = [];
  for await (const event of readEvents(stream)) events.push(event);
  return events;
}

afterEach(() => vi.useRealTimers());

describe("readEvents", () => {
  it("reads one event per data line", async () => {
    expect(await collect(body('data: {"a":1}\n\ndata: {"a":2}\n\n'))).toEqual([
      { a: 1 },
      { a: 2 },
    ]);
  });

  it("joins events and letters that arrive in pieces", async () => {
    const bytes = encoder.encode('data: {"text":"Größe"}\n\n');
    // The cut goes through the two bytes of "ö".
    const cut = bytes.indexOf(0xb6);
    expect(await collect(body(bytes.slice(0, cut), bytes.slice(cut)))).toEqual([
      { text: "Größe" },
    ]);
  });

  it("reads a last event without a line break after it", async () => {
    expect(await collect(body('data: {"a":1}'))).toEqual([{ a: 1 }]);
  });

  it("skips comments and broken lines", async () => {
    const stream = body(
      ': ping\n\ndata: {"a"\n\ndata: [DONE]\n\ndata: {"a":1}\n\n'
    );
    expect(await collect(stream)).toEqual([{ a: 1 }]);
  });

  it("closes the connection when the reader stops early", async () => {
    const cancel = vi.fn();
    const stream = new ReadableStream<Uint8Array>({
      start: controller =>
        controller.enqueue(encoder.encode('data: {"a":1}\n\n')),
      cancel,
    });
    for await (const _ of readEvents(stream)) break;
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("gives up when nothing arrives in time", async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const silent = new ReadableStream<Uint8Array>({ cancel });
    const next = readEvents(silent, () => 1000).next();
    const failed = expect(next).rejects.toBeInstanceOf(StreamTimeoutError);
    await vi.advanceTimersByTimeAsync(1000);
    await failed;
    expect(cancel).toHaveBeenCalledOnce();
  });
});
