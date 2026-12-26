import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  answerQuestion,
  type AnswerResult,
  type ChatStorage,
} from "@/lib/answerQuestion";
import { MAX_QUESTION_CHARS, type QuerySource } from "@/lib/api";
import { withProfileContext } from "@/lib/profileContext";
import { QuestionQueue, type Chat } from "@/lib/questionQueue";
import { trpc } from "@/lib/trpc";

/** An answer that is on screen but not (yet) in the database. */
export interface Draft {
  conversationId: string;
  messageId: string;
  text: string;
  sources: QuerySource[];
  status: "writing" | "unsaved";
}

export interface UseAnswersOptions {
  /** Where questions go. Null starts a new conversation. */
  conversationId: string | null;
  organizationId: string | null;
  onConversationStarted: (conversationId: string) => void;
}

/** Asks questions in a conversation and follows the answers. */
export function useAnswers(options: UseAnswersOptions) {
  const { organizationId } = options;
  const utils = trpc.useUtils();
  const createConversation = trpc.conversations.create.useMutation();
  const addMessage = trpc.messages.add.useMutation();
  const updateMessage = trpc.messages.update.useMutation();
  const deleteMessage = trpc.messages.delete.useMutation();
  const generateTitle = trpc.conversations.generateTitle.useMutation();
  // Only the answer service sees the profile, see `withProfileContext`.
  const { data: profile } = trpc.profiles.get.useQuery();

  const [draft, setDraft] = useState<Draft | null>(null);
  // The answer being written. Null once the user has moved on from it.
  const currentRef = useRef<AbortController | null>(null);

  async function answer(question: string, chat: Chat): Promise<boolean> {
    const controller = new AbortController();
    currentRef.current = controller;
    const isCurrent = () => currentRef.current === controller;
    const storage: ChatStorage = {
      createConversation: title =>
        createConversation.mutateAsync({
          title,
          organization_id: organizationId,
        }),
      addMessage: addMessage.mutateAsync,
      updateMessage: updateMessage.mutateAsync,
      deleteMessage: deleteMessage.mutateAsync,
    };

    const isNewChat = chat.id === null;
    let result: AnswerResult;
    try {
      result = await answerQuestion({
        question,
        conversationId: chat.id,
        request: {
          question: withProfileContext(question, profile),
          organization_id: organizationId,
        },
        storage,
        signal: controller.signal,
        onStart: ({ conversationId, messageId }) => {
          chat.id = conversationId;
          void utils.conversations.get.invalidate({ id: conversationId });
          if (!isCurrent()) return;
          if (isNewChat) options.onConversationStarted(conversationId);
          setDraft({
            conversationId,
            messageId,
            text: "",
            sources: [],
            status: "writing",
          });
        },
        onProgress: (text, sources) => {
          if (isCurrent()) setDraft(prev => prev && { ...prev, text, sources });
        },
      });
    } catch (error) {
      console.error("[chat] the question couldn't be saved:", error);
      toast.error("Your question couldn't be saved. Please try again.");
      return false;
    }

    reportProblem(result);
    if (result.saved) {
      await utils.conversations.get.invalidate({ id: chat.id! });
      if (isCurrent()) setDraft(null);
    } else if (isCurrent()) {
      // Without the draft, the answer would vanish from the screen.
      setDraft(prev => prev && { ...prev, status: "unsaved" });
    }
    void refreshList(isNewChat ? chat.id : null);
    return true;
  }

  /** Update the list of conversations and name a new one. */
  async function refreshList(newConversationId: string | null) {
    try {
      if (newConversationId) {
        await generateTitle.mutateAsync({ id: newConversationId });
      }
    } catch (error) {
      console.warn("[chat] the conversation kept its first title:", error);
    }
    await utils.conversations.list.invalidate();
  }

  // The queue outlives renders; each question gets the latest `answer`, but
  // stays in the conversation that was open when it was asked.
  const answerRef = useRef(answer);
  const conversationIdRef = useRef(options.conversationId);
  useEffect(() => {
    answerRef.current = answer;
    conversationIdRef.current = options.conversationId;
  });
  const [queue] = useState(
    () =>
      new QuestionQueue((question, chat) => answerRef.current(question, chat))
  );

  /** Resolves with false if the question was refused or couldn't be saved. */
  const ask = useCallback(
    async (rawQuestion: string): Promise<boolean> => {
      const question = rawQuestion.trim();
      if (!question) return false;
      if (question.length > MAX_QUESTION_CHARS) {
        toast.error(
          `Questions are limited to ${MAX_QUESTION_CHARS} characters (yours has ${question.length}).`
        );
        return false;
      }
      return (await queue.add(question, conversationIdRef.current)) ?? false;
    },
    [queue]
  );

  /** End the current answer and keep what was written. */
  const stop = useCallback(() => currentRef.current?.abort(), []);

  /** Forget the questions waiting for a conversation that was deleted. */
  const dropWaiting = useCallback((id: string) => queue.drop(id), [queue]);

  /** Leave the conversation: nothing may land in it, or on screen, anymore. */
  const reset = useCallback(() => {
    queue.clear();
    currentRef.current?.abort();
    currentRef.current = null;
    setDraft(null);
  }, [queue]);

  useEffect(() => reset, [reset]);

  return {
    draft,
    isWriting: draft?.status === "writing",
    ask,
    stop,
    dropWaiting,
    reset,
  };
}

/** Never fail silently: the question stays in the chat either way. */
function reportProblem({ outcome, text, error, saved }: AnswerResult): void {
  if (outcome === "empty") {
    toast.error(
      "Couldn't get an answer: the service returned nothing. Please try again."
    );
  } else if (outcome === "failed") {
    toast.error(
      text.trim()
        ? `The answer was cut short: ${error}`
        : `Couldn't get an answer: ${error}`
    );
  }
  if (!saved && text.trim()) {
    toast.error("This answer couldn't be saved. Copy it if you need it later.");
  }
}
