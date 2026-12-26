import { REQUEST_TIMEOUT_MS } from "./config.mjs";

/**
 * GET a URL without ever throwing: a failed request is a result, not a crash.
 * `unknownToRailway` is set when Railway has no service behind the address.
 */
export async function getPage(url) {
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      headers: { "user-agent": "live-check" },
    });
    return {
      status: response.status,
      contentType: response.headers.get("content-type") ?? "",
      unknownToRailway:
        response.status === 404 &&
        response.headers.get("x-railway-fallback") === "true",
      body: await response.text(),
    };
  } catch (error) {
    return { error: error.cause?.code ?? error.name };
  }
}
