/** Whose email an invite is checked against. */
import { expect, it, vi } from "vitest";
import type { TrpcContext } from "./_core/context";
import { anonSupabase, supabaseAsUser } from "./_core/supabase";
import { appRouter } from "./routers";

vi.mock("./_core/supabase", () => ({
  supabaseAsUser: vi.fn(),
  anonSupabase: { rpc: vi.fn() },
}));

it("checks the email of the signed-in user", async () => {
  const preview = { found: true, email_matches: false };
  const rpc = vi.fn(async () => ({ data: preview, error: null }));
  vi.mocked(supabaseAsUser).mockReturnValue({ rpc } as never);
  const reader = appRouter.createCaller({
    user: { id: "me", accessToken: "token" },
  } as TrpcContext);

  await expect(reader.invites.peek({ code: "abc" })).resolves.toEqual(preview);
  expect(supabaseAsUser).toHaveBeenCalledWith("token");
  expect(rpc).toHaveBeenCalledWith("peek_invite", { p_code: "abc" });
});

it("shows the invite before anybody has signed in", async () => {
  const preview = { found: true, email_matches: true };
  vi.mocked(supabaseAsUser).mockClear();
  vi.mocked(anonSupabase.rpc).mockResolvedValue({
    data: preview,
    error: null,
  } as never);
  const visitor = appRouter.createCaller({ user: null } as TrpcContext);

  await expect(visitor.invites.peek({ code: "abc" })).resolves.toEqual(preview);
  expect(supabaseAsUser).not.toHaveBeenCalled();
});
