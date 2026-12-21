/** The Library must not claim to be empty when it couldn't be loaded. */

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Library from "./Library";

const list = vi.hoisted(() => ({ current: {} as Record<string, unknown> }));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    userPolicies: {
      list: { useQuery: () => list.current },
      delete: { useMutation: () => ({}) },
    },
  },
}));
vi.mock("@/_core/hooks/useActiveOrg", () => ({ useActiveOrgId: () => null }));
vi.mock("@/components/dashboard/DashboardShell", () => ({
  DashboardShell: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
vi.mock("@/components/dashboard/SubmitPolicyDialog", () => ({
  SubmitPolicyDialog: () => null,
}));

const EMPTY = "Your library is empty";

describe("Library", () => {
  beforeEach(() => {
    list.current = { isLoading: false, isError: false, data: [] };
  });

  it("says so when there are no policies", () => {
    expect(renderToStaticMarkup(<Library />)).toContain(EMPTY);
  });

  it("shows an error with a way to try again when loading failed", () => {
    list.current = {
      isLoading: false,
      isError: true,
      error: { data: { code: "INTERNAL_SERVER_ERROR" } },
    };
    const page = renderToStaticMarkup(<Library />);
    expect(page).toContain("Your library couldn&#x27;t be loaded");
    expect(page).toContain("Try again");
    expect(page).not.toContain(EMPTY);
  });

  it("says that the feature is off when the backend doesn't offer it", () => {
    list.current = {
      isLoading: false,
      isError: true,
      error: { data: { code: "NOT_FOUND" } },
    };
    const page = renderToStaticMarkup(<Library />);
    expect(page).toContain("The library isn&#x27;t available yet");
    expect(page).not.toContain("Try again");
    expect(page).not.toContain(EMPTY);
  });

  it("keeps showing the policies when only a refresh failed", () => {
    list.current = {
      isLoading: false,
      isError: true,
      error: { data: { code: "INTERNAL_SERVER_ERROR" } },
      data: [
        {
          id: "1",
          url: "https://acme.test/privacy",
          title: "Acme privacy",
          last_scraped_at: null,
          last_status: "ok",
          is_canonical_mirror: false,
        },
      ],
    };
    expect(renderToStaticMarkup(<Library />)).toContain("Acme privacy");
  });
});
