import { describe, expect, it } from "vitest";
import type { QuerySource } from "@/lib/api";
import { latestExchange, latestSources, withDraft } from "./messages";
import type { Message } from "./types";

const SOURCES = [{ source_url: "https://a.com" }] as QuerySource[];

const message = (
  id: string,
  role: Message["role"],
  content: string,
  sources?: QuerySource[]
): Message => ({ id, role, content, sources, created_at: "2026-12-21" });

const CHAT = [
  message("q1", "user", "Can I opt out?"),
  message("a1", "assistant", "Yes.", SOURCES),
  message("q2", "user", "And at United?"),
  message("a2", "assistant", ""),
];

describe("withDraft", () => {
  it("shows the answer being written in place of its empty row", () => {
    const shown = withDraft(CHAT, { messageId: "a2", text: "I", sources: [] });
    expect(shown.map(m => m.content)).toEqual([
      "Can I opt out?",
      "Yes.",
      "And at United?",
      "I",
    ]);
  });

  it("changes nothing without a draft", () => {
    expect(withDraft(CHAT, null)).toBe(CHAT);
  });
});

describe("latestExchange", () => {
  it("finds the newest question that has an answer", () => {
    expect(latestExchange(CHAT)).toEqual({
      question: "Can I opt out?",
      answer: "Yes.",
    });
  });

  it("is empty in a new chat", () => {
    expect(latestExchange([])).toBeNull();
  });
});

describe("latestSources", () => {
  it("keeps showing the last sources when an answer has none", () => {
    expect(latestSources(CHAT)).toBe(SOURCES);
    expect(latestSources([])).toEqual([]);
  });
});
