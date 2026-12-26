/** The Library must not claim to be empty when it couldn't be loaded. */

import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Library from "./Library";

type ListOptions = {
  retry: (failureCount: number, error: unknown) => boolean;
};

const list = vi.hoisted(() => ({
  current: {} as Record<string, unknown>,
  options: undefined as unknown,
}));

vi.mock("@/lib/trpc", () => ({
  trpc: {
    useUtils: () => ({}),
    userPolicies: {
      list: {
        useQuery: (_input: unknown, options: unknown) => {
          list.options = options;
          return list.current;
        },
      },
      delete: { useMutation: () => ({}) },
    },
  },
}));
vi.mock("@/_core/hooks/useActiveOrg", () => ({ useActiveOrgId: () => null }));
vi.mock("@/components/dashboard/DashboardShell", () => ({
  DashboardShell: (props: { children: ReactNode; actions?: ReactNode }) => (
    <>
      {props.actions}
      {props.children}
    </>
  ),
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

  it("offers to add a policy, except while the feature is off or unknown", () => {
    const failedWith = (code: string) => ({
      isLoading: false,
      isError: true,
      error: { data: { code } },
    });
    const ADD = "Add policy";
    expect(renderToStaticMarkup(<Library />)).toContain(ADD);

    list.current = failedWith("INTERNAL_SERVER_ERROR");
    expect(renderToStaticMarkup(<Library />)).toContain(ADD);

    list.current = failedWith("NOT_FOUND");
    expect(renderToStaticMarkup(<Library />)).not.toContain(ADD);

    list.current = { isLoading: true, isError: false };
    expect(renderToStaticMarkup(<Library />)).not.toContain(ADD);
  });

  it("asks again after a failure, but not after a 'not found'", () => {
    renderToStaticMarkup(<Library />);
    const { retry } = list.options as ListOptions;
    const failure = { data: { code: "INTERNAL_SERVER_ERROR" } };
    expect(retry(0, { data: { code: "NOT_FOUND" } })).toBe(false);
    expect(retry(0, failure)).toBe(true);
    expect(retry(2, failure)).toBe(true);
    expect(retry(3, failure)).toBe(false);
    // The request never reached the server, so there is no code.
    expect(retry(0, {})).toBe(true);
  });
});
