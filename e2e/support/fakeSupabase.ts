import { reader, readerSession } from "./account";
import { SUPABASE_URL } from "./addresses";
import { json, type Responder } from "./reply";

/** The part of Supabase that the browser talks to directly: signing in. */
export const answerSupabase: Responder = request => {
  const url = new URL(request.url());
  const isSignIn =
    url.origin === SUPABASE_URL &&
    url.pathname === "/auth/v1/token" &&
    url.searchParams.get("grant_type") === "password";
  if (!isSignIn) return null;

  const { email, password } = request.postDataJSON();
  if (email === reader.email && password === reader.password) {
    return json(readerSession());
  }
  return json(
    { code: "invalid_credentials", message: "Invalid login credentials" },
    400
  );
};
