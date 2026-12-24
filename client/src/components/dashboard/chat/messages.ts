import type { QuerySource } from "@/lib/api";
import type { ScreenContent } from "@/lib/voiceSession";
import type { Message } from "./types";

/** Show the answer being written in place of its row in the database. */
export function withDraft(
  messages: Message[],
  draft: { messageId: string; text: string; sources: QuerySource[] } | null
): Message[] {
  if (!draft) return messages;
  return messages.map(message =>
    message.id === draft.messageId
      ? { ...message, content: draft.text, sources: draft.sources }
      : message
  );
}

/** The newest answer with its question, or null in a new chat. */
export function latestExchange(messages: Message[]): ScreenContent | null {
  const answer = messages.findLastIndex(
    message => message.role === "assistant" && message.content
  );
  const question = messages
    .slice(0, Math.max(answer, 0))
    .findLast(message => message.role === "user");
  if (!question) return null;
  return { question: question.content, answer: messages[answer].content };
}

/** The sources of the newest answer that has any. */
export function latestSources(messages: Message[]): QuerySource[] {
  return messages.findLast(message => message.sources?.length)?.sources ?? [];
}
