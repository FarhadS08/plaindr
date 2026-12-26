/** The made-up reader who is signed in during the tests. */
export const reader = {
  id: "00000000-0000-4000-8000-000000000001",
  email: "reader@example.test",
  password: "a-made-up-password",
};

/** What Supabase returns after a sign-in, and what the browser stores. */
export function readerSession() {
  const lifetime = 3600;
  return {
    access_token: "made-up-access-token",
    refresh_token: "made-up-refresh-token",
    token_type: "bearer",
    expires_in: lifetime,
    expires_at: Math.floor(Date.now() / 1000) + lifetime,
    user: {
      id: reader.id,
      aud: "authenticated",
      role: "authenticated",
      email: reader.email,
      app_metadata: {},
      user_metadata: { full_name: "Robin Reader" },
      created_at: "2026-01-01T00:00:00.000Z",
    },
  };
}
