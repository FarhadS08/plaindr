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
});
