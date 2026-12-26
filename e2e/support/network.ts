import type { BrowserContext, Request } from "@playwright/test";
import { WEBSITE_URL } from "./addresses";
import { accountApi } from "./fakeAccountApi";
import { policyApi } from "./fakePolicyApi";
import { answerSupabase } from "./fakeSupabase";
import type { Library } from "./library";
import type { Reply, Responder } from "./reply";
import { answerTrpc } from "./trpc";

// index.html loads these on every page. They get an empty answer, so that
// neither a visit nor a slow font server ends up in the results.
const PAGE_EXTRAS: Record<string, string> = {
  "https://www.googletagmanager.com/gtm.js": "text/javascript",
  "https://fonts.googleapis.com/css2": "text/css",
};

/**
 * Answers everything the website asks for besides its own files. Requests
 * that nobody expected are refused and listed in the returned array.
 */
export async function fakeNetwork(
  context: BrowserContext,
  library: Library
): Promise<string[]> {
  const unexpected: string[] = [];
  const procedures = accountApi();
  const responders: Responder[] = [
    answerPageExtra,
    answerSupabase,
    request => answerTrpc(request, procedures),
    policyApi(library),
  ];

  await context.route(
    () => true,
    async route => {
      const request = route.request();
      if (isWebsiteFile(request)) return route.continue();
      const reply = firstReply(responders, request);
      if (reply) return route.fulfill(reply);
      unexpected.push(`${request.method()} ${request.url()}`);
      return route.abort();
    }
  );
  await context.routeWebSocket(
    () => true,
    socket => {
      unexpected.push(`WebSocket ${socket.url()}`);
      void socket.close();
    }
  );
  return unexpected;
}

function isWebsiteFile(request: Request): boolean {
  const { origin, pathname } = new URL(request.url());
  return origin === WEBSITE_URL && !pathname.startsWith("/api/");
}

const answerPageExtra: Responder = request => {
  const { origin, pathname } = new URL(request.url());
  const contentType = PAGE_EXTRAS[origin + pathname];
  return contentType ? { contentType, body: "" } : null;
};

function firstReply(responders: Responder[], request: Request): Reply | null {
  for (const respond of responders) {
    const reply = respond(request);
    if (reply) return reply;
  }
  return null;
}
