/** Forms on the /org pages must not carry one organization's values into another. */

import type { ReactElement, ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { RequireOrg, type ActiveOrg } from "./_RequireOrg";

const active = vi.hoisted(() => ({ data: null as unknown }));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    organizations: {
      getActive: { useQuery: () => ({ isLoading: false, data: active.data }) },
    },
  },
}));
vi.mock("@/components/dashboard/DashboardShell", () => ({
  DashboardShell: () => null,
}));

const orgA: ActiveOrg = { id: "a", name: "Org A", slug: "a", role: "owner" };
const orgB: ActiveOrg = { id: "b", name: "Org B", slug: "b", role: "owner" };

/** What React compares to decide whether the page starts over. */
function pageKey(org: ActiveOrg) {
  active.data = org;
  const shell = RequireOrg({
    children: () => <form />,
  }) as ReactElement<{ children: ReactNode }>;
  return (shell.props.children as ReactElement).key;
}

describe("RequireOrg", () => {
  it("starts the page over when the organization changes", () => {
    expect(pageKey(orgB)).not.toBe(pageKey(orgA));
  });

  it("keeps the page when the organization is only renamed", () => {
    expect(pageKey({ ...orgA, name: "New name" })).toBe(pageKey(orgA));
  });
});
