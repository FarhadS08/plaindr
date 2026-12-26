/**
 * Turns "plaindr.com/#" into "plaindr.com/". Supabase takes the sign-in out of
 * the address after a confirmation link, but leaves its "#" behind.
 */
export function dropEmptyHash({ location, history }: Window): void {
  if (!location.href.endsWith("#")) return;
  history.replaceState(history.state, "", location.href.slice(0, -1));
}
