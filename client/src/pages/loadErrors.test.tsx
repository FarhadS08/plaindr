/** A page that couldn't load its data must say so, not claim there is none. */

import type { ReactElement, ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Router } from "wouter";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api, ApiError, retryUnlessNotFound } from "@/lib/api";
import { getConversations } from "@/services/supabaseService";
import DashboardPage from "./Dashboard";
import DiffDetailPage from "./DiffDetail";
import DiffsPage from "./Diffs";
import PoliciesPage from "./Policies";
import PolicyDetailPage from "./PolicyDetail";

const listRows = vi.hoisted(() => vi.fn());

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => ({
      select: () => ({ eq: () => ({ order: listRows }) }),
    }),
  },
}));
vi.mock("@/components/dashboard/DashboardShell", () => ({
  DashboardShell: ({ children }: { children: ReactNode }) => children,
}));
vi.mock("@/components/dashboard/ProfileFitBadge", () => ({
  ProfileFitBadge: () => null,
}));

const POLICY_URL = "https://acme.test/privacy";

const pages: Record<
  string,
  { page: () => ReactElement; route: string; path: string; key: unknown[] }
> = {
  Overview: {
    page: DashboardPage,
    route: "/dashboard",
    path: "/dashboard",
    key: ["overview-diffs"],
  },
  Diffs: {
    page: DiffsPage,
    route: "/dashboard/diffs",
    path: "/dashboard/diffs",
    key: ["overview-diffs"],
  },
  Policies: {
    page: PoliciesPage,
    route: "/dashboard/policies",
    path: "/dashboard/policies",
    key: ["policies"],
  },
  DiffDetail: {
    page: DiffDetailPage,
    route: "/dashboard/diffs/:id",
    path: "/dashboard/diffs/d1",
    key: ["diff", "d1"],
  },
  PolicyDetail: {
    page: PolicyDetailPage,
    route: "/dashboard/policies/:sourceUrlEncoded",
    path: `/dashboard/policies/${encodeURIComponent(POLICY_URL)}`,
    key: ["policy", POLICY_URL],
  },
};

/** Render a page as it looks after its request has failed for good. */
function renderFailed(name: string, error: Error, data?: unknown): string {
  const { page, route, path, key } = pages[name];
  const client = new QueryClient({
    defaultOptions: { queries: { retryOnMount: false, staleTime: Infinity } },
  });
  if (data) client.setQueryData(key, data);
  client
    .getQueryCache()
    .build(client, { queryKey: key })
    .setState({ status: "error", error });
  return renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Router ssrPath={path}>
        <Route path={route} component={page} />
      </Router>
    </QueryClientProvider>
  );
}

const UNREACHABLE = "Couldn&#x27;t reach the Plaindr API";
const serverError = new ApiError("Plaindr API 500", 500);
const notFound = new ApiError("Plaindr API 404", 404);

describe("when loading fails", () => {
  it.each(Object.keys(pages))("%s shows an error with a retry", name => {
    const html = renderFailed(name, serverError);
    expect(html).toContain(UNREACHABLE);
    expect(html).toContain("Retry");
    expect(html).not.toContain("No diffs to show");
    expect(html).not.toContain("Latest 0 diffs");
    expect(html).not.toContain("Nothing matches that filter");
  });

  it("Overview shows dashes instead of counting nothing", () => {
    const html = renderFailed("Overview", serverError);
    expect(html.match(/>—</g)).toHaveLength(3);
    expect(html).not.toContain(">0<");
  });

  it.each([
    ["DiffDetail", "This change couldn&#x27;t be found"],
    ["PolicyDetail", "This policy couldn&#x27;t be found"],
  ])("%s says so when the address leads nowhere", (name, message) => {
    const html = renderFailed(name, notFound);
    expect(html).toContain(message);
    expect(html).not.toContain(UNREACHABLE);
    expect(html).not.toContain("Retry");
  });

  it("keeps showing the policies when only a refresh failed", () => {
    const html = renderFailed("Policies", serverError, [
      {
        id: "p1",
        author_id: "acme",
        title: "Acme privacy",
        policy_type: "privacy",
        source_url: POLICY_URL,
        version: 1,
        effective_date: null,
        scraped_at: null,
      },
    ]);
    expect(html).toContain("Acme privacy");
    expect(html).not.toContain(UNREACHABLE);
  });
});

describe("requests to the API", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("fail with the status of the response", async () => {
    vi.stubGlobal("fetch", async () => new Response("{}", { status: 404 }));
    await expect(api.getDiff("d1")).rejects.toMatchObject({ status: 404 });
  });

  it("are repeated three times, but not after a 'not found'", () => {
    expect(retryUnlessNotFound(0, notFound)).toBe(false);
    expect(retryUnlessNotFound(2, serverError)).toBe(true);
    expect(retryUnlessNotFound(3, serverError)).toBe(false);
    expect(retryUnlessNotFound(0, new TypeError("offline"))).toBe(true);
  });
});

describe("getConversations", () => {
  it("fails instead of returning an empty history", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    listRows.mockResolvedValue({ data: null, error: { message: "down" } });
    await expect(getConversations("u1")).rejects.toThrow();
  });
});
