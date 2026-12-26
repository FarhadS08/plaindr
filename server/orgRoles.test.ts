/** Who may change or remove whom in an organization, down to the database. */
import { readdirSync, readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { canManageMember, type OrgRole } from "@shared/orgRoles";
import type { TrpcContext } from "./_core/context";
import { supabaseAsUser } from "./_core/supabase";
import { appRouter } from "./routers";

vi.mock("./_core/supabase", () => ({ supabaseAsUser: vi.fn() }));

const ORG = "3f2504e0-4f89-41d3-9a0c-0305e82c3301";
let roles: Record<string, OrgRole>;
let writes: string[];

/** Answers role lookups from `roles` and notes every write. */
async function fakeDatabase(input: RequestInfo | URL, init?: RequestInit) {
  const url = new URL(String(input));
  if (init?.method === "PATCH" || init?.method === "DELETE") {
    writes.push(init.method);
    return new Response(null, { status: 204 });
  }
  const id = url.searchParams.get("user_id")?.replace("eq.", "");
  return Response.json(id && roles[id] ? [{ role: roles[id] }] : []);
}

const caller = appRouter.createCaller({
  user: { id: "me", accessToken: "token" },
} as TrpcContext).organizations;

const change = (role: OrgRole) =>
  caller.updateMemberRole({ organization_id: ORG, user_id: "other", role });
const remove = () =>
  caller.removeMember({ organization_id: ORG, user_id: "other" });

beforeEach(() => {
  writes = [];
  vi.mocked(supabaseAsUser).mockReturnValue(
    createClient("https://db.test", "test-only-not-a-key", {
      auth: { persistSession: false },
      global: { fetch: fakeDatabase },
    })
  );
});

describe("an admin", () => {
  it("can't change or remove another admin", async () => {
    roles = { me: "admin", other: "admin" };
    await expect(change("member")).rejects.toThrow("Only an owner");
    await expect(remove()).rejects.toThrow("Only an owner");
    expect(writes).toEqual([]);
  });

  it("can't touch the owner or make one", async () => {
    roles = { me: "admin", other: "owner" };
    await expect(change("member")).rejects.toThrow("Only an owner");
    await expect(remove()).rejects.toThrow("Owners can only leave");
    roles = { me: "admin", other: "member" };
    await expect(change("owner")).rejects.toThrow("Only an owner");
    expect(writes).toEqual([]);
  });

  it("can promote and remove a member", async () => {
    roles = { me: "admin", other: "member" };
    await change("admin");
    await remove();
    expect(writes).toEqual(["PATCH", "DELETE"]);
  });
});

it("an owner can change and remove an admin", async () => {
  roles = { me: "owner", other: "admin" };
  await change("member");
  await remove();
  expect(writes).toEqual(["PATCH", "DELETE"]);
});

it("a member or someone from outside can do neither", async () => {
  for (const known of [{ me: "member" as const }, {}]) {
    roles = { ...known, other: "member" };
    await expect(change("admin")).rejects.toThrow();
    await expect(remove()).rejects.toThrow();
  }
  expect(writes).toEqual([]);
});

it("the rule that server and members page share", () => {
  expect(canManageMember("admin", "member")).toBe(true);
  expect(canManageMember("admin", "admin")).toBe(false);
  expect(canManageMember("admin", "owner")).toBe(false);
  expect(canManageMember("member", "member")).toBe(false);
  expect(canManageMember("owner", "owner")).toBe(true);
});

/** The policies that are left after running every migration in order. */
function databasePolicies(table: string) {
  const folder = new URL("../supabase/migrations/", import.meta.url);
  const statement =
    /(create|drop) policy (?:if exists )?"([^"]+)"\s+on (\w+)([^;]*);/gi;
  const policies = new Map<string, string>();
  for (const file of readdirSync(folder).sort()) {
    if (!file.endsWith(".sql")) continue;
    const sql = readFileSync(new URL(file, folder), "utf8");
    for (const [, action, name, on, rule] of sql.matchAll(statement)) {
      if (on !== table) continue;
      if (action.toLowerCase() === "drop") policies.delete(name);
      else policies.set(name, rule.replace(/\s+/g, " ").trim());
    }
  }
  return policies;
}

it("the database lets admins change and remove only members, too", () => {
  const rules = [...databasePolicies("organization_members").values()];
  const update = rules.filter(rule => rule.startsWith("for update"));
  const remove = rules.filter(rule => rule.startsWith("for delete"));

  expect(update.sort()).toEqual([
    "for update using ( is_org_admin(organization_id) and role = 'member' ) with check ( is_org_admin(organization_id) and role <> 'owner' )",
    "for update using (is_org_owner(organization_id)) with check (is_org_owner(organization_id))",
  ]);
  expect(remove).toEqual([
    "for delete using ( user_id = current_user_id() or is_org_owner(organization_id) or (is_org_admin(organization_id) and role = 'member') )",
  ]);
});
