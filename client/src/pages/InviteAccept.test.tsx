import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Route, Router } from "wouter";
import { expect, it, vi } from "vitest";
import InviteAccept from "./InviteAccept";

const preview = {
  found: true,
  organization_name: "Acme",
  role: "member",
  expires_at: "2999-01-01",
  accepted_at: null,
  // The address stays secret from everyone it doesn't belong to.
  email_matches: false,
};

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    invites: {
      peek: { useQuery: () => ({ data: preview, isLoading: false }) },
      accept: { useMutation: () => ({}) },
    },
  },
}));
vi.mock("@/contexts/ClerkContext", () => ({
  useAuth: () => ({
    user: { id: "me" },
    isAuthenticated: true,
    isLoading: false,
  }),
}));
vi.mock("@/contexts/ThemeContext", () => ({
  useTheme: () => ({ theme: "light" }),
}));

it("tells someone with another email which one to sign in with", () => {
  const client = new QueryClient();
  client.setQueryData(["invite", "abc", "me"], preview);
  const html = renderToStaticMarkup(
    <QueryClientProvider client={client}>
      <Router ssrPath="/invite/abc">
        <Route path="/invite/:code" component={InviteAccept} />
      </Router>
    </QueryClientProvider>
  );
  expect(html).toContain("Email mismatch");
  expect(html).toContain("Sign in with the address it was sent to.");
  expect(html).not.toContain("Accept invite");
});
