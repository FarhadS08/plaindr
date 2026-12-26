/** Company links must also work while the policy library is already open. */

import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { Router } from "wouter";
import Policies from "./Policies";

vi.mock("@/lib/api", () => ({
  api: { listPolicies: vi.fn(), listCompanies: vi.fn() },
}));
vi.mock("@/components/dashboard/DashboardShell", () => ({
  DashboardShell: (props: { children: ReactNode }) => <>{props.children}</>,
}));
vi.mock("@/components/dashboard/PolicyCard", () => ({
  PolicyCard: (props: { policy: { title: string } }) => (
    <p>{props.policy.title}</p>
  ),
}));

afterEach(() => vi.unstubAllGlobals());

it("shows the company in the address and follows its changes", () => {
  const search = "?company=openai";
  vi.stubGlobal("window", { location: { search } });
  const client = new QueryClient();
  client.setQueryData(
    ["companies"],
    [
      { id: "1", name: "OpenAI", slug: "openai" },
      { id: "2", name: "Mistral", slug: "mistral" },
    ]
  );
  client.setQueryData(
    ["policies"],
    ["1", "2"].map(id => ({
      id,
      author_id: id,
      title: `Policy ${id}`,
      policy_type: "privacy_policy",
      source_url: "https://example.com",
    }))
  );
  // Wouter calls this hook only for components that follow the query string.
  const searchHook = vi.fn(() => search);

  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Router
        hook={() => ["/dashboard/policies", () => {}]}
        searchHook={searchHook}
      >
        <Policies />
      </Router>
    </QueryClientProvider>
  );

  expect(html).toContain("Policy 1");
  expect(html).not.toContain("Policy 2");
  expect(searchHook).toHaveBeenCalled();
});
