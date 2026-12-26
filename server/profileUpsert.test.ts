/** Saving the profile page, down to the request that reaches the database. */
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { supabaseAsUser } from "./_core/supabase";
import { appRouter } from "./routers";

vi.mock("./_core/supabase", () => ({ supabaseAsUser: vi.fn() }));

let written: Record<string, unknown> | undefined;

/** A database that already holds a profile and remembers what is written. */
async function fakeDatabase(_url: unknown, init?: RequestInit) {
  if (init?.method === "PATCH") written = JSON.parse(String(init.body));
  return Response.json({ id: "profile-1" });
}

const caller = appRouter.createCaller({
  user: { id: "user-1", accessToken: "token" },
} as TrpcContext);

describe("profiles.upsert", () => {
  beforeEach(() => {
    written = undefined;
    vi.mocked(supabaseAsUser).mockReturnValue(
      createClient("https://db.test", "test-only-not-a-key", {
        auth: { persistSession: false },
        global: { fetch: fakeDatabase },
      }),
    );
  });

  it("clears the text fields that were emptied", async () => {
    const emptied = {
      display_name: null,
      usage_intent_note: null,
      region: null,
      organization_name: null,
      organization_notes: null,
    };
    await caller.profiles.upsert(emptied);
    expect(written).toMatchObject(emptied);
  });

  it("leaves fields alone that weren't sent", async () => {
    await caller.profiles.upsert({ region: "Berlin" });
    expect(Object.keys(written!).sort()).toEqual(["region", "updated_at"]);
  });

  it("still refuses an empty display name", async () => {
    await expect(caller.profiles.upsert({ display_name: "" })).rejects.toThrow();
    expect(written).toBeUndefined();
  });
});
