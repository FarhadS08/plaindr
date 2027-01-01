import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { expect, it, vi } from "vitest";
import OrgSettings from "./OrgSettings";

const mutation = vi.hoisted(() => ({ useMutation: () => ({}) }));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    organizations: { rename: mutation, leave: mutation, delete: mutation },
  },
}));
vi.mock("./_RequireOrg", () => ({
  RequireOrg: ({ children }: { children: (org: object) => ReactNode }) =>
    children({ id: "o1", name: "Acme", slug: "acme", role: "owner" }),
}));

it("names what is lost before an organization is deleted", () => {
  const html = renderToStaticMarkup(
    <QueryClientProvider client={new QueryClient()}>
      <OrgSettings />
    </QueryClientProvider>
  );
  const warning = html.match(/Delete organization<\/div><p[^>]*>(.*?)<\/p>/);
  for (const lost of [
    "every member",
    "shared conversations",
    "watchlist",
    "submitted policies",
    "cannot be undone",
  ]) {
    expect(warning?.[1]).toContain(lost);
  }
});
