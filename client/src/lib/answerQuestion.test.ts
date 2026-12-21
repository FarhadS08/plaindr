import { beforeEach, describe, expect, it, vi } from "vitest";
import { api, type QuerySource } from "./api";
import { answerQuestion } from "./answerQuestion";

vi.mock("./api", () => ({ api: { streamQuery: vi.fn() } }));

type Handlers = Parameters<typeof api.streamQuery>[1];

const SOURCES = [{ source_url: "https://a.com/privacy" }] as QuerySource[];

const storage = {
  createConversation: vi.fn(),
  addMessage: vi.fn(),
  updateMessage: vi.fn(),
  deleteMessage: vi.fn(),
};
const onStart = vi.fn();
const onProgress = vi.fn();

function ask(overrides: Partial<Parameters<typeof answerQuestion>[0]> = {}) {
  return answerQuestion({
    question: "Can I opt out?",
    conversationId: "chat-1",
    request: { question: "[context] Can I opt out?", organization_id: null },
    storage,
    signal: new AbortController().signal,
    onStart,
    onProgress,
    ...overrides,
  });
}

/** What the answer service does with the request. */
function service(respond: (handlers: Handlers) => void) {
  vi.mocked(api.streamQuery).mockImplementation(async (_body, handlers) =>
    respond(handlers)
  );
}

const writesAnswer = (handlers: Handlers) => {
  handlers.onSources?.(SOURCES);
  handlers.onToken?.("Yes, ");
  handlers.onToken?.("in settings.");
};

beforeEach(() => {
  vi.resetAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => {});
  storage.createConversation.mockResolvedValue({ id: "chat-new" });
  storage.addMessage.mockImplementation(async ({ role }) => ({
    id: `${role}-1`,
  }));
});

describe("answerQuestion", () => {
  it("saves the question as asked and the finished answer", async () => {
    service(handlers => {
      writesAnswer(handlers);
      handlers.onDone?.();
    });
    const result = await ask();
    expect(storage.addMessage).toHaveBeenNthCalledWith(1, {
      conversationId: "chat-1",
      role: "user",
      content: "Can I opt out?",
    });
    expect(storage.updateMessage).toHaveBeenCalledWith({
      id: "assistant-1",
      content: "Yes, in settings.",
      sources: SOURCES,
    });
    expect(result).toEqual({
      outcome: "complete",
      text: "Yes, in settings.",
      sources: SOURCES,
      saved: true,
    });
  });

  it("starts a conversation when there is none yet", async () => {
    service(handlers => handlers.onDone?.());
    await ask({ conversationId: null, question: "x".repeat(80) });
    expect(storage.createConversation).toHaveBeenCalledWith("x".repeat(60));
    expect(onStart).toHaveBeenCalledWith({
      conversationId: "chat-new",
      messageId: "assistant-1",
    });
  });

  it("shows the answer while it is being written", async () => {
    service(writesAnswer);
    await ask();
    expect(onProgress.mock.calls).toEqual([
      ["", SOURCES],
      ["Yes, ", SOURCES],
      ["Yes, in settings.", SOURCES],
    ]);
  });

  it("keeps what was written when the user stops it", async () => {
    const controller = new AbortController();
    // The real client ends silently when aborted: no onDone, no onError.
    service(handlers => {
      writesAnswer(handlers);
      controller.abort();
    });
    const result = await ask({ signal: controller.signal });
    expect(result.outcome).toBe("stopped");
    expect(storage.updateMessage).toHaveBeenCalledWith(
      expect.objectContaining({ content: "Yes, in settings." })
    );
  });

  it("leaves no empty answer behind when nothing was written", async () => {
    service(handlers => handlers.onDone?.());
    const result = await ask();
    expect(result.outcome).toBe("empty");
    expect(storage.deleteMessage).toHaveBeenCalledWith({ id: "assistant-1" });
    expect(storage.updateMessage).not.toHaveBeenCalled();
  });

  it("keeps a partial answer and says why it ended", async () => {
    service(handlers => {
      handlers.onToken?.("Yes");
      handlers.onError?.(new Error("The service is busy."));
    });
    const result = await ask();
    expect(result).toMatchObject({
      outcome: "failed",
      error: "The service is busy.",
      text: "Yes",
      saved: true,
    });
  });

  it("still returns the answer when it can't be saved", async () => {
    service(writesAnswer);
    storage.updateMessage.mockRejectedValue(new Error("database"));
    const result = await ask();
    expect(result).toMatchObject({ text: "Yes, in settings.", saved: false });
  });

  it("doesn't ask the service when the question can't be saved", async () => {
    storage.addMessage.mockRejectedValue(new Error("database"));
    await expect(ask()).rejects.toThrow("database");
    expect(api.streamQuery).not.toHaveBeenCalled();
  });
});
