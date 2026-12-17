import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createClient } from "@supabase/supabase-js";

// The anon key ships in the website, so this is what any stranger can do.
// Runs against the database in .env.
const stranger = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.VITE_SUPABASE_ANON_KEY!,
  { auth: { persistSession: false } }
);

describe("database access without signing in", () => {
  it.each(["conversations", "messages", "tags", "conversation_tags"])(
    "shows nothing from %s",
    async table => {
      const { count, error } = await stranger
        .from(table)
        .select("*", { count: "exact", head: true });
      expect(error).toBeNull();
      expect(count).toBe(0);
    }
  );

  it("refuses to create a conversation", async () => {
    const id = randomUUID();
    const { error } = await stranger
      .from("conversations")
      .insert({ id, user_id: "stranger", title: "Access test" });
    // If access is open, don't leave the row behind.
    if (!error) await stranger.from("conversations").delete().eq("id", id);
    // 42501: blocked by row-level security.
    expect(error?.code).toBe("42501");
  });
});
