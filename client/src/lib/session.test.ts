import type { Session, User } from "@supabase/supabase-js";
import { describe, expect, it } from "vitest";
import { keepUnchangedUser } from "./session";

function session(token: string, user: Partial<User> = {}): Session {
  return {
    access_token: token,
    refresh_token: "refresh",
    token_type: "bearer",
    expires_in: 3600,
    user: {
      id: "user-1",
      updated_at: "2026-12-01T00:00:00Z",
      app_metadata: {},
      user_metadata: {},
      aud: "authenticated",
      created_at: "2026-01-01T00:00:00Z",
      ...user,
    },
  };
}

describe("keepUnchangedUser", () => {
  it("keeps the user object, but takes the new tokens", () => {
    const previous = session("old");
    const result = keepUnchangedUser(previous, session("new"));
    expect(result?.user).toBe(previous.user);
    expect(result?.access_token).toBe("new");
  });

  it("takes a user who was changed or is someone else", () => {
    const previous = session("old");
    const changed = session("new", { updated_at: "2026-12-02T00:00:00Z" });
    const other = session("new", { id: "user-2" });
    expect(keepUnchangedUser(previous, changed)).toBe(changed);
    expect(keepUnchangedUser(previous, other)).toBe(other);
  });

  it("takes the new user when it can't tell whether something changed", () => {
    const next = session("new", { updated_at: undefined });
    const previous = session("old", { updated_at: undefined });
    expect(keepUnchangedUser(previous, next)).toBe(next);
  });

  it("follows signing in and out", () => {
    const signedIn = session("new");
    expect(keepUnchangedUser(null, signedIn)).toBe(signedIn);
    expect(keepUnchangedUser(signedIn, null)).toBeNull();
  });
});
