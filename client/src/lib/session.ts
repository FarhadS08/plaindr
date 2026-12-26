import type { Session } from "@supabase/supabase-js";
import type { QueryClient } from "@tanstack/react-query";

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

/**
 * Returns a function to call with every new session. When it belongs to
 * another user than the one before, cached data is dropped and the answer is
 * true: what open pages remember themselves has to go too.
 *
 * Another account can sign in from a second tab without a sign-out first.
 */
export function startOverForAnotherUser(queryClient: QueryClient) {
  let lastUserId: string | undefined;
  return (session: Session | null): boolean => {
    if (!session) return false;
    const isAnotherUser = !!lastUserId && lastUserId !== session.user.id;
    lastUserId = session.user.id;
    if (isAnotherUser) void queryClient.resetQueries();
    return isAnotherUser;
  };
}
