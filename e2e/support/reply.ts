import type { Request } from "@playwright/test";

export interface Reply {
  status?: number;
  contentType?: string;
  body: string;
}

/** Answers a request, or returns null for one that it doesn't know. */
export type Responder = (request: Request) => Reply | null;

export function json(value: unknown, status = 200): Reply {
  return {
    status,
    contentType: "application/json",
    body: JSON.stringify(value),
  };
}
