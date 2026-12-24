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

/**
 * Express error handler. Without it, Express logs a full stack trace whenever
 * a browser is closed in the middle of a request or a bot sends broken JSON.
 */
export const handleRequestError: ErrorRequestHandler = (
  error,
  req,
  res,
  next,
) => {
  const status: number = error.status ?? 500;
  if (status >= 500) {
    console.error(`[http] ${req.method} ${req.path} failed:`, error);
  } else {
    console.warn(
      `[http] ${req.method} ${req.path} refused (${status}): ${error.message}`,
    );
  }

  if (res.headersSent) {
    next(error);
    return;
  }
  res
    .status(status)
    .json({ error: status >= 500 ? "Internal server error" : "Bad request" });
};
