/** Someone who came from an invite must get back to it, by either way in. */

import type { ReactElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { Router } from "wouter";
import { afterEach, describe, expect, it, vi } from "vitest";
import SignIn from "./SignIn";
import SignUp from "./SignUp";

vi.mock("@/lib/supabase", () => ({ supabase: {} }));
vi.mock("@/contexts/ClerkContext", () => ({
  useAuth: () => ({ isAuthenticated: false, isLoading: false }),
}));
vi.mock("@/contexts/ThemeContext", () => ({
  useTheme: () => ({ theme: "light" }),
}));

/** Where the link to the other page leads, for this address. */
function otherPage(page: ReactElement, search: string) {
  vi.stubGlobal("window", {
    location: { origin: "https://plaindr.test", search },
  });
  const html = renderToStaticMarkup(<Router ssrPath="/">{page}</Router>);
  return html.match(/href="(\/sign-[^"]*)"/)?.[1];
}

afterEach(() => vi.unstubAllGlobals());

describe.each([
  ["sign-in", <SignIn />, "/sign-up"],
  ["sign-up", <SignUp />, "/sign-in"],
])("the %s page", (_, page, other) => {
  it("hands an invite on to the other page", () => {
    expect(otherPage(page, "?redirect=/invite/abc")).toBe(
      `${other}?redirect=%2Finvite%2Fabc`
    );
  });

  it.each([
    "",
    "?redirect=https://evil.test",
    "?redirect=//evil.test",
    "?redirect=/%5Cevil.test",
    "?redirect=/%09/evil.test",
  ])("hands nothing else on: %s", search => {
    expect(otherPage(page, search)).toBe(other);
  });
});
