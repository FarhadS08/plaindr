/** People can only delete what is theirs, and hear about it otherwise. */
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { supabaseAsUser } from "./_core/supabase";
import { appRouter } from "./routers";

vi.mock("./_core/supabase", () => ({ supabaseAsUser: vi.fn() }));

const ID = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
/** The rows that the database deletes, or finds. */
let rows: unknown[];
/** The rows it changes, if those are others than it finds. */
let changed: unknown[] | undefined;
let requests: URL[];

async function fakeDatabase(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input));
  requests.push(url);
  // PostgREST returns the deleted rows only to those who select them.
  const wantsRows = url.searchParams.has("select");
  const isChange = init?.method === "DELETE" || init?.method === "PATCH";
  if (isChange && !wantsRows) return new Response(null, { status: 204 });
  if (isChange) return Response.json(changed ?? rows);
  const wantsOne = new Headers(init?.headers)
    .get("accept")
    ?.includes("pgrst.object");
  return Response.json(wantsOne ? rows[0] : rows);
}

const caller = appRouter.createCaller({
  user: { id: "me", accessToken: "token" },
} as TrpcContext);

beforeEach(() => {
  rows = [];
  changed = undefined;
  requests = [];
  vi.mocked(supabaseAsUser).mockReturnValue(
    createClient("https://db.test", "test-only-not-a-key", {
      auth: { persistSession: false },
      global: { fetch: fakeDatabase },
    })
  );
});

describe.each([
  ["conversation", () => caller.conversations.delete({ id: ID })],
  ["watchlist entry", () => caller.watchlist.remove({ company_id: ID })],
  [
    "shared watchlist entry",
    () => caller.watchlist.remove({ company_id: ID, organization_id: ID }),
  ],
])("deleting a %s", (_, remove) => {
  it("fails when nothing was deleted", async () => {
    await expect(remove()).rejects.toMatchObject({ code: "NOT_FOUND" });
  });

  it("succeeds when the user's own one was deleted", async () => {
    rows = [{ id: ID }];
    await expect(remove()).resolves.toEqual({ success: true });
    expect(requests.at(-1)?.searchParams.get("user_id")).toBe("eq.me");
  });
});

describe("in a conversation of an organization the user has left", () => {
  const changes = {
    "saving an answer": () =>
      caller.messages.update({ id: ID, content: "text", sources: [] }),
    "renaming the conversation": () =>
      caller.conversations.updateTitle({ id: ID, title: "New" }),
    "deleting a message": () => caller.messages.delete({ id: ID }),
    "deleting the conversation": () => caller.conversations.delete({ id: ID }),
  };

  it.each(Object.entries(changes))("%s fails", async (_, change) => {
    // They still see it, but the database changes nothing.
    rows = [{ id: ID, conversation_id: ID }];
    changed = [];
    await expect(change()).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it.each(Object.entries(changes))("%s works for members", async (_, change) => {
    rows = [{ id: ID, conversation_id: ID }];
    await expect(change()).resolves.toEqual({ success: true });
  });
});

it("the watchlist says who added each entry", async () => {
  await caller.watchlist.list({ organization_id: ID });
  const columns = requests[0].searchParams.get("select")?.split(",");
  expect(columns).toEqual(expect.arrayContaining(["id", "user_id"]));
});
