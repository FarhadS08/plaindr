import express, { type Express } from "express";
import cookieParser from "cookie-parser";
import { createExpressMiddleware } from "@trpc/server/adapters/express";
import { appRouter } from "../routers";
import { createContext } from "./context";
import { handleRequestError, logTrpcError } from "./errors";
import { redirectToMainAddress } from "./mainAddress";
import { setSecurityHeaders } from "./securityHeaders";

/**
 * Build the Express app (tRPC at /api/trpc) without listening.
 *
 * Shared by the long-running server (`pnpm dev` / `pnpm start`, see
 * ./index.ts) and the Vercel function (`api/index.js`), which uses the
 * app as its request handler. Static files / Vite middleware are added
 * by ./index.ts only when it owns the HTTP server.
 */
export function createApp(): Express {
  const app = express();
  app.disable("x-powered-by");
  app.use(setSecurityHeaders);
  app.use(redirectToMainAddress);

  // Vercel rejects request bodies over 4.5 MB, so cap below that. The website
  // never compresses what it sends, so compressed bodies are refused.
  app.use(express.json({ limit: "4mb", inflate: false }));
  app.use(express.urlencoded({ limit: "4mb", extended: true, inflate: false }));
  app.use(cookieParser());

  // Authentication is Supabase Auth: the client sends its access token
  // as a Bearer header and ./context verifies it per request.

  // tRPC API
  app.use(
    "/api/trpc",
    createExpressMiddleware({
      router: appRouter,
      createContext,
      onError: logTrpcError,
    })
  );

  app.use(handleRequestError);

  return app;
}
