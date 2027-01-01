// What the server writes to its log when a request goes wrong, and what it
// leaves out: mistakes of the caller are not errors of the website.

import type { ErrorRequestHandler } from "express";
import type { TRPCError } from "@trpc/server";
import { getHTTPStatusCodeFromError } from "@trpc/server/http";

/** tRPC `onError`: log failures on our side, with the reason. */
export function logTrpcError({
  path,
  error,
}: {
  path: string | undefined;
  error: TRPCError;
}): void {
  // TIMEOUT has a 4xx status, but it means that our backend didn't answer.
  const ours =
    error.code === "TIMEOUT" || getHTTPStatusCodeFromError(error) >= 500;
  if (ours) {
    console.error(
      `[trpc] ${path ?? "unknown procedure"} ${error.code}: ${error.message}`,
    );
  }
}

function statusOf(error: { code?: unknown; status?: number }): number {
  // Node couldn't read the request, mostly because the caller ended it halfway.
  if (String(error.code).startsWith("HPE_")) return 400;
  // A file that a caller asks for in vain never gets here, only one of ours.
  if (error.code === "ENOENT") return 500;
  return error.status ?? 500;
}

/**
 * Express error handler. Without it, Express logs a full stack trace whenever
 * a browser is closed in the middle of a request or a bot sends broken JSON.
 */
export const handleRequestError: ErrorRequestHandler = (
  error,
  req,
  res,
  _next, // Express recognises an error handler by its four parameters
) => {
  const status = statusOf(error);
  if (status >= 500) {
    console.error(`[http] ${req.method} ${req.path} failed:`, error);
  } else {
    console.warn(
      `[http] ${req.method} ${req.path} refused (${status}): ${error.message}`,
    );
  }

  if (res.headersSent) {
    // Too late for another answer. Cut this one, so that it doesn't pass for
    // a complete one. Express would do the same, but log a stack trace too.
    req.socket.destroy();
    return;
  }
  res
    .status(status)
    .json({ error: status >= 500 ? "Internal server error" : "Bad request" });
};
