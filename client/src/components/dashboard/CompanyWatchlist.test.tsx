/** In an organization, everyone sees all entries but removes only their own. */

import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Router } from "wouter";
import { expect, it, vi } from "vitest";
import { CompanyWatchlist } from "./CompanyWatchlist";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/contexts/ClerkContext", () => ({
  useAuth: () => ({ user: { id: "me" } }),
}));
vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    organizations: { getActive: { useQuery: () => ({ data: { id: "org" } }) } },
    watchlist: {
      list: {
        useQuery: () => ({
          data: [
            { id: "w1", user_id: "me", company_id: "acme" },
            { id: "w2", user_id: "colleague", company_id: "globex" },
            // Two members can watch the same company.
            { id: "w3", user_id: "colleague", company_id: "acme" },
          ],
        }),
      },
      add: { useMutation: () => ({}) },
      remove: { useMutation: () => ({}) },
    },
  },
}));

it("offers to remove only the entries the user added", () => {
  const client = new QueryClient();
  client.setQueryData(
    ["watchlist-companies"],
    [
      { id: "acme", name: "Acme AI", slug: "acme" },
      { id: "globex", name: "Globex", slug: "globex" },
    ]
  );
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Router ssrPath="/dashboard">
        <CompanyWatchlist diffs={[]} />
      </Router>
    </QueryClientProvider>
  );
  expect(html.match(/>Acme AI</g)).toHaveLength(2);
  expect(html).toContain(">Globex<");
  expect(html.match(/aria-label="Remove [^"]*"/g)).toEqual([
    'aria-label="Remove Acme AI from watchlist"',
  ]);
});
