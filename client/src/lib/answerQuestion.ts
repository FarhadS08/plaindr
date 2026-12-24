import { api, type QueryRequest, type QuerySource } from "./api";

/** Where conversations are saved. Matches the tRPC mutations. */
export interface ChatStorage {
  createConversation(title: string): Promise<{ id: string }>;
  addMessage(message: {
    conversationId: string;
    role: "user" | "assistant";
    content: string;
  }): Promise<{ id: string }>;
  updateMessage(message: {
    id: string;
    content: string;
    sources: QuerySource[];
  }): Promise<unknown>;
  deleteMessage(message: { id: string }): Promise<unknown>;
}

export interface AnswerOptions {
  /** The question as the user asked it. This is what gets saved. */
  question: string;
  /** Null starts a new conversation. */
  conversationId: string | null;
  /** What the answer service receives, which may carry extra context. */
  request: QueryRequest;
  storage: ChatStorage;
  /** Stops the answer. What was written so far is kept. */
  signal: AbortSignal;
  /** The question is saved and `messageId` is ready to receive the answer. */
  onStart: (started: { conversationId: string; messageId: string }) => void;
  onProgress: (text: string, sources: QuerySource[]) => void;
}

export interface AnswerResult {
  outcome: "complete" | "stopped" | "empty" | "failed";
  text: string;
  sources: QuerySource[];
  saved: boolean;
  /** Why the answer failed. */
  error?: string;
}

const TITLE_CHARS = 60;

/**
 * Save a question, stream its answer and save that too. Rejects only if the
 * question itself couldn't be saved.
 */
export async function answerQuestion({
  question,
  conversationId,
  request,
  storage,
  signal,
  onStart,
  onProgress,
}: AnswerOptions): Promise<AnswerResult> {
  const chatId =
    conversationId ??
    (await storage.createConversation(question.slice(0, TITLE_CHARS))).id;
  await storage.addMessage({
    conversationId: chatId,
    role: "user",
    content: question,
  });
  const { id: messageId } = await storage.addMessage({
    conversationId: chatId,
    role: "assistant",
    content: "",
  });
  onStart({ conversationId: chatId, messageId });

  const answer = await writeAnswer(request, signal, onProgress);
  const saved = await saveAnswer(storage, messageId, answer);
  return { ...answer, saved };
}

type WrittenAnswer = Omit<AnswerResult, "saved">;

async function writeAnswer(
  request: QueryRequest,
  signal: AbortSignal,
  onProgress: AnswerOptions["onProgress"]
): Promise<WrittenAnswer> {
  let text = "";
  let sources: QuerySource[] = [];
  let failure: unknown = null;
  await api.streamQuery(request, {
    signal,
    onSources: found => {
      sources = found;
      onProgress(text, sources);
    },
    onToken: token => {
      text += token;
      onProgress(text, sources);
    },
    onError: error => {
      failure = error;
    },
  });

  if (signal.aborted) return { outcome: "stopped", text, sources };
  if (failure) {
    console.error("[chat] answer failed:", failure);
    const error =
      (failure instanceof Error && failure.message) ||
      "Something went wrong while answering.";
    return { outcome: "failed", text, sources, error };
  }
  return { outcome: text.trim() ? "complete" : "empty", text, sources };
}

async function saveAnswer(
  storage: ChatStorage,
  id: string,
  { text, sources }: WrittenAnswer
): Promise<boolean> {
  try {
    if (text.trim())
      await storage.updateMessage({ id, content: text, sources });
    else await storage.deleteMessage({ id });
    return true;
  } catch (error) {
    console.error("[chat] the answer couldn't be saved:", error);
    return false;
  }
}
