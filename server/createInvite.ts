import type { SupabaseClient } from "@supabase/supabase-js";

/** The database refuses new invites while an admin is being removed. */
const LOCK_NOT_AVAILABLE = "55P03";
const WAITS_MS = [150, 500];

interface NewInvite {
  organization_id: string;
  email: string | null;
  role: "admin" | "member";
  invited_by: string;
}

/** Create an invite. Without an email, anybody with the link can use it. */
export async function createInvite(supabase: SupabaseClient, invite: NewInvite) {
  // URL-safe code: compact and hard to guess.
  const code = crypto.randomUUID().replace(/-/g, "");
  for (let attempt = 0; ; attempt++) {
    const { data, error } = await supabase
      .from("org_invites")
      .insert({ ...invite, code })
      .select("id, code, email, role, expires_at")
      .single();
    if (!error) return data;
    if (error.code !== LOCK_NOT_AVAILABLE || attempt >= WAITS_MS.length) {
      throw new Error(error.message);
    }
    await new Promise(resolve => setTimeout(resolve, WAITS_MS[attempt]));
  }
}
