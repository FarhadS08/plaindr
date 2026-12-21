// Environment configuration — Supabase Auth + Supabase DB only.

export const ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  // Supabase (auth + database)
  supabaseUrl: process.env.VITE_SUPABASE_URL ?? "",
  supabaseAnonKey: process.env.VITE_SUPABASE_ANON_KEY ?? "",
  // Claude (conversation titles, tag suggestions)
  anthropicApiKey: process.env.ANTHROPIC_API_KEY ?? "",
  // Legacy Manus Forge APIs (storage, image generation, notifications, etc.)
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
  // Python FastAPI backend (retriever, user-submitted policies, etc.)
  backendUrl: process.env.BACKEND_URL ?? "",
};

const REQUIRED_SETTINGS = [
  "BACKEND_URL",
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_ANON_KEY",
  "ANTHROPIC_API_KEY",
] as const;

/** The settings that parts of the website need and that are absent or empty. */
export function missingSettings(
  env: Record<string, string | undefined> = process.env,
): string[] {
  return REQUIRED_SETTINGS.filter(name => !env[name]?.trim());
}
