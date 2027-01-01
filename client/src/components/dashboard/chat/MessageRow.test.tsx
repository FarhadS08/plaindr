import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { MessageRow } from "./MessageRow";

const renderEmptyAnswer = (isStreaming: boolean) =>
  renderToStaticMarkup(
    <MessageRow
      index={1}
      message={{
        id: "a1",
        role: "assistant",
        content: "",
        created_at: "2026-12-21",
      }}
      isStreaming={isStreaming}
      citationCtx={{ onCitationClick: () => {}, onCitationHover: () => {} }}
    />
  );

describe("an answer without text", () => {
  it("is being thought about while it is written", () => {
    expect(renderEmptyAnswer(true)).toContain("Thinking");
  });

  it("isn't waited for once nobody writes it", () => {
    const html = renderEmptyAnswer(false);
    expect(html).not.toContain("Thinking");
    expect(html).not.toContain("animate-spin");
    expect(html).toContain("ask the question again");
  });
});
