import { describe, expect, it, vi } from "vitest";
import { ConversationLoader, type LoadedMessages } from "./conversationLoader";

/** Answers wait until the test releases them. */
function setup() {
  const release = new Map<string, (messages: string[] | null) => void>();
  const shown: LoadedMessages<string>[] = [];
  const loader = new ConversationLoader<string>(
    id => new Promise(resolve => release.set(id, resolve)),
    state => shown.push(state)
  );
  return { release, loader, last: () => shown.at(-1) };
}

describe("ConversationLoader", () => {
  it("shows the messages of the selected conversation", async () => {
    const { release, loader, last } = setup();
    const a = loader.select("a");
    release.get("a")!(["from a"]);
    await a;
    expect(last()).toEqual({ messages: ["from a"], status: "ready" });
  });

  it("clears the old messages as soon as another one is selected", async () => {
    const { release, loader, last } = setup();
    const a = loader.select("a");
    release.get("a")!(["from a"]);
    await a;
    void loader.select("b");
    expect(last()).toEqual({ messages: [], status: "loading" });
  });

  it("ignores an answer that arrives after another selection", async () => {
    const { release, loader, last } = setup();
    const a = loader.select("a");
    const b = loader.select("b");
    release.get("a")!(["from a"]);
    await a;
    expect(last()).toEqual({ messages: [], status: "loading" });
    release.get("b")!(["from b"]);
    await b;
    expect(last()).toEqual({ messages: ["from b"], status: "ready" });
  });

  it("reports a failure instead of an empty conversation", async () => {
    const { release, loader, last } = setup();
    const a = loader.select("a");
    release.get("a")!(null);
    await a;
    expect(last()).toEqual({ messages: [], status: "failed" });
  });

  it("treats a rejected request as a failure", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const shown: LoadedMessages<string>[] = [];
    const loader = new ConversationLoader<string>(
      () => Promise.reject(new Error("offline")),
      state => shown.push(state)
    );
    await loader.select("a");
    expect(shown.at(-1)?.status).toBe("failed");
  });
});
