import { pageFileFor } from "@/lib/appPages";
import { dropEmptyHash } from "@/lib/emptyHash";
import { reloadOnMissingPage } from "@/lib/reloadOnMissingPage";
import { trpc } from "@/lib/trpc";
import { supabase } from "@/lib/supabase";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { httpBatchLink, TRPCClientError } from "@trpc/client";
import { createRoot } from "react-dom/client";
import superjson from "superjson";
import App from "./App";
import "./index.css";
import { ClerkAuthProvider } from "./contexts/ClerkContext";

reloadOnMissingPage(window);
supabase.auth.initialize().then(() => dropEmptyHash(window));

const queryClient = new QueryClient();

// Umami analytics — only load when both env vars are configured, so an
// unset build never requests a literal "%VITE_ANALYTICS_ENDPOINT%/umami".
const analyticsEndpoint = import.meta.env.VITE_ANALYTICS_ENDPOINT as
  | string
  | undefined;
const analyticsWebsiteId = import.meta.env.VITE_ANALYTICS_WEBSITE_ID as
  | string
  | undefined;
if (analyticsEndpoint && analyticsWebsiteId) {
  const script = document.createElement("script");
  script.defer = true;
  script.src = `${analyticsEndpoint.replace(/\/$/, "")}/umami`;
  script.dataset.websiteId = analyticsWebsiteId;
  document.body.appendChild(script);
}

const handleUnauthorizedError = (error: unknown) => {
  if (!(error instanceof TRPCClientError)) return;
  console.error("[API Error]", error.message);
};

queryClient.getQueryCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    handleUnauthorizedError(event.query.state.error);
  }
});

queryClient.getMutationCache().subscribe(event => {
  if (event.type === "updated" && event.action.type === "error") {
    handleUnauthorizedError(event.mutation.state.error);
  }
});

const trpcClient = trpc.createClient({
  links: [
    httpBatchLink({
      url: "/api/trpc",
      transformer: superjson,
      async fetch(input, init) {
        // Attach the Supabase access token on every call so the
        // server can verify and RLS can scope to this user.
        const { data } = await supabase.auth.getSession();
        const token = data.session?.access_token;
        const headers = new Headers(init?.headers ?? {});
        if (token) headers.set("Authorization", `Bearer ${token}`);
        return globalThis.fetch(input, {
          ...(init ?? {}),
          headers,
          credentials: "include",
        });
      },
    }),
  ],
});

const render = () =>
  createRoot(document.getElementById("root")!).render(
    <trpc.Provider client={trpcClient} queryClient={queryClient}>
      <QueryClientProvider client={queryClient}>
        <ClerkAuthProvider>
          <App />
        </ClerkAuthProvider>
      </QueryClientProvider>
    </trpc.Provider>
  );

// Open a page behind the sign-in without a loading screen in between. If its
// file can't load, the page itself reports it.
pageFileFor(window.location.pathname).then(render, render);
