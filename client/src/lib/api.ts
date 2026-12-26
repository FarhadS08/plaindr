/**
 * Plaindr API client.
 *
 * Wraps the FastAPI backend that tracks AI company policy changes across
 * 130+ tools and exposes a RAG endpoint for natural-language queries.
 *
 * All endpoints share the same base URL defined by VITE_API_URL. When the
 * variable is unset we fall back to a relative path so that dev servers
 * with a rewrite proxy continue to work.
 */

import { readEvents, StreamTimeoutError } from "./eventStream";
import { supabase } from "./supabase";

const RAW_BASE = import.meta.env.VITE_API_URL ?? "";
export const API_BASE_URL = RAW_BASE.replace(/\/$/, "");

// ---------- Types ----------

export type Company = {
  id: string;
  name: string;
  slug: string;
  category: string | null;
  main_url: string | null;
};

export type Policy = {
  id: string;
  author_id: string;
  title: string;
  policy_type: string;
  source_url: string;
  content?: string | null;
  version: number;
  effective_date: string | null;
  scraped_at: string | null;
};

export type DiffKeyChange = {
  section: string;
  change_type: "added" | "removed" | "modified";
  description: string;
  severity: "info" | "warning" | "breaking";
};

export type DiffAnalysis = {
  summary: string;
  key_changes: DiffKeyChange[];
  consequences: string;
  risk_level: "low" | "medium" | "high" | "critical";
};

export type DiffDocument = {
  id: string;
  source_url: string;
  author_id: string;
  old_version_id: string;
  new_version_id: string;
  old_version: number;
  new_version: number;
  old_effective_date: string | null;
  new_effective_date: string | null;
  diff_text: string;
  stats: { lines_added: number; lines_removed: number; hunks: number };
  analysis: DiffAnalysis | null;
  analysis_status: "completed" | "pending" | "failed";
  computed_at: string;
};

export type QuerySource = {
  text: string;
  source_url: string;
  section_heading: string | null;
  policy_summary: string | null;
  relevance_score: number;
  /** Company name if known (may be empty for legacy SSE payloads). */
  company_name?: string;
  /** Which corpus the chunk came from (canonical library vs. submissions). */
  source_kind?: "canonical" | "user_submission" | "org_submission";
};

export type QueryResponse = {
  answer: string;
  sources: QuerySource[];
  intent: string;
};

export type QueryRequest = {
  question: string;
  company_filter?: string;
  policy_type_filter?: string;
  /**
   * Active organization scope. The backend only honours it after
   * verifying the caller is a member; omit/null for personal scope.
   */
  organization_id?: string | null;
};

type AnswerEvent =
  | { type: "sources"; sources: QuerySource[] }
  | { type: "token"; text: string }
  | { type: "error"; message?: string }
  | { type: "done" };

/** The backend caps `QueryRequest.question` at this many characters. */
export const MAX_QUESTION_CHARS = 2000;

// ---------- Library ingest (crawl-from-main-URL) ----------

export type IngestPolicyInput = {
  url: string;
  policy_type: string;
  title: string;
};

export type IngestCompanyInput = {
  matched: boolean;
  name: string;
  slug: string;
  category: string;
  main_url: string;
};

export type IngestEvent =
  | { type: "start"; total: number }
  | { type: "policy_begin"; index: number; title: string; stage: string }
  | { type: "policy_done"; index: number; result: string }
  | { type: "done"; added: number; failed: number }
  | { type: "error"; message: string };

// ---------- Fetch helper ----------

/**
 * Authorization header for the current Supabase session (same source
 * the tRPC client uses in main.tsx). FastAPI derives the user — and
 * checks org membership — from this bearer token.
 */
async function authHeaders(): Promise<Record<string, string>> {
  try {
    const { data } = await supabase.auth.getSession();
    const token = data.session?.access_token;
    return token ? { Authorization: `Bearer ${token}` } : {};
  } catch {
    return {};
  }
}

/** Pull FastAPI's `detail` out of an error body, falling back to raw text. */
function errorDetail(body: string): string {
  try {
    const parsed = JSON.parse(body) as { detail?: unknown };
    if (typeof parsed?.detail === "string") return parsed.detail;
    if (parsed?.detail !== undefined) return JSON.stringify(parsed.detail);
  } catch {
    /* not JSON */
  }
  return body;
}

/** A response from the API that isn't a success. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

export function isNotFound(error: unknown): boolean {
  return error instanceof ApiError && error.status === 404;
}

/** React Query's three retries, but none for something that doesn't exist. */
export function retryUnlessNotFound(failures: number, error: unknown): boolean {
  return !isNotFound(error) && failures < 3;
}

