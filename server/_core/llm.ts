import Anthropic from "@anthropic-ai/sdk";
import { ENV } from "./env";

const MODEL = "claude-haiku-5-5";

type Question = {
  system: string;
  prompt: string;
  /** JSON Schema. When set, the answer is JSON that matches it. */
  schema?: Record<string, unknown>;
};

/** Ask the small Claude model for a short answer, such as a title or tags. */
export async function askClaude({
  system,
  prompt,
  schema,
}: Question): Promise<string> {
  if (!ENV.anthropicApiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is not configured — AI titles and tag suggestions are unavailable"
    );
  }

  const client = new Anthropic({
    apiKey: ENV.anthropicApiKey,
    timeout: 30_000,
  });
  const response = await client.messages.create({
    model: MODEL,
    // The model's thinking counts toward this, so it's well above the answer size.
    max_tokens: 2048,
    system,
    messages: [{ role: "user", content: prompt }],
    output_config: {
      effort: "low",
      ...(schema && { format: { type: "json_schema" as const, schema } }),
    },
  });

  // "refusal" or "max_tokens" would leave a missing or cut-off answer.
  if (response.stop_reason !== "end_turn") {
    throw new Error(`Claude did not finish: ${response.stop_reason}`);
  }

  return response.content
    .map(block => (block.type === "text" ? block.text : ""))
    .join("");
}
