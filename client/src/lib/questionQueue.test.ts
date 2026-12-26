import { describe, expect, it, vi } from "vitest";
import { QuestionQueue } from "./questionQueue";

/** Answers wait until the test releases them. */
function heldAnswers() {
  const started: string[] = [];
  const release = new Map<string, (answer: string) => void>();
  const answer = (question: string) => {
    started.push(question);
    return new Promise<string>(resolve => release.set(question, resolve));
  };
  return { started, release, answer };
}

describe("QuestionQueue", () => {
  it("answers one question at a time, in order", async () => {
    const { started, release, answer } = heldAnswers();
    const queue = new QuestionQueue(answer);
    const first = queue.add("one");
    const second = queue.add("two");
    await vi.waitFor(() => expect(started).toEqual(["one"]));
    release.get("one")!("1");
    expect(await first).toBe("1");
    await vi.waitFor(() => expect(started).toEqual(["one", "two"]));
    release.get("two")!("2");
    expect(await second).toBe("2");
  });

  it("goes on after a question that failed", async () => {
    const queue = new QuestionQueue(async question => {
      if (question === "bad") throw new Error("offline");
      return question;
    });
    const bad = queue.add("bad");
    const good = queue.add("good");
    await expect(bad).rejects.toThrow("offline");
    expect(await good).toBe("good");
  });

  it("drops waiting questions when cleared, but takes new ones", async () => {
    const { started, release, answer } = heldAnswers();
    const queue = new QuestionQueue(answer);
    const current = queue.add("current");
    const dropped = queue.add("dropped");
    await vi.waitFor(() => expect(started).toEqual(["current"]));
    queue.clear();
    const next = queue.add("next");
    release.get("current")!("done");
    await current;
    expect(await dropped).toBeNull();
    await vi.waitFor(() => expect(started).toEqual(["current", "next"]));
    release.get("next")!("done");
    expect(await next).toBe("done");
  });

  describe("the conversation a question belongs to", () => {
    /** Saves questions like the chat does: a new chat gets an id first. */
    function savingQueue() {
      const saved: string[] = [];
      let chats = 0;
      const queue = new QuestionQueue(async (question, chat) => {
        if (question === "bad") throw new Error("offline");
        chat.id ??= `new-${++chats}`;
        saved.push(`${chat.id}: ${question}`);
      });
      return { saved, queue };
    }

    it("is the one that was open when it was asked", async () => {
      const { saved, queue } = savingQueue();
      await Promise.all([queue.add("one", "a"), queue.add("two", "b")]);
      expect(saved).toEqual(["a: one", "b: two"]);
    });

    it("is the same new one for questions asked in quick succession", async () => {
      const { saved, queue } = savingQueue();
      await Promise.all([queue.add("one", null), queue.add("two", null)]);
      expect(saved).toEqual(["new-1: one", "new-1: two"]);
    });

    it("is a new one if the question before couldn't be saved", async () => {
      const { saved, queue } = savingQueue();
      const bad = queue.add("bad", null);
      const good = queue.add("good", null);
      await expect(bad).rejects.toThrow("offline");
      await good;
      expect(saved).toEqual(["new-1: good"]);
    });

    it("is another new one after the queue was cleared", async () => {
      const { saved, queue } = savingQueue();
      await queue.add("one", null);
      queue.clear();
      await queue.add("two", null);
      expect(saved).toEqual(["new-1: one", "new-2: two"]);
    });

    it("takes its waiting questions along when it is deleted", async () => {
      const { saved, queue } = savingQueue();
      const inDeleted = queue.add("one", "a");
      const inOther = queue.add("two", "b");
      queue.drop("a");
      expect(await inDeleted).toBeNull();
      await inOther;
      expect(saved).toEqual(["b: two"]);
    });
  });
});