async function request<T>(
  path: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<T> {
  const url = `${API_BASE_URL}${path}`;
  const controller = new AbortController();
  const timeout = setTimeout(
    () => controller.abort(),
    init?.timeoutMs ?? 15000,
  );
  try {
    const res = await fetch(url, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(init?.headers ?? {}),
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      const body = await res.text().catch(() => "");
      throw new ApiError(
        `Plaindr API ${res.status} ${res.statusText} at ${path}${body ? `: ${body}` : ""}`,
        res.status,
      );
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

/** Send a request whose answer arrives as a stream of events. */
async function openEventStream(
  path: string,
  body: unknown,
  headers: Record<string, string>,
  signal?: AbortSignal
): Promise<ReadableStream<Uint8Array>> {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) {
    const detail = errorDetail(await res.text().catch(() => "")).slice(0, 300);
    const status = `${res.status} ${res.statusText}`.trim();
    throw new Error(`Request failed (${status})${detail && `: ${detail}`}`);
  }
  const contentType = res.headers.get("content-type") || "none";
  if (!contentType.includes("text/event-stream") || !res.body) {
    throw new Error(
      `Unexpected response from the server (content-type "${contentType}"). ` +
        "Check that VITE_API_URL points at the Plaindr API."
    );
  }
  return res.body;
}

function isAbort(error: unknown): boolean {
  return (error as { name?: string } | null)?.name === "AbortError";
}

// The first event can take a while: the backend may have to load its policies
// and plan the search. After that, events follow each other closely.
const FIRST_EVENT_MS = 90_000;
const NEXT_EVENT_MS = 30_000;

// ---------- Endpoints ----------

export const api = {
  // Companies
  listCompanies: () => request<Company[]>(`/api/companies`),
  getCompany: (id: string) => request<Company>(`/api/companies/${id}`),
  getCompanyPolicies: (id: string) =>
    request<Policy[]>(`/api/companies/${id}/policies`),

  // Policies
  listPolicies: () => request<Policy[]>(`/api/policies`),
  getPolicy: (sourceUrl: string) =>
    request<Policy>(`/api/policies/${encodeSourceUrl(sourceUrl)}`),

  // Diffs
  recentDiffs: (limit = 20) =>
    request<DiffDocument[]>(`/api/diffs/recent?limit=${limit}`),
  diffsByUrl: (sourceUrl: string) =>
    request<DiffDocument[]>(`/api/diffs/by-url/${encodeSourceUrl(sourceUrl)}`),
  getDiff: (diffId: string) => request<DiffDocument>(`/api/diffs/${diffId}`),

  // Voice
  /** One-time URL that lets this signed-in user talk to the voice agent. */
  startVoiceSession: async () => {
    const { signed_url } = await request<{ signed_url: string }>(
      `/api/voice/session`,
      { method: "POST", headers: await authHeaders() },
    );
    return signed_url;
  },

  /** Short answer for the voice agent to say aloud. */
  lookUpPolicy: async (question: string, organizationId: string | null) => {
    const { answer } = await request<{ answer: string }>(`/api/voice/lookup`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify({ question, organization_id: organizationId }),
      timeoutMs: 30000,
    });
    return answer;
  },

  // RAG
  query: async (body: QueryRequest) =>
    request<QueryResponse>(`/api/query`, {
      method: "POST",
      headers: await authHeaders(),
      body: JSON.stringify(body),
    }),

  /**
   * Stream the answer to a question. Ends with exactly one call of `onDone`
   * or `onError`, or with none if the caller aborts.
   */
  async streamQuery(
    body: QueryRequest,
    handlers: {
      onSources?: (sources: QuerySource[]) => void;
      onToken?: (text: string) => void;
      onDone?: () => void;
      onError?: (err: unknown) => void;
      signal?: AbortSignal;
    }
  ): Promise<void> {
    let started = false;
    try {
      const stream = await openEventStream(
        "/api/query/stream",
        body,
        await authHeaders(),
        handlers.signal
      );
      const events = readEvents<AnswerEvent>(stream, () =>
        started ? NEXT_EVENT_MS : FIRST_EVENT_MS
      );
      for await (const event of events) {
        started = true;
        if (event.type === "done") break;
        if (event.type === "sources") handlers.onSources?.(event.sources);
        if (event.type === "token") handlers.onToken?.(event.text);
        if (event.type === "error") {
          throw new Error(
            event.message || "The answer service returned an error."
          );
        }
      }
    } catch (error) {
      if (isAbort(error)) return;
      const timedOut = error instanceof StreamTimeoutError;
      // Proxies sometimes swallow the last event and keep the connection
      // open. Once an answer has started, silence means it is complete.
      if (!timedOut || !started) {
        handlers.onError?.(
          timedOut
            ? new Error(
                "The answer service didn't respond in time. Please try again."
              )
            : error
        );
        return;
      }
    }
    handlers.onDone?.();
  },

  /**
   * Add policies to the library. The backend reads the pages one by one and
   * reports on each. Resolves when the stream ends, which without a "done"
   * event means that it was cut off.
   */
  async ingestPoliciesStream(
    body: {
      company: IngestCompanyInput;
      organization_id: string | null;
      policies: IngestPolicyInput[];
    },
    handlers: {
      onEvent: (e: IngestEvent) => void;
      onError?: (err: unknown) => void;
      signal?: AbortSignal;
      accessToken: string;
    }
  ): Promise<void> {
    try {
      const stream = await openEventStream(
        "/api/user-policies/ingest-stream",
        body,
        { Authorization: `Bearer ${handlers.accessToken}` },
        handlers.signal
      );
      for await (const event of readEvents<IngestEvent>(stream)) {
        handlers.onEvent(event);
      }
    } catch (error) {
      if (!isAbort(error)) handlers.onError?.(error);
    }
  },
};

// ---------- URL helpers ----------

/**
 * Encodes an arbitrary source URL for use in a `:source_url:path` FastAPI
 * parameter. The backend accepts URLs directly in the path, but we still
 * URI-encode slashes inside the scheme to keep the request well-formed.
 */
export function encodeSourceUrl(sourceUrl: string): string {
  // Preserve `://` so FastAPI's path converter recognises it.
  return sourceUrl
    .replace(/^(https?):\/\//, "$1://")
    .split("/")
    .map((seg, idx) => (idx <= 1 ? seg : encodeURIComponent(seg)))
    .join("/");
}

/** Encodes a source URL for use as a route parameter (wouter param). */
export function encodeSourceUrlForRoute(sourceUrl: string): string {
  return encodeURIComponent(sourceUrl);
}

/** Decodes a wouter route parameter back to a canonical source URL. */
export function decodeSourceUrlFromRoute(param: string): string {
  try {
    return decodeURIComponent(param);
  } catch {
    return param;
  }
}
