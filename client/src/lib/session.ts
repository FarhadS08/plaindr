import type { Session } from "@supabase/supabase-js";

/**
 * The new session, with the previous user object if that user hasn't changed.
 *
 * Supabase reads the session again whenever the browser tab becomes visible.
 * Without this, effects that depend on the user would run again each time.
 */
export function keepUnchangedUser(
  previous: Session | null,
  next: Session | null
): Session | null {
  const before = previous?.user;
  const isUnchanged =
    !!before?.updated_at &&
    before.id === next?.user.id &&
    before.updated_at === next.user.updated_at;
  return isUnchanged ? { ...next, user: before } : next;
}
