import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api } from "./api";

vi.mock("./supabase", () => ({
  supabase: { auth: { getSession: async () => ({ data: { session: null } }) } },
}));

const encoder = new TextEncoder();
const heard: string[] = [];

const handlers = {
  onSources: (sources: unknown[]) => heard.push(`sources:${sources.length}`),
  onToken: (text: string) => heard.push(`token:${text}`),
  onDone: () => heard.push("done"),
  onError: (error: unknown) => heard.push(`error:${(error as Error).message}`),
};

/** An answer service that sends these events and then ends or stays open. */
function service(events: object[], { staysOpen = false, status = 200 } = {}) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const event of events) {
        controller.enqueue(
          encoder.encode(`data: ${JSON.stringify(event)}\n\n`)
        );
      }
      if (!staysOpen) controller.close();
    },
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(
      async () =>
        new Response(body, {
          status,
          headers: { "content-type": "text/event-stream" },
        })
    )
  );
}

beforeEach(() => void (heard.length = 0));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("streamQuery", () => {
  it("passes on sources and text, and finishes once", async () => {
    service([
      { type: "sources", sources: [{}, {}] },
      { type: "token", text: "Yes" },
      { type: "done" },
    ]);
    await api.streamQuery({ question: "q" }, handlers);
    expect(heard).toEqual(["sources:2", "token:Yes", "done"]);
  });

  it("finishes when the connection ends without a last event", async () => {
    service([{ type: "token", text: "Yes" }]);
    await api.streamQuery({ question: "q" }, handlers);
    expect(heard).toEqual(["token:Yes", "done"]);
  });

  it("reports the service's own error", async () => {
    service([{ type: "error", message: "Too busy." }, { type: "done" }]);
    await api.streamQuery({ question: "q" }, handlers);
    expect(heard).toEqual(["error:Too busy."]);
  });

  it("reports a refused request with its reason", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ detail: "Slow down" }, { status: 429 })
    );
    await api.streamQuery({ question: "q" }, handlers);
    expect(heard).toHaveLength(1);
    expect(heard[0]).toContain("429");
    expect(heard[0]).toContain("Slow down");
  });

  it("treats silence after the first text as the end", async () => {
    vi.useFakeTimers();
    service([{ type: "token", text: "Yes" }], { staysOpen: true });
    const asking = api.streamQuery({ question: "q" }, handlers);
    await vi.advanceTimersByTimeAsync(30_000);
    await asking;
    expect(heard).toEqual(["token:Yes", "done"]);
  });

  it("treats silence from the start as a failure", async () => {
    vi.useFakeTimers();
    service([], { staysOpen: true });
    const asking = api.streamQuery({ question: "q" }, handlers);
    await vi.advanceTimersByTimeAsync(90_000);
    await asking;
    expect(heard).toHaveLength(1);
    expect(heard[0]).toMatch(/^error:.*respond in time/);
  });

  it("stays silent when the user stops it", async () => {
    const controller = new AbortController();
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
      controller.abort();
      init.signal!.throwIfAborted();
    });
    await api.streamQuery(
      { question: "q" },
      { ...handlers, signal: controller.signal }
    );
    expect(heard).toEqual([]);
  });
});

describe("ingestPoliciesStream", () => {
  const body = {
    company: {
      matched: true,
      name: "Acme",
      slug: "acme",
      category: "AI",
      main_url: "https://acme.test",
    },
    organization_id: null,
    policies: [],
  };

  it("reports every event, signed in as the user", async () => {
    service([
      { type: "start", total: 1 },
      { type: "done", added: 1, failed: 0 },
    ]);
    const onEvent = vi.fn();
    await api.ingestPoliciesStream(body, { accessToken: "abc", onEvent });
    expect(onEvent.mock.calls.map(([event]) => event.type)).toEqual([
      "start",
      "done",
    ]);
    const [, init] = vi.mocked(fetch).mock.calls[0];
    expect(init?.headers).toMatchObject({ Authorization: "Bearer abc" });
  });

  it("reports a refused request with its reason", async () => {
    vi.stubGlobal("fetch", async () =>
      Response.json({ detail: "Too many policies" }, { status: 400 })
    );
    const onEvent = vi.fn();
    const onError = vi.fn();
    await api.ingestPoliciesStream(body, {
      accessToken: "abc",
      onEvent,
      onError,
    });
    expect(onEvent).not.toHaveBeenCalled();
    expect(onError.mock.calls[0][0].message).toContain("Too many policies");
  });
});
