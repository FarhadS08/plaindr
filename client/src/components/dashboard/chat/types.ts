import type { QuerySource } from "@/lib/api";

export type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  created_at: string;
  sources?: QuerySource[];
};

export type AskMode = "voice" | "text";
