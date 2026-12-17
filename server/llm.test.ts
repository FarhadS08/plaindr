import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENV } from "./_core/env";
import { askClaude } from "./_core/llm";

const reply = (content: unknown[], stop_reason = "end_turn") =>
  new Response(
    JSON.stringify({
      id: "msg_1",
      type: "message",
      role: "assistant",
      model: "claude-haiku-5-5",
      content,
      stop_reason,
      usage: { input_tokens: 1, output_tokens: 1 },
    }),
    { headers: { "content-type": "application/json" } }
  );

describe("askClaude", () => {
  const fetchMock = vi.fn();
  const realKey = ENV.anthropicApiKey;
  const sentBody = () => JSON.parse(fetchMock.mock.calls[0][1].body);

  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal("fetch", fetchMock);
    ENV.anthropicApiKey = "test-key";
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    ENV.anthropicApiKey = realKey;
  });

  it("asks the small Claude model and returns only the answer text", async () => {
    fetchMock.mockResolvedValue(
      reply([
        { type: "thinking", thinking: "", signature: "s" },
        { type: "text", text: "GDPR Data Rules" },
      ])
    );

    const answer = await askClaude({ system: "Make a title", prompt: "Hi" });

    expect(answer).toBe("GDPR Data Rules");
    expect(fetchMock.mock.calls[0][0]).toContain("api.anthropic.com");
    expect(sentBody()).toMatchObject({
      model: "claude-haiku-5-5",
      system: "Make a title",
      messages: [{ role: "user", content: "Hi" }],
    });
  });

  it("asks for JSON when given a schema", async () => {
    fetchMock.mockResolvedValue(reply([{ type: "text", text: "{}" }]));
    const schema = { type: "object", additionalProperties: false };

    await askClaude({ system: "s", prompt: "p", schema });

    expect(sentBody().output_config.format).toEqual({
      type: "json_schema",
      schema,
    });
  });

  it.each(["refusal", "max_tokens"])(
    "rejects an unfinished answer (%s)",
    async stopReason => {
      fetchMock.mockResolvedValue(
        reply([{ type: "text", text: "GDPR Da" }], stopReason)
      );
      await expect(askClaude({ system: "s", prompt: "p" })).rejects.toThrow(
        stopReason
      );
    }
  );

  it("says which key is missing", async () => {
    ENV.anthropicApiKey = "";
    await expect(askClaude({ system: "s", prompt: "p" })).rejects.toThrow(
      "ANTHROPIC_API_KEY"
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
