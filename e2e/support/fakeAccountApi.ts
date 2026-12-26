import { randomUUID } from "node:crypto";
import { TRPCError } from "@trpc/server";
import type { Message } from "../../client/src/components/dashboard/chat/types";
import { reader } from "./account";
import type { Procedures } from "./trpc";

/**
 * Stands in for the reader's own data behind tRPC. It starts empty, like a
 * new account, and remembers conversations for the length of one test.
 */
export function accountApi(): Procedures {
  const conversations = new Map<string, ReturnType<typeof newConversation>>();
  const messages: (Message & { conversation_id: string })[] = [];

  function find<T>(item: T | undefined): T {
    if (!item) throw new TRPCError({ code: "NOT_FOUND" });
    return item;
  }

  return {
    organizations: { getActive: () => null, list: () => [] },
    profiles: { get: () => null },
    watchlist: { list: () => [] },
    userPolicies: {
      // What the server says while the feature is switched off.
      list: () => {
        throw new TRPCError({ code: "NOT_FOUND", message: "Not Found" });
      },
    },
    conversations: {
      list: () => Array.from(conversations.values()),
      get: ({ id }) => ({
        conversation: find(conversations.get(id)),
        messages: messages.filter(m => m.conversation_id === id),
      }),
      create: ({ title }) => {
        const conversation = newConversation(title ?? "New Conversation");
        conversations.set(conversation.id, conversation);
        return conversation;
      },
      generateTitle: ({ id }) => ({
        success: true,
        title: find(conversations.get(id)).title,
      }),
    },
    messages: {
      add: ({ conversationId, role, content }) => {
        const message = {
          id: randomUUID(),
          conversation_id: conversationId,
          role,
          content,
          created_at: new Date().toISOString(),
        };
        messages.push(message);
        return message;
      },
      update: ({ id, content, sources }) => {
        Object.assign(find(messages.find(m => m.id === id)), {
          content,
          sources,
        });
        return { success: true };
      },
    },
  };
}

function newConversation(title: string) {
  const now = new Date().toISOString();
  return {
    id: randomUUID() as string,
    user_id: reader.id,
    organization_id: null,
    title,
    created_at: now,
    updated_at: now,
  };
}
