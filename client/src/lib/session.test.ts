import type { Session, User } from "@supabase/supabase-js";
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { describe, expect, it, vi } from "vitest";
import { keepUnchangedUser, startOverForAnotherUser } from "./session";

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

describe("startOverForAnotherUser", () => {
  /** A page that is open and shows data of the signed-in user. */
  async function openPage() {
    const client = new QueryClient();
    client.setQueryData(["closed page"], "data of user-1");
    const load = vi.fn(async () => "data of user-1");
    const page = new QueryObserver(client, {
      queryKey: ["open page"],
      queryFn: load,
    });
    page.subscribe(() => {});
    await vi.waitFor(() => expect(page.getCurrentResult().isSuccess).toBe(true));
    return { client, load, page, follow: startOverForAnotherUser(client) };
  }

  it("drops cached data and loads the open page again", async () => {
    const { client, load, page, follow } = await openPage();
    follow(session("a"));
    load.mockResolvedValue("data of user-2");
    expect(follow(session("b", { id: "user-2" }))).toBe(true);

    expect(client.getQueryData(["closed page"])).toBeUndefined();
    expect(page.getCurrentResult().data).toBeUndefined();
    await vi.waitFor(() =>
      expect(page.getCurrentResult().data).toBe("data of user-2")
    );
  });

  it("notices another user after a time without a session", async () => {
    const { client, follow } = await openPage();
    follow(session("a"));
    expect(follow(null)).toBe(false);
    expect(follow(session("b", { id: "user-2" }))).toBe(true);
    expect(client.getQueryData(["closed page"])).toBeUndefined();
  });

  it("keeps the data on the first sign-in and on new tokens", async () => {
    const { client, load, follow } = await openPage();
    expect(follow(null)).toBe(false);
    expect(follow(session("a"))).toBe(false);
    expect(follow(session("new token"))).toBe(false);
    expect(client.getQueryData(["closed page"])).toBe("data of user-1");
    expect(load).toHaveBeenCalledTimes(1);
  });
});
