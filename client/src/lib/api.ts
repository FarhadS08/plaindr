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
      throw new Error(
        `Plaindr API ${res.status} ${res.statusText} at ${path}${body ? `: ${body}` : ""}`,
      );
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timeout);
  }
}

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
   * Streams a RAG answer via Server-Sent Events-style `fetch` reader.
   * The backend emits newline-delimited JSON frames, each one of:
   *   {"type":"sources", ...}
   *   {"type":"token", "text": "..."}
   *   {"type":"done"}
   *   {"type":"error", "message": "..."}
   */
  async streamQuery(
    body: QueryRequest,
    handlers: {
      onSources?: (sources: QuerySource[]) => void;
      onToken?: (text: string) => void;
      onDone?: () => void;
      onError?: (err: unknown) => void;
      signal?: AbortSignal;
    },
  ): Promise<void> {
    try {
      const res = await fetch(`${API_BASE_URL}/api/query/stream`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(await authHeaders()),
        },
        body: JSON.stringify(body),
        signal: handlers.signal,
      });
      if (!res.ok) {
        const text = await res.text().catch(() => "");
        const detail = errorDetail(text).slice(0, 300);
        throw new Error(
          `Answer request failed (${res.status}${res.statusText ? ` ${res.statusText}` : ""})${detail ? `: ${detail}` : ""}`,
        );
      }
      const contentType = res.headers.get("content-type") ?? "";
      if (!contentType.includes("text/event-stream")) {
        throw new Error(
          `Unexpected response from the answer service (content-type "${contentType || "none"}"). ` +
            "Check that VITE_API_URL points at the Plaindr API.",
        );
      }
      if (!res.body) {
        throw new Error("Answer service returned an empty response.");
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      // Guard against duplicate onDone — the SSE `{"type":"done"}` frame
      // and the stream-end fallback would each fire it, persisting the
      // assistant message twice.
      let doneFired = false;
      const closeReader = () => {
        try {
          reader.cancel().catch(() => {});
        } catch {
          /* ignore */
        }
      };
      const fireDone = () => {
        if (doneFired) return;
        doneFired = true;
        handlers.onDone?.();
        closeReader();
      };

      // Set when the stream must end in onError rather than onDone
      // (backend error frame, or nothing arrived before the deadline).
      let failure = null as Error | null;

      // Safety net: if the server's `{type:done}` frame never reaches us
      // (proxy buffered the final flush, connection held open, etc.) we
      // still need to end the UI's streaming state. The first frame can
      // take a while (cold store load + planner), so we wait up to
      // FIRST_FRAME_MS for it and treat that as a failure; after that,
      // BETWEEN_FRAMES_MS of silence means the answer is complete.
      let inactivityTimer: ReturnType<typeof setTimeout> | null = null;
      const FIRST_FRAME_MS = 90_000;
      const BETWEEN_FRAMES_MS = 30_000;
      let gotFrame = false;
      const resetInactivity = () => {
        if (inactivityTimer) clearTimeout(inactivityTimer);
        inactivityTimer = setTimeout(
          () => {
            if (gotFrame) {
              fireDone();
            } else {
              failure = new Error(
                "The answer service didn't respond in time. Please try again.",
              );
              closeReader();
            }
          },
          gotFrame ? BETWEEN_FRAMES_MS : FIRST_FRAME_MS,
        );
      };
      resetInactivity();

      let buffer = "";
      try {
        outer: while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, { stream: true });
          const frames = buffer.split(/\n\n+/);
          buffer = frames.pop() ?? "";
          for (const frame of frames) {
            const lines = frame.split(/\n/).map(l => l.trim()).filter(Boolean);
            for (const line of lines) {
              const payload = line.startsWith("data:") ? line.slice(5).trim() : line;
              if (!payload || payload === "[DONE]") continue;
              let parsed: {
                type?: unknown;
                sources?: unknown;
                text?: unknown;
                message?: unknown;
              };
              try {
                parsed = JSON.parse(payload);
              } catch {
                continue; // ignore malformed line
              }
              if (!parsed || typeof parsed !== "object") continue;
              if (parsed.type === "sources" && Array.isArray(parsed.sources)) {
                gotFrame = true;
                handlers.onSources?.(parsed.sources as QuerySource[]);
                resetInactivity();
              } else if (parsed.type === "token" && typeof parsed.text === "string") {
                gotFrame = true;
                handlers.onToken?.(parsed.text);
                resetInactivity();
              } else if (parsed.type === "error") {
                failure = new Error(
                  typeof parsed.message === "string" && parsed.message
                    ? parsed.message
                    : "The answer service returned an error.",
                );
                closeReader();
                break outer;
              } else if (parsed.type === "done") {
                fireDone();
                break outer;
              }
            }
          }
        }
        if (buffer.trim()) {
          const payload = buffer.startsWith("data:") ? buffer.slice(5).trim() : buffer.trim();
          try {
            const parsed = JSON.parse(payload);
            if (parsed.type === "token" && typeof parsed.text === "string") {
              handlers.onToken?.(parsed.text);
            } else if (parsed.type === "error" && !failure) {
              failure = new Error(
                typeof parsed.message === "string" && parsed.message
                  ? parsed.message
                  : "The answer service returned an error.",
              );
            }
          } catch {
            // ignore
          }
        }
      } finally {
        if (inactivityTimer) clearTimeout(inactivityTimer);
      }
      if (failure && !doneFired) throw failure;
      fireDone();
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      handlers.onError?.(err);
    }
  },

  /**
   * Streams the Library ingest flow via Server-Sent Events. The backend
   * scrapes the selected policies one by one and emits newline-delimited
   * JSON frames (see `IngestEvent`). Hits FastAPI directly (like
   * `streamQuery`), so the caller passes the Supabase access token for
   * the `Authorization` header.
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
    },
  ): Promise<void> {
    try {
      const res = await fetch(
        `${API_BASE_URL}/api/user-policies/ingest-stream`,
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${handlers.accessToken}`,
          },
          body: JSON.stringify(body),
          signal: handlers.signal,
        },
      );
      if (!res.ok || !res.body) {
        throw new Error(`Ingest failed: ${res.status} ${res.statusText}`);
      }
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const frames = buffer.split(/\n\n+/);
        buffer = frames.pop() ?? "";
        for (const frame of frames) {
          for (const line of frame.split(/\n/)) {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) continue;
            const payload = trimmed.slice(5).trim();
            if (!payload) continue;
            try {
              handlers.onEvent(JSON.parse(payload) as IngestEvent);
            } catch {
              /* ignore malformed frame */
            }
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      handlers.onError?.(err);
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
