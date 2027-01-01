export const DEFAULT_PAGE = "/dashboard";

/**
 * Where to go after signing in: the page in ?redirect=, if it is one of ours.
 * Browsers read "//", "/\" and "/<tab>/" as the start of another website.
 */
export function signInRedirect(): string {
  if (typeof window === "undefined") return DEFAULT_PAGE;
  const page = new URLSearchParams(window.location.search).get("redirect");
  return page && /^\/(?![/\\\s])/.test(page) ? page : DEFAULT_PAGE;
}

/** The address of a sign-in page that leads on to `redirectTo`. */
export function withRedirect(path: string, redirectTo: string): string {
  return redirectTo === DEFAULT_PAGE
    ? path
    : `${path}?redirect=${encodeURIComponent(redirectTo)}`;
}
