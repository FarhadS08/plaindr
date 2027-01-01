/** An invite is tried again while the database is busy removing somebody. */
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { supabaseAsUser } from "./_core/supabase";
import { appRouter } from "./routers";

vi.mock("./_core/supabase", () => ({ supabaseAsUser: vi.fn() }));

const ORG = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
const busy = { status: 400, body: { code: "55P03", message: "try again" } };
const refused = { status: 403, body: { code: "42501", message: "only admins" } };
const created = { status: 201, body: { id: "1", code: "abc" } };

/** What the database answers, one after the other. */
let answers: { status: number; body: object }[];
let sent: Record<string, unknown>[];

const create = () =>
  appRouter
    .createCaller({ user: { id: "me", accessToken: "token" } } as TrpcContext)
    .invites.create({ organization_id: ORG });

beforeEach(() => {
  sent = [];
  vi.mocked(supabaseAsUser).mockReturnValue(
    createClient("https://db.test", "test-only-not-a-key", {
      auth: { persistSession: false },
      global: {
        fetch: async (_input, init) => {
          sent.push(JSON.parse(String(init?.body)));
          const { status, body } = answers.shift()!;
          return Response.json(body, { status });
        },
      },
    })
  );
});

describe("creating an invite", () => {
  it("is tried again with the same code while somebody is being removed", async () => {
    answers = [busy, created];
    await expect(create()).resolves.toMatchObject({ id: "1" });
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual(sent[0]);
  });

  it("gives up after three attempts and says why", async () => {
    answers = [busy, busy, busy, created];
    await expect(create()).rejects.toThrow("try again");
    expect(sent).toHaveLength(3);
  });

  it("isn't repeated when it is refused", async () => {
    answers = [refused, created];
    await expect(create()).rejects.toThrow("only admins");
    expect(sent).toHaveLength(1);
  });

  it("is sent once, as a link for the organization, when all is well", async () => {
    answers = [created];
    await create();
    expect(sent).toEqual([
      {
        organization_id: ORG,
        code: expect.stringMatching(/^[0-9a-f]{32}$/),
        email: null,
        role: "member",
        invited_by: "me",
      },
    ]);
  });
});
