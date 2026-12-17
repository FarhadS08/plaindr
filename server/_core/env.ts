// Environment configuration — Supabase Auth + Supabase DB only.

export const ENV = {
  appId: process.env.VITE_APP_ID ?? "",
  isProduction: process.env.NODE_ENV === "production",
  // Supabase (auth + database)
  supabaseUrl: process.env.VITE_SUPABASE_URL ?? "",
  supabaseAnonKey: process.env.VITE_SUPABASE_ANON_KEY ?? "",
  // OpenAI chat completions (conversation titles, tag suggestions)
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",
  openaiModel: process.env.OPENAI_MODEL || "gpt-4o-mini",
  // Legacy Manus Forge APIs (storage, image generation, notifications, etc.)
  forgeApiUrl: process.env.BUILT_IN_FORGE_API_URL ?? "",
  forgeApiKey: process.env.BUILT_IN_FORGE_API_KEY ?? "",
  // Python FastAPI backend (retriever, user-submitted policies, etc.)
  backendUrl: process.env.BACKEND_URL ?? "",
};
